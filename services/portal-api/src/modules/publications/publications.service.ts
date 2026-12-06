/**
 * API publishing with approval. A designer requests publishing of an API spec to the developer portal (API Catalog)
 * for an audience – from an approved design, or by uploading a YAML (API-first, or a modified spec). The YAML must pass
 * the design guidelines (governance lint). Only a PUBLISHER can approve; only approved specs are visible in the catalog.
 */
import { BadRequest, Conflict, Forbidden, GovernanceViolation, InvalidState, NotFound } from '../../common/errors';
import { query, queryOne, withTx } from '../../db/pool';
import type { AuthUser } from '../../types/domain';
import { parseSpec } from '../governance/ruleEngine';
import { lintWithActiveRuleset } from '../governance/governance.service';
import { summarizeSpec } from '../designs/specParser';
import { designsRepo } from '../designs/designs.repository';
import { notify, notifyRole } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { Audience, majorOf } from './publication.rules';

/** Parse + lint with the active ruleset; any error-severity violation blocks the request (422 with the report). */
async function governed(specText: string) {
  let parsed;
  try {
    parsed = parseSpec(specText);
  } catch (e: any) {
    throw GovernanceViolation(e.report);
  }
  const report = await lintWithActiveRuleset(parsed.doc);
  if (!report.valid) throw GovernanceViolation(report);
  return { doc: parsed.doc, report, summary: summarizeSpec(parsed.doc) };
}

const LIST_COLUMNS = `p.id, p.api_name, p.version, p.major_version, p.title, p.consumer_type, p.domain, p.design_id, p.source, p.audience, p.status,
  p.request_notes, p.review_comments, p.reviewed_at, p.published_at, p.created_at, p.requested_by,
  ru.name AS requested_by_name, vu.name AS reviewed_by_name`;

async function insertRequest(input: {
  specText: string;
  designId: string | null;
  source: 'DESIGN' | 'UPLOAD';
  audience: Audience;
  notes?: string;
  user: AuthUser;
}) {
  const { doc, report, summary } = await governed(input.specText);
  try {
    const row = await queryOne(
      `INSERT INTO api_publications(api_name, version, major_version, title, description, domain, consumer_type, data_classification, design_id,
         source, audience, spec_yaml, spec_json, resources, lint_report, request_notes, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id, api_name, version, audience, status`,
      [summary.name, summary.version, majorOf(summary.version), summary.title, summary.description ?? null, summary.domain ?? null, summary.consumerType,
       summary.dataClassification ?? null, input.designId, input.source, input.audience, input.specText, doc, JSON.stringify(summary.resources ?? []), report,
       input.notes ?? null, input.user.id],
    );
    await audit(input.user.id, 'PUBLICATION_REQUESTED', 'publication', row!.id, { api: summary.name, version: summary.version, audience: input.audience, source: input.source });
    await notifyRole('PUBLISHER', `Publishing request: ${summary.title} v${summary.version}`, `${input.user.name} asks to publish it for ${input.audience.toLowerCase()} developers.`, `/publishing?request=${row!.id}`);
    return row;
  } catch (e: any) {
    if (e.code === '23505') throw Conflict(`A publishing request for ${summary.name} ${majorOf(summary.version)} is already waiting for approval`);
    throw e;
  }
}

