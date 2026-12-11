import { describe, expect, it } from 'vitest';
import { describeAuthentication, describeContact, describeQuotas } from '../src/modules/catalog/catalog.summary';

describe('API page: authentication (RG10)', () => {
  it('partner API: OAuth client credentials with scopes, plus mutual TLS', () => {
    const a = describeAuthentication({
      'x-mtls-required': true,
      components: { securitySchemes: { oauth2: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://api.example.com/oauth/v1/token', scopes: { 'accounts.read': 'r', 'accounts.write': 'w' } } } } } },
    });
    expect(a[0]).toEqual({ scheme: 'oauth2', description: 'OAuth 2.0 client credentials – token URL https://api.example.com/oauth/v1/token', scopes: ['accounts.read', 'accounts.write'] });
    expect(a[1].description).toMatch(/^Mutual TLS/);
  });
  it('API key, bearer JWT and OpenID Connect', () => {
    const a = describeAuthentication({
      components: { securitySchemes: { k: { type: 'apiKey', in: 'header', name: 'x-api-key' }, j: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, o: { type: 'openIdConnect', openIdConnectUrl: 'https://idp/.well-known' } } },
    });
    expect(a.map((x) => x.description)).toEqual(['API key in the header "x-api-key"', 'Bearer token (JWT)', 'OpenID Connect – https://idp/.well-known']);
  });
  it('no security schemes: empty list', () => expect(describeAuthentication({})).toEqual([]));
});

describe('API page: quotas (RG10)', () => {
  it('spike arrest, quota per app and per-operation overrides', () => {
    const q = describeQuotas({
      traffic: { spikeArrest: '30ps', quota: { limit: 1000, interval: 1, timeUnit: 'minute' } },
      resources: [
        { verb: 'get', path: '/accounts', enabled: true, quotaOverride: { limit: 100, interval: 1, timeUnit: 'hour' } },
        { verb: 'post', path: '/accounts', enabled: false, quotaOverride: { limit: 5, interval: 1, timeUnit: 'hour' } },
        { verb: 'get', path: '/accounts/{id}' },
      ],
    });
    expect(q).toEqual({
      spikeArrest: 'at most 30 requests per second (spike arrest)',
      quota: '1000 requests per minute per app',
      overrides: [{ operation: 'GET /accounts', quota: '100 requests per hour' }],
    });
    expect(describeQuotas({ traffic: { spikeArrest: '600pm', quota: { limit: 5, interval: 2, timeUnit: 'day' } } })?.quota).toBe('5 requests per 2 days per app');
  });
  it('not deployed yet: no quotas', () => expect(describeQuotas(undefined)).toBeNull());
});

describe('API page: contact (RG10)', () => {
  it('contact from the spec, owner team and product owner', () => {
    expect(describeContact({ info: { contact: { name: 'Payments API Team', email: 'p@example.com' }, 'x-api-metadata': { ownerTeam: 'payments' } } }, 'Pat Product'))
      .toEqual({ name: 'Payments API Team', email: 'p@example.com', url: null, ownerTeam: 'payments', productOwner: 'Pat Product' });
  });
});
