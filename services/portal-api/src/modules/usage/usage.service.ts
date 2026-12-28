/**
 * Consumer usage dashboard: calls, errors, response times and quota use of one app in one environment,
 * read from Apigee analytics (read only). Consumers see their own apps; staff (traffic STAFF, ADMIN) see every app –
 * the same rule as "My Limits". Results are cached for a few minutes per app / environment / period.
 */
import { isAxiosError } from 'axios';
import { isMock } from '../../config';
import { BadRequest, Forbidden, NotFound } from '../../common/errors';
import { logger } from '../../common/logger';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { appIndex, type AppInfo } from '../traffic/traffic.context';
import type { Level, LimitSource, Quota } from '../traffic/traffic.limits';
import { STAFF, trafficService } from '../traffic/traffic.service';
import {
  callsBy, quotaUse, quotaWindowStart, responseTimes, showableQuota, summariseCalls, USAGE_PERIODS,
  type ApiUsage, type DailyUsage, type QuotaState, type StatsRow, type StatusUsage, type UsagePeriod, type UsageTotals,
} from './usage.calc';

export interface QuotaUsage {
  level: Extract<Level, 'PRODUCT' | 'PROXY'>;
  target: string;
  quota: Quota;
  source: LimitSource;
  windowStart: string;
  used: number;
  pct: number;
  state: QuotaState;
}

export interface AppUsage {
  app: string;
  consumerName: string;
  environment: string;
  environments: string[];
  days: UsagePeriod;
  from: string;
  to: string;
  /** where the figures come from: Apigee analytics, generated sample data (mock mode), or not readable */
  source: 'apigee' | 'mock' | 'unavailable';
  message?: string;
  totals: UsageTotals;
  daily: DailyUsage[];
  byApi: ApiUsage[];
  statusCodes: StatusUsage[];
  quotas: QuotaUsage[];
}

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; value: AppUsage }>();

const activeEnvs = (a: AppInfo) => [...new Set(a.credentials.filter((c) => c.status === 'ACTIVE').map((c) => c.environment))].sort();
const canSee = (user: AuthUser, a: AppInfo) => hasRole(user, ...STAFF) || a.ownerUserId === user.id;

export const usageService = {
  /** Apps the user may look at, with the environments where they have active keys. */
  async apps(user: AuthUser) {
    const all = [...(await appIndex()).values()].filter((a) => a.activeClientIds.length && canSee(user, a));
    return all.map((a) => ({ app: a.app, consumerName: a.consumerName, environments: activeEnvs(a), mine: a.ownerUserId === user.id }));
  },

  async appUsage(appName: string, opts: { env?: string; days?: number }, user: AuthUser, now = new Date()): Promise<AppUsage> {
    const app = (await appIndex([appName])).get(appName);
    if (!app) throw NotFound(`App ${appName}`);
    if (!canSee(user, app)) throw Forbidden();
    const environments = activeEnvs(app);
    if (!environments.length) throw BadRequest(`${appName} has no active keys`);
    const env = opts.env ?? environments[0]!;
    if (!environments.includes(env)) throw BadRequest(`${appName} has no active keys in ${env}`);
    const days = (USAGE_PERIODS as readonly number[]).includes(opts.days ?? 7) ? ((opts.days ?? 7) as UsagePeriod) : 7;

    const key = `${appName}|${env}|${days}`;
    const hit = cache.get(key);
    if (hit && now.getTime() - hit.at < CACHE_MS) return hit.value;

    // the period starts at midnight UTC so the first day is complete
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
    const base = { app: appName, consumerName: app.consumerName, environment: env, environments, days, from: from.toISOString(), to: now.toISOString() };
    let value: AppUsage;
    try {
      const stats = isMock('apigee') ? mockStats(appName, days, now) : await liveStats(env, appName, from, now);
      const calls = summariseCalls(stats.calls, days, now);
      const rt = responseTimes(stats.times);
      calls.totals.avgResponseMs = rt.overall;
      for (const a of calls.byApi) a.avgResponseMs = rt.byProxy.get(a.proxy) ?? null;
      value = { ...base, source: isMock('apigee') ? 'mock' : 'apigee', ...calls, quotas: await quotaUsage(app, env, user, now) };
    } catch (e) {
      const denied = isAxiosError(e) && (e.response?.status === 403 || e.response?.status === 401);
      logger.warn({ app: appName, env, status: isAxiosError(e) ? e.response?.status : undefined }, 'usage: Apigee analytics not readable');
      value = {
        ...base, source: 'unavailable',
        message: denied
          ? 'The portal is not allowed to read Apigee analytics (its service account needs the role roles/apigee.analyticsViewer). Ask the platform team.'
          : isAxiosError(e) && e.response?.status === 404
            ? `Apigee has no analytics for the ${env} environment (the environment does not exist in the Apigee organisation).`
            : 'Apigee analytics did not answer. Try again in a few minutes.',
        ...summariseCalls([], days, now), quotas: [],
      };
    }
    cache.set(key, { at: now.getTime(), value });
    return value;
  },
};

