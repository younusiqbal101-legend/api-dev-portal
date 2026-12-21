import fs from 'node:fs';
import path from 'node:path';
import { query, queryOne } from '../../db/pool';
import { BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser, LintViolation } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import type { WaiverMatch } from '../governance/ruleEngine';
import { RULES } from '../governance/rules';
import { libraryComponents, loadLibrary, standardsDir, usedStandards } from '../governance/standards';
import {
  addDays, basePathOf, CHECKLIST_VERSION, DG_STAFF, MAX_WAIVER_DAYS, REGISTRY_RULES, registryFindings, RegistryEntry, REVIEW_CHECKLIST, RULESET_OWNERS,
  WAIVER_REQUESTERS, waivableRules, waiverOwner, waiverProblems,
} from './designgov.standard';
import type { WaiverDecisionInput, WaiverRequestInput } from './designgov.schema';

const today = () => new Date().toISOString().slice(0, 10);
const dateText = (d: any) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10));

export interface WaiverRow {
  id: string;
  api_name: string;
  rule_id: string;
  path_prefix: string | null;
  justification: string;
  compensating_controls: string | null;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REVOKED' | 'EXPIRED';
  owner_role: 'ARCHITECT' | 'SECURITY' | 'DATA';
  valid_to: string;
  requested_by: string | null;
  requested_by_name?: string | null;
  decided_by: string | null;
  decided_by_name?: string | null;
  decision_comment: string | null;
  decided_at: string | null;
  revoked_at: string | null;
  created_at: string;
}
const W_SELECT = `SELECT w.*, w.valid_to::text AS valid_to, rq.name AS requested_by_name, dc.name AS decided_by_name
  FROM rule_waivers w LEFT JOIN users rq ON rq.id = w.requested_by LEFT JOIN users dc ON dc.id = w.decided_by`;

// ---------------------------------------------------------------- used by the lint (governance.service)
/** Approved, unexpired waivers of an API (all its versions). */
export async function activeWaivers(apiName: string): Promise<WaiverMatch[]> {
  const rows = await query<{ id: string; rule_id: string; path_prefix: string | null; valid_to: string }>(
    `SELECT id, rule_id, path_prefix, valid_to::text AS valid_to FROM rule_waivers WHERE api_name=$1 AND status='APPROVED' AND valid_to >= current_date`,
    [apiName],
  );
  return rows.map((r) => ({ id: r.id, ruleId: r.rule_id, pathPrefix: r.path_prefix, validTo: dateText(r.valid_to) }));
}

/** The latest version of every API that is not rejected or retired (the naming registry). */
export async function registryEntries(): Promise<(RegistryEntry & { id: string; domain: string | null; owner_name: string | null; consumer_type: string; versions: string[]; resources: string[] })[]> {
  const rows = await query<any>(
    `SELECT DISTINCT ON (d.name) d.id, d.name, d.title, d.version, d.status, d.domain, d.consumer_type, d.spec_json, u.name AS owner_name,
            (SELECT array_agg(x.version ORDER BY x.created_at) FROM api_designs x WHERE x.name = d.name AND x.status NOT IN ('REJECTED')) AS versions
     FROM api_designs d LEFT JOIN users u ON u.id = d.owner_id
     WHERE d.status NOT IN ('REJECTED','RETIRED')
     ORDER BY d.name, d.created_at DESC`,
  );
  return rows.map((r) => ({
    id: r.id, name: r.name, title: r.title, version: r.version, status: r.status, domain: r.domain, owner_name: r.owner_name, consumer_type: r.consumer_type,
    versions: r.versions ?? [], basePath: basePathOf(r.spec_json),
    resources: [...new Set(Object.keys(r.spec_json?.paths ?? {}).map((p) => p.split('/').filter(Boolean)[0]).filter(Boolean))] as string[],
  }));
}

export async function registryViolations(doc: any): Promise<LintViolation[]> {
  if (!doc?.info?.['x-api-metadata']?.apiName) return [];
  return registryFindings(doc, await registryEntries());
}

