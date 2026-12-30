import { describe, expect, it } from 'vitest';
import { DevRequestConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { buildFlowPlan } from '../src/modules/generator/flowPlan';
import { authUrlPrefix, frameworkSharedFlows, generateCorsAppKvm } from '../src/modules/generator/frameworks';

/** Internal API-key API, like logistics-v1. */
const raw = (o: Record<string, unknown> = {}) => ({
  proxyName: 'shipping-v1',
  basePath: '/shipping/v1',
  consumerType: 'INTERNAL',
  resources: [
    { path: '/shipments', verb: 'GET', operationId: 'listShipments' },
    { path: '/shipments', verb: 'POST', operationId: 'createShipment' },
    { path: '/shipments/{id}', verb: 'GET', operationId: 'getShipment' },
    { path: '/shipments/{id}/events', verb: 'GET', operationId: 'listEvents' },
    { path: '/reports', verb: 'GET', operationId: 'getReport', enabled: false },
  ],
  security: { authType: 'API_KEY' },
  traffic: { spikeArrest: '20ps', quota: { limit: 500, interval: 1, timeUnit: 'minute' } },
  cors: { enabled: true, allowOrigins: ['https://ops.example.com'], maxAgeSec: 600 },
  ipAllowlist: {},
  threatProtection: {},
  sharedFlows: {},
  target: { serverName: 'shipping-backend', host: 'shipping.internal.example.com' },
  consumers: [
    { kind: 'DEVELOPER', consumerName: 'Ops', developerEmail: 'ops@example.com', appName: 'ops-app' },
    { kind: 'DEVELOPER', consumerName: 'Ship', developerEmail: 'ship@example.com', appName: 'ship-app' },
  ],
  product: { name: 'shipping-v1-product', displayName: 'Shipping v1' },
  ...o,
});
const cfg = (o: Record<string, unknown> = {}) => DevRequestConfig.parse(raw(o));
const issues = (o: Record<string, unknown>) => {
  const r = DevRequestConfig.safeParse(raw(o));
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const generate = (c: DevRequestConfig) =>
  generateAll({ config: c, specJson: {}, env: 'eval', meta: { title: 'Shipping', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x' } });
const file = (files: { path: string; content: string }[], p: string) => files.find((f) => f.path === p)?.content;
const preflow = (c: DevRequestConfig) => buildFlowPlan(c).proxyPreFlowRequest.map((s) => s.policy);

describe('frameworks (platform shared flows instead of policies)', () => {
  it('are off by default: existing requests keep their policies', () => {
    const c = cfg();
    expect(c.frameworks).toEqual({ spikeArrest: false, auth: false, quota: false, cors: false, traffic: false });
    expect(preflow(c)).toEqual(expect.arrayContaining(['CORS-Add', 'SA-SpikeArrest', 'VA-VerifyAPIKey', 'Q-Quota']));
    // only the target response rules, which every proxy has
    expect(generate(c).filter((f) => f.path.includes('/framework/')).every((f) => f.path.endsWith('/target-responses.json'))).toBe(true);
  });

  it('replace each policy by a FlowCallout at the same place in the flow', () => {
    const c = cfg({ frameworks: { spikeArrest: true, auth: true, quota: true } });
    const steps = preflow(c);
    expect(steps).not.toEqual(expect.arrayContaining(['SA-SpikeArrest']));
    expect(steps).not.toContain('VA-VerifyAPIKey');
    expect(steps).not.toContain('Q-Quota');
    const at = (p: string) => steps.indexOf(p);
    expect(at('FC-SF-FW-Spike-Arrest')).toBeLessThan(at('FC-SF-AUTH'));
    expect(at('FC-SF-AUTH')).toBeLessThan(at('FC-SF-FW-Quota')); // quota counts per client_id, set by authentication
    expect(at('FC-SF-FW-Quota')).toBeLessThan(at('AM-RemoveAuthHeaders'));

    const files = generate(c);
    const fc = file(files, 'proxies/shipping-v1/apiproxy/policies/FC-SF-AUTH.xml')!;
    expect(fc).toContain('<SharedFlowBundle>SF-AUTH</SharedFlowBundle>');
    expect(file(files, 'proxies/shipping-v1/apiproxy/policies/VA-VerifyAPIKey.xml')).toBeUndefined();
    // credentials never reach the backend, whichever header carried them
    expect(file(files, 'proxies/shipping-v1/apiproxy/policies/AM-RemoveAuthHeaders.xml')).toContain('<Header name="apikey"/>');
  });

  it('write the settings into one KVM file per framework for this API', () => {
    const files = generate(cfg({ frameworks: { spikeArrest: true, auth: true, quota: true } }));
    const kvm = (name: string) => JSON.parse(file(files, `kvms/eval/framework/shipping-v1/${name}.json`)!);

    expect(kvm('FW-Spike-Arrest-Configs').entries).toEqual([{ name: 'shipping-v1', value: '{"spike":{"rate":"20ps"}}' }]);
    expect(kvm('FW-Quota-Configs').entries).toEqual([{ name: 'shipping-v1', value: '{"quota":{"allow":500,"interval":1,"timeunit":"minute"}}' }]);

    const auth = kvm('AuthorizationProxyConfig');
    expect(auth.entries).toHaveLength(1);
    expect(JSON.parse(auth.entries[0].value)).toEqual([
      { method: 'GET', url: '/shipments', securityMechanism: 'VerifyAPI' },
      { method: 'POST', url: '/shipments', securityMechanism: 'VerifyAPI' },
      { method: 'GET', url: '/shipments/', securityMechanism: 'VerifyAPI' }, // /{id} and /{id}/events share this prefix
    ]); // disabled /reports is not allowed
    expect(file(files, 'proxies/shipping-v1/README.md')).toContain('apikey: $CLIENT_ID');
  });

  it('cuts templated paths at the first parameter for SF-AUTH prefix matching', () => {
    expect(authUrlPrefix('/a/{id}/b')).toBe('/a/');
    expect(authUrlPrefix('/a/b')).toBe('/a/b');
  });

  it('CORS framework answers preflight first and adds headers after the caller is authenticated', () => {
    const c = cfg({ frameworks: { cors: true } });
    const plan = buildFlowPlan(c).proxyPreFlowRequest;
    const cors = plan.map((s, i) => ({ ...s, i })).filter((s) => s.policy === 'FC-SF-CORS');
    expect(cors).toHaveLength(2);
    expect(cors[0].condition).toBe('request.verb = "OPTIONS"');
    expect(cors[1].i).toBeGreaterThan(plan.findIndex((s) => s.policy === 'VA-VerifyAPIKey'));
    expect(plan.some((s) => s.policy === 'CORS-Add')).toBe(false);

    const files = generate(c);
    const ep = file(files, 'proxies/shipping-v1/apiproxy/proxies/default.xml')!;
    expect(ep).toContain('<RouteRule name="preflight">');
    // preflight step keeps its own condition; every other step skips OPTIONS
    expect(ep).toContain('<Step><Name>FC-SF-CORS</Name><Condition>request.verb = &quot;OPTIONS&quot;</Condition></Step>');
    expect(ep).toContain('<Step><Name>FC-SF-CORS</Name><Condition>request.verb != &quot;OPTIONS&quot;</Condition></Step>');

    const kvm = JSON.parse(file(files, 'kvms/eval/framework/shipping-v1/FW-Cors-Configs.json')!);
    expect(kvm.entries.map((e: any) => e.name)).toEqual(['shipping-v1', 'shipping-v1_ops-app', 'shipping-v1_ship-app']);
    expect(JSON.parse(kvm.entries[0].value)).toMatchObject({ allowedOrigins: 'https://ops.example.com', allowCredentials: 'false', maxAgeSeconds: '600' });
  });

  it('keep at least the protection of the policy they replace', () => {
    const msg = (o: Record<string, unknown>) => issues(o).join(' | ');
    expect(msg({ frameworks: { auth: true }, security: { authType: 'JWT', jwt: { issuer: 'https://idp.example.com', audience: 'a', jwksUri: 'https://idp.example.com/jwks' } } })).toMatch(/frameworks.auth/);
    expect(msg({ frameworks: { auth: true }, security: { authType: 'API_KEY', mtlsRequired: true } })).toMatch(/frameworks.auth: mTLS/);
    expect(msg({ frameworks: { auth: true }, security: { authType: 'OAUTH2_CC', scopes: ['shipments.read'] } })).toMatch(/scopes/);
    expect(msg({ frameworks: { auth: true }, security: { authType: 'OAUTH2_CC' } })).toBe('');
    expect(msg({ frameworks: { cors: true, auth: true } })).toBe(''); // SF-CORS reads developer.app.name, set by SF-AUTH too
    expect(msg({ frameworks: { cors: true, auth: true }, security: { authType: 'OAUTH2_CC' } })).toBe('');
    expect(msg({ frameworks: { cors: true }, security: { authType: 'JWT', jwt: { issuer: 'https://idp.example.com', audience: 'a', jwksUri: 'https://idp.example.com/jwks' } } })).toMatch(/frameworks.cors/);
    expect(msg({ frameworks: { cors: true }, cors: { enabled: false } })).toMatch(/Enable CORS/);
    expect(msg({ frameworks: { spikeArrest: true, quota: true, cors: true } })).toBe('');
  });
});

describe('apps onboarded after the API is live (CORS framework)', () => {
  it('get their own <proxy>_<appName> key with the same CORS settings as the API', () => {
    const c = cfg({ frameworks: { cors: true } });
    const f = generateCorsAppKvm(c, 'eval', 'late-app')!;
    expect(f.path).toBe('kvms/eval/framework/shipping-v1/apps/late-app/FW-Cors-Configs.json');
    const kvm = JSON.parse(f.content);
    expect(kvm.name).toBe('FW-Cors-Configs');
    const apiFile = generate(c).find((x) => x.path === 'kvms/eval/framework/shipping-v1/FW-Cors-Configs.json')!;
    const apiValue = JSON.parse(apiFile.content).entries[0].value;
    expect(kvm.entries).toEqual([{ name: 'shipping-v1_late-app', value: apiValue }]);
  });
  it('are skipped for APIs that do not use the CORS framework', () => {
    expect(generateCorsAppKvm(cfg(), 'eval', 'late-app')).toBeNull();
  });
});

describe('traffic framework (F4, sf-traffic-policy-v1)', () => {
  const traffic = (o: Record<string, unknown> = {}) =>
    cfg({ frameworks: { traffic: true }, traffic: { spikeArrest: '20ps', quota: { limit: 500, interval: 1, timeUnit: 'minute' }, tier: 'GOLD', productSpike: '50ps' }, ...o });
  const P = 'proxies/shipping-v1/apiproxy';

  it('replaces the proxy-level spike arrest and quota by one FlowCallout per operation', () => {
    const c = traffic();
    expect(preflow(c)).not.toContain('SA-SpikeArrest');
    expect(preflow(c)).not.toContain('Q-Quota');
    const files = generate(c);
    expect(files.some((f) => /\/policies\/(SA-SpikeArrest|Q-Quota|Q-[a-z]\w*)\.xml$/.test(f.path))).toBe(false);
    const endpoint = file(files, `${P}/proxies/default.xml`)!;
    for (const op of ['listShipments', 'createShipment', 'getShipment', 'listEvents']) {
      expect(endpoint).toContain(`<Step><Name>FC-Traffic-${op}</Name>`);
      const fc = file(files, `${P}/policies/FC-Traffic-${op}.xml`)!;
      expect(fc).toContain('<SharedFlowBundle>sf-traffic-policy-v1</SharedFlowBundle>');
      expect(fc).toContain(`<Parameter name="traffic.input.operation">${op}</Parameter>`);
      expect(fc).toContain('<Parameter name="traffic.input.backendSpike">20ps</Parameter>');
    }
    // the callout runs after authentication (client_id is set in the PreFlow) and never for CORS preflights
    expect(endpoint.indexOf('VA-VerifyAPIKey')).toBeLessThan(endpoint.indexOf('FC-Traffic-'));
    expect(endpoint).toMatch(/FC-Traffic-listShipments<\/Name><Condition>request.verb != &quot;OPTIONS&quot;/);
  });

  it('adds rate-limit headers to responses and errors, and lets the error framework own TRAFFIC.* errors', () => {
    const endpoint = file(generate(traffic()), `${P}/proxies/default.xml`)!;
    const post = endpoint.slice(endpoint.indexOf('<PostFlow'), endpoint.indexOf('</PostFlow>'));
    expect(post).toContain('<Step><Name>AM-TrafficRateLimitHeaders</Name><Condition>traffic.headers.limit != null</Condition></Step>');
    const fault = endpoint.slice(endpoint.indexOf('<DefaultFaultRule'), endpoint.indexOf('</DefaultFaultRule>'));
    expect(fault).toContain('<Step><Name>AM-Error-Default</Name><Condition>errfw.result.source = null</Condition></Step>');
    expect(fault).toContain('AM-TrafficRetryAfter');
  });

  it('puts the tier and the product spike rate on the API product, and needs both shared flows deployed', () => {
    const c = traffic();
    const product = JSON.parse(file(generate(c), 'products/shipping-v1-product.json')!);
    expect(product.attributes).toEqual(expect.arrayContaining([{ name: 'tier', value: 'GOLD' }, { name: 'traffic.spike', value: '50ps' }]));
    expect(frameworkSharedFlows(c)).toEqual(expect.arrayContaining(['sf-error-handler-v1', 'sf-traffic-policy-v1']));
    expect(frameworkSharedFlows(cfg())).not.toContain('sf-traffic-policy-v1');
  });

  it('cannot be combined with the quota / spike arrest frameworks', () => {
    expect(issues({ frameworks: { traffic: true, quota: true } }).join()).toMatch(/frameworks.traffic/);
    expect(issues({ frameworks: { traffic: true, spikeArrest: true } }).join()).toMatch(/frameworks.traffic/);
    expect(issues({ frameworks: { traffic: true } })).toEqual([]);
  });
});
