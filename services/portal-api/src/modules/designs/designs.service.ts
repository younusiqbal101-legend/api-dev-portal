import { AppError, BadRequest, Conflict, Forbidden, GovernanceViolation, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser, DesignStatus } from '../../types/domain';
import YAML from 'yaml';
import { parseSpec } from '../governance/ruleEngine';
import { bundleStandards } from '../governance/standards';
import { checklistProblems, CHECKLIST_VERSION } from '../designgov/designgov.standard';
import { lintWithActiveRuleset } from '../governance/governance.service';
import { summarizeSpec } from './specParser';
import { designsRepo } from './designs.repository';
import { confluenceService, renderDesignPages, renderDeveloperPages, type Area, type DesignInput } from '../confluence/confluence.service';
import type { DeveloperMeta } from '../confluence/confluence.context';
import { config } from '../../config';
import { devRequestsRepo } from '../devrequests/devRequests.repository';
import { notify, notifyRole } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { logger } from '../../common/logger';
import { query } from '../../db/pool';
import { DevRequestConfig } from '../devrequests/devRequest.schema';
import { publicationsService } from '../publications/publications.service';
import type { Audience } from '../publications/publication.rules';
import { normalizeClassification, securityReviewRequired } from '../onboarding/approval.rules';
import { queryOne } from '../../db/pool';
import { canManageLifecycle, canRetire, earliestSunset, isValidDate, noticeMonths } from './lifecycle.rules';
import { lifecycleService } from '../lifecycle/lifecycle.service';

/** Where an approved API can be published. */
export const PUBLISH_TARGETS = ['DEV_PORTAL', 'CONFLUENCE'] as const;
export type PublishTarget = (typeof PUBLISH_TARGETS)[number];

/** Parse + lint. Throws 422 (blocks upload) if any error-severity violation exists. */
async function governSpec(specText: string) {
  let parsed;
  try {
    parsed = parseSpec(specText);
  } catch (e: any) {
    throw GovernanceViolation(e.report);
  }
  const report = await lintWithActiveRuleset(parsed.doc);
  if (!report.valid) throw GovernanceViolation(report);
  // F1: library $refs (api-standards/v1/...) are bundled into the stored spec so every consumer of it is self-contained.
  const b = bundleStandards(parsed.doc);
  const text = b.bundled.length
    ? `# Bundled by the API developer portal: ${b.bundled.length} component(s) copied from the shared standards library (x-standard).\n` +
      `# Edit the design with $ref: 'api-standards/<version>/<file>.yaml#/components/...' or keep the copies unchanged.\n` +
      YAML.stringify(b.doc, { lineWidth: 0 })
    : specText;
  return { doc: b.doc, text, report, summary: summarizeSpec(b.doc) };
}

const EDITABLE: DesignStatus[] = ['DRAFT', 'CHANGES_REQUESTED'];

/** Notice period and earliest sunset date for deprecating this API (RG01). */
async function lifecycleInfo(d: { id: string; consumer_type: string; replacement_design_id?: string | null }) {
  const audiences = (await publicationsService.forDesign(d.id)).filter((p: any) => p.status === 'APPROVED').map((p: any) => p.audience);
  const months = noticeMonths(d.consumer_type, audiences);
  const replacement = d.replacement_design_id ? await designsRepo.get(d.replacement_design_id) : null;
  return {
    activeConsumers: (await designsRepo.consumers(d.id)).length,
    noticeMonths: months,
    earliestSunset: earliestSunset(new Date(), months),
    replacement: replacement ? { id: replacement.id, title: replacement.title, version: replacement.version } : null,
  };
}

/** Notifies every user who owns an active consumer app on this API; returns how many were notified. */
async function notifyConsumers(designId: string, title: string, body: string, link: string) {
  const owners = [...new Set((await designsRepo.consumers(designId)).map((c) => c.owner_user_id).filter((u): u is string => !!u))];
  for (const u of owners) await notify(u, title, body, link);
  return owners.length;
}

