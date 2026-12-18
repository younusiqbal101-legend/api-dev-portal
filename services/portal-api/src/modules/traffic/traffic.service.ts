/**
 * F4 Traffic & Consumption framework: tier catalogue, proxy / resource defaults with ceilings, consumer limits.
 *
 *   Tiers            PRODUCT_OWNER defines them (product-level allowance); the developer picks one in the development form.
 *   Proxy limits     DEVELOPER sets proxy / resource defaults and the backend protection rate; ARCHITECT sets ceilings
 *                    and approves.     DRAFT ─submit─▶ SUBMITTED ─approve (architect)─▶ APPROVED   (reject ─▶ REJECTED)
 *   Consumer limits  overrides of one consumer app at product, proxy or resource level (raise, lower, suspend = 0),
 *                    optionally temporary (valid from / to, max 90 days). Raised by the API team or the product owner;
 *                    consumers raise them through "Request higher quota". The product owner approves; an architect
 *                    approves too when the limit is above the ceiling.     DRAFT ─submit─▶ SUBMITTED ─▶ APPROVED
 *                    any ─end─▶ ENDED (the next deployment removes it). SECURITY can suspend immediately (incident).
 * Only approved snapshots are deployed (traffic.deployments.service.ts). Every change is in traffic_history.
 */
import { withTx, query, queryOne } from '../../db/pool';
import { AppError, BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser, Role } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { appIndex, appOwner, AppInfo, heavyOperations, proxiesOfProduct, proxyIndex, ProxyInfo } from './traffic.context';
import {
  checkProxyLimits, checkWindow, consumerEntry, diff, fmtQuota, inWindow, LimitSpec, limitAboveCeiling, OverrideSnapshot,
  proxyEntry, ProxyLimitsDoc, Quota, resolveEffective, targetKey, unreachable,
} from './traffic.limits';
import type { ConsumerLimitInput, ConsumerLimitUpdate } from './traffic.schema';

export const PO: Role = 'PRODUCT_OWNER';
export const ARCH: Role = 'ARCHITECT';
/** who may raise consumer limits on behalf of a consumer */
export const LIMIT_AUTHORS: Role[] = ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER'];
export const PROXY_AUTHORS: Role[] = ['DEVELOPER', 'ARCHITECT'];
/** who may deploy limit sets (DevOps work is done by the API team in the portal; production runs in Jenkins) */
export const DEPLOYERS: Role[] = ['DEVELOPER', 'ARCHITECT', 'SECURITY'];
export const STAFF: Role[] = ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'];

const isUniqueViolation = (e: any) => e?.code === '23505';
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

type Db = { query: (text: string, params?: unknown[]) => Promise<any> };

async function history(
  db: Db | null,
  h: { type: 'TIER' | 'PROXY_LIMITS' | 'CONSUMER_LIMIT'; id: string; ref: string; version?: number | null; action: string; apimTask?: string | null; snapshot?: unknown; changes?: unknown; comment?: string | null; actorId?: string | null },
) {
  const sql = `INSERT INTO traffic_history(entity_type, entity_id, ref, version, action, apim_task, snapshot, changes, comment, actor_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`;
  const params = [h.type, h.id, h.ref, h.version ?? null, h.action, h.apimTask ?? null, h.snapshot ?? null, h.changes ?? null, h.comment ?? null, h.actorId ?? null];
  return db ? db.query(sql, params) : query(sql, params);
}

const historyOf = (type: string, id: string) =>
  query(
    `SELECT h.*, u.name AS actor_name FROM traffic_history h LEFT JOIN users u ON u.id = h.actor_id
     WHERE h.entity_type=$1 AND h.entity_id=$2 ORDER BY h.created_at DESC`,
    [type, id],
  );

const updateRow = (db: Db, table: string, id: string, fields: Record<string, unknown>) => {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(', ');
  return db.query(`UPDATE ${table} SET ${sets}, updated_at=now() WHERE id=$1 RETURNING *`, [id, ...keys.map((k) => fields[k])]).then((x: any) => x.rows[0]);
};
const pool: Db = { query: (t, p) => query(t, p ?? []).then((rows) => ({ rows })) };

// ======================================================================== rows & snapshots

export interface ProxyLimitsRow {
  id: string;
  proxy_name: string;
  limits: ProxyLimitsDoc;
  apim_task: string;
  notes: string | null;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  version: number;
  approved_version: number | null;
  approved_snapshot: (ProxyLimitsDoc & { version: number }) | null;
  review_comment: string | null;
  updated_by: string | null;
  created_by: string | null;
  [k: string]: unknown;
}

export interface ConsumerLimitRow {
  id: string;
  app_name: string;
  consumer_name: string;
  developer_email: string | null;
  app_group: string | null;
  owner_user_id: string | null;
  level: 'PRODUCT' | 'PROXY' | 'RESOURCE';
  product_name: string | null;
  proxy_name: string | null;
  operation_id: string | null;
  target_key: string;
  quota: Quota | null;
  spike: string | null;
  temporary: boolean;
  valid_from: string | null;
  valid_to: string | null;
  reason: string;
  apim_task: string;
  source: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'ENDED';
  version: number;
  approved_version: number | null;
  approved_snapshot: OverrideSnapshot | null;
  above_ceiling: string[];
  warnings: string[];
  approver_user_id: string | null;
  po_approved_by: string | null;
  arch_approved_by: string | null;
  created_by: string | null;
  updated_by: string | null;
  [k: string]: unknown;
}

export const overrideSnapshot = (r: Pick<ConsumerLimitRow, 'level' | 'product_name' | 'proxy_name' | 'operation_id' | 'quota' | 'spike' | 'valid_from' | 'valid_to' | 'version'>): OverrideSnapshot => ({
  level: r.level,
  product: r.product_name,
  proxy: r.proxy_name,
  operation: r.operation_id,
  ...(r.quota ? { quota: r.quota } : {}),
  ...(r.spike ? { spike: r.spike } : {}),
  validFrom: iso(r.valid_from),
  validTo: iso(r.valid_to),
  version: r.version,
});

const CL_SELECT = `SELECT l.*, cu.name AS created_by_name, uu.name AS updated_by_name, au.name AS approver_name,
    pu.name AS po_approved_by_name, ru.name AS arch_approved_by_name
  FROM traffic_consumer_limits l
  LEFT JOIN users cu ON cu.id = l.created_by LEFT JOIN users uu ON uu.id = l.updated_by LEFT JOIN users au ON au.id = l.approver_user_id
  LEFT JOIN users pu ON pu.id = l.po_approved_by LEFT JOIN users ru ON ru.id = l.arch_approved_by`;
const getLimit = (id: string) => queryOne<ConsumerLimitRow>(`${CL_SELECT} WHERE l.id=$1`, [id]);

const PL_SELECT = `SELECT p.*, uu.name AS updated_by_name, ru.name AS reviewed_by_name FROM traffic_proxy_limits p
  LEFT JOIN users uu ON uu.id = p.updated_by LEFT JOIN users ru ON ru.id = p.reviewed_by`;

/** Approved overrides of an app that are deployed into C.<client_id> (ended ones are removed). */
export async function approvedOverridesOf(app: string): Promise<OverrideSnapshot[]> {
  const rows = await query<ConsumerLimitRow>(`SELECT * FROM traffic_consumer_limits WHERE app_name=$1 AND status <> 'ENDED' AND approved_snapshot IS NOT NULL`, [app]);
  return rows.map((r) => r.approved_snapshot!);
}

