/**
 * F10 API lifecycle, versioning & deprecation (RACI F10: PO owns lifecycle decisions, sunset dates and communication;
 * ARCH owns the versioning policy and the diff rules; DES designs compatible changes or new majors; DEV runs v2 next
 * to v1; OPS runs retirement and watches remaining traffic; DATA closes data entries and checks retention).
 */
import { BadRequest, Conflict, Forbidden, GovernanceViolation, InvalidState, NotFound } from '../../common/errors';
import { logger } from '../../common/logger';
import { query, queryOne } from '../../db/pool';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { loadJourneys } from '../journey/journey.service';
import { notify, notifyRole } from '../notifications/notification.service';
import type { PlanInput } from './lifecycle.schema';
import {
  type Compat, compatOf, compatReport, compatSummary, daysBetween, LIFECYCLE_STAFF, type LifecycleState, median, oasDiff, PLANNERS, retirementTasks,
  selectBaseline, stateOfPhase, STATES, TASKS, type TaskKind, VERSIONING_POLICY,
} from './lifecycle.standard';

const today = () => new Date().toISOString().slice(0, 10);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface DesignLite {
  id: string; name: string; version: string; title: string; status: string; consumer_type: string; data_classification: string | null;
  product_owner_id: string | null; owner_id: string; sunset_date: string | null; replacement_design_id: string | null;
  deprecated_at: string | null; retired_at: string | null; approved_at: string | null; created_at: string; compat: Compat | null;
}
const DESIGN_COLS = `id, name, version, title, status, consumer_type, data_classification, product_owner_id, owner_id, sunset_date::text AS sunset_date,
  replacement_design_id, deprecated_at, retired_at, approved_at, created_at, compat`;

