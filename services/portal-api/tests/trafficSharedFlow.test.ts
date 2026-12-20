/**
 * Runs the JavaScript of sharedflows/sf-traffic-policy-v1 against a simulated Apigee message context and KVM,
 * following the step conditions of sharedflows/default.xml, and checks it agrees with resolveEffective() in the portal.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { consumerEntry, proxyEntry, resolveEffective, type OverrideSnapshot, type ProxyLimitsDoc } from '../src/modules/traffic/traffic.limits';

const BUNDLE = path.join(__dirname, '../../../templates/apim-repo/sharedflows/sf-traffic-policy-v1/sharedflowbundle');
const JSC = path.join(BUNDLE, 'resources/jsc');
const js = (f: string) => fs.readFileSync(path.join(JSC, f), 'utf8');
const prepare = js('traffic-prepare.js');
const resolve = js('traffic-resolve.js');
const checkSpike = js('traffic-check-spike.js');
const checkQuota = js('traffic-check-quota.js');

const NOW = Date.parse('2026-06-15T12:00:00Z');

interface Call {
  clientId?: string;
  product?: string;
  proxy?: string;
  operation?: string;
  kvm?: Record<string, unknown>;
  productQuota?: { limit: number; interval: number; timeunit: string };
  productSpike?: string;
  backendSpike?: string;
  /** policies that fail in this call, e.g. Q-TrafficProxy, SA-TrafficBackend */
  failing?: string[];
  /** remaining count per quota policy */
  available?: Record<string, number>;
}

/** Simulates one request through the shared flow; returns the variables and the policies that ran. */
function run(call: Call) {
  const v: Record<string, any> = {
    'system.timestamp': String(NOW),
    'apiproxy.name': call.proxy ?? 'orders-v1',
    'apiproduct.name': call.product ?? 'orders',
    'traffic.input.operation': call.operation ?? 'searchOrders',
    'traffic.input.backendSpike': call.backendSpike ?? '',
  };
  if (call.clientId !== undefined) v.client_id = call.clientId;
  if (call.productQuota) {
    v['apiproduct.developer.quota.limit'] = String(call.productQuota.limit);
    v['apiproduct.developer.quota.interval'] = String(call.productQuota.interval);
    v['apiproduct.developer.quota.timeunit'] = call.productQuota.timeunit;
  }
  if (call.productSpike) v['apiproduct.traffic.spike'] = call.productSpike;
  const context = { getVariable: (n: string) => (n in v ? v[n] : null), setVariable: (n: string, x: any) => (v[n] = x) };
  const exec = (src: string) => vm.runInNewContext(src, { context });
  const kvm = Object.fromEntries(Object.entries(call.kvm ?? {}).map(([k, x]) => [k, typeof x === 'string' ? x : JSON.stringify(x)]));
  const ran: string[] = [];
  const raised = () => v['traffic.result.raise'] === 'true';

  exec(prepare);
  if (v['traffic.kvm.consumerKey'] != null) v['traffic.kvm.consumer'] = kvm[v['traffic.kvm.consumerKey']] ?? null;
  v['traffic.kvm.proxy'] = kvm[v['traffic.kvm.proxyKey']] ?? null;
  exec(resolve);
  if (raised()) return { v, ran };

  const sa: [string, string][] = [
    ['SA-TrafficBackend', 'traffic.backend.enforce'],
    ['SA-TrafficProduct', 'traffic.product.spike.enforce'],
    ['SA-TrafficProxy', 'traffic.proxy.spike.enforce'],
    ['SA-TrafficResource', 'traffic.resource.spike.enforce'],
  ];
  for (const [p, cond] of sa)
    if (v[cond] === 'true') {
      ran.push(p);
      if (call.failing?.includes(p)) v[`ratelimit.${p}.failed`] = 'true';
    }
  exec(checkSpike);
  if (raised()) return { v, ran };

  for (const [p, level] of [['Q-TrafficProduct', 'product'], ['Q-TrafficProxy', 'proxy'], ['Q-TrafficResource', 'resource']])
    if (v[`traffic.${level}.quota.enforce`] === 'true') {
      ran.push(p);
      const limit = Number(v[`traffic.${level}.quota.limit`]);
      const failed = call.failing?.includes(p);
      v[`ratelimit.${p}.allowed.count`] = String(limit);
      v[`ratelimit.${p}.available.count`] = String(failed ? 0 : (call.available?.[p] ?? limit - 1));
      v[`ratelimit.${p}.expiry.time`] = String(NOW + 90_000);
      v[`ratelimit.${p}.failed`] = failed ? 'true' : 'false';
    }
  exec(checkQuota);
  return { v, ran };
}