export async function approvedProxyLimits(proxy: string) {
  const r = await queryOne<ProxyLimitsRow>('SELECT * FROM traffic_proxy_limits WHERE proxy_name=$1', [proxy]);
  return r?.approved_snapshot ?? null;
}

// ======================================================================== consistency & ceilings

/**
 * Ceiling breaches and consistency warnings of an override, against the approved proxy limits, the product quota and
 * the app's other approved overrides (F4.1: lower-level limits that can never be reached).
 */
export async function assess(input: { app: string; level: 'PRODUCT' | 'PROXY' | 'RESOURCE'; product?: string | null; proxy?: string | null; operation?: string | null; quota?: Quota | null; spike?: string | null; excludeId?: string }, idx?: Map<string, ProxyInfo>) {
  idx = idx ?? (await proxyIndex());
  const others = (await query<ConsumerLimitRow>(
    `SELECT * FROM traffic_consumer_limits WHERE app_name=$1 AND status <> 'ENDED' AND approved_snapshot IS NOT NULL AND ($2::uuid IS NULL OR id <> $2)`,
    [input.app, input.excludeId ?? null],
  )).map((r) => r.approved_snapshot!);
  const ov = (key: string) => others.find((o) => targetKey(o) === key && inWindow(o));
  const proxyDoc = async (p: string) => (await approvedProxyLimits(p)) ?? ({} as ProxyLimitsDoc);
  const productQuota = (product: string) => ov(`product:${product}`)?.quota ?? [...idx!.values()].find((p) => p.product === product)?.productQuota ?? null;
  const spec: LimitSpec = { ...(input.quota ? { quota: input.quota } : {}), ...(input.spike ? { spike: input.spike } : {}) };
  const aboveCeiling: string[] = [];
  const warnings: string[] = [];
  const q = input.quota && input.quota.limit > 0 ? input.quota : null;
  const involved = input.level === 'PRODUCT' ? proxiesOfProduct(idx, input.product!) : [idx.get(input.proxy!)].filter((p): p is ProxyInfo => !!p);
  const withoutFramework = involved.filter((p) => !p.trafficFramework).map((p) => p.proxy);
  if (withoutFramework.length)
    warnings.push(`${withoutFramework.join(', ')} ${withoutFramework.length === 1 ? 'does' : 'do'} not use the traffic framework (sf-traffic-policy-v1) yet: the limit has no effect there until the proxy is regenerated with it`);

  if (input.level === 'PROXY' || input.level === 'RESOURCE') {
    const doc = await proxyDoc(input.proxy!);
    const ceiling = input.level === 'PROXY' ? doc.proxy?.ceiling : doc.resources?.[input.operation!]?.ceiling;
    aboveCeiling.push(...limitAboveCeiling(spec, ceiling));
    const product = idx.get(input.proxy!)?.product;
    const pq = product ? productQuota(product) : null;
    if (q && pq && unreachable(q, pq)) warnings.push(`${fmtQuota(q)} can never be reached under the product quota ${fmtQuota(pq)} of ${product}`);
    if (input.level === 'RESOURCE') {
      const proxyQ = ov(`proxy:${input.proxy}`)?.quota ?? doc.proxy?.default?.quota;
      if (q && proxyQ && unreachable(q, proxyQ)) warnings.push(`${fmtQuota(q)} can never be reached under the proxy limit ${fmtQuota(proxyQ)} of ${input.proxy}`);
    } else if (q) {
      for (const [op, r] of Object.entries(doc.resources ?? {})) {
        const rq = ov(`resource:${input.proxy}:${op}`)?.quota ?? r.default?.quota;
        if (rq && rq.limit > 0 && unreachable(rq, q)) warnings.push(`The resource limit of ${op} (${fmtQuota(rq)}) can never be reached under ${fmtQuota(q)}`);
      }
    }
  } else if (q) {
    for (const p of proxiesOfProduct(idx, input.product!)) {
      const doc = await proxyDoc(p.proxy);
      const pq = ov(`proxy:${p.proxy}`)?.quota ?? doc.proxy?.default?.quota;
      if (pq && pq.limit > 0 && unreachable(pq, q)) warnings.push(`The proxy limit of ${p.proxy} (${fmtQuota(pq)}) can never be reached under ${fmtQuota(q)}`);
      for (const [op, r] of Object.entries(doc.resources ?? {})) {
        const rq = ov(`resource:${p.proxy}:${op}`)?.quota ?? r.default?.quota;
        if (rq && rq.limit > 0 && unreachable(rq, q)) warnings.push(`The resource limit of ${p.proxy}:${op} (${fmtQuota(rq)}) can never be reached under ${fmtQuota(q)}`);
      }
    }
  }
  return { aboveCeiling, warnings };
}

/** The product owner who approves limits on this target: the named product owner of the API's design. */
function approverFor(idx: Map<string, ProxyInfo>, t: { level: string; product?: string | null; proxy?: string | null }) {
  if (t.level === 'PRODUCT') return [...idx.values()].find((p) => p.product === t.product)?.productOwnerId ?? null;
  return idx.get(t.proxy!)?.productOwnerId ?? null;
}

/** Validates that the target exists for the app: its product, a proxy of its products, an operation of the proxy. */
function checkTarget(app: AppInfo, idx: Map<string, ProxyInfo>, t: { level: string; productName?: string; proxyName?: string; operationId?: string }) {
  if (t.level === 'PRODUCT') {
    if (!app.products.includes(t.productName!)) throw BadRequest(`App ${app.app} has no access to API product ${t.productName}`);
    return;
  }
  const p = idx.get(t.proxyName!);
  if (!p) throw BadRequest(`Unknown proxy ${t.proxyName}`);
  if (!p.product || !app.products.includes(p.product)) throw BadRequest(`App ${app.app} has no access to ${t.proxyName} (product ${p.product ?? 'unknown'})`);
  if (t.level === 'RESOURCE' && !p.operations.some((o) => o.operationId === t.operationId)) throw BadRequest(`${t.proxyName} has no operation ${t.operationId}`);
}

function limitFields(input: { quota?: Quota | null; spike?: string | null; suspend?: boolean }) {
  if (input.suspend) return { quota: { limit: 0, interval: 1, unit: 'minute' as const }, spike: null };
  return { quota: input.quota ?? null, spike: input.spike ?? null };
}

/**
 * The product owner named on the API's design approves; when that person made the change (or none is named), any
 * other product owner does. ADMIN always may. Own changes are refused by the callers (segregation of duties).
 */
const canApproveAsPo = (r: Pick<ConsumerLimitRow, 'approver_user_id' | 'updated_by' | 'created_by'>, u: AuthUser) => {
  const author = r.updated_by ?? r.created_by;
  return r.approver_user_id && r.approver_user_id !== author ? r.approver_user_id === u.id || u.roles.includes('ADMIN') : hasRole(u, PO);
};

