import { describe, expect, it } from 'vitest';
import {
  checkProxyLimits, checkWindow, consumerEntry, deriveSetName, inWindow, limitAboveCeiling, proxyEntry, quotaAboveCeiling, resolveEffective,
  setFile, spikePerSecond, targetKey, unreachable,
} from '../src/modules/traffic/traffic.limits';
import { ConsumerLimitInput, ProxyLimitsDocSchema, TierInput } from '../src/modules/traffic/traffic.schema';

const q = (limit: number, unit: 'minute' | 'hour' | 'day' | 'month', interval = 1) => ({ limit, interval, unit });
const DAY = 86_400_000;

describe('traffic limits – maths', () => {
  it('parses spike arrest rates', () => {
    expect(spikePerSecond('200ps')).toBe(200);
    expect(spikePerSecond('600pm')).toBe(10);
    expect(spikePerSecond('x')).toBeNull();
  });

  it('flags lower-level quotas that can never be reached (F4.1 consistency check)', () => {
    expect(unreachable(q(50_000, 'day'), q(10_000, 'day'))).toBe(true); // the example of the framework
    expect(unreachable(q(5_000, 'day'), q(10_000, 'day'))).toBe(false);
    expect(unreachable(q(100, 'minute'), q(1_000_000, 'month'))).toBe(false); // a burst of 100 / min is still possible
    expect(unreachable(q(100, 'minute'), q(50, 'hour'))).toBe(true); // at most 50 per hour, so never 100 in a minute
    expect(unreachable(q(10_000, 'day'), q(100, 'minute'))).toBe(false); // 100 / min allows 144,000 / day, so 10,000 / day can be reached
  });

  it('compares quotas with ceilings over the ceiling window', () => {
    expect(quotaAboveCeiling(q(300, 'minute'), q(1_000, 'minute'))).toBe(false);
    expect(quotaAboveCeiling(q(2_000, 'minute'), q(1_000, 'minute'))).toBe(true);
    expect(quotaAboveCeiling(q(100_000, 'hour'), q(2_000_000, 'day'))).toBe(true); // 2.4 M / day
    expect(quotaAboveCeiling(q(0, 'minute'), q(1, 'minute'))).toBe(false); // suspension is never above
    expect(limitAboveCeiling({ spike: '20ps' }, { spike: '10ps' })).toHaveLength(1);
    expect(limitAboveCeiling({ quota: q(5, 'minute') }, undefined)).toEqual([]);
  });
});

describe('traffic limits – validity windows (F4.7)', () => {
  const now = new Date('2027-01-01T00:00:00Z');
  it('requires an end date of at most 90 days for temporary limits', () => {
    expect(checkWindow({ temporary: true }, now)).toEqual(['A temporary limit needs a valid-to date']);
    expect(checkWindow({ temporary: true, validTo: new Date(now.getTime() + 30 * DAY).toISOString() }, now)).toEqual([]);
    expect(checkWindow({ temporary: true, validTo: new Date(now.getTime() + 91 * DAY).toISOString() }, now)[0]).toMatch(/at most 90 days/);
    expect(checkWindow({ temporary: false, validFrom: '2027-02-01', validTo: '2027-01-15' }, now)).toContain('Valid to must be after valid from');
    expect(checkWindow({ temporary: false }, now)).toEqual([]);
  });
  it('knows when an override is in force', () => {
    expect(inWindow({ validFrom: '2027-02-01T00:00:00Z' }, now)).toBe(false);
    expect(inWindow({ validTo: '2026-12-31T00:00:00Z' }, now)).toBe(false);
    expect(inWindow({ validFrom: '2026-12-01T00:00:00Z', validTo: '2027-03-31T23:59:59Z' }, now)).toBe(true);
  });
});