async function lifecycleDesign(id: string, user: AuthUser, status: string) {
  const d = await designsRepo.get(id);
  if (!d) throw NotFound('API design');
  if (!canManageLifecycle(user, d.product_owner_id)) throw Forbidden("Only the API's product owner or a design reviewer can deprecate or retire it");
  if (d.status !== status) throw InvalidState(`Only ${status.toLowerCase()} APIs can do this (status is ${d.status})`);
  return d;
}

/** Security review state of a design (RG03 / RG07): required for confidential, restricted and partner / external APIs. */
async function securityReviewState(d: { id: string; consumer_type: string; data_classification: string | null; status: string; submitted_at: string | null }) {
  const required = securityReviewRequired(d.consumer_type, d.data_classification);
  const current = d.status === 'DRAFT' ? null : await designsRepo.currentSecurityReview(d.id, d.submitted_at);
  const status = !required ? 'NOT_REQUIRED' : !current ? 'PENDING' : current.decision === 'SECURITY_OK' ? 'CLEARED' : 'CONCERNS';
  return { required, status, dpoRequired: normalizeClassification(d.data_classification) === 'RESTRICTED', review: current };
}

import { dataReviewState, reviewRequiredFor } from '../data/data.service';

export const designInput = (d: { id: string; title: string; version: string; spec_json: any }): DesignInput => ({ id: d.id, title: d.title, version: d.version, spec_json: d.spec_json, designUrl: `${config.portalBaseUrl}/designs/${d.id}` });

/** Development details of the deployed API for its developer pages. */
async function developerInput(d: { id: string; title: string; version: string; spec_json: any; confluence: any }) {
  const req = await designsRepo.deployedRequest(d.id);
  if (!req) throw InvalidState('The developer pages can be published once the API is deployed to development');
  const parsed = DevRequestConfig.safeParse(req.config);
  if (!parsed.success) throw InvalidState('The development request of this API was made with an older version of the portal. Open it, complete it and deploy it again.');
  const input = designInput(d);
  const meta: DeveloperMeta = {
    environment: req.environment, revision: req.revision, branch: `portal/${parsed.data.proxyName}`, designUrl: input.designUrl,
    requestUrl: `${config.portalBaseUrl}/dev-requests/${req.id}`, designPagesUrl: designPagesUrl(d.confluence),
  };
  return { input, cfg: parsed.data, meta, req };
}
/** Link to the designer pages; pages of the former single tree are not design pages. */
export const designPagesUrl = (confluence: any): string | null => (confluence?.layout === 2 ? confluence.url : null);
const conflictCount = (t: { pages: { conflicts: unknown[] }[] }) => t.pages.reduce((n, p) => n + p.conflicts.length, 0);

/**
 * Turn a raw Confluence/axios failure into a clear, actionable message for the person publishing. AppErrors raised on
 * purpose (e.g. a page that belongs to another API) pass through unchanged. The common operational failures — an expired
 * or wrong API token, a missing/incorrect space, Confluence being unreachable — get their own message naming what to fix,
 * instead of a bare "Request failed with status code 404".
 */
async function confluenceErrors<T>(designId: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e: any) {
    if (e instanceof AppError) throw e;
    const status: number | undefined = e?.response?.status;
    const body = e?.response?.data;
    const detail: string =
      (typeof body === 'string' ? body : body?.message || body?.errors?.[0]?.title || body?.errors?.[0]?.detail || '') || '';
    const baseUrl = config.confluence.baseUrl;
    logger.error({ err: e?.message, status, detail, code: e?.code, designId }, 'confluence publish failed');

    // Confluence unreachable (wrong base URL, server down, DNS/timeout)
    if (!status && (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET'].includes(e?.code) || /timeout/i.test(e?.message ?? ''))) {
      throw BadRequest(`Could not reach Confluence at ${baseUrl}. Check that the server is online and CONFLUENCE_BASE_URL is correct, then publish again.`);
    }
    // Token / access problems. On Confluence Cloud an expired or wrong token comes back as 401, a 403
    // ("caller cannot access Confluence"), or a 404 on the v2 API — all mean the same thing in practice.
    if (status === 401 || status === 403 || status === 404 || /cannot access Confluence/i.test(detail)) {
      throw BadRequest(
        `Confluence rejected the request (HTTP ${status ?? '?'}). This is almost always an expired or invalid Confluence API token, ` +
          `or the token's account cannot access Confluence or the space "${config.confluence.spaceKey}". ` +
          `Create a new API token for the Confluence account and set CONFLUENCE_API_TOKEN in the portal's .env (and confirm CONFLUENCE_SPACE_KEY), then publish again.`,
      );
    }
    // A page the portal tried to touch changed under it, or any other Confluence-side rejection
    throw BadRequest(`Confluence publish failed (HTTP ${status ?? '?'})${detail ? `: ${detail}` : `: ${e.message}`}. Check the portal's Confluence settings and try again.`);
  }
}