function viewLimit(r: ConsumerLimitRow & Record<string, any>, user?: AuthUser) {
  const needsArch = r.above_ceiling.length > 0;
  const pending = r.approved_version !== null && r.approved_version !== r.version && r.status !== 'ENDED';
  const author = r.updated_by ?? r.created_by;
  let awaiting: 'PRODUCT_OWNER' | 'ARCHITECT' | null = null;
  if (r.status === 'SUBMITTED') awaiting = !r.po_approved_by ? 'PRODUCT_OWNER' : needsArch && !r.arch_approved_by ? 'ARCHITECT' : null;
  const canDecide =
    !!user && r.status === 'SUBMITTED' && author !== user.id &&
    ((!r.po_approved_by && canApproveAsPo(r, user)) || (needsArch && !r.arch_approved_by && hasRole(user, ARCH) && r.po_approved_by !== user.id));
  return {
    ...r,
    suspended: r.quota?.limit === 0,
    needsArchitect: needsArch,
    awaiting,
    pendingChange: pending,
    deployable: r.status !== 'ENDED' && !!r.approved_snapshot,
    expired: !!r.valid_to && new Date(r.valid_to) < new Date(),
    canDecide,
  };
}

// ======================================================================== service

export const trafficService = {
  // -------------------------------------------------------------- tiers
  listTiers: (all = false) => query(`SELECT * FROM traffic_tiers WHERE $1 OR active ORDER BY sort_order, code`, [all]),

  async createTier(input: any, user: AuthUser) {
    try {
      const t = await queryOne(
        `INSERT INTO traffic_tiers(code, name, description, quota_limit, quota_interval, quota_unit, spike, max_payload_kb, support_level, price, sort_order, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) RETURNING *`,
        [input.code, input.name, input.description ?? null, input.quotaLimit, input.quotaInterval, input.quotaUnit, input.spike ?? null, input.maxPayloadKb ?? null, input.supportLevel ?? null, input.price ?? null, input.sortOrder, user.id],
      );
      await history(null, { type: 'TIER', id: t!.id, ref: t!.code, action: 'CREATED', snapshot: t, actorId: user.id });
      await audit(user.id, 'TRAFFIC_TIER_CREATED', 'traffic_tier', t!.id, { code: input.code });
      return t;
    } catch (e) {
      if (isUniqueViolation(e)) throw Conflict(`Tier ${input.code} already exists`);
      throw e;
    }
  },

  async updateTier(id: string, input: any, user: AuthUser) {
    const t = await queryOne('SELECT * FROM traffic_tiers WHERE id=$1', [id]);
    if (!t) throw NotFound('Tier');
    const map: Record<string, string> = { name: 'name', description: 'description', quotaLimit: 'quota_limit', quotaInterval: 'quota_interval', quotaUnit: 'quota_unit', spike: 'spike', maxPayloadKb: 'max_payload_kb', supportLevel: 'support_level', price: 'price', sortOrder: 'sort_order', active: 'active' };
    const fields: Record<string, unknown> = { updated_by: user.id };
    for (const [k, col] of Object.entries(map)) if (input[k] !== undefined) fields[col] = input[k];
    const out = await updateRow(pool, 'traffic_tiers', id, fields);
    const changes = diff(t, out, Object.values(map));
    await history(null, { type: 'TIER', id, ref: t.code, action: 'UPDATED', snapshot: out, changes, actorId: user.id });
    await audit(user.id, 'TRAFFIC_TIER_UPDATED', 'traffic_tier', id, { code: t.code, fields: Object.keys(changes) });
    return out;
  },

  // -------------------------------------------------------------- context for the forms
  async proxies() {
    const [idx, rows] = await Promise.all([proxyIndex(), query<ProxyLimitsRow>(`${PL_SELECT} ORDER BY p.proxy_name`)]);
    const byName = new Map(rows.map((r) => [r.proxy_name, r]));
    const names = [...new Set([...idx.keys(), ...byName.keys()])].sort();
    return names.map((n) => {
      const p = idx.get(n);
      const r = byName.get(n);
      return {
        proxyName: n,
        title: p?.title ?? null,
        product: p?.product ?? null,
        productQuota: p?.productQuota ?? null,
        tier: p?.tier ?? null,
        trafficFramework: p?.trafficFramework ?? false,
        operations: p?.operations ?? [],
        heavyWithoutDefault: (p?.operations ?? []).filter((o) => o.heavy && !r?.approved_snapshot?.resources?.[o.operationId]?.default?.quota).map((o) => o.operationId),
        limits: r ? { id: r.id, status: r.status, version: r.version, approvedVersion: r.approved_version, apimTask: r.apim_task, updatedAt: r.updated_at, updatedBy: r.updated_by_name } : null,
      };
    });
  },

  async apps(user: AuthUser) {
    const [apps, idx] = await Promise.all([appIndex(), proxyIndex()]);
    const mineOnly = !hasRole(user, ...STAFF);
    return [...apps.values()]
      .filter((a) => a.activeClientIds.length && (!mineOnly || a.ownerUserId === user.id))
      .map((a) => ({
        app: a.app,
        consumerName: a.consumerName,
        owner: appOwner(a),
        products: a.products,
        activeKeys: a.activeClientIds.length,
        proxies: a.products.flatMap((p) => proxiesOfProduct(idx, p).map((x) => ({ proxy: x.proxy, product: p, operations: x.operations }))),
      }));
  },

  // -------------------------------------------------------------- proxy limits
  async getProxyLimits(proxyName: string) {
    const [idx, row] = await Promise.all([proxyIndex(), queryOne<ProxyLimitsRow>(`${PL_SELECT} WHERE p.proxy_name=$1`, [proxyName])]);
    const info = idx.get(proxyName) ?? null;
    if (!info && !row) throw NotFound(`Proxy ${proxyName}`);
    const doc = row?.limits ?? {};
    const checks = checkProxyLimits(withHeavy(doc, info), info?.productQuota);
    const [hist, live] = await Promise.all([
      row ? historyOf('PROXY_LIMITS', row.id) : Promise.resolve([]),
      query(`SELECT s.*, d.set_name FROM traffic_environment_state s LEFT JOIN traffic_deployments d ON d.id = s.deployment_id WHERE s.entry_key=$1 ORDER BY s.environment`, [`X.${proxyName}`]),
    ]);
    const consumers = await query(
      `SELECT id, app_name, level, operation_id, quota, spike, status, valid_to FROM traffic_consumer_limits WHERE proxy_name=$1 AND status <> 'ENDED' ORDER BY app_name`,
      [proxyName],
    );
    return {
      proxyName,
      info,
      limits: row ? { ...row, limits: withHeavy(row.limits, info), pendingChange: row.approved_version !== null && row.approved_version !== row.version, kvm: row.approved_snapshot ? { key: `X.${proxyName}`, value: proxyEntry(row.approved_snapshot) } : null } : null,
      checks,
      history: hist,
      environments: live,
      consumers,
    };
  },

  async saveProxyLimits(proxyName: string, input: { limits: ProxyLimitsDoc; apimTask: string; notes?: string }, user: AuthUser) {
    const idx = await proxyIndex();
    const info = idx.get(proxyName);
    if (!info) throw BadRequest(`Unknown proxy ${proxyName}: it needs a development request first`);
    const unknownOps = Object.keys(input.limits.resources ?? {}).filter((op) => !info.operations.some((o) => o.operationId === op));
    if (unknownOps.length) throw BadRequest(`Not operations of ${proxyName}: ${unknownOps.join(', ')}`);
    const limits = withHeavy(input.limits, info);
    const row = await queryOne<ProxyLimitsRow>('SELECT * FROM traffic_proxy_limits WHERE proxy_name=$1', [proxyName]);
    // ceilings come from backend capacity: only an architect sets them (F4.6)
    if (!hasRole(user, ARCH) && JSON.stringify(ceilingsOf(limits)) !== JSON.stringify(ceilingsOf(row?.limits ?? {})))
      throw Forbidden('Only an architect can set or change ceilings');
    if (!row) {
      const created = await withTx(async (db) => {
        const r = (await db.query(
          `INSERT INTO traffic_proxy_limits(proxy_name, limits, apim_task, notes, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$5) RETURNING *`,
          [proxyName, limits, input.apimTask, input.notes ?? null, user.id],
        )).rows[0];
        await history(db, { type: 'PROXY_LIMITS', id: r.id, ref: proxyName, version: 1, action: 'CREATED', apimTask: input.apimTask, snapshot: limits, actorId: user.id });
        return r;
      });
      await audit(user.id, 'TRAFFIC_PROXY_LIMITS_CREATED', 'traffic_proxy_limits', created.id, { proxyName, apimTask: input.apimTask });
      return this.getProxyLimits(proxyName);
    }
    if (row.status === 'SUBMITTED') throw InvalidState('The proxy limits are waiting for review – ask the architect to reject them before changing them');
    const changes = diff({ limits: row.limits, notes: row.notes }, { limits, notes: input.notes ?? null }, ['limits', 'notes']);
    if (!Object.keys(changes).length && row.apim_task === input.apimTask) return this.getProxyLimits(proxyName);
    const version = row.approved_version === row.version ? row.version + 1 : row.version;
    await withTx(async (db) => {
      await updateRow(db, 'traffic_proxy_limits', row.id, { limits, apim_task: input.apimTask, notes: input.notes ?? null, version, status: 'DRAFT', updated_by: user.id, review_comment: null });
      await history(db, { type: 'PROXY_LIMITS', id: row.id, ref: proxyName, version, action: 'UPDATED', apimTask: input.apimTask, snapshot: limits, changes, actorId: user.id });
    });
    await audit(user.id, 'TRAFFIC_PROXY_LIMITS_UPDATED', 'traffic_proxy_limits', row.id, { proxyName, apimTask: input.apimTask });
    return this.getProxyLimits(proxyName);
  },

  async submitProxyLimits(proxyName: string, user: AuthUser) {
    const row = await queryOne<ProxyLimitsRow>('SELECT * FROM traffic_proxy_limits WHERE proxy_name=$1', [proxyName]);
    if (!row) throw NotFound(`Proxy limits of ${proxyName}`);
    if (!['DRAFT', 'REJECTED'].includes(row.status)) throw InvalidState(`Only DRAFT or REJECTED proxy limits can be submitted (status ${row.status})`);
    const info = (await proxyIndex()).get(proxyName);
    const checks = checkProxyLimits(withHeavy(row.limits, info), info?.productQuota);
    if (checks.errors.length) throw BadRequest('The proxy limits cannot be submitted', checks.errors);
    await withTx(async (db) => {
      await updateRow(db, 'traffic_proxy_limits', row.id, { status: 'SUBMITTED', updated_by: user.id });
      await history(db, { type: 'PROXY_LIMITS', id: row.id, ref: proxyName, version: row.version, action: 'SUBMITTED', apimTask: row.apim_task, snapshot: row.limits, actorId: user.id });
    });
    await notifyRole(ARCH, `Proxy limits to review: ${proxyName}`, `${user.name} submitted the traffic defaults of ${proxyName} v${row.version} (${row.apim_task}).`, `/traffic/proxies/${proxyName}`);
    await audit(user.id, 'TRAFFIC_PROXY_LIMITS_SUBMITTED', 'traffic_proxy_limits', row.id, { proxyName });
    return this.getProxyLimits(proxyName);
  },

  async reviewProxyLimits(proxyName: string, decision: 'APPROVED' | 'REJECTED', comment: string | undefined, user: AuthUser) {
    const row = await queryOne<ProxyLimitsRow>('SELECT * FROM traffic_proxy_limits WHERE proxy_name=$1', [proxyName]);
    if (!row) throw NotFound(`Proxy limits of ${proxyName}`);
    if (row.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED proxy limits can be decided (status ${row.status})`);
    if (row.updated_by === user.id) throw Forbidden('You cannot approve your own change – another architect must decide');
    if (decision === 'REJECTED' && !comment) throw BadRequest('Give the reason for rejecting');
    await withTx(async (db) => {
      await updateRow(db, 'traffic_proxy_limits', row.id, {
        status: decision, reviewed_by: user.id, reviewed_at: new Date(), review_comment: comment ?? null,
        ...(decision === 'APPROVED' ? { approved_version: row.version, approved_snapshot: { ...row.limits, version: row.version } } : {}),
      });
      await history(db, { type: 'PROXY_LIMITS', id: row.id, ref: proxyName, version: row.version, action: decision, apimTask: row.apim_task, snapshot: row.limits, comment, actorId: user.id });
    });
    if (row.updated_by)
      await notify(row.updated_by, decision === 'APPROVED' ? `Proxy limits approved: ${proxyName}` : `Changes requested: ${proxyName} limits`,
        decision === 'APPROVED' ? `v${row.version} is approved. Deploy the set proxy-${proxyName} (Traffic & consumption → Traffic Deployments).` : comment!, `/traffic/proxies/${proxyName}`);
    await audit(user.id, `TRAFFIC_PROXY_LIMITS_${decision}`, 'traffic_proxy_limits', row.id, { proxyName, version: row.version });
    return this.getProxyLimits(proxyName);
  },

  /**
   * Development request approved (G2) with the traffic framework: start the proxy limits from the form – resource
   * quota overrides become resource defaults, heavy operations are flagged, the spike rate becomes backend protection.
   * Best effort and only once per proxy; the developer completes and submits them.
   */
  async seedFromDevRequest(devRequestId: string, actorId: string) {
    const r = await queryOne<any>(`SELECT r.config, r.assignee_id, d.spec_json FROM dev_requests r JOIN api_designs d ON d.id = r.design_id WHERE r.id=$1`, [devRequestId]);
    const c = r?.config;
    if (!c?.frameworks?.traffic || !c.proxyName) return null;
    if (await queryOne('SELECT 1 FROM traffic_proxy_limits WHERE proxy_name=$1', [c.proxyName])) return null;
    const heavy = heavyOperations(r.spec_json);
    const resources: ProxyLimitsDoc['resources'] = {};
    for (const x of c.resources ?? []) {
      if (x.enabled === false) continue;
      const q = x.quotaOverride ? { limit: x.quotaOverride.limit, interval: x.quotaOverride.interval, unit: x.quotaOverride.timeUnit } : undefined;
      if (q || heavy.has(x.operationId)) resources[x.operationId] = { ...(q ? { default: { quota: q } } : {}), ...(heavy.has(x.operationId) ? { heavy: true } : {}) };
    }
    const limits: ProxyLimitsDoc = { backend: { spike: c.traffic?.spikeArrest }, proxy: {}, resources };
    const task = `DEVREQ-${devRequestId.slice(0, 8)}`;
    const row = await queryOne(
      `INSERT INTO traffic_proxy_limits(proxy_name, limits, apim_task, notes, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$5)
       ON CONFLICT (proxy_name) DO NOTHING RETURNING id`,
      [c.proxyName, limits, task, 'Started from the development request – complete the defaults and submit them for architect approval.', actorId],
    );
    if (!row) return null;
    await history(null, { type: 'PROXY_LIMITS', id: row.id, ref: c.proxyName, version: 1, action: 'CREATED', apimTask: task, snapshot: limits, comment: 'Seeded from the development request', actorId });
    await notify(r.assignee_id, `Complete the traffic limits of ${c.proxyName}`, 'Your API uses the traffic framework. Review the proxy and resource defaults and submit them for architect approval.', `/traffic/proxies/${c.proxyName}`);
    return row.id as string;
  },

  // -------------------------------------------------------------- consumer limits
  async searchLimits(f: { status?: string[]; app?: string; proxy?: string; product?: string; task?: string; level?: string; awaitingMe?: boolean; expiring?: boolean }, user: AuthUser) {
    const where: string[] = [];
    const params: unknown[] = [];
    const p = (v: unknown) => (params.push(v), `$${params.length}`);
    if (!hasRole(user, ...STAFF)) where.push(`l.owner_user_id = ${p(user.id)}`); // consumers see their own apps only
    if (f.status?.length) where.push(`l.status = ANY(${p(f.status)}::text[])`);
    if (f.app) where.push(`l.app_name ILIKE '%' || ${p(f.app)} || '%'`);
    if (f.proxy) where.push(`l.proxy_name = ${p(f.proxy)}`);
    if (f.product) where.push(`l.product_name = ${p(f.product)}`);
    if (f.level) where.push(`l.level = ${p(f.level)}`);
    if (f.task) where.push(`(l.apim_task = ${p(f.task)} OR EXISTS (SELECT 1 FROM traffic_history h WHERE h.entity_id = l.id AND h.apim_task = $${params.length}))`);
    if (f.expiring) where.push(`l.status = 'APPROVED' AND l.valid_to IS NOT NULL AND l.valid_to < now() + interval '7 days'`);
    const rows = await query<ConsumerLimitRow>(`${CL_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY l.updated_at DESC LIMIT 500`, params);
    const out = rows.map((r) => viewLimit(r, user));
    return f.awaitingMe ? out.filter((r) => r.canDecide) : out;
  },

  async getLimit(id: string, user: AuthUser) {
    const r = await getLimit(id);
    if (!r) throw NotFound('Consumer limit');
    if (!hasRole(user, ...STAFF) && r.owner_user_id !== user.id) throw Forbidden();
    const app = (await appIndex([r.app_name])).get(r.app_name);
    const keys = (app?.activeClientIds ?? []).map((id) => `C.${id}`);
    const [hist, live] = await Promise.all([
      historyOf('CONSUMER_LIMIT', id),
      keys.length ? query(`SELECT s.*, d.set_name FROM traffic_environment_state s LEFT JOIN traffic_deployments d ON d.id = s.deployment_id WHERE s.entry_key = ANY($1::text[]) ORDER BY s.environment`, [keys]) : Promise.resolve([]),
    ]);
    const entry = consumerEntry(r.consumer_name, await approvedOverridesOf(r.app_name));
    return { ...viewLimit(r, user), history: hist, environments: live, kvm: entry ? { keys, value: entry } : null, canEnd: r.status !== 'ENDED' && (hasRole(user, PO, ARCH, 'SECURITY') || r.created_by === user.id) };
  },

  /** Preview for the editor: ceilings, consistency warnings, window problems and the approvals needed. */
  async previewLimit(input: ConsumerLimitInput, excludeId?: string) {
    const lf = limitFields(input);
    const a = await assess({ app: input.appName, level: input.level, product: input.productName, proxy: input.proxyName, operation: input.operationId, quota: lf.quota, spike: lf.spike, excludeId });
    return { ...a, windowProblems: checkWindow({ temporary: input.temporary, validFrom: input.validFrom, validTo: input.validTo }), approvals: a.aboveCeiling.length ? ['PRODUCT_OWNER', 'ARCHITECT'] : ['PRODUCT_OWNER'] };
  },

  async createLimit(input: ConsumerLimitInput, user: AuthUser, opts: { source?: string; sourceRequestId?: string } = {}) {
    const [apps, idx] = await Promise.all([appIndex([input.appName]), proxyIndex()]);
    const app = apps.get(input.appName);
    if (!app || !app.activeClientIds.length) throw BadRequest(`Unknown app ${input.appName} (no active credential)`);
    checkTarget(app, idx, input);
    const win = checkWindow({ temporary: input.temporary, validFrom: input.validFrom, validTo: input.validTo });
    if (win.length) throw BadRequest(win.join('; '));
    const lf = limitFields(input);
    const t = { level: input.level, product: input.level === 'PRODUCT' ? input.productName! : null, proxy: input.level !== 'PRODUCT' ? input.proxyName! : null, operation: input.level === 'RESOURCE' ? input.operationId! : null };
    const a = await assess({ app: input.appName, ...t, ...lf }, idx);
    const key = targetKey(t);
    try {
      const row = await withTx(async (db) => {
        const r = (await db.query(
          `INSERT INTO traffic_consumer_limits(app_name, consumer_name, developer_email, app_group, owner_user_id, level, product_name, proxy_name, operation_id,
             target_key, quota, spike, temporary, valid_from, valid_to, reason, apim_task, source, source_request_id, above_ceiling, warnings, approver_user_id,
             created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$23) RETURNING *`,
          [app.app, app.consumerName, app.developerEmail, app.appGroup, app.ownerUserId, t.level, t.product, t.proxy, t.operation, key, lf.quota, lf.spike,
           input.temporary, input.validFrom ?? null, input.validTo ?? null, input.reason, input.apimTask, opts.source ?? 'PORTAL', opts.sourceRequestId ?? null,
           a.aboveCeiling, a.warnings, approverFor(idx, t), user.id],
        )).rows[0] as ConsumerLimitRow;
        await history(db, { type: 'CONSUMER_LIMIT', id: r.id, ref: `${app.app} ${key}`, version: 1, action: 'CREATED', apimTask: input.apimTask, snapshot: overrideSnapshot(r), comment: input.reason, actorId: user.id });
        return r;
      });
      await audit(user.id, 'TRAFFIC_LIMIT_CREATED', 'traffic_consumer_limit', row.id, { app: app.app, target: key, apimTask: input.apimTask });
      return row;
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError(409, 'DUPLICATE_TRAFFIC_LIMIT', `App ${app.app} already has a limit on ${key}: change that one, or end it first`, { app: app.app, target: key });
      throw e;
    }
  },

  async updateLimit(id: string, input: ConsumerLimitUpdate, user: AuthUser) {
    const r = await getLimit(id);
    if (!r) throw NotFound('Consumer limit');
    if (r.status === 'SUBMITTED') throw InvalidState('The limit is waiting for approval – ask the approver to reject it before changing it');
    if (r.status === 'ENDED') throw InvalidState('Ended limits cannot be changed – create a new one');
    const win = checkWindow({ temporary: input.temporary, validFrom: input.validFrom, validTo: input.validTo });
    if (win.length) throw BadRequest(win.join('; '));
    const lf = limitFields(input);
    if (!lf.quota && !lf.spike) throw BadRequest('Give a quota and/or a spike arrest rate, or suspend');
    const a = await assess({ app: r.app_name, level: r.level, product: r.product_name, proxy: r.proxy_name, operation: r.operation_id, ...lf, excludeId: id });
    const after = { quota: lf.quota, spike: lf.spike, temporary: input.temporary, valid_from: iso(input.validFrom), valid_to: iso(input.validTo), reason: input.reason };
    const before = { quota: r.quota, spike: r.spike, temporary: r.temporary, valid_from: iso(r.valid_from), valid_to: iso(r.valid_to), reason: r.reason };
    const changes = diff(before, after, Object.keys(after));
    if (!Object.keys(changes).length && r.apim_task === input.apimTask) return this.getLimit(id, user);
    const version = r.approved_version === r.version ? r.version + 1 : r.version;
    await withTx(async (db) => {
      const out = await updateRow(db, 'traffic_consumer_limits', id, {
        ...after, apim_task: input.apimTask, version, status: 'DRAFT', above_ceiling: a.aboveCeiling, warnings: a.warnings,
        po_approved_by: null, po_approved_at: null, arch_approved_by: null, arch_approved_at: null, review_comment: null, updated_by: user.id, expiry_notified: null,
      });
      await history(db, { type: 'CONSUMER_LIMIT', id, ref: `${r.app_name} ${r.target_key}`, version, action: 'UPDATED', apimTask: input.apimTask, snapshot: overrideSnapshot(out), changes, actorId: user.id });
    });
    await audit(user.id, 'TRAFFIC_LIMIT_UPDATED', 'traffic_consumer_limit', id, { fields: Object.keys(changes), apimTask: input.apimTask });
    return this.getLimit(id, user);
  },

  async submitLimit(id: string, user: AuthUser) {
    const r = await getLimit(id);
    if (!r) throw NotFound('Consumer limit');
    if (!['DRAFT', 'REJECTED'].includes(r.status)) throw InvalidState(`Only DRAFT or REJECTED limits can be submitted (status ${r.status})`);
    const win = checkWindow({ temporary: r.temporary, validFrom: r.valid_from, validTo: r.valid_to });
    if (win.length) throw BadRequest(win.join('; '));
    // re-check against the latest approved ceilings and defaults
    const a = await assess({ app: r.app_name, level: r.level, product: r.product_name, proxy: r.proxy_name, operation: r.operation_id, quota: r.quota, spike: r.spike, excludeId: id });
    await withTx(async (db) => {
      await updateRow(db, 'traffic_consumer_limits', id, { status: 'SUBMITTED', above_ceiling: a.aboveCeiling, warnings: a.warnings, po_approved_by: null, po_approved_at: null, arch_approved_by: null, arch_approved_at: null, updated_by: user.id });
      await history(db, { type: 'CONSUMER_LIMIT', id, ref: `${r.app_name} ${r.target_key}`, version: r.version, action: 'SUBMITTED', apimTask: r.apim_task, snapshot: overrideSnapshot(r), actorId: user.id });
    });
    const what = `${r.quota?.limit === 0 ? 'Suspension' : 'Limit'} for ${r.app_name} on ${r.target_key.replace(/^\w+:/, '')}`;
    const body = `${user.name}: ${fmtQuota(r.quota)}${r.spike ? `, spike ${r.spike}` : ''}${r.valid_to ? ` until ${new Date(r.valid_to).toISOString().slice(0, 10)}` : ''} (${r.apim_task}). ${r.reason}`
      + (a.aboveCeiling.length ? ` Above the ceiling – an architect approves after you.` : '');
    // the architect is asked once the product owner has approved (approveLimit): approvals run in that order
    if (r.approver_user_id && r.approver_user_id !== user.id) await notify(r.approver_user_id, `Approve consumer limit: ${r.app_name}`, `${what}. ${body}`, `/traffic/consumers/${id}`);
    else await notifyRole(PO, `Approve consumer limit: ${r.app_name}`, `${what}. ${body}`, `/traffic/consumers/${id}`);
    await audit(user.id, 'TRAFFIC_LIMIT_SUBMITTED', 'traffic_consumer_limit', id, { aboveCeiling: a.aboveCeiling.length > 0 });
    return this.getLimit(id, user);
  },

  /** One approval step per call: the product owner's, then (above the ceiling) an architect's. Never your own change. */
  async approveLimit(id: string, comment: string | undefined, user: AuthUser) {
    const r = await getLimit(id);
    if (!r) throw NotFound('Consumer limit');
    if (r.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED limits can be approved (status ${r.status})`);
    if ((r.updated_by ?? r.created_by) === user.id) throw Forbidden('Segregation of duties: you cannot approve your own change');
    const needsArch = r.above_ceiling.length > 0;
    let step: 'po' | 'arch';
    if (!r.po_approved_by && canApproveAsPo(r, user)) step = 'po';
    else if (needsArch && !r.arch_approved_by && hasRole(user, ARCH)) {
      if (r.po_approved_by === user.id) throw Forbidden('The architect approval must come from another person');
      step = 'arch';
    } else throw Forbidden(r.po_approved_by ? 'Waiting for an architect (the limit is above the ceiling)' : "Only the API's product owner approves consumer limits");
    const poDone = step === 'po' || !!r.po_approved_by;
    const archDone = !needsArch || step === 'arch' || !!r.arch_approved_by;
    const final = poDone && archDone;
    const snap = overrideSnapshot(r);
    await withTx(async (db) => {
      await updateRow(db, 'traffic_consumer_limits', id, {
        ...(step === 'po' ? { po_approved_by: user.id, po_approved_at: new Date() } : { arch_approved_by: user.id, arch_approved_at: new Date() }),
        ...(final ? { status: 'APPROVED', approved_version: r.version, approved_snapshot: snap, review_comment: comment ?? null } : {}),
      });
      await history(db, { type: 'CONSUMER_LIMIT', id, ref: `${r.app_name} ${r.target_key}`, version: r.version, action: final ? 'APPROVED' : 'PARTLY_APPROVED', apimTask: r.apim_task, snapshot: snap, comment: `${step === 'po' ? 'Product owner' : 'Architect'} approval${comment ? `: ${comment}` : ''}`, actorId: user.id });
    });
    if (final) {
      const author = r.updated_by ?? r.created_by;
      const msg = `${r.app_name} ${r.target_key} v${r.version} is approved. Deploy the set consumer-${r.app_name} (Traffic & consumption → Traffic Deployments) to make it live.`;
      if (author) await notify(author, `Consumer limit approved: ${r.app_name}`, msg, `/traffic/consumers/${id}`);
      if (r.owner_user_id && r.owner_user_id !== author) await notify(r.owner_user_id, `Your limit changed: ${r.app_name}`, `A new limit was approved for ${r.target_key.replace(/^\w+:/, '')}. It is live once the API team deploys it.`, `/traffic/my-limits`);
    } else if (needsArch && !r.arch_approved_by) await notifyRole(ARCH, `Above ceiling – approve consumer limit: ${r.app_name}`, `The product owner approved; the limit is above the ceiling: ${r.above_ceiling.join('; ')}`, `/traffic/consumers/${id}`);
    await audit(user.id, final ? 'TRAFFIC_LIMIT_APPROVED' : 'TRAFFIC_LIMIT_PARTLY_APPROVED', 'traffic_consumer_limit', id, { step });
    return this.getLimit(id, user);
  },

  async rejectLimit(id: string, comment: string, user: AuthUser) {
    const r = await getLimit(id);
    if (!r) throw NotFound('Consumer limit');
    if (r.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED limits can be rejected (status ${r.status})`);
    if ((r.updated_by ?? r.created_by) === user.id) throw Forbidden('Segregation of duties: you cannot decide your own change');
    if (!canApproveAsPo(r, user) && !(r.above_ceiling.length && hasRole(user, ARCH))) throw Forbidden("Only the API's product owner (or an architect, above the ceiling) decides");
    await withTx(async (db) => {
      await updateRow(db, 'traffic_consumer_limits', id, { status: 'REJECTED', review_comment: comment, po_approved_by: null, po_approved_at: null, arch_approved_by: null, arch_approved_at: null });
      await history(db, { type: 'CONSUMER_LIMIT', id, ref: `${r.app_name} ${r.target_key}`, version: r.version, action: 'REJECTED', apimTask: r.apim_task, snapshot: overrideSnapshot(r), comment, actorId: user.id });
    });
    const author = r.updated_by ?? r.created_by;
    if (author) await notify(author, `Consumer limit rejected: ${r.app_name}`, comment, `/traffic/consumers/${id}`);
    await audit(user.id, 'TRAFFIC_LIMIT_REJECTED', 'traffic_consumer_limit', id, { comment });
    return this.getLimit(id, user);
  },

  /** Ends (or withdraws) a limit: the default applies again after the next deployment of the consumer's set. */
  async endLimit(id: string, input: { apimTask: string; comment: string }, user: AuthUser) {
    const r = await getLimit(id);
    if (!r) throw NotFound('Consumer limit');
    if (r.status === 'ENDED') throw InvalidState('Already ended');
    if (!hasRole(user, PO, ARCH, 'SECURITY') && r.created_by !== user.id) throw Forbidden();
    await withTx(async (db) => {
      await updateRow(db, 'traffic_consumer_limits', id, { status: 'ENDED', ended_at: new Date(), apim_task: input.apimTask, updated_by: user.id });
      await history(db, { type: 'CONSUMER_LIMIT', id, ref: `${r.app_name} ${r.target_key}`, version: r.version, action: 'ENDED', apimTask: input.apimTask, snapshot: overrideSnapshot(r), comment: input.comment, actorId: user.id });
    });
    await audit(user.id, 'TRAFFIC_LIMIT_ENDED', 'traffic_consumer_limit', id, { apimTask: input.apimTask });
    return this.getLimit(id, user);
  },

  /**
   * Security, during an incident (RG07): suspend a consumer at once (approved immediately, 403 TRAFFIC.SUSPENDED once
   * deployed). An open limit on the same target is ended. The product owner is informed and can end the suspension later.
   */
  async emergencySuspend(input: { appName: string; level: 'PRODUCT' | 'PROXY' | 'RESOURCE'; productName?: string; proxyName?: string; operationId?: string; reason: string; apimTask: string }, user: AuthUser) {
    const [apps, idx] = await Promise.all([appIndex([input.appName]), proxyIndex()]);
    const app = apps.get(input.appName);
    if (!app || !app.activeClientIds.length) throw BadRequest(`Unknown app ${input.appName}`);
    checkTarget(app, idx, input);
    const t = { level: input.level, product: input.level === 'PRODUCT' ? input.productName! : null, proxy: input.level !== 'PRODUCT' ? input.proxyName! : null, operation: input.level === 'RESOURCE' ? input.operationId! : null };
    const key = targetKey(t);
    const quota: Quota = { limit: 0, interval: 1, unit: 'minute' };
    const id = await withTx(async (db) => {
      const open = (await db.query(`SELECT * FROM traffic_consumer_limits WHERE app_name=$1 AND target_key=$2 AND status <> 'ENDED'`, [app.app, key])).rows[0];
      if (open) {
        await updateRow(db, 'traffic_consumer_limits', open.id, { status: 'ENDED', ended_at: new Date(), updated_by: user.id });
        await history(db, { type: 'CONSUMER_LIMIT', id: open.id, ref: `${app.app} ${key}`, version: open.version, action: 'ENDED', apimTask: input.apimTask, comment: 'Replaced by an emergency suspension', actorId: user.id });
      }
      const r = (await db.query(
        `INSERT INTO traffic_consumer_limits(app_name, consumer_name, developer_email, app_group, owner_user_id, level, product_name, proxy_name, operation_id,
           target_key, quota, reason, apim_task, source, status, approved_version, approver_user_id, po_approved_by, po_approved_at, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'EMERGENCY','APPROVED',1,$14,$15,now(),$15,$15) RETURNING *`,
        [app.app, app.consumerName, app.developerEmail, app.appGroup, app.ownerUserId, t.level, t.product, t.proxy, t.operation, key, quota, input.reason, input.apimTask, approverFor(idx, t), user.id],
      )).rows[0] as ConsumerLimitRow;
      const snap = overrideSnapshot(r);
      await db.query('UPDATE traffic_consumer_limits SET approved_snapshot=$2 WHERE id=$1', [r.id, snap]);
      await history(db, { type: 'CONSUMER_LIMIT', id: r.id, ref: `${app.app} ${key}`, version: 1, action: 'SUSPENDED', apimTask: input.apimTask, snapshot: snap, comment: `Emergency suspension by Security: ${input.reason}`, actorId: user.id });
      return r.id as string;
    });
    const approver = approverFor(idx, t);
    const msg = `${user.name} (Security) suspended ${app.app} on ${key.replace(/^\w+:/, '')}: ${input.reason}. Deploy consumer-${app.app}; end the suspension when the incident is closed.`;
    if (approver) await notify(approver, `Consumer suspended: ${app.app}`, msg, `/traffic/consumers/${id}`);
    else await notifyRole(PO, `Consumer suspended: ${app.app}`, msg, `/traffic/consumers/${id}`);
    await audit(user.id, 'TRAFFIC_EMERGENCY_SUSPENSION', 'traffic_consumer_limit', id, { app: app.app, target: key, apimTask: input.apimTask });
    return this.getLimit(id, user);
  },

  /**
   * A consumer quota request (My Apps → Request higher quota) approved by the product owner becomes an approved
   * product-level consumer limit (the product owner's approval is the approval of the limit). An open limit on the
   * same product is ended (superseded).
   */
  async fromQuotaRequest(req: { id: string; app_name: string; api_product: string; requested_limit: number; time_unit: string; valid_to: string | null; justification: string | null; requester_id: string }, user: AuthUser) {
    const [apps, idx] = await Promise.all([appIndex([req.app_name]), proxyIndex()]);
    const app = apps.get(req.app_name);
    if (!app) return null;
    const key = `product:${req.api_product}`;
    const quota: Quota = { limit: req.requested_limit, interval: 1, unit: req.time_unit as Quota['unit'] };
    const task = `QUOTA-${req.id.slice(0, 8)}`;
    const a = await assess({ app: app.app, level: 'PRODUCT', product: req.api_product, quota }, idx);
    const id = await withTx(async (db) => {
      const open = (await db.query(`SELECT * FROM traffic_consumer_limits WHERE app_name=$1 AND target_key=$2 AND status <> 'ENDED'`, [app.app, key])).rows[0];
      if (open) {
        await updateRow(db, 'traffic_consumer_limits', open.id, { status: 'ENDED', ended_at: new Date(), updated_by: user.id });
        await history(db, { type: 'CONSUMER_LIMIT', id: open.id, ref: `${app.app} ${key}`, version: open.version, action: 'ENDED', apimTask: task, comment: 'Superseded by an approved quota request', actorId: user.id });
      }
      const r = (await db.query(
        `INSERT INTO traffic_consumer_limits(app_name, consumer_name, developer_email, app_group, owner_user_id, level, product_name, target_key, quota,
           temporary, valid_to, reason, apim_task, source, source_request_id, status, approved_version, warnings, approver_user_id, po_approved_by, po_approved_at, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,'PRODUCT',$6,$7,$8,$9,$10,$11,$12,'CONSUMER_REQUEST',$13,'APPROVED',1,$14,$15,$16,now(),$17,$17) RETURNING *`,
        [app.app, app.consumerName, app.developerEmail, app.appGroup, app.ownerUserId, req.api_product, key, quota, !!req.valid_to, req.valid_to,
         req.justification ?? 'Consumer quota request', task, req.id, a.warnings, approverFor(idx, { level: 'PRODUCT', product: req.api_product }), user.id, req.requester_id],
      )).rows[0] as ConsumerLimitRow;
      const snap = overrideSnapshot(r);
      await db.query('UPDATE traffic_consumer_limits SET approved_snapshot=$2 WHERE id=$1', [r.id, snap]);
      await db.query('UPDATE consumer_change_requests SET traffic_limit_id=$2 WHERE id=$1', [req.id, r.id]);
      await history(db, { type: 'CONSUMER_LIMIT', id: r.id, ref: `${app.app} ${key}`, version: 1, action: 'APPROVED', apimTask: task, snapshot: snap, comment: 'Quota request approved by the product owner', actorId: user.id });
      return r.id as string;
    });
    await audit(user.id, 'TRAFFIC_LIMIT_FROM_QUOTA_REQUEST', 'traffic_consumer_limit', id, { request: req.id });
    return id;
  },

  // -------------------------------------------------------------- consumer view
  /** Effective limits of an app per product / proxy / operation (what sf-traffic-policy-v1 enforces once deployed). */
  async effectiveForApp(appName: string, user: AuthUser) {
    const [apps, idx] = await Promise.all([appIndex([appName]), proxyIndex()]);
    const app = apps.get(appName);
    if (!app) throw NotFound(`App ${appName}`);
    if (!hasRole(user, ...STAFF) && app.ownerUserId !== user.id) throw Forbidden();
    const consumer = consumerEntry(app.consumerName, await approvedOverridesOf(appName));
    const rows: any[] = [];
    for (const product of app.products)
      for (const p of proxiesOfProduct(idx, product)) {
        const snap = await approvedProxyLimits(p.proxy);
        const x = snap ? proxyEntry(snap) : null;
        const base = { clientId: 'client', product, proxy: p.proxy, consumer, proxyLimits: x, productQuota: p.productQuota, productSpike: p.productSpike };
        const proxyLevel = resolveEffective({ ...base, operation: '' });
        rows.push({ product, proxy: p.proxy, operation: null, levels: proxyLevel.levels, suspended: proxyLevel.suspended });
        for (const o of p.operations) {
          const e = resolveEffective({ ...base, operation: o.operationId });
          if (e.levels.RESOURCE.quota || e.levels.RESOURCE.spike || e.suspended === 'RESOURCE')
            rows.push({ product, proxy: p.proxy, operation: o.operationId, verb: o.verb, path: o.path, levels: e.levels, suspended: e.suspended });
        }
      }
    const limits = await query(`SELECT id, level, target_key, quota, spike, status, valid_to, temporary FROM traffic_consumer_limits WHERE app_name=$1 AND status <> 'ENDED' ORDER BY target_key`, [appName]);
    return { app: appName, consumerName: app.consumerName, products: app.products, rows, limits };
  },

  async myLimits(user: AuthUser) {
    const apps = [...(await appIndex()).values()].filter((a) => a.ownerUserId === user.id && a.activeClientIds.length);
    return Promise.all(apps.map((a) => this.effectiveForApp(a.app, user)));
  },

  /** APIM task view: every tier, proxy limit and consumer limit change of one task. */
  async taskDetail(task: string) {
    const rows = await query(
      `SELECT h.entity_type, h.entity_id, h.ref, h.version, h.action, h.changes, h.comment, h.created_at, u.name AS actor_name
       FROM traffic_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.apim_task=$1 ORDER BY h.created_at`,
      [task],
    );
    if (!rows.length) throw NotFound(`APIM task ${task}`);
    return { task, changes: rows };
  },

  /** Scheduled (every 6 h): tell the approver and author about temporary limits ending within 7 days and ended ones. */
  async expiryNotices() {
    const rows = await query<ConsumerLimitRow>(
      `SELECT * FROM traffic_consumer_limits WHERE status='APPROVED' AND valid_to IS NOT NULL AND valid_to < now() + interval '7 days'
         AND coalesce(expiry_notified,'') <> CASE WHEN valid_to < now() THEN 'EXPIRED' ELSE 'SOON' END`,
    );
    for (const r of rows) {
      const expired = new Date(r.valid_to!) < new Date();
      const title = expired ? `Limit expired: ${r.app_name}` : `Limit ends soon: ${r.app_name}`;
      const body = expired
        ? `${r.target_key} ended on ${new Date(r.valid_to!).toISOString().slice(0, 10)}; the default applies again. End the limit in the portal to clean it up, or renew it.`
        : `${r.target_key} ends on ${new Date(r.valid_to!).toISOString().slice(0, 10)}. Renew it (new end date, max 90 days) if it is still needed.`;
      for (const u of new Set([r.approver_user_id, r.created_by, r.owner_user_id].filter((x): x is string => !!x))) await notify(u, title, body, `/traffic/consumers/${r.id}`);
      await query('UPDATE traffic_consumer_limits SET expiry_notified=$2 WHERE id=$1', [r.id, expired ? 'EXPIRED' : 'SOON']);
    }
    return rows.length;
  },
};

/** Heavy flags always follow the OAS (x-traffic-class: heavy), whatever the form sent. */
function withHeavy(doc: ProxyLimitsDoc, info?: ProxyInfo | null): ProxyLimitsDoc {
  if (!info) return doc;
  const resources = { ...(doc.resources ?? {}) };
  for (const o of info.operations) {
    const r = { ...(resources[o.operationId] ?? {}) };
    if (o.heavy) r.heavy = true;
    else delete r.heavy;
    if (Object.keys(r).length) resources[o.operationId] = r;
    else delete resources[o.operationId];
  }
  return { ...doc, resources };
}

function ceilingsOf(doc: ProxyLimitsDoc) {
  return {
    proxy: doc.proxy?.ceiling ?? null,
    resources: Object.fromEntries(Object.entries(doc.resources ?? {}).filter(([, r]) => r.ceiling).map(([op, r]) => [op, r.ceiling]).sort(([a], [b]) => String(a).localeCompare(String(b)))),
  };
}