export const lifecycleService = {
  standard() {
    const od = oasDiff();
    return {
      states: STATES,
      versioningPolicy: VERSIONING_POLICY,
      levels: od.LEVELS,
      rules: Object.entries(od.RULES).map(([id, r]) => ({ id, ...r })),
      versionRules: [
        { id: 'VER-001', severity: 'error', text: 'Breaking changes need a new major version (blocks upload and submission)' },
        { id: 'VER-002', severity: 'warn', text: 'Additive changes need at least a new minor version' },
        { id: 'VER-003', severity: 'error', text: 'A new version must be higher than its baseline' },
      ],
      tasks: TASKS,
      roles: { staff: LIFECYCLE_STAFF, planners: PLANNERS },
    };
  },

  // ---------------------------------------------------------------- compatibility (used by the designs service)
  /** Compatibility of a design version with the latest approved version below it. */
  async compatFor(name: string, version: string, spec: unknown, excludeId?: string): Promise<Compat> {
    const candidates = await query<{ id: string; version: string; status: string }>(
      `SELECT id, version, status FROM api_designs WHERE name=$1 ${excludeId ? 'AND id<>$2' : ''}`,
      excludeId ? [name, excludeId] : [name],
    );
    const base = selectBaseline(candidates, version);
    const baseline = base ? await queryOne<{ id: string; version: string; spec_json: unknown }>(`SELECT id, version, spec_json FROM api_designs WHERE id=$1`, [base.id]) : null;
    return compatOf(baseline, spec, version);
  },

  /** Throws the 422 governance error (VER-001 / VER-003) when the version check fails; records the catch for the KPI. */
  async enforceCompat(c: Compat, user: AuthUser, subject: { name: string; version: string }) {
    if (c.ok) return;
    await audit(user.id, 'DESIGN_BREAKING_BLOCKED', 'api', `${subject.name}@${subject.version}`, {
      baselineVersion: c.baselineVersion, rules: c.problems.map((p) => p.rule), breaking: c.counts.BREAKING,
    });
    throw GovernanceViolation(compatReport(c));
  },

  async storeCompat(designId: string, c: Compat) {
    await query(`UPDATE api_designs SET compat=$2 WHERE id=$1`, [designId, JSON.stringify(c)]);
  },

  /** A planned API with this name becomes STARTED when its first design is uploaded. */
  async linkPlan(name: string, designId: string, title: string, version: string) {
    const plan = await queryOne<{ id: string; product_owner_id: string }>(
      `UPDATE api_plans SET status='STARTED', design_id=$2, updated_at=now() WHERE name=$1 AND status='PLANNED' RETURNING id, product_owner_id`,
      [name, designId],
    );
    if (plan) {
      await query(`UPDATE api_designs SET product_owner_id=COALESCE(product_owner_id, $2) WHERE id=$1`, [designId, plan.product_owner_id]);
      await notify(plan.product_owner_id, `Design started: ${title} v${version}`, 'The API you planned has its first design.', `/designs/${designId}`);
    }
  },

  // ---------------------------------------------------------------- inventory
  /** Every API version (OWASP API9 inventory) with its lifecycle state, owner, consumers and deployments, plus planned APIs. */
  async inventory() {
    const [journeys, designs, consumers, deployments, plans, users] = await Promise.all([
      loadJourneys(),
      query<DesignLite>(`SELECT ${DESIGN_COLS} FROM api_designs`),
      query<{ design_id: string; n: number }>(
        `SELECT p.design_id, count(DISTINCT c.id)::int AS n FROM consumer_credentials c JOIN api_deployments p ON p.product_name = ANY(c.api_products)
          WHERE c.status='ACTIVE' GROUP BY p.design_id`,
      ),
      query<{ design_id: string; environment: string; proxy_name: string }>(`SELECT design_id, environment, proxy_name FROM api_deployments`),
      query(`SELECT p.*, p.target_date::text AS target_date, u.name AS product_owner_name FROM api_plans p JOIN users u ON u.id=p.product_owner_id WHERE p.status='PLANNED' ORDER BY p.created_at DESC`),
      query<{ id: string; name: string }>(`SELECT id, name FROM users`),
    ]);
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const phase = new Map(journeys.map((j) => [j.designId, j.phase]));
    const nConsumers = new Map(consumers.map((c) => [c.design_id, c.n]));
    const byId = new Map(designs.map((d) => [d.id, d]));
    const now = today();
    const apis = designs.map((d) => {
      const state: LifecycleState = stateOfPhase(phase.get(d.id) ?? 'DESIGN');
      const rep = d.replacement_design_id ? byId.get(d.replacement_design_id) : null;
      const deps = deployments.filter((x) => x.design_id === d.id);
      return {
        designId: d.id, name: d.name, version: d.version, title: d.title, status: d.status, state,
        consumerType: d.consumer_type, dataClassification: d.data_classification,
        productOwner: d.product_owner_id ? { id: d.product_owner_id, name: userName.get(d.product_owner_id) ?? '?' } : null,
        designer: { id: d.owner_id, name: userName.get(d.owner_id) ?? '?' },
        environments: [...new Set(deps.map((x) => x.environment))],
        proxies: [...new Set(deps.map((x) => x.proxy_name))],
        consumers: nConsumers.get(d.id) ?? 0,
        sunsetDate: d.sunset_date,
        daysToSunset: d.sunset_date && state === 'DEPRECATED' ? daysBetween(now, d.sunset_date) : null,
        pastSunset: state === 'DEPRECATED' && !!d.sunset_date && d.sunset_date < now,
        replacement: rep ? { id: rep.id, version: rep.version, title: rep.title } : null,
        compat: compatSummary(d.compat),
      };
    });
    apis.sort((a, b) => a.name.localeCompare(b.name) || (oasDiff().bumpOf(a.version, b.version) === 'lower' ? -1 : 1));
    return { apis, plans };
  },

  /** One API (all versions of a name) with the compatibility of each version and the consumer impact of one version. */
  async api(designId: string) {
    const d = await queryOne<DesignLite>(`SELECT ${DESIGN_COLS} FROM api_designs WHERE id=$1`, [designId]);
    if (!d) throw NotFound('API design');
    const inv = await this.inventory();
    const versions = inv.apis.filter((a) => a.name === d.name);
    const tasks = await query(
      `SELECT t.*, u.name AS done_by_name FROM lifecycle_tasks t LEFT JOIN users u ON u.id=t.done_by WHERE t.design_id = ANY($1) ORDER BY t.created_at`,
      [versions.map((v) => v.designId)],
    );
    const plan = await queryOne(`SELECT p.*, p.target_date::text AS target_date FROM api_plans p WHERE p.name=$1 ORDER BY created_at DESC LIMIT 1`, [d.name]);
    return { name: d.name, selected: designId, compat: d.compat, versions, tasks, plan };
  },

  /** The full comparison of two versions of one API (older → newer). */
  async compare(aId: string, bId: string) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(aId) || !uuid.test(bId)) throw BadRequest('from and to must be design ids');
    const rows = await query<{ id: string; name: string; version: string; spec_json: unknown }>(`SELECT id, name, version, spec_json FROM api_designs WHERE id = ANY($1)`, [[aId, bId]]);
    const a = rows.find((r) => r.id === aId);
    const b = rows.find((r) => r.id === bId);
    if (!a || !b) throw NotFound('API design');
    if (a.name !== b.name) throw BadRequest('Compare two versions of the same API');
    const [older, newer] = oasDiff().bumpOf(a.version, b.version) === 'lower' ? [b, a] : [a, b];
    const { schema: _s, ...r } = oasDiff().compare(older.spec_json, newer.spec_json, older.version, newer.version);
    return { older: { id: older.id, version: older.version }, newer: { id: newer.id, version: newer.version }, ...r };
  },

  /**
   * Consumer impact of one version: the active consumer apps on its products and their calls in the last 30 / 90 days
   * per environment (Apigee analytics; unavailable in mock mode or without analytics access).
   */
  async impact(designId: string) {
    const d = await queryOne<DesignLite>(`SELECT ${DESIGN_COLS} FROM api_designs WHERE id=$1`, [designId]);
    if (!d) throw NotFound('API design');
    const deps = await query<{ environment: string; proxy_name: string; product_name: string | null }>(
      `SELECT environment, proxy_name, product_name FROM api_deployments WHERE design_id=$1`, [designId]);
    const apps = await query<{ id: string; app_name: string; consumer_name: string; environment: string; api_products: string[]; owner_user_id: string | null; owner_name: string | null; created_at: string }>(
      `SELECT DISTINCT c.id, c.app_name, c.consumer_name, c.environment, c.api_products, c.owner_user_id, u.name AS owner_name, c.created_at
         FROM consumer_credentials c JOIN api_deployments p ON p.product_name = ANY(c.api_products) LEFT JOIN users u ON u.id = c.owner_user_id
        WHERE p.design_id=$1 AND c.status='ACTIVE' ORDER BY c.environment, c.app_name`,
      [designId],
    );
    const traffic: Record<string, { d30: Record<string, number>; d90: Record<string, number> } | null> = {};
    const notes: string[] = [];
    for (const dep of deps) {
      const key = `${dep.environment}|${dep.proxy_name}`;
      if (key in traffic) continue;
      try {
        const d30 = await apigeeClient.appTraffic(dep.environment, dep.proxy_name, 30);
        const d90 = d30 === null ? null : await apigeeClient.appTraffic(dep.environment, dep.proxy_name, 90);
        traffic[key] = d30 && d90 ? { d30, d90 } : null;
        if (d30 === null) notes.push('Traffic is not available in mock mode.');
      } catch (e) {
        traffic[key] = null;
        notes.push(`${dep.environment}: analytics not readable (${errText(e)}) – the portal account needs apigee.environments.getStats`);
        logger.warn({ err: errText(e), env: dep.environment }, 'lifecycle: app traffic');
      }
    }
    const callsOf = (app: string, env: string, k: 'd30' | 'd90') => {
      const ts = Object.entries(traffic).filter(([key, v]) => key.startsWith(`${env}|`) && v);
      return ts.length ? ts.reduce((n, [, v]) => n + (v![k][app] ?? 0), 0) : null;
    };
    const consumers = apps.map((a) => ({
      id: a.id, app: a.app_name, consumer: a.consumer_name, environment: a.environment, products: a.api_products,
      owner: a.owner_user_id ? { id: a.owner_user_id, name: a.owner_name ?? '?' } : null, since: a.created_at,
      calls30: callsOf(a.app_name, a.environment, 'd30'), calls90: callsOf(a.app_name, a.environment, 'd90'),
    }));
    // apps with traffic that the portal does not know (created outside the portal)
    const known = new Set(apps.map((a) => `${a.environment}|${a.app_name}`));
    const unknownApps: { environment: string; app: string; calls30: number; calls90: number }[] = [];
    for (const [key, v] of Object.entries(traffic)) {
      if (!v) continue;
      const env = key.split('|')[0]!;
      for (const [app, n] of Object.entries(v.d90)) if (!known.has(`${env}|${app}`) && n > 0) unknownApps.push({ environment: env, app, calls30: v.d30[app] ?? 0, calls90: n });
    }
    const sum = (k: 'calls30' | 'calls90') => (Object.values(traffic).some(Boolean) ? consumers.reduce((n, c) => n + (c[k] ?? 0), 0) + unknownApps.reduce((n, c) => n + c[k], 0) : null);
    return {
      designId, name: d.name, version: d.version, state: d.status, sunsetDate: d.sunset_date,
      deployments: deps, consumers, unknownApps, totals: { consumers: consumers.length, calls30: sum('calls30'), calls90: sum('calls90') },
      trafficAvailable: Object.values(traffic).some(Boolean), notes: [...new Set(notes)],
    };
  },

  // ---------------------------------------------------------------- plans
  async plans(status?: string) {
    return query(
      `SELECT p.*, p.target_date::text AS target_date, u.name AS product_owner_name, d.version AS design_version FROM api_plans p
         JOIN users u ON u.id=p.product_owner_id LEFT JOIN api_designs d ON d.id=p.design_id
        ${status ? 'WHERE p.status=$1' : ''} ORDER BY p.created_at DESC`,
      status ? [status] : [],
    );
  },

  async createPlan(input: PlanInput, user: AuthUser) {
    if (!hasRole(user, ...PLANNERS)) throw Forbidden('Only product owners plan APIs');
    const po = input.productOwnerId ?? user.id;
    if (po !== user.id && !user.roles.includes('ADMIN')) throw Forbidden('Plan APIs you own; an admin can name another product owner');
    const owner = await queryOne(`SELECT id FROM users WHERE id=$1 AND active AND 'PRODUCT_OWNER' = ANY(roles)`, [po]);
    if (!owner) throw BadRequest('The product owner must be an active user with the PRODUCT_OWNER role');
    if (await queryOne(`SELECT 1 FROM api_designs WHERE name=$1`, [input.name])) throw Conflict(`An API named ${input.name} already exists – plan a new major version as a new design of it`);
    if (await queryOne(`SELECT 1 FROM api_plans WHERE name=$1 AND status='PLANNED'`, [input.name])) throw Conflict(`${input.name} is already planned`);
    const p = await queryOne<{ id: string }>(
      `INSERT INTO api_plans(name, title, purpose, domain, consumer_type, target_date, product_owner_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [input.name, input.title, input.purpose, input.domain ?? null, input.consumerType, input.targetDate ?? null, po, user.id],
    );
    await audit(user.id, 'API_PLANNED', 'api_plan', p!.id, { name: input.name });
    await notifyRole('DESIGNER', `API planned: ${input.title}`, `${input.name} (${input.consumerType}) is planned${input.targetDate ? ` for ${input.targetDate}` : ''}. Upload its design with x-api-metadata.apiName ${input.name}.`, `/inventory?tab=planned`);
    return p;
  },

  async cancelPlan(id: string, reason: string, user: AuthUser) {
    const p = await queryOne<{ product_owner_id: string; status: string; name: string }>(`SELECT product_owner_id, status, name FROM api_plans WHERE id=$1`, [id]);
    if (!p) throw NotFound('Planned API');
    if (p.status !== 'PLANNED') throw InvalidState('Only planned APIs can be cancelled');
    if (p.product_owner_id !== user.id && !user.roles.includes('ADMIN')) throw Forbidden('Only the product owner of the plan cancels it');
    await query(`UPDATE api_plans SET status='CANCELLED', cancel_reason=$2, updated_at=now() WHERE id=$1`, [id, reason]);
    await audit(user.id, 'API_PLAN_CANCELLED', 'api_plan', id, { name: p.name, reason });
    return { id, status: 'CANCELLED' };
  },

  // ---------------------------------------------------------------- retirement tasks
  /** Called when a version is retired: opens the OPS and DATA retirement tasks (idempotent). */
  async onRetired(designId: string) {
    const d = await queryOne<{ name: string; version: string; title: string }>(`SELECT name, version, title FROM api_designs WHERE id=$1`, [designId]);
    if (!d) return;
    const deps = await query<{ environment: string; proxy_name: string; product_name: string | null }>(
      `SELECT environment, proxy_name, product_name FROM api_deployments WHERE design_id=$1`, [designId]);
    for (const t of retirementTasks(d, deps)) {
      const row = await queryOne(
        `INSERT INTO lifecycle_tasks(design_id, kind, role, title, detail) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (design_id, kind) DO NOTHING RETURNING id`,
        [designId, t.kind, t.role, t.title, t.detail],
      );
      if (row) await notifyRole(t.role, t.title, t.detail, `/inventory?tab=tasks`);
    }
  },

  async tasks(status?: string) {
    return query(
      `SELECT t.*, d.name, d.version, d.title AS api_title, u.name AS done_by_name FROM lifecycle_tasks t JOIN api_designs d ON d.id=t.design_id
         LEFT JOIN users u ON u.id=t.done_by ${status ? 'WHERE t.status=$1' : ''} ORDER BY t.status, t.created_at DESC`,
      status ? [status] : [],
    );
  },

  async completeTask(id: string, note: string, user: AuthUser) {
    const t = await queryOne<{ kind: TaskKind; role: string; status: string; design_id: string; title: string }>(`SELECT kind, role, status, design_id, title FROM lifecycle_tasks WHERE id=$1`, [id]);
    if (!t) throw NotFound('Task');
    if (t.status !== 'OPEN') throw InvalidState('The task is already done');
    if (!hasRole(user, TASKS[t.kind].role)) throw Forbidden(`Only ${TASKS[t.kind].role} completes this task`);
    await query(`UPDATE lifecycle_tasks SET status='DONE', note=$2, done_by=$3, done_at=now() WHERE id=$1`, [id, note, user.id]);
    await audit(user.id, 'LIFECYCLE_TASK_DONE', 'design', t.design_id, { kind: t.kind });
    const po = await queryOne<{ product_owner_id: string | null }>(`SELECT product_owner_id FROM api_designs WHERE id=$1`, [t.design_id]);
    if (po?.product_owner_id) await notify(po.product_owner_id, `Done: ${t.title}`, note, `/inventory?tab=tasks`);
    return { id, status: 'DONE' };
  },

  // ---------------------------------------------------------------- KPIs
  async kpis(days = 365) {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const inv = await this.inventory();
    const live = inv.apis.filter((a) => a.state !== 'RETIRED' && a.state !== 'REJECTED');
    const blocked = await query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action='DESIGN_BREAKING_BLOCKED' AND created_at >= $1`, [since]);
    const approved = await query<{ compat: Compat | null; approved_at: string | null }>(
      `SELECT compat, approved_at FROM api_designs WHERE status IN ('APPROVED','DEPRECATED','RETIRED') AND compat IS NOT NULL AND approved_at >= $1`, [since]);
    // a breaking change "escaped" when an approved version has breaking findings without a new major version
    const escaped = approved.filter((r) => r.compat && r.compat.counts.BREAKING > 0 && r.compat.actualBump !== 'major').length;
    const newMajors = approved.filter((r) => r.compat?.actualBump === 'major').length;
    const caught = blocked[0]?.n ?? 0;
    const retired = await query<{ deprecated_at: string; retired_at: string }>(
      `SELECT deprecated_at, retired_at FROM api_designs WHERE status='RETIRED' AND deprecated_at IS NOT NULL AND retired_at >= $1`, [since]);
    const openTasks = await query<{ role: string; n: number }>(`SELECT role, count(*)::int AS n FROM lifecycle_tasks WHERE status='OPEN' GROUP BY role`);
    return {
      days,
      breakingChanges: { caughtAtDesign: caught, escaped, caughtPct: caught + escaped ? Math.round((caught / (caught + escaped)) * 100) : null, newMajorVersions: newMajors },
      pastSunset: inv.apis.filter((a) => a.pastSunset).map((a) => ({ designId: a.designId, name: a.name, version: a.version, sunsetDate: a.sunsetDate, consumers: a.consumers })),
      migrationDays: { median: median(retired.map((r) => daysBetween(r.deprecated_at, r.retired_at))), retired: retired.length },
      ownership: {
        apis: live.length,
        withOwner: live.filter((a) => a.productOwner).length,
        pct: live.length ? Math.round((live.filter((a) => a.productOwner).length / live.length) * 100) : null,
        withoutOwner: live.filter((a) => !a.productOwner).map((a) => ({ designId: a.designId, name: a.name, version: a.version, state: a.state })),
      },
      byState: Object.fromEntries([...STATES.map((s) => s.key), 'REJECTED'].map((s) => [s, s === 'PLANNED' ? inv.plans.length : inv.apis.filter((a) => a.state === s).length])),
      deprecated: inv.apis.filter((a) => a.state === 'DEPRECATED').length,
      openTasks: Object.fromEntries(openTasks.map((t) => [t.role, t.n])),
    };
  },
};
