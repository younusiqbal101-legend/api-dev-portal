/**
 * Traffic & Consumption framework (F4) – pure helpers, unit tested.
 *
 * A limit is a quota (count per interval) and/or a spike arrest rate. It exists at three levels:
 *   PRODUCT  – all calls of a consumer through one API product        counter  <client_id>:<product>
 *   PROXY    – all calls of a consumer to one proxy                    counter  <client_id>:<proxy>
 *   RESOURCE – calls of a consumer to one operation (operationId)      counter  <client_id>:<proxy>:<operationId>
 * Per level the most specific source wins: consumer override (inside its validity window) → default → none.
 *   product default  = the API product's own quota (tier) + product attribute traffic.spike
 *   proxy / resource = the approved proxy limits (KVM entry X.<proxy>)
 * All levels apply together; the first exhausted limit returns 429. A quota of 0 suspends the consumer (403).
 *
 * The KVM entries built here are the contract with sharedflows/sf-traffic-policy-v1 (traffic-resolve.js):
 *   C.<client_id>  all approved overrides of one consumer app (written for every active credential of the app)
 *   X.<proxy>      proxy / resource defaults, ceilings and the backend protection rate of one proxy
 */
import crypto from 'node:crypto';

export const TIME_UNITS = ['minute', 'hour', 'day', 'month'] as const;
export type TimeUnit = (typeof TIME_UNITS)[number];
export const LEVELS = ['PRODUCT', 'PROXY', 'RESOURCE'] as const;
export type Level = (typeof LEVELS)[number];

export interface Quota {
  limit: number;
  interval: number;
  unit: TimeUnit;
}
/** A limit: quota and/or spike arrest rate ("200ps" = per second, "600pm" = per minute). */
export interface LimitSpec {
  quota?: Quota;
  spike?: string;
}

export const SPIKE_RE = /^[1-9]\d{0,6}(ps|pm)$/;
const UNIT_MINUTES: Record<TimeUnit, number> = { minute: 1, hour: 60, day: 1440, month: 43200 /* 30 days */ };

export const windowMinutes = (q: Pick<Quota, 'interval' | 'unit'>) => Math.max(1, q.interval) * UNIT_MINUTES[q.unit];

/** Spike arrest rate in calls per second (null when not a valid rate). */
export function spikePerSecond(rate: string | undefined | null): number | null {
  const m = rate ? /^(\d+)(ps|pm)$/.exec(rate) : null;
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'ps' ? n : n / 60;
}

export const fmtQuota = (q?: Quota | null) =>
  !q ? '–' : q.limit === 0 ? 'suspended' : `${q.limit.toLocaleString('en-US')} / ${q.interval > 1 ? `${q.interval} ` : ''}${q.unit}${q.interval > 1 ? 's' : ''}`;

/**
 * Can the lower-level quota never be reached because a higher level allows fewer calls?
 * Within one window of the lower quota, the higher one allows at most limit × ceil(lowerWindow / upperWindow) calls.
 * Example: a resource quota of 50,000 / day under a product quota of 10,000 / day has no effect.
 */
export function unreachable(lower: Quota, upper: Quota): boolean {
  if (lower.limit === 0 || upper.limit === 0) return false; // suspension is not a consistency problem
  const windows = Math.ceil(windowMinutes(lower) / windowMinutes(upper));
  return lower.limit >= upper.limit * windows;
}

/** Is the quota above the ceiling? Both are compared over the ceiling's window. */
export function quotaAboveCeiling(q: Quota, ceiling: Quota): boolean {
  if (q.limit === 0) return false;
  return (q.limit * windowMinutes(ceiling)) / windowMinutes(q) > ceiling.limit;
}

export function limitAboveCeiling(l: LimitSpec, ceiling?: LimitSpec | null): string[] {
  const out: string[] = [];
  if (!ceiling) return out;
  if (l.quota && ceiling.quota && quotaAboveCeiling(l.quota, ceiling.quota)) out.push(`quota ${fmtQuota(l.quota)} is above the ceiling ${fmtQuota(ceiling.quota)}`);
  const s = spikePerSecond(l.spike);
  const cs = spikePerSecond(ceiling.spike);
  if (s !== null && cs !== null && s > cs) out.push(`spike arrest ${l.spike} is above the ceiling ${ceiling.spike}`);
  return out;
}

// ---------------------------------------------------------------- proxy limits (defaults + ceilings)

