import { BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { query, queryOne } from '../../db/pool';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { PLATFORM_ARTIFACTS } from '../platform/platform.artifacts';
import type { PatternRequestInput } from './patterns.schema';
import {
  BUILT_PATTERNS, PATTERN_OWNERS, PATTERN_REQUESTERS, PATTERN_STAFF, PATTERNS, patternByName, patternHints, patternsUsed, usesF6Pattern,
} from './patterns.standard';

export interface PatternRequestRow {
  id: string;
  name: string;
  title: string;
  problem: string;
  attach_point: string;
  inputs: string | null;
  example_apis: string | null;
  touches_credentials: boolean;
  touches_data: boolean;
  status: 'REQUESTED' | 'ACCEPTED' | 'REJECTED' | 'AVAILABLE';
  requested_by: string | null;
  requested_by_name: string | null;
  decided_by_name: string | null;
  decision_comment: string | null;
  decided_at: string | null;
  security_signoff_by_name: string | null;
  security_signoff_at: string | null;
  data_signoff_by_name: string | null;
  data_signoff_at: string | null;
  published_at: string | null;
  created_at: string;
}
const R_SELECT = `SELECT r.*, rq.name AS requested_by_name, dc.name AS decided_by_name, ss.name AS security_signoff_by_name, ds.name AS data_signoff_by_name
  FROM pattern_requests r LEFT JOIN users rq ON rq.id = r.requested_by LEFT JOIN users dc ON dc.id = r.decided_by
  LEFT JOIN users ss ON ss.id = r.security_signoff_by LEFT JOIN users ds ON ds.id = r.data_signoff_by`;

/** Development requests with a configuration (latest state), for the usage index and the KPIs. */
async function requestsWithConfig() {
  return query<{ id: string; status: string; config: any; created_at: string; submitted_at: string | null; design_title: string; design_version: string }>(
    `SELECT r.id, r.status, r.config, r.created_at, r.submitted_at, d.title AS design_title, d.version AS design_version
     FROM dev_requests r JOIN api_designs d ON d.id = r.design_id WHERE r.config IS NOT NULL`,
  );
}

const missingSignoffs = (r: PatternRequestRow) => [
  ...(r.touches_credentials && !r.security_signoff_at ? ['SECURITY'] : []),
  ...(r.touches_data && !r.data_signoff_at ? ['DATA'] : []),
];

export const patternsService = {
  standard() {
    return {
      patterns: PATTERNS,
      roles: { staff: PATTERN_STAFF, requesters: PATTERN_REQUESTERS, owners: PATTERN_OWNERS },
      deployOrder: PLATFORM_ARTIFACTS.filter((a) => BUILT_PATTERNS.includes(a.name)).map((a) => a.name),
    };
  },

  /** Catalogue with usage: which development requests (proxies) use each pattern. */
  async catalogue() {
    const reqs = await requestsWithConfig();
    const usage = new Map<string, { id: string; proxy: string; status: string; api: string }[]>();
    for (const r of reqs)
      for (const name of patternsUsed(r.config))
        usage.set(name, [...(usage.get(name) ?? []), { id: r.id, proxy: String(r.config?.proxyName ?? '–'), status: r.status, api: `${r.design_title} v${r.design_version}` }]);
    return PATTERNS.map((p) => ({ ...p, usedBy: usage.get(p.name) ?? [] }));
  },

  async pattern(name: string) {
    const p = patternByName(name);
    if (!p) throw NotFound('Pattern');
    return (await this.catalogue()).find((x) => x.name === name)!;
  },

  async kpis() {
    const reqs = await requestsWithConfig();
    const active = reqs.filter((r) => !['ASSIGNED'].includes(r.status));
    const withPattern = active.filter((r) => usesF6Pattern(r.config)).length;
    const handWritten = active.filter((r) => patternHints(safeHintInput(r.config)).length > 0).length;
    const hours = reqs
      .filter((r) => r.submitted_at)
      .map((r) => (Date.parse(r.submitted_at!) - Date.parse(r.created_at)) / 3600000)
      .filter((h) => h >= 0)
      .sort((a, b) => a - b);
    const median = hours.length ? (hours.length % 2 ? hours[(hours.length - 1) / 2] : (hours[hours.length / 2 - 1] + hours[hours.length / 2]) / 2) : null;
    const open = await queryOne<{ requested: string; accepted: string }>(
      `SELECT count(*) FILTER (WHERE status='REQUESTED') AS requested, count(*) FILTER (WHERE status='ACCEPTED') AS accepted FROM pattern_requests`,
    );
    const perPattern = BUILT_PATTERNS.map((name) => ({ name, apis: active.filter((r) => patternsUsed(r.config).includes(name)).length }));
    return {
      requests: active.length,
      reuseRatePct: active.length ? Math.round((withPattern / active.length) * 1000) / 10 : null,
      handWrittenEquivalents: handWritten,
      devLeadTimeHours: median === null ? null : Math.round(median * 10) / 10,
      perPattern,
      openProposals: { requested: Number(open?.requested ?? 0), accepted: Number(open?.accepted ?? 0) },
      customJavaScript: 'not measured – the generator writes no JavaScript into proxies; hand-written proxies are outside the portal',
    };
  },

  // ---------------------------------------------------------------- proposals
  listRequests(status?: string) {
    return status ? query<PatternRequestRow>(`${R_SELECT} WHERE r.status=$1 ORDER BY r.created_at DESC`, [status]) : query<PatternRequestRow>(`${R_SELECT} ORDER BY r.created_at DESC LIMIT 300`);
  },

  async getRequest(id: string) {
    const r = await queryOne<PatternRequestRow>(`${R_SELECT} WHERE r.id=$1`, [id]);
    if (!r) throw NotFound('Pattern request');
    return { ...r, missingSignoffs: missingSignoffs(r) };
  },

  async request(input: PatternRequestInput, user: AuthUser) {
    const existing = patternByName(input.name);
    if (existing && existing.status !== 'PLANNED') throw Conflict(`${input.name} is already in the catalogue – propose ${input.name.replace(/-v(\d+)$/, (_m, v) => `-v${Number(v) + 1}`)} for a breaking change`);
    const open = await queryOne(`SELECT 1 FROM pattern_requests WHERE name=$1 AND status IN ('REQUESTED','ACCEPTED')`, [input.name]);
    if (open) throw Conflict(`There is already an open proposal for ${input.name}`);
    const r = await queryOne<{ id: string }>(
      `INSERT INTO pattern_requests(name, title, problem, attach_point, inputs, example_apis, touches_credentials, touches_data, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [input.name, input.title, input.problem, input.attachPoint, input.inputs || null, input.exampleApis || null, input.touchesCredentials, input.touchesData, user.id],
    );
    await audit(user.id, 'PATTERN_REQUESTED', 'pattern_request', r!.id, { name: input.name });
    await notifyRole('ARCHITECT', `Pattern proposal: ${input.name}`, `${user.name}: ${input.title}`, `/patterns?tab=requests&request=${r!.id}`);
    return this.getRequest(r!.id);
  },

  async decide(id: string, decision: 'ACCEPTED' | 'REJECTED', comment: string, user: AuthUser) {
    const r = await this.getRequest(id);
    if (r.status !== 'REQUESTED') throw InvalidState(`The proposal is ${r.status}`);
    if (r.requested_by === user.id) throw Forbidden('Segregation of duties: you cannot decide your own proposal');
    const u = await queryOne(`UPDATE pattern_requests SET status=$2, decided_by=$3, decision_comment=$4, decided_at=now() WHERE id=$1 AND status='REQUESTED' RETURNING id`, [id, decision, user.id, comment]);
    if (!u) throw Conflict('The proposal was decided by someone else. Reload.');
    await audit(user.id, `PATTERN_${decision}`, 'pattern_request', id, { name: r.name, comment });
    if (r.requested_by) await notify(r.requested_by, `Pattern proposal ${decision.toLowerCase()}: ${r.name}`, comment, `/patterns?tab=requests&request=${id}`);
    if (decision === 'ACCEPTED') {
      if (r.touches_credentials) await notifyRole('SECURITY', `Pattern sign-off needed: ${r.name}`, 'The pattern handles credentials – review it before it is published.', `/patterns?tab=requests&request=${id}`);
      if (r.touches_data) await notifyRole('DATA', `Pattern sign-off needed: ${r.name}`, 'The pattern handles classified data – review it before it is published.', `/patterns?tab=requests&request=${id}`);
    }
    return this.getRequest(id);
  },

  async signoff(id: string, kind: 'SECURITY' | 'DATA', comment: string | undefined, user: AuthUser) {
    if (!hasRole(user, kind)) throw Forbidden(`Only ${kind} signs off this part`);
    const r = await this.getRequest(id);
    if (r.status !== 'ACCEPTED') throw InvalidState('Sign-off is given on accepted proposals');
    if (kind === 'SECURITY' && !r.touches_credentials) throw BadRequest('This pattern does not handle credentials');
    if (kind === 'DATA' && !r.touches_data) throw BadRequest('This pattern does not handle classified data');
    if (r.requested_by === user.id) throw Forbidden('Segregation of duties: you cannot sign off your own proposal');
    const col = kind === 'SECURITY' ? 'security_signoff' : 'data_signoff';
    await query(`UPDATE pattern_requests SET ${col}_by=$2, ${col}_at=now() WHERE id=$1`, [id, user.id]);
    await audit(user.id, `PATTERN_${kind}_SIGNOFF`, 'pattern_request', id, { name: r.name, comment });
    await notifyRole('ARCHITECT', `Pattern signed off by ${kind}: ${r.name}`, comment ?? '', `/patterns?tab=requests&request=${id}`);
    return this.getRequest(id);
  },

  /**
   * The architects built the shared flow (with tests) and added it to the catalogue (patterns.standard.ts, PR):
   * the proposal is closed as AVAILABLE – only with the sign-offs it needs.
   */
  async publish(id: string, user: AuthUser) {
    const r = await this.getRequest(id);
    if (r.status !== 'ACCEPTED') throw InvalidState('Only accepted proposals are published');
    if (r.missingSignoffs.length) throw InvalidState(`Sign-off missing: ${r.missingSignoffs.join(', ')}`);
    const p = patternByName(r.name);
    if (!p || p.status !== 'AVAILABLE') throw InvalidState(`${r.name} is not in the catalogue as AVAILABLE yet – merge the shared flow and its catalogue entry first`);
    await query(`UPDATE pattern_requests SET status='AVAILABLE', published_by=$2, published_at=now() WHERE id=$1`, [id, user.id]);
    await audit(user.id, 'PATTERN_PUBLISHED', 'pattern_request', id, { name: r.name });
    if (r.requested_by) await notify(r.requested_by, `Pattern available: ${r.name}`, 'Your proposal is in the catalogue.', `/patterns/${r.name}`);
    return this.getRequest(id);
  },
};

function safeHintInput(c: any) {
  return {
    proxyName: String(c?.proxyName ?? ''),
    resources: Array.isArray(c?.resources) ? c.resources : [],
    target: { backendAuth: String(c?.target?.backendAuth ?? 'NONE') },
    patterns: c?.patterns,
    sharedFlows: c?.sharedFlows,
  };
}