export const publicationsService = {
  /** Approved designs that can be published, with their development and publishing state. */
  candidates: () =>
    query(
      `SELECT d.id, d.name, d.version, d.title, d.consumer_type, d.domain, d.approved_at, u.name AS owner_name,
              EXISTS (SELECT 1 FROM api_deployments x WHERE x.design_id = d.id) AS development_completed,
              (SELECT r.status FROM dev_requests r WHERE r.design_id = d.id ORDER BY r.updated_at DESC LIMIT 1) AS development_status,
              live.id AS live_id, live.version AS live_version, live.audience AS live_audience, live.published_at,
              pend.id AS pending_id, pend.audience AS pending_audience
         FROM api_designs d
         JOIN users u ON u.id = d.owner_id
         LEFT JOIN api_publications live ON live.api_name = d.name AND live.major_version = 'v' || split_part(d.version, '.', 1) AND live.status = 'APPROVED'
         LEFT JOIN api_publications pend ON pend.api_name = d.name AND pend.major_version = 'v' || split_part(d.version, '.', 1) AND pend.status = 'PENDING'
        WHERE d.status = 'APPROVED'
        ORDER BY development_completed DESC, d.title, d.version DESC`,
    ),

  list: (status?: string) =>
    query(
      `SELECT ${LIST_COLUMNS} FROM api_publications p JOIN users ru ON ru.id = p.requested_by LEFT JOIN users vu ON vu.id = p.reviewed_by
        WHERE ($1::text IS NULL OR p.status = $1) ORDER BY (p.status = 'PENDING') DESC, p.created_at DESC`,
      [status ?? null],
    ),

  async get(id: string) {
    const p = await queryOne(
      `SELECT p.*, ru.name AS requested_by_name, vu.name AS reviewed_by_name FROM api_publications p
         JOIN users ru ON ru.id = p.requested_by LEFT JOIN users vu ON vu.id = p.reviewed_by WHERE p.id = $1`,
      [id],
    );
    if (!p) throw NotFound('Publishing request');
    return p;
  },

  /** Publish an approved design's spec (re-checked against the current guidelines). */
  async requestFromDesign(designId: string, audience: Audience, notes: string | undefined, user: AuthUser) {
    const d = await designsRepo.get(designId);
    if (!d) throw NotFound('API design');
    if (d.status !== 'APPROVED') throw InvalidState('Only approved API designs can be published');
    return insertRequest({ specText: d.spec_yaml, designId: d.id, source: 'DESIGN', audience, notes, user });
  },

  /** Publish an uploaded YAML: API-first (no design yet) or a modified spec of an API that is already published. */
  async requestFromUpload(specText: string, audience: Audience, notes: string | undefined, user: AuthUser) {
    const { summary } = await governed(specText);
    // link to the approved design of the same API and major version, when there is one (shows its deployments)
    const design = await queryOne<{ id: string }>(
      `SELECT id FROM api_designs WHERE name = $1 AND 'v' || split_part(version, '.', 1) = $2 AND status = 'APPROVED' ORDER BY approved_at DESC LIMIT 1`,
      [summary.name, majorOf(summary.version)],
    );
    return insertRequest({ specText, designId: design?.id ?? null, source: 'UPLOAD', audience, notes, user });
  },

  /** PUBLISHER decision. Approving replaces the currently published spec of the same API major version. */
  async review(id: string, decision: 'APPROVED' | 'REJECTED', comments: string | undefined, user: AuthUser) {
    const p = await this.get(id);
    if (p.status !== 'PENDING') throw InvalidState(`This request is already ${p.status.toLowerCase()}`);
    if (p.requested_by === user.id) throw Forbidden('Segregation of duties: you cannot approve your own publishing request');
    if (decision === 'REJECTED' && !comments) throw BadRequest('A comment is required when rejecting');
    await withTx(async (tx) => {
      if (decision === 'APPROVED')
        await tx.query(
          `UPDATE api_publications SET status = 'SUPERSEDED', updated_at = now() WHERE api_name = $1 AND major_version = $2 AND status = 'APPROVED'`,
          [p.api_name, p.major_version],
        );
      await tx.query(
        `UPDATE api_publications SET status = $2, reviewed_by = $3, review_comments = $4, reviewed_at = now(), updated_at = now(),
           published_at = CASE WHEN $2 = 'APPROVED' THEN now() ELSE NULL END
         WHERE id = $1`,
        [id, decision, user.id, comments ?? null],
      );
    });
    if (decision === 'APPROVED' && p.design_id) await designsRepo.addPublishedTargets(p.design_id, ['DEV_PORTAL'], p.requested_by);
    await audit(user.id, `PUBLICATION_${decision}`, 'publication', id, { comments });
    await notify(
      p.requested_by,
      `Publishing ${decision === 'APPROVED' ? 'approved' : 'rejected'}: ${p.title} v${p.version}`,
      comments ?? (decision === 'APPROVED' ? 'The API is now on the developer portal.' : ''),
      `/publishing?request=${id}`,
    );
    if (decision === 'APPROVED') await notifyRole('DEVELOPER', `New API on the developer portal: ${p.title} v${p.version}`, `Audience: ${p.audience.toLowerCase()}`, `/catalog/${id}`);
    return this.get(id);
  },

  /** Live publication / pending request for a design (shown on the design page). */
  forDesign: (designId: string) =>
    query(
      `SELECT p.id, p.version, p.audience, p.status, p.published_at FROM api_publications p JOIN api_designs d ON d.id = $1
        WHERE p.api_name = d.name AND p.major_version = 'v' || split_part(d.version, '.', 1) AND p.status IN ('APPROVED', 'PENDING')`,
      [designId],
    ),
};