export interface ResourceLimits {
  default?: LimitSpec;
  ceiling?: LimitSpec;
  /** operation marked x-traffic-class: heavy in the OAS – must have a resource default */
  heavy?: boolean;
}
export interface ProxyLimitsDoc {
  /** global backend protection, independent of the consumer (SpikeArrest keyed on the proxy) */
  backend?: { spike?: string };
  proxy?: { default?: LimitSpec; ceiling?: LimitSpec };
  resources?: Record<string, ResourceLimits>;
}

const isEmpty = (l?: LimitSpec | null) => !l || (!l.quota && !l.spike);
const clean = (l?: LimitSpec | null): LimitSpec | undefined => (isEmpty(l) ? undefined : { ...(l!.quota ? { quota: l!.quota } : {}), ...(l!.spike ? { spike: l!.spike } : {}) });

/** Problems that block submitting proxy limits, and warnings shown to the reviewer. */
export function checkProxyLimits(doc: ProxyLimitsDoc, productQuota?: Quota | null) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const proxyDefault = doc.proxy?.default;
  const pairs: [string, LimitSpec | undefined, LimitSpec | undefined][] = [
    ['proxy', proxyDefault, doc.proxy?.ceiling],
    ...Object.entries(doc.resources ?? {}).map(([op, r]) => [`resource ${op}`, r.default, r.ceiling] as [string, LimitSpec | undefined, LimitSpec | undefined]),
  ];
  for (const [what, def, ceiling] of pairs) {
    if (def?.quota?.limit === 0) errors.push(`The ${what} default cannot be 0 – suspend single consumers with a consumer limit instead`);
    if (def) for (const p of limitAboveCeiling(def, ceiling)) errors.push(`The ${what} default ${p}`);
  }
  for (const [op, r] of Object.entries(doc.resources ?? {})) {
    if (r.heavy && !r.default?.quota) errors.push(`Operation ${op} is marked x-traffic-class: heavy and needs a resource default quota`);
    if (r.default?.quota && proxyDefault?.quota && unreachable(r.default.quota, proxyDefault.quota))
      warnings.push(`The resource default of ${op} (${fmtQuota(r.default.quota)}) can never be reached under the proxy default (${fmtQuota(proxyDefault.quota)})`);
    if (r.default?.quota && productQuota && unreachable(r.default.quota, productQuota))
      warnings.push(`The resource default of ${op} (${fmtQuota(r.default.quota)}) can never be reached under the product quota (${fmtQuota(productQuota)})`);
  }
  if (proxyDefault?.quota && productQuota && unreachable(proxyDefault.quota, productQuota))
    warnings.push(`The proxy default (${fmtQuota(proxyDefault.quota)}) can never be reached under the product quota (${fmtQuota(productQuota)})`);
  if (!doc.backend?.spike) warnings.push('No backend protection rate: the generated FlowCallout fallback rate is used');
  return { errors, warnings };
}

// ---------------------------------------------------------------- consumer limits (overrides)

export interface ConsumerLimitTarget {
  level: Level;
  product?: string | null;
  proxy?: string | null;
  operation?: string | null;
}

/** Unique key of what an override applies to: product:<p> | proxy:<p> | resource:<proxy>:<operationId>. */
export function targetKey(t: ConsumerLimitTarget): string {
  if (t.level === 'PRODUCT') return `product:${t.product}`;
  if (t.level === 'PROXY') return `proxy:${t.proxy}`;
  return `resource:${t.proxy}:${t.operation}`;
}

export interface OverrideSnapshot extends ConsumerLimitTarget, LimitSpec {
  validFrom?: string | null;
  validTo?: string | null;
  version: number;
}

export const isSuspension = (l: LimitSpec) => l.quota?.limit === 0;

/** Is the override in force at the given time? */
export function inWindow(o: { validFrom?: string | null; validTo?: string | null }, now = new Date()) {
  if (o.validFrom && new Date(o.validFrom) > now) return false;
  if (o.validTo && new Date(o.validTo) < now) return false;
  return true;
}

export const MAX_TEMPORARY_DAYS = 90;

