import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig, normalizeConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { generateReleasePlaceholders } from '../src/modules/generator/configGenerator';
import { newTargetServers, resourceTargets, reusedTargetServers, routeOrder, targetEndpointName, usedTargetServers } from '../src/modules/generator/targets';
import { apiReferences } from '../src/modules/config/config.service';
import { proxyLimitsFromRequest, requestTrafficProblems } from '../src/modules/traffic/traffic.request';
import { partnerConfig } from './generator.test';

const spec = YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const meta = { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x' };

/** internal API key API with three backends and the traffic framework */
const raw = () => ({
  proxyName: 'customer-accounts-v1',
  basePath: '/customer-accounts/v1',
  consumerType: 'INTERNAL',
  resources: [
    { path: '/accounts', verb: 'GET', operationId: 'listAccounts', target: { serverName: 'accounts-read', path: '/read/v2' } },
    { path: '/accounts', verb: 'POST', operationId: 'createAccount', target: { serverName: 'accounts-write', path: '/write', ioTimeoutMs: 60000 },
      limits: { default: { quota: { limit: 100, interval: 1, timeUnit: 'minute' }, spike: '5ps' }, ceiling: { quota: { limit: 1000, interval: 1, timeUnit: 'minute' } } } },
    { path: '/accounts/{accountId}', verb: 'GET', operationId: 'getAccount' },
    { path: '/accounts/search', verb: 'GET', operationId: 'searchAccounts', target: { serverName: 'customer-core-backend', path: '/search' } },
  ],
  security: { authType: 'API_KEY' },
  traffic: {
    spikeArrest: '200ps', quota: { limit: 100000, interval: 1, timeUnit: 'day' }, tier: 'GOLD', productSpike: '50ps',
    proxyLimits: { default: { quota: { limit: 50000, interval: 1, timeUnit: 'day' }, spike: '20ps' }, ceiling: { quota: { limit: 90000, interval: 1, timeUnit: 'day' } } },
  },
  frameworks: { traffic: true },
  cors: {},
  ipAllowlist: {},
  threatProtection: {},
  target: { serverName: 'customer-core-backend', host: 'core.internal.example.com', basePath: '/core' },
  targetServers: [
    { serverName: 'accounts-read', host: 'read.internal.example.com', port: 8443 },
    { serverName: 'accounts-write', host: 'write.internal.example.com', isNew: false },
  ],
  sharedFlows: {},
  consumers: [{ kind: 'DEVELOPER', consumerName: 'Team A', developerEmail: 'a@example.com', appName: 'team-a-accounts' }],
  product: { name: 'customer-accounts-v1-product', displayName: 'Customer Accounts v1' },
});
const cfg = () => DevRequestConfig.parse(raw());
const issues = (r: unknown) => {
  const p = DevRequestConfig.safeParse(normalizeConfig(r));
  return p.success ? [] : p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('target endpoint per resource', () => {
  it('orders routes like flows: deeper paths first, literal before templated, then spec order', () => {
    const order = routeOrder(cfg().resources).map((r) => r.operationId);
    expect(order).toEqual(['searchAccounts', 'getAccount', 'listAccounts', 'createAccount']);
  });

  it('gives every enabled resource a dedicated TargetEndpoint on its server and path', () => {
    const t = Object.fromEntries(resourceTargets(cfg()).map((x) => [x.operationId, x]));
    expect(t.listAccounts).toMatchObject({ endpoint: 'listAccounts', targetPath: '/read/v2', inherited: false });
    expect(t.listAccounts.server.serverName).toBe('accounts-read');
    expect(t.createAccount).toMatchObject({ ioTimeoutMs: 60000, connectTimeoutMs: 5000 });
    // no target of its own: the default target (server + base path)
    expect(t.getAccount).toMatchObject({ targetPath: '/core', inherited: true });
    expect(t.getAccount.server.serverName).toBe('customer-core-backend');
    const c = cfg();
    c.resources[0].enabled = false;
    expect(resourceTargets(c).map((x) => x.operationId)).not.toContain('listAccounts');
    expect(targetEndpointName('default')).toBe('default-operation');
    expect(targetEndpointName('get account/{id}')).toBe('get-account--id-');
  });

  it('generates one TargetEndpoint file per resource and RouteRules in flow order before the default route', () => {
    const files = generateAll({ config: cfg(), specJson: spec, env: 'dev', meta });
    const root = 'proxies/customer-accounts-v1/apiproxy';
    const targets = files.filter((f) => f.path.startsWith(`${root}/targets/`)).map((f) => path.basename(f.path, '.xml')).sort();
    expect(targets).toEqual(['createAccount', 'default', 'getAccount', 'listAccounts', 'searchAccounts']);
    const read = files.find((f) => f.path === `${root}/targets/listAccounts.xml`)!.content;
    expect(read).toContain('<TargetEndpoint name="listAccounts">');
    expect(read).toContain('<Server name="accounts-read"/>');
    expect(read).toContain('<Path>/read/v2</Path>');
    const write = files.find((f) => f.path === `${root}/targets/createAccount.xml`)!.content;
    expect(write).toContain('<Property name="io.timeout.millis">60000</Property>');

    const pe = files.find((f) => f.path === `${root}/proxies/default.xml`)!.content;
    const flowConditions = [...pe.matchAll(/<Flow name="([^"]+)">[\s\S]*?<Condition>([^<]+)<\/Condition>/g)].filter((m) => m[1] !== 'NotFound').map((m) => [m[1], m[2]]);
    const routes = [...pe.matchAll(/<RouteRule name="([^"]+)">\s*(?:<Condition>([^<]+)<\/Condition>\s*)?(?:<TargetEndpoint>([^<]+)<\/TargetEndpoint>)?/g)].map((m) => ({ name: m[1], condition: m[2], target: m[3] }));
    // same conditions, same order: the RouteRule always belongs to the flow that ran
    expect(routes.filter((r) => r.name !== 'default').map((r) => [r.target, r.condition])).toEqual(flowConditions);
    expect(routes.at(-1)).toEqual({ name: 'default', condition: undefined, target: 'default' });
    expect(pe).toContain('<Condition>(proxy.pathsuffix MatchesPath "/accounts/search") and (request.verb = "GET")</Condition>');

    // every RouteRule target exists, every step has its policy
    const policyNames = new Set(files.filter((f) => f.path.includes('/policies/')).map((f) => path.basename(f.path, '.xml')));
    for (const r of routes) if (r.target) expect(targets).toContain(r.target);
    for (const ep of files.filter((f) => f.path.startsWith(`${root}/targets/`)))
      for (const m of ep.content.matchAll(/<Step><Name>([^<]+)<\/Name>/g)) expect(policyNames).toContain(m[1]);
  });

  it('keeps the CORS preflight and pattern routes first', () => {
    const r: any = raw();
    r.consumerType = 'BROWSER_APP';
    r.security = { authType: 'OAUTH2_AUTHCODE_JWT', jwt: { issuer: 'https://idp.example.com', audience: 'api', jwksUri: 'https://idp.example.com/jwks' } };
    r.frameworks = {};
    r.cors = { enabled: true, allowOrigins: ['https://app.example.com'] };
    const pe = generateAll({ config: DevRequestConfig.parse(r), specJson: spec, env: 'dev', meta }).find((f) => f.path.endsWith('/proxies/default.xml'))!.content;
    expect([...pe.matchAll(/<RouteRule name="([^"]+)">/g)].map((m) => m[1])[0]).toBe('preflight');
  });

  it('creates a target server file and pipeline only for new servers that are used', () => {
    const c = cfg();
    expect(usedTargetServers(c).map((t) => t.serverName)).toEqual(['customer-core-backend', 'accounts-read', 'accounts-write']);
    expect(newTargetServers(c).map((t) => t.serverName)).toEqual(['customer-core-backend', 'accounts-read']);
    expect(reusedTargetServers(c).map((t) => t.serverName)).toEqual(['accounts-write']);
    const files = generateAll({ config: c, specJson: spec, env: 'dev', meta }).map((f) => f.path);
    expect(files).toContain('targetservers/dev/accounts-read.json');
    expect(files).not.toContain('targetservers/dev/accounts-write.json');
    const ph = generateReleasePlaceholders(c, ['prod']).map((f) => f.path);
    expect(ph).toEqual(expect.arrayContaining(['targetservers/prod/customer-core-backend.json', 'targetservers/prod/accounts-read.json']));
    // F7: the API needs every server it calls in each environment
    expect(apiReferences(c).targetServers).toEqual(['customer-core-backend', 'accounts-read', 'accounts-write']);
    const readme = generateAll({ config: c, specJson: spec, env: 'dev', meta }).find((f) => f.path.endsWith('README.md'))!.content;
    expect(readme).toContain('| GET | `/accounts` | listAccounts | listAccounts | accounts-read: `https://read.internal.example.com:8443/read/v2/accounts` |');
  });

  it('refuses undeclared, duplicate, unused and plain-HTTP target servers', () => {
    const a: any = raw();
    a.resources[2].target = { serverName: 'unknown-backend', path: '/x' };
    expect(issues(a).join()).toMatch(/target server "unknown-backend" is not declared/);
    const b: any = raw();
    b.targetServers.push({ serverName: 'accounts-read', host: 'x' });
    expect(issues(b).join()).toMatch(/appears twice/);
    const u: any = raw();
    u.targetServers.push({ serverName: 'spare-backend', host: 'spare.example.com' });
    expect(issues(u).join()).toMatch(/"spare-backend" is not used by any resource/);
    const t: any = raw();
    t.targetServers[0].sslEnabled = false;
    expect(issues(t).join()).toMatch(/targetServers.0.sslEnabled: Southbound TLS is mandatory/);
    const p: any = raw();
    p.resources[0].target.path = 'read?x=1';
    expect(issues(p).join()).toMatch(/Target path/);
    // a target row without server = the default target
    const n: any = raw();
    n.resources[0].target = { serverName: '', path: '' };
    n.targetServers = n.targetServers.filter((x: any) => x.serverName !== 'accounts-read');
    expect(issues(n)).toEqual([]);
  });

  it('accepts older requests without per-resource targets (one endpoint per resource on the default target)', () => {
    const c = partnerConfig();
    const t = resourceTargets(c);
    expect(t.every((x) => x.inherited && x.server.serverName === 'customer-core-backend' && x.targetPath === '/core/customers')).toBe(true);
  });
});

describe('traffic limits captured per the traffic framework (F4)', () => {
  it('maps the request to the proxy limits document of sf-traffic-policy-v1', () => {
    const doc = proxyLimitsFromRequest(cfg(), new Set(['searchAccounts']));
    expect(doc).toEqual({
      backend: { spike: '200ps' },
      proxy: { default: { quota: { limit: 50000, interval: 1, unit: 'day' }, spike: '20ps' }, ceiling: { quota: { limit: 90000, interval: 1, unit: 'day' } } },
      resources: {
        createAccount: { default: { quota: { limit: 100, interval: 1, unit: 'minute' }, spike: '5ps' }, ceiling: { quota: { limit: 1000, interval: 1, unit: 'minute' } } },
        searchAccounts: { heavy: true },
      },
    });
    // older requests: the quota override becomes the resource default
    const old = proxyLimitsFromRequest(partnerConfig());
    expect(old.resources).toEqual({ getAccount: { default: { quota: { limit: 100, interval: 1, unit: 'minute' } } } });
  });

  it('blocks submit with the framework rules (ceiling, heavy) and warns on unreachable limits', () => {
    expect(requestTrafficProblems(cfg(), new Set()).errors).toEqual([]);
    expect(requestTrafficProblems(cfg(), new Set(['searchAccounts'])).errors.join()).toMatch(/searchAccounts is marked x-traffic-class: heavy/);
    const r: any = raw();
    r.traffic.proxyLimits.default.quota.limit = 95000;
    expect(requestTrafficProblems(DevRequestConfig.parse(r), new Set()).errors.join()).toMatch(/proxy default quota .* is above the ceiling/);
    const w: any = raw();
    w.traffic.proxyLimits = { default: { quota: { limit: 500000, interval: 1, timeUnit: 'day' } } };
    expect(requestTrafficProblems(DevRequestConfig.parse(w), new Set()).warnings.join()).toMatch(/can never be reached under the product quota/);
    // without the framework nothing is checked (the proxy-wide policies apply)
    const off: any = raw();
    off.frameworks = {};
    expect(requestTrafficProblems(DevRequestConfig.parse(off), new Set(['searchAccounts'])).errors).toEqual([]);
  });

  it('drops half-filled limits from the form and rejects invalid rates', () => {
    const r: any = raw();
    r.resources[0].limits = { default: { quota: { interval: 1, timeUnit: 'minute' }, spike: '' }, ceiling: {} };
    r.traffic.proxyLimits = { default: { quota: { limit: null, interval: 1, timeUnit: 'day' } } };
    const n = normalizeConfig(r);
    expect(n.resources[0].limits).toBeUndefined();
    expect(n.traffic.proxyLimits).toBeUndefined();
    const bad: any = raw();
    bad.resources[1].limits.default.spike = '0ps';
    expect(issues(bad).join()).toMatch(/e\.g\. 50ps/);
  });
});
