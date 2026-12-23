/**
 * Products granted to an app key are approved on that key: portal products use approvalType "manual", and Apigee leaves a
 * granted product "pending" (calls rejected) until it is approved. Runs the real client against a stubbed HTTP layer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config')>();
  return { ...actual, isMock: () => false };
});

const { apigeeClient } = await import('../src/integrations/apigee/apigee.client');

type Call = { method: string; url: string; body?: unknown; params?: unknown };
let calls: Call[];

beforeEach(() => {
  calls = [];
  const http = (apigeeClient as any).http;
  http.post = vi.fn(async (url: string, body?: unknown, opts?: { params?: unknown }) => {
    calls.push({ method: 'POST', url, body, params: opts?.params });
    return { data: {} };
  });
  http.get = vi.fn(async (url: string) => {
    calls.push({ method: 'GET', url });
    const err: any = new Error('not found');
    err.response = { status: 404 };
    throw err;
  });
});

describe('apigeeClient – key products are approved', () => {
  it('onboarding (AppGroup app): grants, then approves every product on the key', async () => {
    await apigeeClient.addProductsToAppKey({ kind: 'APP_GROUP', id: 'sales-tm' }, 'mtls-sales', 'key-1', ['sales-v1-product', 'orders-v1-product']);
    expect(calls).toEqual([
      { method: 'POST', url: '/appgroups/sales-tm/apps/mtls-sales/keys/key-1', body: { apiProducts: ['sales-v1-product', 'orders-v1-product'] }, params: undefined },
      { method: 'POST', url: '/appgroups/sales-tm/apps/mtls-sales/keys/key-1/apiproducts/sales-v1-product', body: null, params: { action: 'approve' } },
      { method: 'POST', url: '/appgroups/sales-tm/apps/mtls-sales/keys/key-1/apiproducts/orders-v1-product', body: null, params: { action: 'approve' } },
    ]);
  });

  it('developer app: the developer e-mail is URL-encoded in both calls', async () => {
    await apigeeClient.addProductsToAppKey({ kind: 'DEVELOPER', id: 'dev+1@example.com' }, 'app', 'k', ['p']);
    expect(calls.map((c) => c.url)).toEqual(['/developers/dev%2B1%40example.com/apps/app/keys/k', '/developers/dev%2B1%40example.com/apps/app/keys/k/apiproducts/p']);
    expect(calls[1].params).toEqual({ action: 'approve' });
  });

  it('secret rotation: the new key gets the products approved too; no products, no approval', async () => {
    await apigeeClient.createAppKey({ kind: 'APP_GROUP', id: 'g' }, 'app', { consumerKey: 'k2', consumerSecret: 's2' }, ['p']);
    expect(calls.filter((c) => c.method === 'POST').map((c) => [c.url, c.params])).toEqual([
      ['/appgroups/g/apps/app/keys', undefined],
      ['/appgroups/g/apps/app/keys/k2', undefined],
      ['/appgroups/g/apps/app/keys/k2/apiproducts/p', { action: 'approve' }],
    ]);
    calls = [];
    await apigeeClient.createAppKey({ kind: 'APP_GROUP', id: 'g' }, 'app', { consumerKey: 'k3', consumerSecret: 's3' }, []);
    expect(calls.some((c) => c.url.includes('/apiproducts/'))).toBe(false);
  });
});