/** Rules for the validity window (F4.7: a temporary override has an end date, at most 90 days, renewable). */
export function checkWindow(o: { temporary: boolean; validFrom?: string | null; validTo?: string | null }, now = new Date()): string[] {
  const out: string[] = [];
  const from = o.validFrom ? new Date(o.validFrom) : null;
  const to = o.validTo ? new Date(o.validTo) : null;
  if (from && to && to <= from) out.push('Valid to must be after valid from');
  if (to && to < now) out.push('Valid to is in the past');
  if (o.temporary) {
    if (!to) out.push('A temporary limit needs a valid-to date');
    else {
      const start = from && from > now ? from : now;
      if ((to.getTime() - start.getTime()) / 86_400_000 > MAX_TEMPORARY_DAYS) out.push(`A temporary limit can last at most ${MAX_TEMPORARY_DAYS} days (renew it before it ends)`);
    }
  }
  return out;
}

const kvmLimit = (o: OverrideSnapshot) => ({
  ...(o.quota ? { quota: o.quota } : {}),
  ...(o.spike ? { spike: o.spike } : {}),
  ...(o.validFrom ? { validFrom: new Date(o.validFrom).toISOString() } : {}),
  ...(o.validTo ? { validTo: new Date(o.validTo).toISOString() } : {}),
});

/** Short content hash: the "version" of a KVM entry, compared by the read-back verification. */
export const contentVersion = (v: unknown) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);

/** Value of C.<client_id>: every approved override of one consumer app. Null when the app has none (key is removed). */
export function consumerEntry(consumer: string, overrides: OverrideSnapshot[]) {
  if (!overrides.length) return null;
  const body: { product: Record<string, unknown>; proxy: Record<string, unknown>; resource: Record<string, unknown> } = { product: {}, proxy: {}, resource: {} };
  for (const o of [...overrides].sort((a, b) => targetKey(a).localeCompare(targetKey(b)))) {
    if (o.level === 'PRODUCT') body.product[o.product!] = kvmLimit(o);
    else if (o.level === 'PROXY') body.proxy[o.proxy!] = kvmLimit(o);
    else body.resource[`${o.proxy}:${o.operation}`] = kvmLimit(o);
  }
  return { consumer, version: contentVersion({ consumer, ...body }), ...body };
}

