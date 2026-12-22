/**
 * F4: the traffic limits a development request captures, as the framework's proxy limits document (X.<proxy>).
 *
 *   traffic.spikeArrest           -> backend.spike   (all consumers together; also the FlowCallout fallback rate)
 *   traffic.proxyLimits           -> proxy.default / proxy.ceiling          (per consumer, counter <client_id>:<proxy>)
 *   resources[].limits            -> resources.<operationId>.default / .ceiling (counter <client_id>:<proxy>:<operationId>)
 *   resources[].quotaOverride     -> resource default quota when no resource limits are given (older requests)
 *   heavy operations (OAS)        -> resources.<operationId>.heavy
 *   traffic.quota / productSpike  -> product default (the API product's quota and attribute traffic.spike, not in X.<proxy>)
 *
 * Pure; the same document is checked at submit (checkProxyLimits) and seeded as draft proxy limits at G2, where the
 * architect approves it like any other proxy limits change – only approved snapshots are deployed.
 */
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { checkProxyLimits, type LimitSpec, type ProxyLimitsDoc, type Quota } from './traffic.limits';

type Cfg = Pick<DevRequestConfig, 'traffic' | 'resources'>;
type In = { quota?: { limit: number; interval?: number; timeUnit: Quota['unit'] }; spike?: string } | undefined;

const quotaOf = (q: NonNullable<In>['quota']): Quota | undefined => (q ? { limit: q.limit, interval: q.interval ?? 1, unit: q.timeUnit } : undefined);
function spec(l: In): LimitSpec | undefined {
  const quota = quotaOf(l?.quota);
  const out: LimitSpec = { ...(quota ? { quota } : {}), ...(l?.spike ? { spike: l.spike } : {}) };
  return out.quota || out.spike ? out : undefined;
}
const level = (l?: { default?: In; ceiling?: In }) => {
  const d = spec(l?.default);
  const c = spec(l?.ceiling);
  return { ...(d ? { default: d } : {}), ...(c ? { ceiling: c } : {}) };
};

export function proxyLimitsFromRequest(c: Cfg, heavy: Set<string> = new Set()): ProxyLimitsDoc {
  const resources: NonNullable<ProxyLimitsDoc['resources']> = {};
  for (const r of c.resources) {
    if (r.enabled === false) continue;
    const l = level(r.limits);
    if (!l.default && r.quotaOverride) l.default = { quota: quotaOf(r.quotaOverride)! };
    if (l.default || l.ceiling || heavy.has(r.operationId)) resources[r.operationId] = { ...l, ...(heavy.has(r.operationId) ? { heavy: true } : {}) };
  }
  return {
    backend: { spike: c.traffic.spikeArrest },
    proxy: level(c.traffic.proxyLimits),
    resources,
  };
}

/** Product quota of the request (tier) as the framework's quota. */
export const productQuotaOf = (c: Pick<DevRequestConfig, 'traffic'>): Quota => ({ limit: c.traffic.quota.limit, interval: c.traffic.quota.interval, unit: c.traffic.quota.timeUnit });

/**
 * Submit check of the captured limits with the framework's own rules (defaults above ceilings, 0 defaults, heavy
 * operations without a resource quota block; unreachable limits are warnings).
 */
export function requestTrafficProblems(c: DevRequestConfig, heavy: Set<string>) {
  if (!c.frameworks.traffic) return { errors: [] as string[], warnings: [] as string[] };
  return checkProxyLimits(proxyLimitsFromRequest(c, heavy), productQuotaOf(c));
}