describe('traffic limits – KVM entries (contract with sf-traffic-policy-v1)', () => {
  const overrides = [
    { level: 'RESOURCE' as const, proxy: 'orders-v1', operation: 'exportOrders', quota: q(0, 'minute'), version: 1 },
    { level: 'PRODUCT' as const, product: 'orders-v1-product-gold', quota: q(2_000_000, 'month'), spike: '200ps', validTo: '2027-03-31T23:59:59Z', version: 2 },
    { level: 'PROXY' as const, proxy: 'orders-v1', quota: q(500_000, 'day'), version: 1 },
    { level: 'RESOURCE' as const, proxy: 'orders-v1', operation: 'searchOrders', quota: q(300, 'minute'), spike: '10ps', version: 3 },
  ];

  it('builds C.<client_id> with the shape of F4.3 and a stable content version', () => {
    const e = consumerEntry('partner-inc-orders', overrides)!;
    expect(e.product['orders-v1-product-gold']).toEqual({ quota: q(2_000_000, 'month'), spike: '200ps', validTo: '2027-03-31T23:59:59.000Z' });
    expect(e.proxy['orders-v1']).toEqual({ quota: q(500_000, 'day') });
    expect(Object.keys(e.resource)).toEqual(['orders-v1:exportOrders', 'orders-v1:searchOrders']);
    expect(e.version).toMatch(/^[0-9a-f]{12}$/);
    expect(consumerEntry('partner-inc-orders', [...overrides].reverse())!.version).toBe(e.version); // order independent
    expect(consumerEntry('x', [])).toBeNull(); // no limits: the key is removed
  });

  it('builds X.<proxy> without empty parts', () => {
    const x = proxyEntry({
      backend: { spike: '100ps' },
      proxy: { default: { spike: '100ps' }, ceiling: { quota: q(2_000_000, 'day') } },
      resources: { searchOrders: { default: { quota: q(100, 'minute'), spike: '5ps' }, ceiling: { quota: q(1_000, 'minute') }, heavy: true }, getOrder: { heavy: false } },
    });
    expect(x.backend).toEqual({ spike: '100ps' });
    expect(Object.keys(x.resource)).toEqual(['searchOrders']);
    expect((x.resource.searchOrders as any).heavy).toBeUndefined(); // heavy is portal metadata, not runtime
  });

  it('targets and set names follow the error framework scheme', () => {
    expect(targetKey({ level: 'RESOURCE', proxy: 'orders-v1', operation: 'searchOrders' })).toBe('resource:orders-v1:searchOrders');
    expect(deriveSetName({})).toBe('all');
    expect(deriveSetName({ apps: ['Partner-Inc-Orders'] })).toBe('consumer-partner-inc-orders');
    expect(deriveSetName({ proxies: ['orders-v1'] })).toBe('proxy-orders-v1');
    expect(deriveSetName({ products: ['orders-v1-product'] })).toBe('product-orders-v1-product');
    expect(deriveSetName({ tasks: ['APIM-1234'] })).toBe('task-apim-1234');
    expect(deriveSetName({ apps: ['a', 'b'] })).toBe(deriveSetName({ apps: ['b', 'a'] }));
    expect(deriveSetName({ apps: ['a'], tasks: ['t'] })).toMatch(/^custom-[0-9a-f]{8}$/);
  });

  it('writes a sorted set file with lookups and removals', () => {
    const f = JSON.parse(setFile({ name: 'all', kvm: 'traffic-limits', selection: {}, entries: [{ key: 'X.b', version: '1', value: {} }, { key: 'C.a', version: '1', value: {} }], lookups: [], removals: ['C.z', 'C.y', 'C.z'], deploymentId: 'd', requestedBy: 'u' }));
    expect(f.entries.map((e: any) => e.key)).toEqual(['C.a', 'X.b']);
    expect(f.remove).toEqual(['C.y', 'C.z']);
    expect(f.kvm).toBe('traffic-limits');
  });
});

describe('traffic limits – proxy limits checks', () => {
  it('blocks heavy operations without a resource default and defaults above the ceiling', () => {
    const r = checkProxyLimits({
      proxy: { default: { quota: q(5_000, 'day') }, ceiling: { quota: q(2_000, 'day') } },
      resources: { searchOrders: { heavy: true }, getOrder: { default: { quota: q(50_000, 'day') } } },
    }, q(10_000, 'day'));
    expect(r.errors.join(' ')).toMatch(/searchOrders is marked x-traffic-class: heavy/);
    expect(r.errors.join(' ')).toMatch(/proxy default quota .* above the ceiling/);
    expect(r.warnings.join(' ')).toMatch(/getOrder .* can never be reached under the proxy default/);
  });
});