// ---------------------------------------------------------------- service
export const designGovService = {
  standard() {
    return {
      checklist: { version: CHECKLIST_VERSION, items: REVIEW_CHECKLIST },
      rules: [
        ...RULES.map((r) => ({ id: r.id, category: r.category, description: r.description, guideline: r.guideline, defaultSeverity: r.defaultSeverity, waiverOwner: waiverOwner(r.id) })),
        ...REGISTRY_RULES.map((r) => ({ ...r, waiverOwner: waiverOwner(r.id) })),
      ],
      waivable: waivableRules().map((r) => r.id),
      maxWaiverDays: MAX_WAIVER_DAYS,
      roles: { staff: DG_STAFF, rulesetOwners: RULESET_OWNERS, waiverRequesters: WAIVER_REQUESTERS },
      library: { dir: 'templates/api-standards', refExample: 'api-standards/v1/common.yaml#/components/schemas/Money' },
    };
  },

  // ---------------------------------------------------------------- waivers
  async listWaivers(filter: { status?: string; api?: string; mine?: AuthUser } = {}) {
    const where: string[] = [];
    const args: any[] = [];
    if (filter.status) {
      args.push(filter.status);
      where.push(`w.status = $${args.length}`);
    }
    if (filter.api) {
      args.push(filter.api);
      where.push(`w.api_name = $${args.length}`);
    }
    return query<WaiverRow>(`${W_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY w.created_at DESC LIMIT 500`, args);
  },

  async getWaiver(id: string) {
    const w = await queryOne<WaiverRow>(`${W_SELECT} WHERE w.id=$1`, [id]);
    if (!w) throw NotFound('Rule waiver');
    return w;
  },

  async requestWaiver(input: WaiverRequestInput, user: AuthUser) {
    const problems = waiverProblems(input, today());
    if (problems.length) throw BadRequest(`Waiver not valid: ${problems.join('; ')}`);
    const owner = waiverOwner(input.ruleId);
    const open = await queryOne(
      `SELECT 1 FROM rule_waivers WHERE api_name=$1 AND rule_id=$2 AND coalesce(path_prefix,'')=coalesce($3,'') AND status IN ('REQUESTED','APPROVED')`,
      [input.apiName, input.ruleId, input.pathPrefix ?? null],
    );
    if (open) throw Conflict(`There is already an open request or an approved waiver for ${input.ruleId} on ${input.apiName}${input.pathPrefix ? ` (${input.pathPrefix})` : ''}`);
    const w = await queryOne<{ id: string }>(
      `INSERT INTO rule_waivers(api_name, rule_id, path_prefix, justification, compensating_controls, owner_role, valid_to, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [input.apiName, input.ruleId, input.pathPrefix || null, input.justification, input.compensatingControls || null, owner, input.validTo, user.id],
    );
    await audit(user.id, 'RULE_WAIVER_REQUESTED', 'rule_waiver', w!.id, { apiName: input.apiName, ruleId: input.ruleId, pathPrefix: input.pathPrefix ?? null, validTo: input.validTo, owner });
    await notifyRole(owner, `Rule waiver requested: ${input.ruleId} on ${input.apiName}`, `${user.name}: ${input.justification}`, `/design-governance?tab=waivers&waiver=${w!.id}`);
    return this.getWaiver(w!.id);
  },

  async decideWaiver(id: string, input: WaiverDecisionInput, user: AuthUser) {
    const w = await this.getWaiver(id);
    if (w.status !== 'REQUESTED') throw InvalidState(`The waiver is ${w.status}`);
    if (!hasRole(user, w.owner_role)) throw Forbidden(`Waivers of ${w.rule_id} are decided by ${w.owner_role}`);
    if (w.requested_by === user.id) throw Forbidden('Segregation of duties: you cannot decide your own waiver request');
    let validTo = w.valid_to;
    if (input.decision === 'APPROVED') {
      if (input.validTo) {
        if (input.validTo > dateText(w.valid_to)) throw BadRequest('The end date can only be shortened, never extended');
        validTo = input.validTo;
      }
      if (dateText(validTo) <= today()) throw BadRequest('The end date has passed – reject it and ask for a new request');
    }
    const r = await queryOne(
      `UPDATE rule_waivers SET status=$2, decided_by=$3, decision_comment=$4, decided_at=now(), valid_to=$5 WHERE id=$1 AND status='REQUESTED' RETURNING id`,
      [id, input.decision, user.id, input.comment, validTo],
    );
    if (!r) throw Conflict('The waiver was decided by someone else. Reload.');
    await audit(user.id, `RULE_WAIVER_${input.decision}`, 'rule_waiver', id, { apiName: w.api_name, ruleId: w.rule_id, validTo: dateText(validTo), comment: input.comment });
    if (w.requested_by)
      await notify(w.requested_by, `Rule waiver ${input.decision.toLowerCase()}: ${w.rule_id} on ${w.api_name}`, input.comment, `/design-governance?tab=waivers&waiver=${id}`);
    return this.getWaiver(id);
  },

  async revokeWaiver(id: string, comment: string, user: AuthUser) {
    const w = await this.getWaiver(id);
    if (w.status !== 'APPROVED') throw InvalidState('Only approved waivers can be revoked');
    if (!hasRole(user, w.owner_role)) throw Forbidden(`Waivers of ${w.rule_id} are revoked by ${w.owner_role}`);
    await query(`UPDATE rule_waivers SET status='REVOKED', revoked_by=$2, revoked_at=now(), decision_comment=$3 WHERE id=$1`, [id, user.id, comment]);
    await audit(user.id, 'RULE_WAIVER_REVOKED', 'rule_waiver', id, { apiName: w.api_name, ruleId: w.rule_id, comment });
    if (w.requested_by) await notify(w.requested_by, `Rule waiver revoked: ${w.rule_id} on ${w.api_name}`, comment, `/design-governance?tab=waivers&waiver=${id}`);
    return this.getWaiver(id);
  },

  /** Scheduler: approved waivers past their end date become EXPIRED (the lint ignores them from the day after anyway). */
  async expireWaivers() {
    const rows = await query<{ id: string; api_name: string; rule_id: string; requested_by: string | null }>(
      `UPDATE rule_waivers SET status='EXPIRED' WHERE status='APPROVED' AND valid_to < current_date RETURNING id, api_name, rule_id, requested_by`,
    );
    for (const r of rows) {
      await audit(null, 'RULE_WAIVER_EXPIRED', 'rule_waiver', r.id, { apiName: r.api_name, ruleId: r.rule_id });
      if (r.requested_by) await notify(r.requested_by, `Rule waiver expired: ${r.rule_id} on ${r.api_name}`, 'Fix the finding in the next version of the API or request a new waiver.', `/design-governance?tab=waivers&waiver=${r.id}`);
    }
    return rows.length;
  },

  // ---------------------------------------------------------------- registry
  async registry(q?: string) {
    const all = await registryEntries();
    const needle = (q ?? '').trim().toLowerCase();
    const list = needle ? all.filter((r) => [r.name, r.title, r.domain ?? '', r.basePath, ...r.resources].some((x) => x.toLowerCase().includes(needle))) : all;
    const domains = [...new Set(list.map((r) => r.domain ?? '(none)'))].sort();
    return { apis: list.length, domains: domains.map((d) => ({ domain: d, apis: list.filter((r) => (r.domain ?? '(none)') === d) })) };
  },

  // ---------------------------------------------------------------- library
  async library() {
    const files = loadLibrary();
    const comps = libraryComponents(files);
    const designs = await query<{ id: string; name: string; status: string; spec_json: any }>(
      `SELECT DISTINCT ON (name) id, name, status, spec_json FROM api_designs WHERE status IN ('APPROVED','DEPRECATED','SUBMITTED') ORDER BY name, created_at DESC`,
    );
    const usage = new Map<string, string[]>();
    for (const d of designs) for (const ref of usedStandards(d.spec_json)) usage.set(ref, [...(usage.get(ref) ?? []), d.name]);
    return {
      files: files.map((f) => ({ version: f.version, file: f.file, release: f.release, path: `api-standards/${f.version}/${f.file}.yaml`, components: comps.filter((c) => c.version === f.version && c.file === f.file).length })),
      components: comps.map((c) => ({ ...c, usedBy: usage.get(c.ref) ?? [] })),
      apis: designs.length,
      apisUsingLibrary: designs.filter((d) => usedStandards(d.spec_json).length > 0).length,
    };
  },

  libraryFile(version: string, file: string) {
    if (!/^v\d+$/.test(version) || !/^[a-z0-9-]+$/.test(file)) throw NotFound('Library file');
    const p = path.join(standardsDir(), version, `${file}.yaml`);
    if (!fs.existsSync(p)) throw NotFound('Library file');
    return fs.readFileSync(p, 'utf8');
  },

  // ---------------------------------------------------------------- KPIs
  async kpis(days = 90) {
    const d = Math.min(Math.max(Math.trunc(days) || 90, 7), 730);
    const first = await queryOne<{ decided: string; first_time_right: string }>(
      `WITH firsts AS (
         SELECT DISTINCT ON (design_id) design_id, decision, created_at FROM design_reviews
         WHERE decision IN ('APPROVED','CHANGES_REQUESTED','REJECTED') ORDER BY design_id, created_at)
       SELECT count(*) AS decided, count(*) FILTER (WHERE decision='APPROVED') AS first_time_right FROM firsts WHERE created_at >= now() - make_interval(days => $1)`,
      [d],
    );
    const lead = await queryOne<{ median_hours: number | null; reviews: string }>(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.created_at - s.created_at) / 3600) AS median_hours, count(*) AS reviews
       FROM design_reviews r
       JOIN LATERAL (SELECT a.created_at FROM audit_log a WHERE a.action='DESIGN_SUBMITTED' AND a.entity_id = r.design_id::text AND a.created_at <= r.created_at
                     ORDER BY a.created_at DESC LIMIT 1) s ON true
       WHERE r.decision IN ('APPROVED','CHANGES_REQUESTED','REJECTED') AND r.created_at >= now() - make_interval(days => $1)`,
      [d],
    );
    const specs = await query<{ name: string; status: string; lint_report: any; spec_json: any }>(
      `SELECT DISTINCT ON (name) name, status, lint_report, spec_json FROM api_designs WHERE status IN ('SUBMITTED','APPROVED','DEPRECATED') ORDER BY name, created_at DESC`,
    );
    const rules = new Map<string, number>();
    let findings = 0;
    for (const s of specs)
      for (const v of (s.lint_report?.violations ?? []) as LintViolation[]) {
        if (v.waived) continue;
        findings++;
        rules.set(v.ruleId, (rules.get(v.ruleId) ?? 0) + 1);
      }
    const waivers = await queryOne<{ requested: string; active: string; ending: string; past: string }>(
      `SELECT count(*) FILTER (WHERE status='REQUESTED') AS requested,
              count(*) FILTER (WHERE status='APPROVED' AND valid_to >= current_date) AS active,
              count(*) FILTER (WHERE status='APPROVED' AND valid_to >= current_date AND valid_to <= current_date + 14) AS ending,
              count(*) FILTER (WHERE status='APPROVED' AND valid_to < current_date) AS past
       FROM rule_waivers`,
    );
    const decided = Number(first?.decided ?? 0);
    const withLib = specs.filter((s) => usedStandards(s.spec_json).length > 0).length;
    const ruleIndex = new Map([...RULES.map((r) => [r.id, r.description] as const), ...REGISTRY_RULES.map((r) => [r.id, r.description] as const)]);
    return {
      days: d,
      firstTimeRightPct: decided ? Math.round((Number(first!.first_time_right) / decided) * 1000) / 10 : null,
      designsDecided: decided,
      reviewLeadTimeHours: lead?.median_hours === null || lead?.median_hours === undefined ? null : Math.round(Number(lead.median_hours) * 10) / 10,
      reviews: Number(lead?.reviews ?? 0),
      specs: specs.length,
      violationsPerSpec: specs.length ? Math.round((findings / specs.length) * 10) / 10 : 0,
      libraryUsePct: specs.length ? Math.round((withLib / specs.length) * 1000) / 10 : null,
      waivers: { requested: Number(waivers?.requested ?? 0), active: Number(waivers?.active ?? 0), endingIn14Days: Number(waivers?.ending ?? 0), pastExpiry: Number(waivers?.past ?? 0) },
      topRules: [...rules.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([ruleId, count]) => ({ ruleId, count, description: ruleIndex.get(ruleId) ?? '' })),
    };
  },

  /** How long a waiver may run at most from today (for the request form). */
  maxValidTo: () => addDays(today(), MAX_WAIVER_DAYS),
};