/** Two read-only stats calls: calls per API / status code / day, and response time per API. */
async function liveStats(env: string, app: string, from: Date, to: Date) {
  const [calls, times] = await Promise.all([
    apigeeClient.appUsageStats(env, app, { dimensions: 'apiproxy,response_status_code', select: 'sum(message_count)', from, to, timeUnit: 'day' }),
    apigeeClient.appUsageStats(env, app, { dimensions: 'apiproxy', select: 'avg(total_response_time),sum(message_count)', from, to }),
  ]);
  return { calls: calls ?? [], times: times ?? [] };
}

/**
 * Product and proxy quotas that apply to the app (approved limits, as in "My Limits") and the calls counted in their
 * current window. Resource-level quotas and per-minute quotas are not shown (analytics lag minutes behind).
 */
async function quotaUsage(app: AppInfo, env: string, user: AuthUser, now: Date): Promise<QuotaUsage[]> {
  let eff: Awaited<ReturnType<typeof trafficService.effectiveForApp>>;
  try {
    eff = await trafficService.effectiveForApp(app.app, user);
  } catch (e) {
    logger.warn({ app: app.app, err: (e as Error).message }, 'usage: effective limits not available');
    return [];
  }
  const wanted = new Map<string, Omit<QuotaUsage, 'used' | 'pct' | 'state'>>();
  for (const r of eff.rows.filter((x: { operation: string | null }) => !x.operation)) {
    const product = r.levels.PRODUCT;
    if (showableQuota(product.quota) && !wanted.has(`PRODUCT|${r.product}`))
      wanted.set(`PRODUCT|${r.product}`, { level: 'PRODUCT', target: r.product, quota: product.quota, source: product.quotaSource, windowStart: quotaWindowStart(product.quota, now).toISOString() });
    const proxy = r.levels.PROXY;
    if (showableQuota(proxy.quota) && !wanted.has(`PROXY|${r.proxy}`))
      wanted.set(`PROXY|${r.proxy}`, { level: 'PROXY', target: r.proxy, quota: proxy.quota, source: proxy.quotaSource, windowStart: quotaWindowStart(proxy.quota, now).toISOString() });
  }
  if (!wanted.size) return [];

  // one pair of stats calls per distinct window start (usually one: today)
  const counted = new Map<string, { products: Map<string, number>; proxies: Map<string, number> }>();
  for (const start of new Set([...wanted.values()].map((w) => w.windowStart))) {
    if (isMock('apigee')) {
      counted.set(start, mockWindow(app.app, [...wanted.values()], start, now));
      continue;
    }
    const from = new Date(start);
    const [products, proxies] = await Promise.all([
      apigeeClient.appUsageStats(env, app.app, { dimensions: 'api_product', select: 'sum(message_count)', from, to: now }),
      apigeeClient.appUsageStats(env, app.app, { dimensions: 'apiproxy', select: 'sum(message_count)', from, to: now }),
    ]);
    counted.set(start, { products: callsBy(products ?? []), proxies: callsBy(proxies ?? []) });
  }
  return [...wanted.values()].map((w) => {
    const c = counted.get(w.windowStart)!;
    const used = Math.round((w.level === 'PRODUCT' ? c.products : c.proxies).get(w.target) ?? 0);
    return { ...w, used, ...quotaUse(used, w.quota.limit) };
  }).sort((a, b) => b.pct - a.pct);
}

// ---------------------------------------------------------------- mock mode (INTEGRATIONS_MODE=mock)
/** Small deterministic sample (same app → same figures) so the dashboard can be tried without Apigee. */
function seeded(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) % 1000) / 1000;
}
function mockStats(app: string, days: number, now: Date): { calls: StatsRow[]; times: StatsRow[] } {
  const rnd = seeded(app);
  const proxies = [`${app}-orders-v1`, `${app}-customers-v1`];
  const codes: [string, number][] = [['200', 0.9], ['400', 0.04], ['404', 0.03], ['429', 0.02], ['500', 0.01]];
  const calls: StatsRow[] = [];
  for (const p of proxies)
    for (const [code, share] of codes) {
      const values = Array.from({ length: days }, (_, i) => {
        const ts = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1 - i));
        return { timestamp: ts, value: String(Math.round((200 + rnd() * 600) * share)) };
      });
      calls.push({ name: `${p},${code}`, metrics: [{ name: 'sum(message_count)', values }] });
    }
  const times = proxies.map((p) => ({ name: p, metrics: [{ name: 'avg(total_response_time)', values: [String(120 + Math.round(rnd() * 300))] }, { name: 'sum(message_count)', values: ['1'] }] }));
  return { calls, times };
}
function mockWindow(app: string, wanted: { level: string; target: string; quota: Quota }[], start: string, now: Date) {
  const rnd = seeded(`${app}|${start}`);
  const products = new Map<string, number>();
  const proxies = new Map<string, number>();
  const elapsed = Math.min(1, (now.getTime() - new Date(start).getTime()) / 86400000);
  for (const w of wanted) (w.level === 'PRODUCT' ? products : proxies).set(w.target, Math.round(w.quota.limit * (0.3 + rnd() * 0.7) * Math.max(elapsed, 0.2)));
  return { products, proxies };
}