async function writeDesignPages(d: { id: string; title: string; version: string; spec_json: any }, user: AuthUser) {
  const pages = await confluenceErrors(d.id, () => confluenceService.publishDesign(designInput(d)));
  await designsRepo.setConfluence(d.id, 'DESIGN', pages);
  // the developers build from these pages: tell them when something changed
  if (pages.pages.some((p) => p.result !== 'unchanged')) {
    const requests: any[] = await devRequestsRepo.listByDesign(d.id);
    for (const r of requests.filter((x, i) => x.assignee_id && x.assignee_id !== user.id && requests.findIndex((y) => y.assignee_id === x.assignee_id) === i))
      await notify(r.assignee_id, `Design pages updated: ${d.title} v${d.version}`, 'The design pages of this API in Confluence were published or updated.', `/dev-requests/${r.id}`);
  }
  return pages;
}

export const designsService = {
  list: designsRepo.list,

  async get(id: string) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    return {
      ...d,
      reviews: await designsRepo.reviews(id),
      devRequests: await devRequestsRepo.listByDesign(id),
      publications: await publicationsService.forDesign(id),
      security_review: await securityReviewState(d),
      data_review: await dataReviewState(d),
      lifecycle: await lifecycleInfo(d),
    };
  },

  async create(specText: string, user: AuthUser) {
    const { doc, text, report, summary } = await governSpec(specText);
    if (await designsRepo.findByNameVersion(summary.name, summary.version))
      throw Conflict(`API ${summary.name} version ${summary.version} already exists – bump info.version or edit the existing design`);
    // F10: a breaking change against the latest approved version below this one needs a new major version (VER-001)
    const compat = await lifecycleService.compatFor(summary.name, summary.version, doc);
    await lifecycleService.enforceCompat(compat, user, summary);
    const row = await designsRepo.insert({
      name: summary.name,
      version: summary.version,
      title: summary.title,
      description: summary.description ?? null,
      domain: summary.domain ?? null,
      consumer_type: summary.consumerType,
      data_classification: summary.dataClassification ?? null,
      spec_yaml: text,
      spec_json: doc,
      resources: summary.resources,
      lint_report: report,
      ruleset_id: report.rulesetId ?? null,
      owner_id: user.id,
    });
    await lifecycleService.storeCompat(row!.id, compat);
    await lifecycleService.linkPlan(summary.name, row!.id, summary.title, summary.version);
    await audit(user.id, 'DESIGN_CREATED', 'design', row!.id, { name: summary.name, version: summary.version });
    return { ...row!, compat };
  },

  async updateSpec(id: string, specText: string, user: AuthUser) {
    const existing = await designsRepo.get(id);
    if (!existing) throw NotFound('API design');
    if (existing.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the design owner can edit');
    if (!EDITABLE.includes(existing.status)) throw InvalidState(`Design in status ${existing.status} cannot be edited`);
    const { doc, text, report, summary } = await governSpec(specText);
    if (summary.name !== existing.name || summary.version !== existing.version)
      throw BadRequest('apiName and info.version cannot change on an existing design; create a new design for a new version');
    const compat = await lifecycleService.compatFor(existing.name, existing.version, doc, id);
    await lifecycleService.enforceCompat(compat, user, existing);
    const row = await designsRepo.updateSpec(id, {
      title: summary.title,
      description: summary.description ?? null,
      domain: summary.domain ?? null,
      consumer_type: summary.consumerType,
      data_classification: summary.dataClassification ?? null,
      spec_yaml: text,
      spec_json: doc,
      resources: summary.resources,
      lint_report: report,
      ruleset_id: report.rulesetId ?? null,
    });
    await lifecycleService.storeCompat(id, compat);
    await audit(user.id, 'DESIGN_UPDATED', 'design', id);
    return { ...row!, compat };
  },

  /**
   * Submit for design-governance review. No Confluence pages are created here any more: the reviewer uses the
   * Confluence preview, and pages are created only when the approved API is published to Confluence.
   */
  async submit(id: string, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the design owner can submit');
    if (!EDITABLE.includes(d.status)) throw InvalidState(`Design in status ${d.status} cannot be submitted`);
    if (!d.product_owner_id) throw BadRequest('Choose the product owner of this API before you submit it for review');
    // Re-lint: the active ruleset may have changed since the upload.
    const report = await lintWithActiveRuleset(d.spec_json);
    if (!report.valid) throw GovernanceViolation(report);
    // F10: the baseline may have changed since the upload (another version approved in between)
    const compat = await lifecycleService.compatFor(d.name, d.version, d.spec_json, id);
    await lifecycleService.enforceCompat(compat, user, d);
    await lifecycleService.storeCompat(id, compat);
    // F1: keep the report the reviewer sees current (waivers decided since the upload, ruleset version)
    await query('UPDATE api_designs SET lint_report=$2, ruleset_id=$3 WHERE id=$1', [id, JSON.stringify(report), report.rulesetId ?? null]);
    const row = await designsRepo.setStatus(id, 'SUBMITTED');
    // F3: snapshot whether the DATA review is needed (class policy + restricted fields at submission)
    const dataRequired = await reviewRequiredFor(d.spec_json);
    await query('UPDATE api_designs SET data_review_required=$2 WHERE id=$1', [id, dataRequired]);
    await audit(user.id, 'DESIGN_SUBMITTED', 'design', id, { dataReviewRequired: dataRequired });
    await notifyRole('APPROVER', `Design review: ${d.title} v${d.version}`, `${user.name} submitted an API design for review.`, `/designs/${id}`);
    if (securityReviewRequired(d.consumer_type, d.data_classification))
      await notifyRole(
        'SECURITY',
        `Security review: ${d.title} v${d.version}`,
        `${d.data_classification ?? 'INTERNAL'} data, ${d.consumer_type} consumers – the design reviewer needs your security review before approving.`,
        `/designs/${id}`,
      );
    if (dataRequired)
      await notifyRole(
        'DATA',
        `Data review: ${d.title} v${d.version}`,
        `${d.data_classification ?? 'INTERNAL'} data – the design reviewer needs your data review (classification, catalogue terms, masking) before approving.`,
        `/designs/${id}`,
      );
    await notify(d.product_owner_id, `Design submitted: ${d.title} v${d.version}`, 'An API you own was submitted for design review.', `/designs/${id}`);
    return row;
  },

  async review(id: string, decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED', comments: string | undefined, user: AuthUser, checklist?: string[]) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.status !== 'SUBMITTED') throw InvalidState('Only submitted designs can be reviewed');
    if (d.owner_id === user.id) throw Forbidden('Segregation of duties: you cannot review your own design');
    if (decision !== 'APPROVED' && !comments) throw BadRequest('Comments are mandatory when requesting changes or rejecting');
    const missing = checklistProblems(decision, checklist);
    if (missing.length) throw BadRequest(missing[0]);
    if (decision === 'APPROVED') {
      const sec = await securityReviewState(d);
      if (sec.status === 'PENDING') throw InvalidState('Security must review this API (confidential / restricted data or partner consumers) before it can be approved');
      if (sec.status === 'CONCERNS') throw InvalidState('Security raised concerns about this API – request changes, or ask Security to review it again');
      const data = await dataReviewState(d);
      if (data.status === 'PENDING') throw InvalidState('Data governance (DATA) must review this API (confidential / restricted data) before it can be approved');
      if (data.status === 'CONCERNS') throw InvalidState('Data governance raised concerns about this API – request changes, or ask DATA to review it again');
    }
    const list = checklist?.length ? { version: CHECKLIST_VERSION, items: [...new Set(checklist)] } : undefined;
    await designsRepo.addReview(id, user.id, decision, comments, undefined, list);
    const row = await designsRepo.setStatus(id, decision, user.id);
    await audit(user.id, `DESIGN_${decision}`, 'design', id, { comments, checklist: list?.items.length });
    await notify(d.owner_id, `Design ${decision.replace('_', ' ').toLowerCase()}: ${d.title}`, comments ?? 'Your API design was approved.', `/designs/${id}`);
    return row;
  },

  /** Security's review of a submitted design (RG07). It does not decide G1; the design reviewer does. */
  async securityReview(id: string, decision: 'SECURITY_OK' | 'SECURITY_CONCERNS', comments: string | undefined, dpoReference: string | undefined, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.status !== 'SUBMITTED') throw InvalidState('Only submitted designs can get a security review');
    if (d.owner_id === user.id) throw Forbidden('Segregation of duties: you cannot review your own design');
    if (decision === 'SECURITY_CONCERNS' && !comments) throw BadRequest('Describe the security concerns');
    const ref = dpoReference?.trim();
    if (decision === 'SECURITY_OK' && normalizeClassification(d.data_classification) === 'RESTRICTED' && !ref)
      throw BadRequest('Restricted data: enter the reference of the DPO agreement before clearing this API');
    await designsRepo.addReview(id, user.id, decision, comments, ref);
    await audit(user.id, `DESIGN_${decision}`, 'design', id, { comments, dpoReference: ref });
    const text = decision === 'SECURITY_OK' ? 'Security cleared this API for design approval.' : `Security concerns: ${comments}`;
    await notifyRole('APPROVER', `Security review done: ${d.title} v${d.version}`, text, `/designs/${id}`);
    await notify(d.owner_id, `Security review: ${d.title} v${d.version}`, text, `/designs/${id}`);
    return this.get(id);
  },

  /** F3: the data governance review of a submitted design (classification, catalogue terms, masking). It does not decide G1. */
  async dataReview(id: string, decision: 'DATA_OK' | 'DATA_CONCERNS', comments: string | undefined, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.status !== 'SUBMITTED') throw InvalidState('Only submitted designs can get a data review');
    if (d.owner_id === user.id) throw Forbidden('Segregation of duties: you cannot review your own design');
    if (decision === 'DATA_CONCERNS' && !comments) throw BadRequest('Describe the data concerns');
    await designsRepo.addReview(id, user.id, decision, comments);
    await audit(user.id, `DESIGN_${decision}`, 'design', id, { comments });
    const text = decision === 'DATA_OK' ? 'Data governance cleared this API for design approval.' : `Data governance concerns: ${comments}`;
    await notifyRole('APPROVER', `Data review done: ${d.title} v${d.version}`, text, `/designs/${id}`);
    await notify(d.owner_id, `Data review: ${d.title} v${d.version}`, text, `/designs/${id}`);
    return this.get(id);
  },

  /** The designer (or the design reviewer) sets the product owner who is accountable for the API (RG01). */
  async setProductOwner(id: string, productOwnerId: string, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    const reviewer = hasRole(user, 'APPROVER');
    if (!reviewer && d.owner_id !== user.id) throw Forbidden('Only the designer who owns this API or a design reviewer can set its product owner');
    if (!reviewer && ![...EDITABLE, 'SUBMITTED'].includes(d.status)) throw InvalidState('Ask a design reviewer to change the product owner of an approved API');
    const po = await queryOne('SELECT id, name FROM users WHERE id=$1 AND active AND $2 = ANY(roles)', [productOwnerId, 'PRODUCT_OWNER']);
    if (!po) throw BadRequest('Choose an active user with the PRODUCT_OWNER role');
    await designsRepo.setProductOwner(id, productOwnerId);
    await audit(user.id, 'DESIGN_PRODUCT_OWNER_SET', 'design', id, { productOwnerId });
    if (productOwnerId !== d.product_owner_id)
      await notify(productOwnerId, `You are the product owner of ${d.title} v${d.version}`, `${user.name} named you the product owner of this API.`, `/designs/${id}`);
    return this.get(id);
  },

  /**
   * Deprecate an approved API (RG01): sunset date with the minimum notice (6 months partner / public, 3 months internal),
   * the replacement and the reason. Every consumer with an app on the API is notified.
   */
  async deprecate(id: string, v: { sunsetDate: string; replacementDesignId?: string; reason: string }, user: AuthUser) {
    const d = await lifecycleDesign(id, user, 'APPROVED');
    if (!isValidDate(v.sunsetDate)) throw BadRequest('Sunset date must be a date (YYYY-MM-DD)');
    const info = await lifecycleInfo(d);
    if (v.sunsetDate < info.earliestSunset)
      throw BadRequest(`Consumers must get at least ${info.noticeMonths} months' notice: choose ${info.earliestSunset} or later`);
    let replacement = null;
    if (v.replacementDesignId) {
      replacement = await designsRepo.get(v.replacementDesignId);
      if (!replacement || replacement.id === id || replacement.status !== 'APPROVED') throw BadRequest('The replacement must be another approved API');
    }
    await designsRepo.deprecate(id, v, user.id);
    await audit(user.id, 'DESIGN_DEPRECATED', 'design', id, { sunsetDate: v.sunsetDate, replacementDesignId: v.replacementDesignId, reason: v.reason });
    const move = replacement ? ` Move to ${replacement.title} v${replacement.version}.` : '';
    const notified = await notifyConsumers(id, `Deprecated: ${d.title} v${d.version}`, `This API will be switched off on ${v.sunsetDate}.${move} Reason: ${v.reason}`, `/catalog/${id}`);
    for (const u of new Set([d.owner_id, d.product_owner_id].filter((x): x is string => !!x && x !== user.id)))
      await notify(u, `Deprecated: ${d.title} v${d.version}`, `${user.name} deprecated this API; sunset ${v.sunsetDate}. ${notified} consumer(s) notified.`, `/designs/${id}`);
    return { ...(await this.get(id)), notifiedConsumers: notified };
  },

  /** Remind the consumers still using a deprecated API (RG01: at 50% and 90% of the notice period). */
  async remindConsumers(id: string, user: AuthUser) {
    const d = await lifecycleDesign(id, user, 'DEPRECATED');
    const move = d.replacement_design_id ? (await lifecycleInfo(d)).replacement : null;
    const notified = await notifyConsumers(
      id,
      `Reminder: ${d.title} v${d.version} is switched off on ${d.sunset_date}`,
      `Please migrate before the sunset date${move ? ` to ${move.title} v${move.version}` : ''}.`,
      `/catalog/${id}`,
    );
    await audit(user.id, 'DESIGN_DEPRECATION_REMINDER', 'design', id, { notified });
    return { notifiedConsumers: notified };
  },

  /**
   * Retire a deprecated API (RG01): from the sunset date, or earlier when no consumer is left. It disappears from the
   * API Catalog and from consumer onboarding. Undeploying it from Apigee stays a release step (RG09).
   */
  async retire(id: string, user: AuthUser) {
    const d = await lifecycleDesign(id, user, 'DEPRECATED');
    const consumers = await designsRepo.consumers(id);
    const check = canRetire(d.sunset_date, consumers.length, new Date());
    if (!check.ok) throw InvalidState(check.reason!);
    await designsRepo.retire(id, user.id);
    await audit(user.id, 'DESIGN_RETIRED', 'design', id, { remainingConsumers: consumers.length });
    // F10: the retirement runbook – OPS undeploys and revokes, DATA checks retention and closes data entries
    await lifecycleService.onRetired(id);
    await notifyConsumers(id, `Retired: ${d.title} v${d.version}`, 'This API has been retired and is no longer available.', '/my-apps');
    for (const u of new Set([d.owner_id, d.product_owner_id].filter((x): x is string => !!x && x !== user.id)))
      await notify(u, `Retired: ${d.title} v${d.version}`, `${user.name} retired this API.`, `/designs/${id}`);
    const deployments = await query('SELECT proxy_name, environment FROM api_deployments WHERE design_id=$1', [id]);
    return { ...(await this.get(id)), deployments };
  },

  /** Design governance assigns an approved design to a developer -> creates a development request. */
  async assign(id: string, input: { assigneeId: string; dueDate?: string; notes?: string }, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.status !== 'APPROVED') throw InvalidState('Only approved designs can be assigned for development');
    const req = await devRequestsRepo.insert({ design_id: id, assignee_id: input.assigneeId, assigned_by: user.id, due_date: input.dueDate, notes: input.notes });
    await audit(user.id, 'DEV_REQUEST_ASSIGNED', 'dev_request', req!.id, { designId: id, assigneeId: input.assigneeId });
    await notify(input.assigneeId, `New development request: ${d.title} v${d.version}`, input.notes ?? 'An approved API design has been assigned to you.', `/dev-requests/${req!.id}`);
    return req;
  },

  /**
   * Publish an approved API. CONFLUENCE creates (or refreshes) its Confluence pages straight away. DEV_PORTAL creates a
   * publishing request for the chosen audience: the API appears in the API Catalog only after a PUBLISHER approves it.
   */
  async publish(id: string, targets: PublishTarget[], user: AuthUser, audience?: Audience) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the designer who owns this API (or an admin) can publish it');
    if (d.status !== 'APPROVED') throw InvalidState('Only approved APIs can be published');
    const wanted = [...new Set(targets)];
    if (!wanted.length) throw BadRequest('Choose where to publish: developer portal, Confluence or both');
    if (wanted.includes('DEV_PORTAL') && !audience) throw BadRequest('Choose the audience for the developer portal: internal, public or both');

    // developer portal: request first, so a guideline violation or an open request stops before anything is created
    const publication = wanted.includes('DEV_PORTAL') ? await publicationsService.requestFromDesign(id, audience!, undefined, user) : null;

    if (wanted.includes('CONFLUENCE')) await writeDesignPages(d, user);
    // DEV_PORTAL is added to published_targets when the publisher approves the request
    const row = wanted.includes('CONFLUENCE') ? await designsRepo.addPublishedTargets(id, ['CONFLUENCE'], user.id) : d;
    await audit(user.id, 'DESIGN_PUBLISHED', 'design', id, { targets: wanted, audience });
    return { ...row, publicationRequest: publication };
  },

  /**
   * Creates or refreshes the Confluence pages of one area. DESIGN: the designer, once the design is approved (all reviews are
   * then done). DEVELOPER: the developer, once the API is deployed to development. What people changed on the pages stays.
   */
  async publishConfluence(id: string, area: Area, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (area === 'DESIGN') {
      if (d.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the designer who owns this API (or an admin) can publish its design pages');
      if (d.status !== 'APPROVED') throw InvalidState('The design pages can be published once the design is approved');
      const pages = await writeDesignPages(d, user);
      await designsRepo.addPublishedTargets(id, ['CONFLUENCE'], user.id);
      await audit(user.id, 'DESIGN_PUBLISHED', 'design', id, { targets: ['CONFLUENCE'] });
      return pages;
    }
    const { input, cfg, meta, req } = await developerInput(d);
    if (req.assignee_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the developer of this API (or an admin) can publish its developer pages');
    const pages = await confluenceErrors(id, () => confluenceService.publishDeveloper(input, cfg, meta));
    await designsRepo.setConfluence(id, 'DEVELOPER', pages);
    await audit(user.id, 'CONFLUENCE_DEVELOPER_PAGES', 'design', id, { pages: pages.pages.length, conflicts: conflictCount(pages) });
    return pages;
  },

  /** What the portal writes on the pages now. Developer pages exist only for a deployed API: an empty list before. */
  async confluencePreview(id: string, area: Area = 'DESIGN') {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (area === 'DESIGN') return confluenceService.preview(await renderDesignPages(designInput(d)));
    if (!(await designsRepo.deployedRequest(id))) return [];
    const { input, cfg, meta } = await developerInput(d);
    return confluenceService.preview(await renderDeveloperPages(input, cfg, meta));
  },
};
