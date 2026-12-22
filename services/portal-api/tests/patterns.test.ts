/**
 * F6 Reusable mediation & integration patterns: the catalogue (in step with the shared-flow bundles and the platform
 * artifacts), the development form rules and hints, the generator (FlowCallouts with parameters, step order, the
 * short-circuit RouteRule, the target-auth KVM file holding Secret Manager references only), the F3 cache rule, the
 * usage index, migration 018, and the JavaScript of sf-target-auth-v1 / sf-cache-v1 / sf-idempotency-v1 run against a
 * simulated Apigee message context.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig, normalizeConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { generateReleasePlaceholders } from '../src/modules/generator/configGenerator';
import { frameworkKvms, frameworkSharedFlows } from '../src/modules/generator/frameworks';
import { buildFlowPlan } from '../src/modules/generator/flowPlan';
import { cacheIssues, DEFAULT_CLASS_POLICIES } from '../src/modules/data/data.standard';
import { PLATFORM_ARTIFACTS } from '../src/modules/platform/platform.artifacts';
import {
  BUILT_PATTERNS, CACHE_FLOW, IDEMPOTENCY_FLOW, PATTERNS, patternHints, patternProblems, patternsUsed, patternSharedFlows, shortCircuitCondition, TARGET_AUTH_FLOW,
  TARGET_AUTH_KVM, targetAuthKvmFile, usesF6Pattern,
} from '../src/modules/patterns/patterns.standard';

const ROOT = path.join(__dirname, '../../..');
const SF = path.join(ROOT, 'templates/apim-repo/sharedflows');
const read = (...p: string[]) => fs.readFileSync(path.join(SF, ...p), 'utf8');
const jsOf = (flow: string, f: string) => read(flow, 'sharedflowbundle/resources/jsc', f);
const spec = YAML.parse(fs.readFileSync(path.join(ROOT, 'templates/samples/customer-accounts-v1.yaml'), 'utf8'));

// ---------------------------------------------------------------- simulated message context
type Vars = Record<string, any>;
function ctx(initial: Vars) {
  const v: Vars = { ...initial };
  const context = { getVariable: (n: string) => (n in v ? v[n] : null), setVariable: (n: string, x: any) => (v[n] = x) };
  const sha = () => {
    const h = crypto.createHash('sha256');
    return { update: (s: string) => h.update(String(s)), digest: () => h.digest('hex') };
  };
  const exec = (src: string) => vm.runInNewContext(src, { context, crypto: { getSHA256: sha } });
  return { v, exec };
}

// ---------------------------------------------------------------- fixtures
const SECRET = (k: string) => `projects/p1/secrets/target-auth-dev-customer-accounts-v1-${k}/versions/latest`;
const raw = (over: Record<string, any> = {}) => ({
  proxyName: 'customer-accounts-v1',
  basePath: '/customer-accounts/v1',
  consumerType: 'PARTNER',
  resources: [
    { path: '/accounts', verb: 'GET', operationId: 'listAccounts' },
    { path: '/accounts', verb: 'POST', operationId: 'createAccount' },
    { path: '/accounts/{accountId}', verb: 'GET', operationId: 'getAccount', claimMatch: { claim: 'account_id', param: 'accountId' } },
  ],
  security: { authType: 'OAUTH2_CC', profile: 'partner-mtls-oauth', mtlsRequired: true, scopes: ['accounts.read'] },
  traffic: { spikeArrest: '50ps', quota: { limit: 10000, interval: 1, timeUnit: 'day' } },
  cors: {},
  ipAllowlist: { enabled: false, cidrs: [] },
  threatProtection: {},
  target: { serverName: 'customer-core-backend', host: 'customer-core.internal.example.com', basePath: '/core/customers' },
  kvms: [],
  sharedFlows: {},
  consumers: [{ kind: 'APP_GROUP', consumerName: 'Partner Inc', appGroupName: 'partner-inc', appName: 'partner-inc-accounts', certFingerprint: 'AB:'.repeat(31) + 'AB' }],
  product: { name: 'customer-accounts-v1-product', displayName: 'Customer Accounts v1' },
  ...over,
});
const allPatterns = {
  targetAuth: {
    mode: 'OAUTH2_CC',
    tokenUrl: 'https://idp.backend.example.com/oauth/token',
    scope: 'core.read',
    credentials: [
      { key: 'clientId', secretRef: SECRET('clientId') },
      { key: 'clientSecret', secretRef: SECRET('clientSecret') },
    ],
  },
  cache: { operations: [{ operationId: 'getAccount', ttlSec: 120 }] },
  idempotency: { operations: ['createAccount'], ttlSec: 3600, required: true },
};
const parse = (over: Record<string, any> = {}) => DevRequestConfig.safeParse(normalizeConfig(raw(over)));
const issues = (over: Record<string, any> = {}) => {
  const r = parse(over);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const cfgOf = (over: Record<string, any> = {}) => {
  const r = parse(over);
  if (!r.success) throw new Error(JSON.stringify(r.error.issues));
  return r.data;
};
const generate = (over: Record<string, any> = {}) => {
  const cfg = cfgOf(over);
  const files = generateAll({ config: cfg, specJson: spec, env: 'dev', meta: { title: 'T', version: '1', designUrl: 'x', devHost: 'api-dev', branch: 'b' } });
  return { cfg, files, file: (end: string) => files.find((f) => f.path.endsWith(end))?.content };
};
const steps = (xml: string) => [...xml.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);

// ---------------------------------------------------------------- catalogue ↔ bundles ↔ platform artifacts
describe('F6 catalogue', () => {
  it('has the three selectable patterns, each with a bundle, and only existing bundles as AVAILABLE / PLATFORM', () => {
    expect(BUILT_PATTERNS.sort()).toEqual([CACHE_FLOW, IDEMPOTENCY_FLOW, TARGET_AUTH_FLOW].sort());
    for (const p of PATTERNS) {
      const exists = fs.existsSync(path.join(SF, p.name, 'sharedflowbundle'));
      expect(exists, p.name).toBe(p.status !== 'PLANNED');
      expect(p.name).toMatch(/^sf-[a-z0-9-]+-v[0-9]+$/);
    }
  });
  it('is deployed by the platform bootstrap, after sf-error-handler-v1 which the patterns raise through', () => {
    const names = PLATFORM_ARTIFACTS.map((a) => a.name);
    for (const p of BUILT_PATTERNS) {
      expect(names, p).toContain(p);
      expect(names.indexOf(p)).toBeGreaterThan(names.indexOf('sf-error-handler-v1'));
    }
  });
  it('marks the sensitive patterns for SECURITY / DATA sign-off', () => {
    expect(PATTERNS.find((p) => p.name === TARGET_AUTH_FLOW)!.sensitive.credentials).toBe(true);
    expect(PATTERNS.find((p) => p.name === CACHE_FLOW)!.sensitive.data).toBe(true);
    expect(PATTERNS.find((p) => p.name === IDEMPOTENCY_FLOW)!.sensitive.data).toBe(true);
  });
});

describe('F6 shared-flow bundles', () => {
  for (const flow of [TARGET_AUTH_FLOW, CACHE_FLOW, IDEMPOTENCY_FLOW]) {
    it(`${flow}: every step has a policy file, every policy is used, JS files exist and raise via sf-error-handler-v1`, () => {
      const policyDir = path.join(SF, flow, 'sharedflowbundle/policies');
      const policies = fs.readdirSync(policyDir).map((f) => f.replace(/\.xml$/, ''));
      const used = new Set(steps(read(flow, 'sharedflowbundle/sharedflows/default.xml')));
      expect([...used].filter((s) => !policies.includes(s))).toEqual([]);
      expect(policies.filter((p) => !used.has(p))).toEqual([]);
      for (const p of policies) {
        const xml = fs.readFileSync(path.join(policyDir, `${p}.xml`), 'utf8');
        const res = xml.match(/<ResourceURL>jsc:\/\/([^<]+)<\/ResourceURL>/);
        if (res) expect(fs.existsSync(path.join(SF, flow, 'sharedflowbundle/resources/jsc', res[1])), res[1]).toBe(true);
        // a pattern calls the error framework, and the F5 service callout log after each ServiceCallout
        if (/<FlowCallout/.test(xml)) expect(xml, p).toMatch(/<SharedFlowBundle>(sf-error-handler-v1|sf-callout-log-v1)<\/SharedFlowBundle>/);
      }
      expect(fs.existsSync(path.join(SF, flow, `${flow}.xml`)) || fs.existsSync(path.join(SF, flow, 'sharedflowbundle', `${flow}.xml`))).toBe(true);
    });
  }
  it('target-auth reads credentials into private.* variables only', () => {
    const kvm = read(TARGET_AUTH_FLOW, 'sharedflowbundle/policies/KVM-TaGet.xml');
    expect(kvm).toContain(`mapIdentifier="${TARGET_AUTH_KVM}"`);
    const assigned = [...kvm.matchAll(/assignTo="([^"]+)"/g)].map((m) => m[1]);
    expect(assigned.filter((a) => a !== 'targetauth.kvm.config' && !a.startsWith('private.'))).toEqual([]);
  });
  it('JavaScript is ES5 (no let/const/arrow functions)', () => {
    for (const flow of [TARGET_AUTH_FLOW, CACHE_FLOW, IDEMPOTENCY_FLOW])
      for (const f of fs.readdirSync(path.join(SF, flow, 'sharedflowbundle/resources/jsc'))) {
        const src = jsOf(flow, f);
        expect(src, f).not.toMatch(/\b(let|const)\s|=>/);
        expect(() => new vm.Script(src), f).not.toThrow();
      }
  });
});

// ---------------------------------------------------------------- sf-target-auth-v1 JavaScript
describe('sf-target-auth-v1 JavaScript', () => {
  const resolve = jsOf(TARGET_AUTH_FLOW, 'target-auth-resolve.js');
  const token = jsOf(TARGET_AUTH_FLOW, 'target-auth-token.js');
  const apikey = jsOf(TARGET_AUTH_FLOW, 'target-auth-apikey.js');
  const run = (cfg: unknown, creds: Vars, key = 'orders-v1') => {
    const c = ctx({ 'targetauth.input.key': key, 'targetauth.kvm.config': cfg === undefined ? null : JSON.stringify(cfg), ...Object.fromEntries(Object.entries(creds).map(([k, x]) => [`private.targetauth.${k}`, x])) });
    c.exec(resolve);
    return c;
  };
  it('accepts a complete oauth2-cc configuration', () => {
    const { v } = run({ mode: 'oauth2-cc', tokenUrl: 'https://idp/t', scope: 's' }, { clientId: 'id', clientSecret: 'sec' });
    expect(v['targetauth.result.raise']).toBe('false');
    expect(v['targetauth.mode']).toBe('oauth2-cc');
    expect(v['targetauth.tokenUrl']).toBe('https://idp/t');
  });
  it('fails closed with TARGET_AUTH_CONFIG 500 and never copies a credential into the message', () => {
    for (const [cfg, creds] of [
      [undefined, {}],
      [{ mode: 'magic' }, {}],
      [{ mode: 'oauth2-cc', tokenUrl: 'http://idp/t' }, { clientId: 'id', clientSecret: 'sec' }],
      [{ mode: 'oauth2-cc', tokenUrl: 'https://idp/t' }, { clientId: 'id' }],
      [{ mode: 'basic' }, { username: 'u' }],
      [{ mode: 'apikey', header: 'Authorization' }, { apiKey: 'k' }],
    ] as [unknown, Vars][]) {
      const { v } = run(cfg, creds);
      expect(v['targetauth.result.raise'], JSON.stringify(cfg)).toBe('true');
      expect(v['targetauth.result.code']).toBe('TARGET_AUTH_CONFIG');
      expect(v['targetauth.result.status']).toBe('500');
      expect(JSON.stringify(v['targetauth.result.message'])).not.toMatch(/sec|"k"/);
    }
    expect(run({ mode: 'basic' }, { username: 'u', password: 'p' }, '').v['targetauth.result.raise']).toBe('true');
  });
  it('caches the token until 60 s before expiry (60 s – 1 h) and keeps it private', () => {
    const t = (status: number | null, body: unknown) => {
      const c = ctx({ 'targetauth.tokenResponse.status.code': status, 'targetauth.tokenResponse.content': typeof body === 'string' ? body : JSON.stringify(body) });
      c.exec(token);
      return c.v;
    };
    const ok = t(200, { access_token: 'tok', expires_in: 3599 });
    expect(ok['private.targetauth.token']).toBe('tok');
    expect(ok['targetauth.tokenTtl']).toBe('3539');
    expect(ok['targetauth.tokenCached']).toBe('false');
    expect(Object.entries(ok).filter(([k, x]) => x === 'tok' && !k.startsWith('private.'))).toEqual([]);
    expect(t(200, { access_token: 'tok', expires_in: 30 })['targetauth.tokenTtl']).toBe('60');
    expect(t(200, { access_token: 'tok', expires_in: 99999 })['targetauth.tokenTtl']).toBe('3600');
    expect(t(200, { access_token: 'tok' })['targetauth.tokenTtl']).toBe('300');
    for (const bad of [t(401, { error: 'invalid_client' }), t(null, ''), t(200, 'not json'), t(200, { token: 'x' })]) {
      expect(bad['targetauth.result.code']).toBe('TARGET_AUTH_TOKEN');
      expect(bad['targetauth.result.status']).toBe('502');
      expect(bad['private.targetauth.token']).toBeUndefined();
    }
  });
  it('sets the API key header from the configuration', () => {
    const c = run({ mode: 'apikey', header: 'X-Backend-Key' }, { apiKey: 'k1' });
    c.exec(apikey);
    expect(c.v['request.header.X-Backend-Key']).toBe('k1');
    const d = run({ mode: 'apikey' }, { apiKey: 'k2' });
    d.exec(apikey);
    expect(d.v['request.header.x-api-key']).toBe('k2');
  });
});

// ---------------------------------------------------------------- sf-cache-v1 JavaScript
describe('sf-cache-v1 JavaScript', () => {
  const key = jsOf(CACHE_FLOW, 'cache-key.js');
  const hit = jsOf(CACHE_FLOW, 'cache-hit.js');
  const entry = jsOf(CACHE_FLOW, 'cache-entry.js');
  const lookup = (over: Vars = {}) => {
    const c = ctx({ 'request.verb': 'GET', 'apiproxy.name': 'orders-v1', 'cache.input.operation': 'getOrder', 'cache.input.ttl': '120', 'proxy.pathsuffix': '/orders/1', 'request.querystring': 'b=2&a=1', 'request.header.Accept': 'application/json', client_id: 'app-1', ...over });
    c.exec(key);
    return c.v;
  };
  it('keys per proxy, operation, consumer, path, sorted query and Accept', () => {
    const v = lookup();
    expect(v['cache.key']).toBe('orders-v1|getOrder|app-1|/orders/1|a=1&b=2|application/json');
    expect(v['cache.ttl']).toBe('120');
    expect(lookup({ 'request.querystring': 'a=1&b=2' })['cache.key']).toBe(v['cache.key']);
    expect(lookup({ client_id: 'app-2' })['cache.key']).not.toBe(v['cache.key']);
    expect(lookup({ 'secbase.clientId': 'cid' })['cache.key']).toContain('|cid|');
  });
  it('does not cache without a consumer, for no-cache / no-store, or for non-GET', () => {
    expect(lookup({ client_id: null })['cache.key']).toBeNull();
    expect(lookup({ 'request.header.Cache-Control': 'no-cache' })['cache.key']).toBeNull();
    expect(lookup({ 'request.header.Cache-Control': 'private, no-store' })['cache.key']).toBeNull();
    expect(lookup({ 'request.verb': 'POST' })['cache.key']).toBeNull();
  });
  it('clamps the TTL to 1 – 86400 seconds', () => {
    expect(lookup({ 'cache.input.ttl': '0' })['cache.ttl']).toBe('60');
    expect(lookup({ 'cache.input.ttl': '999999' })['cache.ttl']).toBe('86400');
  });
  it('turns a stored entry into a hit and anything unreadable into a miss', () => {
    const h = (raw: unknown) => {
      const c = ctx({ 'cache.entry': raw });
      c.exec(hit);
      return c.v;
    };
    const ok = h(JSON.stringify({ status: 200, contentType: 'application/json', body: '{"id":1}' }));
    expect(ok['cache.result.hit']).toBe('true');
    expect(ok['cache.body']).toBe('{"id":1}');
    for (const bad of [null, '', 'not json', JSON.stringify({ status: 200 })]) expect(h(bad)['cache.result.hit']).toBe('false');
  });
  it('stores 200 answers up to 256 KB only', () => {
    const e = (status: number, body: string) => {
      const c = ctx({ 'response.status.code': status, 'response.content': body, 'response.header.Content-Type': 'application/json' });
      c.exec(entry);
      return c.v;
    };
    const ok = e(200, '{"a":1}');
    expect(ok['cache.store']).toBe('true');
    expect(JSON.parse(ok['cache.newEntry'])).toEqual({ status: 200, contentType: 'application/json', body: '{"a":1}' });
    expect(ok['response.header.X-Cache']).toBe('MISS');
    expect(e(404, '{}')['cache.store']).toBe('false');
    expect(e(200, 'x'.repeat(262145))['cache.store']).toBe('false');
  });
});

// ---------------------------------------------------------------- sf-idempotency-v1 JavaScript
describe('sf-idempotency-v1 JavaScript', () => {
  const key = jsOf(IDEMPOTENCY_FLOW, 'idem-key.js');
  const decide = jsOf(IDEMPOTENCY_FLOW, 'idem-decide.js');
  const entry = jsOf(IDEMPOTENCY_FLOW, 'idem-entry.js');
  const check = (over: Vars = {}, stored?: unknown) => {
    const c = ctx({ 'request.header.Idempotency-Key': 'k-1', 'request.content': '{"amount":10}', 'apiproxy.name': 'pay-v1', 'idem.input.operation': 'createPayment', 'idem.input.ttl': '3600', 'idem.input.required': 'true', client_id: 'app-1', ...over });
    c.exec(key);
    if (c.v['idem.key'] != null && c.v['idem.result.raise'] !== 'true') {
      c.v['idem.entry'] = stored === undefined ? null : JSON.stringify(stored);
      c.exec(decide);
    }
    return c.v;
  };
  const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
  it('builds the record key and the payload hash', () => {
    const v = check();
    expect(v['idem.key']).toBe('pay-v1|createPayment|app-1|k-1');
    expect(v['idem.hash']).toBe(sha('{"amount":10}'));
    expect(v['idem.ttl']).toBe('3600');
    expect(v['idem.result.replay']).toBe('false');
  });
  it('refuses a missing key when required (400) and an invalid key (400)', () => {
    const missing = check({ 'request.header.Idempotency-Key': null });
    expect([missing['idem.result.code'], missing['idem.result.status']]).toEqual(['IDEMPOTENCY_KEY_MISSING', '400']);
    expect(check({ 'request.header.Idempotency-Key': null, 'idem.input.required': 'false' })['idem.result.raise']).toBe('false');
    expect(check({ 'request.header.Idempotency-Key': 'has space' })['idem.result.code']).toBe('IDEMPOTENCY_KEY_INVALID');
    expect(check({ 'request.header.Idempotency-Key': 'x'.repeat(65) })['idem.result.code']).toBe('IDEMPOTENCY_KEY_INVALID');
  });
  it('replays the stored answer for the same payload and refuses another payload (422)', () => {
    const stored = { hash: sha('{"amount":10}'), status: 201, contentType: 'application/json', location: '/payments/9', body: '{"id":9}' };
    const replay = check({}, stored);
    expect(replay['idem.result.replay']).toBe('true');
    expect([replay['idem.status'], replay['idem.location'], replay['idem.body']]).toEqual(['201', '/payments/9', '{"id":9}']);
    const reused = check({ 'request.content': '{"amount":99}' }, stored);
    expect([reused['idem.result.code'], reused['idem.result.status']]).toEqual(['IDEMPOTENCY_KEY_REUSED', '422']);
    expect(reused['idem.result.replay']).toBe('false');
  });
  it('never remembers unauthenticated calls and clamps the TTL', () => {
    expect(check({ client_id: null })['idem.key']).toBeNull();
    expect(check({ 'idem.input.ttl': '5' })['idem.ttl']).toBe('86400');
    expect(check({ 'idem.input.ttl': '9999999' })['idem.ttl']).toBe('604800');
  });
  it('stores the first 2xx answer (≤ 256 KB) with the payload hash', () => {
    const e = (status: number, body: string) => {
      const c = ctx({ 'response.status.code': status, 'response.content': body, 'idem.hash': 'h', 'response.header.Location': '/p/1' });
      c.exec(entry);
      return c.v;
    };
    const ok = e(201, '{"id":1}');
    expect(ok['idem.store']).toBe('true');
    expect(JSON.parse(ok['idem.newEntry'])).toMatchObject({ hash: 'h', status: 201, location: '/p/1', body: '{"id":1}' });
    expect(e(500, '{}')['idem.store']).toBe('false');
    expect(e(200, 'x'.repeat(262145))['idem.store']).toBe('false');
  });
});

// ---------------------------------------------------------------- development form rules
describe('F6 development request rules', () => {
  it('accepts the full pattern configuration', () => {
    expect(issues({ patterns: allPatterns })).toEqual([]);
  });
  it('refuses backend authentication twice, http token URLs, missing / unknown / bad credentials', () => {
    expect(issues({ patterns: { targetAuth: allPatterns.targetAuth }, target: { ...raw().target, backendAuth: 'BASIC_FROM_KVM' } }).join('\n')).toMatch(/not both/);
    expect(issues({ patterns: { targetAuth: { ...allPatterns.targetAuth, tokenUrl: 'http://idp/t' } } }).join('\n')).toMatch(/https token URL/);
    expect(issues({ patterns: { targetAuth: { ...allPatterns.targetAuth, credentials: [allPatterns.targetAuth.credentials[0]] } } }).join('\n')).toMatch(/clientSecret is required/);
    expect(issues({ patterns: { targetAuth: { ...allPatterns.targetAuth, credentials: [...allPatterns.targetAuth.credentials, { key: 'apiKey', value: 'x' }] } } }).join('\n')).toMatch(/apiKey is not used/);
    expect(issues({ patterns: { targetAuth: { ...allPatterns.targetAuth, credentials: [{ key: 'clientId', secretRef: 'nope' }, allPatterns.targetAuth.credentials[1]] } } }).join('\n')).toMatch(/not a Secret Manager reference/);
    expect(issues({ patterns: { targetAuth: { mode: 'API_KEY', header: 'Authorization', credentials: [{ key: 'apiKey', value: 'k' }] } } }).join('\n')).toMatch(/not Authorization/);
  });
  it('never echoes a credential value in a problem', () => {
    const p = patternProblems({ proxyName: 'x', resources: [], target: { backendAuth: 'BASIC_FROM_KVM' }, patterns: { targetAuth: { mode: 'BASIC', credentials: [{ key: 'username', value: 'hunter2-user' }, { key: 'apiKey', value: 'hunter2-key' }] } } });
    expect(p.length).toBeGreaterThan(0);
    expect(JSON.stringify(p)).not.toContain('hunter2');
  });
  it('caches GET operations only (TTL 1–86400) and takes Idempotency-Key on POST only (TTL 60–604800)', () => {
    expect(issues({ patterns: { cache: { operations: [{ operationId: 'createAccount', ttlSec: 60 }] } } }).join('\n')).toMatch(/Only enabled GET/);
    expect(issues({ patterns: { cache: { operations: [{ operationId: 'getAccount', ttlSec: 0 }] } } }).join('\n')).toMatch(/TTL/);
    expect(issues({ patterns: { idempotency: { operations: ['getAccount'] } } }).join('\n')).toMatch(/Only enabled POST/);
    expect(issues({ patterns: { idempotency: { operations: ['createAccount'], ttlSec: 10 } } }).join('\n')).toMatch(/60–604800/);
  });
  it('hints hand-written equivalents without blocking', () => {
    const h = patternHints({ proxyName: 'x', resources: [], target: { backendAuth: 'API_KEY_FROM_KVM' }, sharedFlows: { newSharedFlows: [{ name: 'sf-my-cache-v1' }, { name: 'sf-get-token-v1' }, { name: 'sf-misc-v1' }] } });
    expect(h).toHaveLength(3);
    expect(h.join('\n')).toContain(TARGET_AUTH_FLOW);
    expect(h.join('\n')).toContain(CACHE_FLOW);
  });
  it('the F3 data class rule refuses the cache and idempotency patterns for never-cached classes', () => {
    const none = { preFlow: [], postFlow: [], targetPreFlow: [], targetPostFlow: [] };
    expect(cacheIssues('RESTRICTED', DEFAULT_CLASS_POLICIES, none, [CACHE_FLOW, IDEMPOTENCY_FLOW]).map((i) => i.path)).toEqual(['patterns.cache', 'patterns.idempotency']);
    expect(cacheIssues('RESTRICTED', DEFAULT_CLASS_POLICIES, none, [TARGET_AUTH_FLOW])).toEqual([]);
    expect(cacheIssues('CONFIDENTIAL', DEFAULT_CLASS_POLICIES, none, [CACHE_FLOW, IDEMPOTENCY_FLOW])).toEqual([]);
  });
});

// ---------------------------------------------------------------- generator
describe('F6 generator', () => {
  const g = generate({ patterns: allPatterns });
  const P = 'proxies/customer-accounts-v1/apiproxy';
  const at = (p: string) => g.files.find((f) => f.path === `${P}/${p}`)?.content ?? '';

  it('lists the pattern shared flows with the frameworks (checked as deployed in dev)', () => {
    expect(patternSharedFlows(g.cfg)).toEqual([TARGET_AUTH_FLOW, CACHE_FLOW, IDEMPOTENCY_FLOW]);
    expect(frameworkSharedFlows(g.cfg)).toEqual(expect.arrayContaining([TARGET_AUTH_FLOW, CACHE_FLOW, IDEMPOTENCY_FLOW]));
    expect(frameworkSharedFlows(cfgOf())).not.toContain(CACHE_FLOW);
  });
  it('generates FlowCallouts with their parameters', () => {
    expect(at('policies/FC-TargetAuth.xml')).toMatch(/<SharedFlowBundle>sf-target-auth-v1<\/SharedFlowBundle>/);
    expect(at('policies/FC-TargetAuth.xml')).toContain('<Parameter name="targetauth.input.key">customer-accounts-v1</Parameter>');
    const lookup = at('policies/FC-Cache-getAccount.xml');
    expect(lookup).toContain('<Parameter name="cache.input.phase">lookup</Parameter>');
    expect(lookup).toContain('<Parameter name="cache.input.ttl">120</Parameter>');
    const idem = at('policies/FC-Idem-createAccount.xml');
    expect(idem).toContain('<Parameter name="idem.input.required">true</Parameter>');
    expect(idem).toContain('<Parameter name="idem.input.ttl">3600</Parameter>');
    expect(at('policies/FC-CacheRespond.xml')).toContain('<Parameter name="cache.input.phase">respond</Parameter>');
    expect(at('policies/FC-IdemRespond.xml')).toContain('<Parameter name="idem.input.phase">respond</Parameter>');
    expect(g.files.some((f) => f.path.endsWith('FC-Cache-listAccounts.xml'))).toBe(false);
  });
  it('places pattern steps last in the operation flow, responders first in the PostFlow response, target auth in the target PreFlow', () => {
    const proxy = at('proxies/default.xml');
    const flow = (op: string) => proxy.match(new RegExp(`<Flow name="${op}">[\\s\\S]*?</Flow>`))![0];
    const req = (xml: string) => steps(xml.match(/<Request>([\s\S]*?)<\/Request>/)![1]);
    expect(req(flow('getAccount')).at(-1)).toBe('FC-Cache-getAccount');
    expect(req(flow('createAccount')).at(-1)).toBe('FC-Idem-createAccount');
    const post = proxy.match(/<PostFlow name="PostFlow">[\s\S]*?<Response>([\s\S]*?)<\/Response>/)![1];
    expect(steps(post).slice(0, 2)).toEqual(['FC-CacheRespond', 'FC-IdemRespond']);
    expect(post).toMatch(/<Name>FC-CacheRespond<\/Name>\s*<Condition>cache.key != null<\/Condition>/);
    const target = at('targets/default.xml');
    expect(steps(target.match(/<PreFlow name="PreFlow">[\s\S]*?<\/PreFlow>/)![0])).toContain('FC-TargetAuth');
  });
  it('short-circuits cache hits and replays with a RouteRule without target, before the default route', () => {
    const proxy = at('proxies/default.xml');
    const rr = proxy.indexOf('<RouteRule name="pattern-short-circuit">');
    expect(rr).toBeGreaterThan(-1);
    expect(rr).toBeLessThan(proxy.indexOf('<TargetEndpoint>'));
    const rule = proxy.slice(rr, proxy.indexOf('</RouteRule>', rr));
    expect(rule).not.toContain('<TargetEndpoint>');
    expect(rule).toContain(shortCircuitCondition(g.cfg)!.replace(/"/g, '&quot;'));
    expect(shortCircuitCondition(g.cfg)).toBe('(cache.result.hit = "true") or (idem.result.replay = "true")');
    expect(generate().file('proxies/default.xml')).not.toContain('pattern-short-circuit');
  });
  it('never adds the patterns without a selection and keeps the flow plan order', () => {
    const none = generate();
    expect(none.files.some((f) => /FC-(TargetAuth|Cache|Idem)/.test(f.path))).toBe(false);
    const plan = buildFlowPlan(g.cfg as any);
    expect(JSON.stringify(plan)).toContain('FC-TargetAuth');
  });
  it('writes the target-auth KVM with configuration and Secret Manager references only', () => {
    const kvm = g.files.find((f) => f.path === 'kvms/dev/framework/customer-accounts-v1/target-auth.json');
    expect(kvm).toBeDefined();
    const doc = JSON.parse(kvm!.content);
    expect(doc).toMatchObject({ name: TARGET_AUTH_KVM, encrypted: true });
    expect(JSON.parse(doc.entries[0].value)).toEqual({ mode: 'oauth2-cc', tokenUrl: 'https://idp.backend.example.com/oauth/token', scope: 'core.read' });
    expect(doc.entries.slice(1)).toEqual([
      { name: 'customer-accounts-v1.clientId', valueFrom: { secretManager: SECRET('clientId') } },
      { name: 'customer-accounts-v1.clientSecret', valueFrom: { secretManager: SECRET('clientSecret') } },
    ]);
    expect(frameworkKvms(g.cfg, 'dev').map((k) => k.kvm)).toContain(TARGET_AUTH_KVM);
  });
  it('refuses to write a credential that has no Secret Manager reference', () => {
    const c = cfgOf({ patterns: { targetAuth: { mode: 'BASIC', credentials: [{ key: 'username', value: 'u' }, { key: 'password', value: 'p' }] } } });
    expect(() => targetAuthKvmFile(c, 'dev')).toThrow(/no Secret Manager reference/);
    expect(JSON.stringify(targetAuthKvmFile(c, 'prod', true))).not.toMatch(/"u"|"p"/);
  });
  it('writes write-once CHANGE-ME placeholders for the release environments', () => {
    const ph = generateReleasePlaceholders(g.cfg, ['prod']).find((f) => f.path === 'kvms/prod/framework/customer-accounts-v1/target-auth.json');
    expect(ph?.ifMissing).toBe(true);
    expect(ph!.content).toContain('CHANGE-ME');
    expect(ph!.content).not.toContain('idp.backend.example.com');
    expect(ph!.content).not.toContain('projects/p1/');
  });
});

// ---------------------------------------------------------------- usage index and migration
describe('F6 usage index and migration', () => {
  it('lists the catalogue patterns a request uses', () => {
    const used = patternsUsed(cfgOf({ patterns: allPatterns, frameworks: { traffic: true } }));
    expect(used).toEqual(expect.arrayContaining([TARGET_AUTH_FLOW, CACHE_FLOW, IDEMPOTENCY_FLOW, 'sf-traffic-policy-v1', 'sf-error-handler-v1', 'sf-security-baseline-v1', 'sf-logging-v1']));
    expect(usesF6Pattern(cfgOf({ patterns: allPatterns }))).toBe(true);
    expect(usesF6Pattern(cfgOf())).toBe(false);
    expect(patternsUsed(null)).toEqual([]);
  });
  it('migration 018 creates pattern_requests with the name and status checks', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../src/db/migrations/018_mediation_patterns.sql'), 'utf8');
    expect(sql).toMatch(/CREATE TABLE[^;]*pattern_requests/i);
    expect(sql).toContain("'REQUESTED'");
    expect(sql).toContain("'AVAILABLE'");
    expect(sql).toContain('^sf-[a-z0-9-]+-v[0-9]+$');
  });
});

describe('backend authentication pattern switched off', () => {
  it('drops a targetAuth without a mode and keeps the Target & KVM backend authentication', () => {
    const r = parse({ patterns: { targetAuth: { credentials: [{ key: 'clientId', value: '' }] } }, target: { ...raw().target, backendAuth: 'GOOGLE_ID_TOKEN' } });
    expect(r.success).toBe(true);
    expect(r.success && r.data.patterns.targetAuth).toBeUndefined();
    expect(r.success && r.data.target.backendAuth).toBe('GOOGLE_ID_TOKEN');
    // switched on: its details are still required
    const on = parse({ patterns: { targetAuth: { mode: 'OAUTH2_CC', credentials: [] } } });
    expect(on.success).toBe(false);
  });
});