describe('traffic limits – precedence (F4.1)', () => {
  const now = new Date('2027-01-15T00:00:00Z');
  const x = proxyEntry({ proxy: { default: { spike: '100ps' } }, resources: { searchOrders: { default: { quota: q(100, 'minute'), spike: '5ps' } } } });
  const base = { clientId: 'k1', product: 'orders-gold', proxy: 'orders-v1', operation: 'searchOrders', proxyLimits: x, productQuota: q(1_000_000, 'month'), productSpike: '50ps', now };

  it('uses defaults when the consumer has no override', () => {
    const r = resolveEffective({ ...base, consumer: null });
    expect(r.levels.PRODUCT).toMatchObject({ quota: q(1_000_000, 'month'), quotaSource: 'PRODUCT', spike: '50ps' });
    expect(r.levels.PROXY).toMatchObject({ quota: null, quotaSource: 'NONE', spike: '100ps', spikeSource: 'DEFAULT' });
    expect(r.levels.RESOURCE).toMatchObject({ quota: q(100, 'minute'), counterKey: 'k1:orders-v1:searchOrders' });
    expect(r.suspended).toBeNull();
  });

  it('an override wins per property, only inside its window', () => {
    const c = consumerEntry('p', [
      { level: 'RESOURCE', proxy: 'orders-v1', operation: 'searchOrders', quota: q(300, 'minute'), version: 1 },
      { level: 'PRODUCT', product: 'orders-gold', quota: q(2_000_000, 'month'), validTo: '2027-01-01T00:00:00Z', version: 1 }, // expired
    ]);
    const r = resolveEffective({ ...base, consumer: c });
    expect(r.levels.RESOURCE).toMatchObject({ quota: q(300, 'minute'), quotaSource: 'CONSUMER', spike: '5ps', spikeSource: 'DEFAULT' });
    expect(r.levels.PRODUCT.quotaSource).toBe('PRODUCT'); // the temporary uplift ended on its own
  });

  it('a quota of 0 suspends the consumer', () => {
    const c = consumerEntry('p', [{ level: 'PROXY', proxy: 'orders-v1', quota: q(0, 'minute'), version: 1 }]);
    expect(resolveEffective({ ...base, consumer: c }).suspended).toBe('PROXY');
  });
});

describe('traffic schemas', () => {
  it('validates consumer limit input', () => {
    const ok = ConsumerLimitInput.safeParse({ appName: 'partner-app', level: 'RESOURCE', proxyName: 'orders-v1', operationId: 'searchOrders', quota: { limit: 300, unit: 'minute' }, reason: 'Partner migration needs more searches', apimTask: 'APIM-1234' });
    expect(ok.success).toBe(true);
    const bad = ConsumerLimitInput.safeParse({ appName: 'partner-app', level: 'RESOURCE', proxyName: 'orders-v1', reason: 'Too short?', apimTask: 'APIM-1' });
    expect(bad.success).toBe(false);
    expect(ConsumerLimitInput.safeParse({ appName: 'partner-app', level: 'PRODUCT', productName: 'orders', suspend: true, reason: 'Abuse detected in incident INC-1', apimTask: 'INC-1' }).success).toBe(true);
  });

  it('defaults and ceilings cannot be 0, tiers need a valid spike', () => {
    expect(ProxyLimitsDocSchema.safeParse({ proxy: { default: { quota: { limit: 0, unit: 'day' } } } }).success).toBe(false);
    expect(ProxyLimitsDocSchema.safeParse({ resources: { searchOrders: { default: { quota: { limit: 100, unit: 'minute' } }, heavy: true } } }).success).toBe(true);
    expect(TierInput.safeParse({ code: 'gold', name: 'Gold', quotaLimit: 1000, quotaUnit: 'month', spike: '200 per second' }).success).toBe(false);
    expect(TierInput.parse({ code: 'gold', name: 'Gold', quotaLimit: 1000, quotaUnit: 'month' }).code).toBe('GOLD');
  });
});
