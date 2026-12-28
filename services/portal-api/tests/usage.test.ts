import { describe, expect, it } from 'vitest';
import { callsBy, quotaUse, quotaWindowStart, responseTimes, showableQuota, summariseCalls } from '../src/modules/usage/usage.calc';

const now = new Date(Date.UTC(2026, 11, 25, 15, 30));
const day = (offset: number) => Date.UTC(2026, 11, 25 + offset);

describe('consumer usage – calls summary', () => {
  const rows = [
    { name: 'orders-v1,200', metrics: [{ name: 'sum(message_count)', values: [{ timestamp: day(-1), value: '10' }, { timestamp: day(0), value: '5' }] }] },
    { name: 'orders-v1,429', metrics: [{ name: 'sum(message_count)', values: [{ timestamp: day(0), value: '2' }] }] },
    { name: 'customers-v1,503', metrics: [{ name: 'sum(message_count)', values: [{ value: '3', timestamp: day(-1) }] }] },
    { name: '(not set),404', metrics: [{ name: 'sum(message_count)', values: [{ timestamp: day(0), value: '1' }] }] },
  ];
  const s = summariseCalls(rows, 3, now);

  it('adds calls, client / server errors and rate-limited calls', () => {
    expect(s.totals).toMatchObject({ calls: 21, errors: 6, clientErrors: 3, serverErrors: 3, rateLimited: 2 });
  });
  it('fills every day of the period, zeros included', () => {
    expect(s.daily.map((d) => d.date)).toEqual(['2026-12-23', '2026-12-24', '2026-12-25']);
    expect(s.daily.map((d) => [d.calls, d.errors])).toEqual([[0, 0], [13, 3], [8, 3]]);
  });
  it('groups by API (busiest first) and status code', () => {
    expect(s.byApi.map((a) => [a.proxy, a.calls, a.errors, a.rateLimited])).toEqual([['orders-v1', 17, 2, 2], ['customers-v1', 3, 3, 0], ['unknown', 1, 1, 0]]);
    expect(s.statusCodes[0]).toEqual({ code: '200', calls: 15 });
  });
  it('handles an empty answer', () => {
    expect(summariseCalls([], 7, now).totals.calls).toBe(0);
    expect(summariseCalls([], 7, now).daily).toHaveLength(7);
  });
});

describe('consumer usage – response times and counts', () => {
  it('weights the overall average by calls', () => {
    const r = responseTimes([
      { name: 'a', metrics: [{ name: 'avg(total_response_time)', values: ['100'] }, { name: 'sum(message_count)', values: ['3'] }] },
      { name: 'b', metrics: [{ name: 'avg(total_response_time)', values: ['500'] }, { name: 'sum(message_count)', values: ['1'] }] },
    ]);
    expect(r.overall).toBe(200);
    expect(r.byProxy.get('b')).toBe(500);
    expect(responseTimes([]).overall).toBeNull();
  });
  it('counts calls per dimension value, ignoring "(not set)"', () => {
    const m = callsBy([{ name: 'gold', metrics: [{ name: 'sum(message_count)', values: ['7'] }] }, { name: '(not set)', metrics: [{ name: 'sum(message_count)', values: ['9'] }] }]);
    expect([...m.entries()]).toEqual([['gold', 7]]);
  });
});

describe('consumer usage – quota windows', () => {
  it('aligns windows to UTC boundaries', () => {
    expect(quotaWindowStart({ interval: 1, unit: 'day' }, now).toISOString()).toBe('2026-12-25T00:00:00.000Z');
    expect(quotaWindowStart({ interval: 1, unit: 'hour' }, now).toISOString()).toBe('2026-12-25T15:00:00.000Z');
    expect(quotaWindowStart({ interval: 1, unit: 'month' }, now).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(quotaWindowStart({ interval: 7, unit: 'day' }, now).toISOString()).toBe('2026-12-19T00:00:00.000Z');
  });
  it('warns from 80 % and flags a used-up quota', () => {
    expect(quotaUse(50, 100)).toEqual({ pct: 50, state: 'ok' });
    expect(quotaUse(80, 100).state).toBe('warn');
    expect(quotaUse(120, 100)).toEqual({ pct: 120, state: 'over' });
  });
  it('does not show per-minute or suspended quotas', () => {
    expect(showableQuota({ limit: 100, interval: 1, unit: 'minute' })).toBe(false);
    expect(showableQuota({ limit: 0, interval: 1, unit: 'day' })).toBe(false);
    expect(showableQuota({ limit: 100, interval: 1, unit: 'day' })).toBe(true);
  });
});