/** Value of X.<proxy>: defaults, ceilings and the backend protection rate. */
export function proxyEntry(doc: ProxyLimitsDoc) {
  const resource: Record<string, { default?: LimitSpec; ceiling?: LimitSpec }> = {};
  for (const [op, r] of Object.entries(doc.resources ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const d = clean(r.default);
    const c = clean(r.ceiling);
    if (d || c) resource[op] = { ...(d ? { default: d } : {}), ...(c ? { ceiling: c } : {}) };
  }
  const body = {
    ...(doc.backend?.spike ? { backend: { spike: doc.backend.spike } } : {}),
    proxy: { ...(clean(doc.proxy?.default) ? { default: clean(doc.proxy?.default) } : {}), ...(clean(doc.proxy?.ceiling) ? { ceiling: clean(doc.proxy?.ceiling) } : {}) },
    resource,
  };
  return { version: contentVersion(body), ...body };
}

export const consumerKvmKey = (clientId: string) => `C.${clientId}`;
export const proxyKvmKey = (proxy: string) => `X.${proxy}`;
/** Apigee X KVM entry values are limited in size; stay well below it. */
export const MAX_KVM_VALUE_BYTES = 8 * 1024;
export const kvmBytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');

// ---------------------------------------------------------------- effective limits (mirror of traffic-resolve.js)

export type LimitSource = 'CONSUMER' | 'PRODUCT' | 'DEFAULT' | 'NONE';
export interface EffectiveLevel {
  quota: Quota | null;
  quotaSource: LimitSource;
  spike: string | null;
  spikeSource: LimitSource;
  counterKey: string;
}

/**
 * What the shared flow enforces for one call: per level the override inside its window, else the default, else none.
 * Used by the portal to show a consumer's effective limits and in tests to check the shared flow script.
 */
export function resolveEffective(input: {
  clientId: string;
  product: string;
  proxy: string;
  operation: string;
  consumer: ReturnType<typeof consumerEntry> | null;
  proxyLimits: ReturnType<typeof proxyEntry> | null;
  productQuota?: Quota | null;
  productSpike?: string | null;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const c = input.consumer;
  const x = input.proxyLimits;
  const pick = (o: any) => (o && inWindow(o, now) ? o : null);
  const overrides: Record<Level, any> = {
    PRODUCT: pick(c?.product[input.product]),
    PROXY: pick(c?.proxy[input.proxy]),
    RESOURCE: input.operation ? pick(c?.resource[`${input.proxy}:${input.operation}`]) : null,
  };
  const defaults: Record<Level, LimitSpec | null> = {
    PRODUCT: { ...(input.productQuota ? { quota: input.productQuota } : {}), ...(input.productSpike ? { spike: input.productSpike } : {}) },
    PROXY: x?.proxy?.default ?? null,
    RESOURCE: input.operation ? (x?.resource[input.operation]?.default ?? null) : null,
  };
  const keys: Record<Level, string> = {
    PRODUCT: `${input.clientId}:${input.product}`,
    PROXY: `${input.clientId}:${input.proxy}`,
    RESOURCE: `${input.clientId}:${input.proxy}:${input.operation}`,
  };
  const levels = {} as Record<Level, EffectiveLevel>;
  let suspended: Level | null = null;
  for (const l of LEVELS) {
    const ov = overrides[l];
    const def = defaults[l];
    const quota: Quota | null = ov?.quota ?? def?.quota ?? null;
    const spike: string | null = ov?.spike ?? def?.spike ?? null;
    const defSource: LimitSource = l === 'PRODUCT' ? 'PRODUCT' : 'DEFAULT';
    levels[l] = {
      quota,
      quotaSource: ov?.quota ? 'CONSUMER' : def?.quota ? defSource : 'NONE',
      spike,
      spikeSource: ov?.spike ? 'CONSUMER' : def?.spike ? defSource : 'NONE',
      counterKey: keys[l],
    };
    if (!suspended && quota?.limit === 0) suspended = l;
  }
  return { levels, suspended, backendSpike: x?.backend?.spike ?? null };
}

// ---------------------------------------------------------------- sets (deployments)

export interface TrafficSelection {
  apps?: string[];
  proxies?: string[];
  products?: string[];
  tasks?: string[];
}

export const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
const shortHash = (v: unknown) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 8);

/**
 * Set name (and so the pipeline name apigee-traffic-<set>), same scheme as the error framework:
 *   one app -> consumer-<app>, one proxy -> proxy-<proxy>, one product -> product-<product>, one task -> task-<id>,
 *   nothing selected -> all, anything else -> custom-<hash>.
 */
export function deriveSetName(sel: TrafficSelection): string {
  const dims = (
    [
      ['consumer', sel.apps],
      ['proxy', sel.proxies],
      ['product', sel.products],
      ['task', sel.tasks],
    ] as const
  ).filter(([, v]) => v && v.length > 0);
  if (!dims.length) return 'all';
  if (dims.length === 1 && dims[0][1]!.length === 1) return `${dims[0][0]}-${slug(dims[0][1]![0])}`;
  const norm = Object.fromEntries(dims.map(([k, v]) => [k, [...v!].sort()]));
  return `custom-${shortHash(norm)}`;
}

export const SET_NAME_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;

export interface SetEntry {
  key: string;
  version: string;
  value: Record<string, unknown>;
}
/** App whose credentials the pipeline looks up in the target org (production in a separate org). */
export interface AppLookup {
  app: string;
  owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string };
  version: string;
  value: Record<string, unknown>;
}

/** File committed to the APIM repo (traffic/sets/<name>.json) and read by ci/scripts/apigee-deploy.sh (kind traffic). */
export function setFile(input: { name: string; kvm: string; selection: TrafficSelection; entries: SetEntry[]; lookups: AppLookup[]; removals: string[]; deploymentId: string; requestedBy: string }) {
  return (
    JSON.stringify(
      {
        name: input.name,
        kvm: input.kvm,
        description: 'Generated by the API Developer Portal (Traffic & consumption). Deployed by Jenkins into the environment KVM read by sf-traffic-policy-v1.',
        selection: input.selection,
        deploymentId: input.deploymentId,
        requestedBy: input.requestedBy,
        generatedAt: new Date().toISOString(),
        entries: [...input.entries].sort((a, b) => a.key.localeCompare(b.key)),
        appLookups: [...input.lookups].sort((a, b) => a.app.localeCompare(b.app)),
        remove: [...new Set(input.removals)].sort(),
      },
      null,
      2,
    ) + '\n'
  );
}

/** Field-level diff for the history. */
export function diff(before: Record<string, any>, after: Record<string, any>, fields: string[]) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const f of fields) if (JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null)) out[f] = { from: before[f] ?? null, to: after[f] ?? null };
  return out;
}