const doc: ProxyLimitsDoc = {
  backend: { spike: '300ps' },
  proxy: { default: { quota: { limit: 50_000, interval: 1, unit: 'day' }, spike: '20ps' }, ceiling: { quota: { limit: 500_000, interval: 1, unit: 'day' } } },
  resources: { exportOrders: { default: { quota: { limit: 100, interval: 1, unit: 'hour' } }, heavy: true } },
};
const X = proxyEntry(doc);
const ov = (o: Partial<OverrideSnapshot>): OverrideSnapshot => ({ level: 'PROXY', proxy: 'orders-v1', version: 1, ...o }) as OverrideSnapshot;

describe('sf-traffic-policy-v1 bundle', () => {
  it('has every policy that default.xml refers to', () => {
    const flow = fs.readFileSync(path.join(BUNDLE, 'sharedflows/default.xml'), 'utf8');
    const steps = [...new Set([...flow.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]))];
    const policies = fs.readdirSync(path.join(BUNDLE, 'policies')).map((f) => f.replace(/\.xml$/, ''));
    for (const s of steps) expect(policies).toContain(s);
    for (const p of policies.filter((p) => p.startsWith('JS-'))) {
      const xml = fs.readFileSync(path.join(BUNDLE, 'policies', `${p}.xml`), 'utf8');
      const file = /jsc:\/\/([^<]+)/.exec(xml)?.[1];
      expect(file && fs.existsSync(path.join(JSC, file))).toBeTruthy();
    }
  });

  it('reads the KVM named traffic-limits with a 5 minute cache', () => {
    for (const p of ['KVM-TrafficGetConsumer', 'KVM-TrafficGetProxy']) {
      const xml = fs.readFileSync(path.join(BUNDLE, 'policies', `${p}.xml`), 'utf8');
      expect(xml).toContain('traffic-limits');
      expect(xml).toMatch(/ExpiryTimeInSecs>300</);
    }
  });
});

