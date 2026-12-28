/**
 * Consumer usage dashboard – pure helpers (unit tested): turn Apigee analytics rows into totals, a daily series,
 * per-API and per-status figures, and compare calls with the app's quotas. No I/O here.
 *
 * Figures come from Apigee analytics, which lag a few minutes behind the gateway; quota use shown in the portal is
 * therefore an estimate – the gateway's own Quota counter decides when a call gets 429.
 */
import type { Quota, TimeUnit } from '../traffic/traffic.limits';

export const USAGE_PERIODS = [1, 7, 30, 90] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];
/** Share of a quota from which the dashboard warns. */
export const QUOTA_WARN_PCT = 80;

/** One Apigee stats row: dimension value(s) joined by "," and its metrics (values are strings, numbers or {timestamp, value}). */
export interface StatsRow {
  name: string;
  metrics?: { name: string; values?: (string | number | { timestamp?: number; value?: string | number })[] }[];
}

export interface UsageTotals { calls: number; errors: number; clientErrors: number; serverErrors: number; rateLimited: number; avgResponseMs: number | null }
export interface DailyUsage { date: string; calls: number; errors: number }
export interface ApiUsage { proxy: string; calls: number; errors: number; rateLimited: number; avgResponseMs: number | null }
export interface StatusUsage { code: string; calls: number }

const num = (v: unknown) => {
  const n = Number(typeof v === 'object' && v !== null ? (v as { value?: unknown }).value : v);
  return Number.isFinite(n) ? n : 0;
};
const metric = (r: StatsRow, name: string) => r.metrics?.find((m) => m.name === name) ?? (r.metrics?.length === 1 ? r.metrics[0] : undefined);
const sum = (r: StatsRow, name: string) => (metric(r, name)?.values ?? []).reduce<number>((s, v) => s + num(v), 0);
const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);
/** Apigee reports calls without an app or proxy as "(not set)". */
const NOT_SET = '(not set)';

/**
 * Rows grouped by "apiproxy,response_status_code" with sum(message_count) per day →
 * totals, the daily series (every day of the period, zeros included), per-API and per-status figures.
 */
export function summariseCalls(rows: StatsRow[], days: number, now: Date) {
  const totals: UsageTotals = { calls: 0, errors: 0, clientErrors: 0, serverErrors: 0, rateLimited: 0, avgResponseMs: null };
  const daily = new Map<string, DailyUsage>();
  for (let i = days - 1; i >= 0; i--) {
    const d = day(now.getTime() - i * 86400000);
    daily.set(d, { date: d, calls: 0, errors: 0 });
  }
  const apis = new Map<string, ApiUsage>();
  const codes = new Map<string, number>();
  for (const r of rows) {
    const [proxyRaw, codeRaw] = r.name.split(',');
    const proxy = proxyRaw && proxyRaw !== NOT_SET ? proxyRaw : 'unknown';
    const code = codeRaw && codeRaw !== NOT_SET ? codeRaw : 'unknown';
    const status = Number(code);
    const isError = status >= 400;
    const a = apis.get(proxy) ?? { proxy, calls: 0, errors: 0, rateLimited: 0, avgResponseMs: null };
    for (const v of metric(r, 'sum(message_count)')?.values ?? []) {
      const n = num(v);
      if (!n) continue;
      const ts = typeof v === 'object' && v !== null ? v.timestamp : undefined;
      const d = ts ? daily.get(day(ts)) : undefined;
      if (d) {
        d.calls += n;
        if (isError) d.errors += n;
      }
      totals.calls += n;
      a.calls += n;
      codes.set(code, (codes.get(code) ?? 0) + n);
      if (isError) {
        totals.errors += n;
        a.errors += n;
        if (status >= 500) totals.serverErrors += n;
        else totals.clientErrors += n;
      }
      if (status === 429) {
        totals.rateLimited += n;
        a.rateLimited += n;
      }
    }
    apis.set(proxy, a);
  }
  return {
    totals,
    daily: [...daily.values()],
    byApi: [...apis.values()].filter((a) => a.calls > 0).sort((x, y) => y.calls - x.calls),
    statusCodes: [...codes.entries()].map(([code, calls]) => ({ code, calls })).sort((x, y) => y.calls - x.calls),
  };
}

/**
 * Rows grouped by "apiproxy" with avg(total_response_time) and sum(message_count) →
 * average response time per API, and overall (weighted by calls).
 */
export function responseTimes(rows: StatsRow[]): { byProxy: Map<string, number>; overall: number | null } {
  const byProxy = new Map<string, number>();
  let weighted = 0;
  let calls = 0;
  for (const r of rows) {
    const avg = sum(r, 'avg(total_response_time)');
    const n = sum(r, 'sum(message_count)');
    const proxy = r.name && r.name !== NOT_SET ? r.name : 'unknown';
    if (n > 0) {
      byProxy.set(proxy, Math.round(avg));
      weighted += avg * n;
      calls += n;
    }
  }
  return { byProxy, overall: calls ? Math.round(weighted / calls) : null };
}

/** Calls per dimension value (rows with sum(message_count), no time unit) – e.g. per api_product or per apiproxy. */
export function callsBy(rows: StatsRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) if (r.name && r.name !== NOT_SET) out.set(r.name, (out.get(r.name) ?? 0) + sum(r, 'sum(message_count)'));
  return out;
}

/**
 * Start of the quota window that contains `now` (UTC, aligned like the gateway's calendar windows:
 * minute / hour / day start on the boundary, month on the 1st). For an interval above 1 the window is
 * approximated as the last `interval` units up to the current boundary.
 */
export function quotaWindowStart(q: Pick<Quota, 'interval' | 'unit'>, now: Date): Date {
  const d = new Date(now.getTime());
  const unit: TimeUnit = q.unit;
  const n = Math.max(1, Math.floor(q.interval || 1));
  if (unit === 'month') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (n - 1), 1));
  if (unit === 'day') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - (n - 1)));
  if (unit === 'hour') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours() - (n - 1)));
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes() - (n - 1)));
}

/** Analytics lag minutes behind, so per-minute quotas cannot be shown meaningfully. */
export const showableQuota = (q: Quota | null | undefined): q is Quota => !!q && q.limit > 0 && q.unit !== 'minute';

export type QuotaState = 'ok' | 'warn' | 'over';
export function quotaUse(used: number, limit: number): { pct: number; state: QuotaState } {
  const pct = limit > 0 ? Math.round((used / limit) * 1000) / 10 : 0;
  return { pct, state: pct >= 100 ? 'over' : pct >= QUOTA_WARN_PCT ? 'warn' : 'ok' };
}