describe('sf-traffic-policy-v1 runtime', () => {
  it('without a client_id only backend protection applies', () => {
    const { v, ran } = run({ kvm: { 'X.orders-v1': X } });
    expect(v['traffic.kvm.consumerKey']).toBeNull();
    expect(ran).toEqual(['SA-TrafficBackend']);
    expect(v['traffic.backend.spike.rate']).toBe('300ps');
    expect(v['traffic.backend.counterKey']).toBe('orders-v1');
  });

  it('falls back to the FlowCallout backend rate when X.<proxy> has none', () => {
    const { v } = run({ clientId: 'abc', backendSpike: '100ps' });
    expect(v['traffic.backend.spike.rate']).toBe('100ps');
    expect(v['traffic.backend.spike.source']).toBe('FALLBACK');
  });

  it('applies product, proxy and resource defaults together with stable counter keys', () => {
    const { v, ran } = run({
      clientId: 'abc', operation: 'exportOrders', kvm: { 'X.orders-v1': X },
      productQuota: { limit: 1_000_000, interval: 1, timeunit: 'month' }, productSpike: '50ps',
    });
    expect(ran).toEqual(['SA-TrafficBackend', 'SA-TrafficProduct', 'SA-TrafficProxy', 'Q-TrafficProduct', 'Q-TrafficProxy', 'Q-TrafficResource']);
    expect(v['traffic.product.quota.source']).toBe('PRODUCT');
    expect(v['traffic.proxy.quota.limit']).toBe('50000');
    expect(v['traffic.resource.quota.unit']).toBe('hour');
    expect(v['traffic.product.counterKey']).toBe('abc:orders');
    expect(v['traffic.proxy.counterKey']).toBe('abc:orders-v1');
    expect(v['traffic.resource.counterKey']).toBe('abc:orders-v1:exportOrders');
    expect(v['traffic.result.raise']).toBe('false');
  });

  it('sets rate-limit headers from the most restrictive quota', () => {
    const { v } = run({ clientId: 'abc', operation: 'exportOrders', kvm: { 'X.orders-v1': X }, available: { 'Q-TrafficProxy': 40_000, 'Q-TrafficResource': 7 } });
    expect(v['traffic.headers.limit']).toBe('100');
    expect(v['traffic.headers.remaining']).toBe('7');
    expect(v['traffic.headers.reset']).toBe('90');
    expect(v['traffic.headers.retryAfter']).toBeUndefined();
  });

  it('a consumer override replaces only its own level and only inside its window', () => {
    const C = consumerEntry('app-1', [
      ov({ quota: { limit: 200_000, interval: 1, unit: 'day' } }),
      ov({ level: 'RESOURCE', operation: 'exportOrders', quota: { limit: 500, interval: 1, unit: 'hour' }, validTo: '2026-06-01T00:00:00Z' }),
    ]);
    const { v } = run({ clientId: 'abc', operation: 'exportOrders', kvm: { 'X.orders-v1': X, 'C.abc': C } });
    expect(v['traffic.proxy.quota.limit']).toBe('200000');
    expect(v['traffic.proxy.quota.source']).toBe('CONSUMER');
    expect(v['traffic.proxy.spike.rate']).toBe('20ps'); // the override has no spike → default
    expect(v['traffic.proxy.spike.source']).toBe('DEFAULT');
    expect(v['traffic.resource.quota.limit']).toBe('100'); // expired override → default
  });

  it('a quota of 0 suspends: 403 SUSPENDED before any counter is used', () => {
    const C = consumerEntry('app-1', [ov({ level: 'PRODUCT', product: 'orders', proxy: null, quota: { limit: 0, interval: 1, unit: 'day' } })]);
    const { v, ran } = run({ clientId: 'abc', kvm: { 'X.orders-v1': X, 'C.abc': C } });
    expect(ran).toEqual([]);
    expect(v['traffic.result.code']).toBe('SUSPENDED');
    expect(v['traffic.result.status']).toBe('403');
    expect(v['traffic.result.level']).toBe('product');
  });

  it('a failed spike arrest raises 429 SPIKE with Retry-After 1 and skips the quotas', () => {
    const { v, ran } = run({ clientId: 'abc', kvm: { 'X.orders-v1': X }, failing: ['SA-TrafficProxy'] });
    expect(v['traffic.result.code']).toBe('SPIKE');
    expect(v['traffic.result.status']).toBe('429');
    expect(v['traffic.result.level']).toBe('proxy');
    expect(v['traffic.headers.retryAfter']).toBe('1');
    expect(ran.some((p) => p.startsWith('Q-'))).toBe(false);
  });

  it('backend protection failing is reported as SPIKE at level backend', () => {
    const { v } = run({ kvm: { 'X.orders-v1': X }, failing: ['SA-TrafficBackend'] });
    expect(v['traffic.result.code']).toBe('SPIKE');
    expect(v['traffic.result.level']).toBe('backend');
  });

  it('the first exhausted quota (product → proxy → resource) raises QUOTA_<LEVEL> with Retry-After', () => {
    const { v } = run({ clientId: 'abc', operation: 'exportOrders', kvm: { 'X.orders-v1': X }, failing: ['Q-TrafficResource', 'Q-TrafficProxy'] });
    expect(v['traffic.result.code']).toBe('QUOTA_PROXY');
    expect(v['traffic.result.reason']).toBe('QUOTA_EXCEEDED');
    expect(v['traffic.headers.remaining']).toBe('0');
    expect(v['traffic.headers.retryAfter']).toBe('90');
  });

  it('ignores a malformed KVM value instead of blocking traffic', () => {
    const { v } = run({ clientId: 'abc', kvm: { 'X.orders-v1': X, 'C.abc': '{not json' } });
    expect(v['traffic.warning']).toMatch(/not valid JSON/);
    expect(v['traffic.proxy.quota.limit']).toBe('50000');
    expect(v['traffic.result.raise']).toBe('false');
  });

  it('agrees with resolveEffective() in the portal', () => {
    const C = consumerEntry('app-1', [
      ov({ spike: '5ps' }),
      ov({ level: 'PRODUCT', product: 'orders', proxy: null, quota: { limit: 3, interval: 2, unit: 'minute' }, validFrom: '2026-06-01T00:00:00Z', validTo: '2026-07-01T00:00:00Z' }),
      ov({ level: 'RESOURCE', operation: 'searchOrders', quota: { limit: 10, interval: 1, unit: 'minute' }, validFrom: '2026-07-01T00:00:00Z' }),
    ]);
    for (const operation of ['searchOrders', 'exportOrders']) {
      const { v } = run({ clientId: 'abc', operation, kvm: { 'X.orders-v1': X, 'C.abc': C }, productQuota: { limit: 1000, interval: 1, timeunit: 'day' } });
      const r = resolveEffective({
        clientId: 'abc', product: 'orders', proxy: 'orders-v1', operation, consumer: C, proxyLimits: X,
        productQuota: { limit: 1000, interval: 1, unit: 'day' }, now: new Date(NOW),
      });
      for (const [L, l] of [['PRODUCT', 'product'], ['PROXY', 'proxy'], ['RESOURCE', 'resource']] as const) {
        const e = r.levels[L];
        expect(v[`traffic.${l}.quota.limit`], `${operation} ${l}`).toBe(e.quota ? String(e.quota.limit) : '');
        expect(v[`traffic.${l}.quota.unit`]).toBe(e.quota ? e.quota.unit : '');
        expect(v[`traffic.${l}.quota.source`]).toBe(e.quotaSource);
        expect(v[`traffic.${l}.spike.rate`]).toBe(e.spike ?? '');
        expect(v[`traffic.${l}.spike.source`]).toBe(e.spikeSource);
        expect(v[`traffic.${l}.counterKey`]).toBe(e.counterKey);
      }
      expect(v['traffic.backend.spike.rate']).toBe(r.backendSpike);
    }
  });
});
