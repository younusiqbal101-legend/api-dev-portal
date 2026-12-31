/**
 * F2 API Security Profiles: the standard, the development form rules, the generator (profile proxies carry no
 * authentication and refuse calls the baseline did not authenticate), the files committed to the APIM repo, the
 * "security" quality gate, and the JavaScript of sf-security-baseline-v1 / sf-authz-claim-match-v1 run against a
 * simulated Apigee message context.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig, normalizeConfig, proxySecurityOf } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { productScopes } from '../src/modules/generator/configGenerator';
import { canonical, kvmDiff } from '../src/modules/security/security.service';
import { environmentFile, exceptionsFile, registrationFile, registrationPath } from '../src/modules/security/security.files';
import {
  AUTH_ERRORS, DEFAULT_PARAMS, DEFAULT_SETTINGS, missingIdp, OWASP_TOP10, operationScopes, paramsProblems, PROFILE_NAMES, PROFILE_STRUCTURE, ProfileParams, proxyEntry,
  proxyProblems, ProxySecurity, profilesFor,
} from '../src/modules/security/security.standard';
import { changedFields, qualityGates, ReleasePolicy } from '../src/modules/releases/release.standard';

const ROOT = path.join(__dirname, '../../..');
const SF = path.join(ROOT, 'templates/apim-repo/sharedflows');
const read = (...p: string[]) => fs.readFileSync(path.join(SF, ...p), 'utf8');
const BASE = 'sf-security-baseline-v1/sharedflowbundle';
const resolveJs = read(BASE, 'resources/jsc/security-resolve.js');
const identityJs = read(BASE, 'resources/jsc/security-identity.js');
const threatJs = read(BASE, 'resources/jsc/security-threat-check.js');
const authzJs = read('sf-authz-claim-match-v1/sharedflowbundle/resources/jsc/authz-check.js');
const bindingJs = read('sf-mtls-cert-binding-v1/sharedflowbundle/resources/jsc/normalize-fingerprints.js');
const spec = YAML.parse(fs.readFileSync(path.join(ROOT, 'templates/samples/customer-accounts-v1.yaml'), 'utf8'));

// ---------------------------------------------------------------- fixtures
const consumer = { kind: 'APP_GROUP', consumerName: 'Partner Inc', appGroupName: 'partner-inc', appName: 'partner-inc-accounts', certFingerprint: 'AB:'.repeat(31) + 'AB' };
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
  consumers: [consumer],
  product: { name: 'customer-accounts-v1-product', displayName: 'Customer Accounts v1' },
  ...over,
});
const parse = (over: Record<string, any> = {}) => DevRequestConfig.safeParse(normalizeConfig(raw(over)));
const issues = (over: Record<string, any> = {}) => {
  const r = parse(over);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const generate = (over: Record<string, any> = {}) => {
  const r = parse(over);
  if (!r.success) throw new Error(JSON.stringify(r.error.issues));
  const files = generateAll({ config: r.data, specJson: spec, env: 'dev', meta: { title: 'T', version: '1', designUrl: 'x', devHost: 'api-dev', branch: 'b' } });
  return { cfg: r.data, files, file: (end: string) => files.find((f) => f.path.endsWith(end))?.content };
};
const proxyFiles = (files: { path: string; content: string }[]) =>
  files.filter((f) => f.path.startsWith('proxies/customer-accounts-v1/apiproxy/')).map((f) => ({ path: f.path.replace('proxies/customer-accounts-v1/', ''), content: f.content }));

const sec = (over: Partial<ProxySecurity> = {}): ProxySecurity => ({
  proxyName: 'orders-v1',
  consumerType: 'INTERNAL',
  profile: 'internal-jwt',
  audience: 'api://orders',
  serviceAccounts: [],
  scopes: ['orders.read'],
  mtlsRequired: false,
  certBinding: false,
  corsEnabled: false,
  corsOrigins: [],
  frameworkAuth: false,
  threat: { json: true, maxPayloadKb: 512 },
  claimMatches: [],
  ...over,
});
const idpParams = (): ProfileParams => ({
  ...DEFAULT_PARAMS('internal-jwt'),
  jwt: { algorithms: ['RS256', 'ES256'], issuer: { dev: 'https://idp.example.com/dev' }, jwksUri: { dev: 'https://idp.example.com/dev/jwks' } },
});

// ---------------------------------------------------------------- Apigee context
function ctx(initial: Record<string, unknown>) {
  const v: Record<string, any> = { 'system.timestamp': String(Date.parse('2026-06-01T00:00:00Z')), ...initial };
  const context = {
    getVariable: (n: string) => (n in v ? v[n] : null),
    setVariable: (n: string, x: any) => (v[n] = x),
    removeVariable: (n: string) => delete v[n],
  };
  const exec = (src: string) => vm.runInNewContext(src, { context, Math, Date, JSON });
  return { v, exec };
}
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (alg: string) => `Bearer ${b64({ alg, typ: 'JWT' })}.${b64({ sub: 'x' })}.sig`;
const entry = (o: Record<string, any>) => JSON.stringify({ schema: 'apim-security v1', profile: 'internal-apikey', version: 1, mechanism: 'API_KEY', mtls: false, certBinding: false, cors: false, scopes: [], threat: { json: true, xml: true, regex: true, maxPayloadBytes: 1048576 }, ...o });
const resolve = (vars: Record<string, unknown>) => {
  const c = ctx({ 'request.verb': 'GET', ...vars });
  c.exec(resolveJs);
  return c.v;
};
// sf-mtls-cert-binding-v1 fingerprint normalisation (runs in the same no-Packages sandbox as Apigee X).
const binding = (expected: string | null, presented: string | null) => {
  const c = ctx({ 'mtls.expected.raw': expected, 'request.header.X-Client-Cert-Hash': presented });
  c.exec(bindingJs);
  return c.v;
};
const hexFp = 'AB:'.repeat(31) + 'AB'; // 32-byte SHA-256 in portal colon-hex form
const hexNoColon = hexFp.replace(/:/g, '');
const b64Fp = Buffer.from(hexNoColon, 'hex').toString('base64'); // same 32 bytes, base64 (GCLB header form)

// ================================================================= standard
describe('F2 standard', () => {
  it('has five profiles with a fixed structure and a default per consumer type', () => {
    expect(PROFILE_NAMES).toHaveLength(5);
    expect(profilesFor('PARTNER')).toEqual(['partner-mtls-oauth']);
    expect(profilesFor('BROWSER_APP')).toEqual(['public-pkce']);
    expect(profilesFor('INTERNAL')).toEqual(['internal-apikey', 'internal-jwt', 'system-gcp']);
    expect(PROFILE_STRUCTURE['partner-mtls-oauth']).toMatchObject({ mtls: true, certBinding: true, cors: 'forbidden', mechanism: 'OAUTH2_CC' });
    expect(PROFILE_STRUCTURE['public-pkce']).toMatchObject({ cors: 'required', mechanism: 'JWT', audience: 'required' });
    expect(OWASP_TOP10.map((o) => o.id)).toEqual(['API1', 'API2', 'API3', 'API4', 'API5', 'API6', 'API7', 'API8', 'API9', 'API10']);
  });

  it('checks the parameters Security edits', () => {
    expect(paramsProblems('internal-jwt', idpParams(), ['dev', 'prod'])).toEqual([]);
    const bad = idpParams();
    bad.jwt.issuer.qa = 'http://idp';
    bad.jwt.algorithms = [] as any;
    bad.threat.maxPayloadKb = 0;
    expect(paramsProblems('internal-jwt', bad, ['dev', 'prod']).join('|')).toMatch(/at least one JWT algorithm.*payload ceiling.*unknown environment qa.*https URL/);
    expect(paramsProblems('internal-apikey', idpParams(), ['dev'])).toContain('internal-apikey does not use an IdP issuer / JWKS');
    expect(missingIdp('internal-jwt', idpParams(), ['dev', 'prod'])).toEqual(['prod']);
    expect(missingIdp('partner-mtls-oauth', DEFAULT_PARAMS('partner-mtls-oauth'), ['dev'])).toEqual([]);
  });

  it('checks what a proxy declares against its profile', () => {
    expect(proxyProblems(sec())).toEqual([]);
    const msg = (x: Partial<ProxySecurity>) => proxyProblems(sec(x)).map((p) => p.message).join('|');
    expect(msg({ consumerType: 'PARTNER' })).toMatch(/internal-jwt is for INTERNAL consumers/);
    expect(msg({ audience: undefined })).toMatch(/needs the audience/);
    expect(msg({ frameworkAuth: true })).toMatch(/switch the authentication framework \(SF-AUTH\) off/);
    expect(msg({ profile: 'partner-mtls-oauth', consumerType: 'PARTNER', audience: undefined, mtlsRequired: false, certBinding: false })).toMatch(/requires mTLS.*requires certificate binding/);
    expect(msg({ profile: 'partner-mtls-oauth', consumerType: 'PARTNER', audience: undefined, mtlsRequired: true, certBinding: true, corsEnabled: true })).toMatch(/CORS is not allowed/);
    expect(msg({ profile: 'public-pkce', consumerType: 'BROWSER_APP' })).toMatch(/requires CORS with an explicit list/);
    expect(msg({ profile: 'internal-apikey', audience: undefined, claimMatches: [{ operationId: 'get', path: '/o/{id}', claim: 'sub', param: 'id' }] })).toMatch(/carries no token claims/);
    expect(msg({ claimMatches: [{ operationId: 'get', path: '/o/{id}', claim: 'sub', param: 'orderId' }] })).toMatch(/\{orderId\} is not a parameter/);
    expect(msg({ profile: 'system-gcp', scopes: [], serviceAccounts: ['nobody@example.com'] })).toMatch(/not a service account e-mail/);
    expect(proxyProblems(sec({ profile: 'system-gcp', scopes: [], serviceAccounts: ['orders-job@my-project-1.iam.gserviceaccount.com'] }))).toEqual([]);
  });

  it('reads the required scopes of an operation from the OpenAPI security', () => {
    expect(operationScopes(spec, '/accounts', 'GET')).toEqual(['accounts.read']);
    expect(operationScopes(spec, '/accounts', 'POST')).toEqual(['accounts.write']);
    expect(operationScopes({ paths: { '/x': { get: { security: [{ apiKey: [] }] } } }, components: { securitySchemes: { apiKey: { type: 'apiKey' } } } }, '/x', 'get')).toEqual([]);
  });

  it('resolves a proxy entry per environment (payload = the lower of proxy and profile ceiling; IdP from the profile)', () => {
    const e = proxyEntry(sec(), idpParams(), 3, 'dev');
    expect(e).toMatchObject({ profile: 'internal-jwt', version: 3, mechanism: 'JWT', scopes: ['orders.read'] });
    expect(e.jwt).toEqual({ issuer: 'https://idp.example.com/dev', jwksUri: 'https://idp.example.com/dev/jwks', audience: 'api://orders', algorithms: ['RS256', 'ES256'] });
    expect(e.threat.maxPayloadBytes).toBe(512 * 1024);
    expect(proxyEntry(sec({ threat: { json: true, maxPayloadKb: 9000 } }), idpParams(), 1, 'dev').threat.maxPayloadBytes).toBe(1024 * 1024);
    expect(() => proxyEntry(sec(), idpParams(), 1, 'prod')).toThrow(/no IdP issuer \/ JWKS for prod/);
    expect(proxyEntry(sec({ profile: 'internal-apikey', audience: undefined, scopes: [] }), DEFAULT_PARAMS('internal-apikey'), 1, 'prod').jwt).toBeUndefined();
  });

  it('keeps the AUTH errors in step with migration 015 and with every code the runtime raises', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../src/db/migrations/015_security_profiles.sql'), 'utf8');
    const seeded = [...sql.matchAll(/\('([A-Z_]+)',\s+(\d{3}), '([A-Z_]+)',\s+'([^']+)'\)/g)].map((m) => ({ code: m[1], status: Number(m[2]), reason: m[3], message: m[4] }));
    expect(seeded).toEqual(AUTH_ERRORS);
    const raised = new Set<string>();
    for (const src of [resolveJs, identityJs, threatJs, authzJs]) for (const m of src.matchAll(/(?:raise|deny)\("([A-Z_]+)"/g)) raised.add(m[1]);
    for (const m of threatJs.matchAll(/"secbase\.result\.code", "([A-Z_]+)"/g)) raised.add(m[1]);
    raised.add('BASELINE_NOT_APPLIED'); // FC-SecurityGuard of every profile proxy
    const known = new Set(AUTH_ERRORS.map((e) => e.code));
    for (const c of raised) expect(known, c).toContain(c);
  });
});

// ================================================================= development form
describe('F2 development request', () => {
  it('accepts a partner API with the partner profile and maps it to what the profile checks', () => {
    expect(issues()).toEqual([]);
    const x = proxySecurityOf(parse().data!)!;
    expect(x).toMatchObject({ profile: 'partner-mtls-oauth', consumerType: 'PARTNER', mtlsRequired: true, certBinding: true, scopes: ['accounts.read'] });
    expect(x.claimMatches).toEqual([{ operationId: 'getAccount', path: '/accounts/{accountId}', claim: 'account_id', param: 'accountId' }]);
    expect(proxySecurityOf(parse({ security: { authType: 'OAUTH2_CC', mtlsRequired: true }, resources: raw().resources.map(({ claimMatch: _c, ...r }: any) => r) }).data!)).toBeNull();
  });

  it('enforces the profile structure', () => {
    expect(issues({ security: { authType: 'API_KEY', profile: 'partner-mtls-oauth', mtlsRequired: true } }).join('|')).toMatch(/partner-mtls-oauth uses OAUTH2_CC/);
    expect(issues({ consumerType: 'INTERNAL', security: { authType: 'API_KEY', profile: 'internal-apikey' } }).join('|')).toMatch(/carries no token claims/);
    expect(issues({ security: { authType: 'OAUTH2_CC', profile: 'partner-mtls-oauth', mtlsRequired: true }, frameworks: { auth: true } }).join('|')).toMatch(/switch the authentication framework/);
  });

  it('keeps Google ID tokens, claim checks and service accounts to profiles', () => {
    const base = { consumerType: 'INTERNAL', resources: raw().resources.map(({ claimMatch: _c, ...r }: any) => r) };
    expect(issues({ ...base, security: { authType: 'GOOGLE_ID_TOKEN' } }).join('|')).toMatch(/system-gcp security profile only/);
    expect(issues({ ...base, security: { authType: 'API_KEY', serviceAccounts: ['orders-job@my-project-1.iam.gserviceaccount.com'] } }).join('|')).toMatch(/system-gcp security profile only/);
    expect(issues({ security: { authType: 'OAUTH2_CC', mtlsRequired: true } }).join('|')).toMatch(/claim match\) need a security profile/);
    expect(issues({ ...base, security: { authType: 'GOOGLE_ID_TOKEN', profile: 'system-gcp', audience: 'https://orders.example.com', serviceAccounts: ['orders-job@my-project-1.iam.gserviceaccount.com'] } })).toEqual([]);
  });

  it('takes issuer and JWKS from the profile: the per-proxy JWT block is dropped', () => {
    const r = parse({ consumerType: 'INTERNAL', resources: raw().resources, security: { authType: 'JWT', profile: 'internal-jwt', audience: 'api://accounts', jwt: { issuer: 'https://x', audience: 'a', jwksUri: 'https://x/j' } } });
    expect(r.success).toBe(true);
    expect(r.data!.security.jwt).toBeUndefined();
    expect(issues({ consumerType: 'INTERNAL', resources: raw().resources.map(({ claimMatch: _c, ...r }: any) => r), security: { authType: 'JWT' } }).join('|')).toMatch(/issuer, audience and jwksUri are required/);
  });
});

// ================================================================= generator
describe('F2 generator', () => {
  const AUTH_POLICIES = /<(VerifyAPIKey|OAuthV2|VerifyJWT|JSONThreatProtection)\b/;

  it('generates a profile proxy without authentication, with the raise + guard first and authorization per operation', () => {
    const { files, file } = generate();
    const pf = proxyFiles(files);
    expect(pf.filter((f) => f.path.includes('/policies/') && AUTH_POLICIES.test(f.content)).map((f) => f.path)).toEqual([]);
    expect(pf.map((f) => f.path)).not.toContain('apiproxy/policies/RF-mTLS-Required.xml');
    const ep = file('apiproxy/proxies/default.xml')!;
    const pre = ep.slice(ep.indexOf('<PreFlow'), ep.indexOf('</PreFlow>'));
    const steps = [...pre.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);
    expect(steps.slice(0, 3)).toEqual(['AM-CorrelationId', 'FC-SecurityRaise', 'FC-SecurityGuard']);
    expect(pre).toContain('<Condition>(secbase.applied != &quot;true&quot;) or (secbase.profile != &quot;partner-mtls-oauth&quot;)</Condition>');
    expect(file('/FC-SecurityGuard.xml')).toMatch(/BASELINE_NOT_APPLIED[\s\S]*<Parameter name="errfw.input.httpStatus">503/);
    expect(file('/FC-Authz-getAccount.xml')).toMatch(/sf-authz-claim-match-v1[\s\S]*authz.input.scopes">accounts.read[\s\S]*authz.input.claim">account_id[\s\S]*pathTemplate">\/accounts\/\{accountId\}/);
    expect(file('/FC-Authz-createAccount.xml')).toContain('<Parameter name="authz.input.scopes">accounts.write</Parameter>');
    expect(file('/FC-Authz-createAccount.xml')).not.toContain('authz.input.claim');
    expect(file('README.md')).toMatch(/Security profile \(F2\): partner-mtls-oauth/);
  });

  it('leaves proxies without a profile exactly as before (own authentication)', () => {
    const { files, file } = generate({ security: { authType: 'OAUTH2_CC', mtlsRequired: true, scopes: ['accounts.read'] }, resources: raw().resources.map(({ claimMatch: _c, ...r }: any) => r) });
    expect(file('/OA-VerifyAccessToken.xml')).toBeDefined();
    expect(file('/RF-mTLS-Required.xml')).toBeDefined();
    expect(files.some((f) => /FC-Security(Guard|Raise)|FC-Authz-/.test(f.path))).toBe(false);
    expect(file('README.md')).not.toMatch(/Security profile \(F2\)/);
  });

  it('puts the operation scopes into the product (otherwise the token cannot carry them)', () => {
    const { cfg, file } = generate();
    expect(productScopes(cfg, spec)).toEqual(['accounts.read', 'accounts.write']);
    const product = JSON.parse(file('products/customer-accounts-v1-product.json')!);
    expect(product.scopes).toEqual(['accounts.read', 'accounts.write']);
    expect(product.attributes).toContainEqual({ name: 'security.profile', value: 'partner-mtls-oauth' });
  });
});

// ================================================================= files
describe('F2 files', () => {
  const profiles = { 'internal-jwt': { params: idpParams(), version: 4 }, 'internal-apikey': { params: DEFAULT_PARAMS('internal-apikey'), version: 1 } };
  const exc = (o: Record<string, any>) => ({ id: 'e1', proxyName: 'legacy-v1', rule: 'NO_PROFILE' as const, environments: ['dev'], validTo: '2026-12-31', ...o });

  it('writes SETTINGS and every resolvable proxy; skips the rest (they fail closed) and adds NO_PROFILE exceptions', () => {
    const f = environmentFile({
      folder: 'dev',
      settings: { ...DEFAULT_SETTINGS('dev'), requireProfile: true, version: 2 },
      profiles,
      proxies: [sec(), sec({ proxyName: 'keys-v1', profile: 'internal-apikey', audience: undefined, scopes: [] }), sec({ proxyName: 'gone-v1', profile: 'public-pkce' })],
      exceptions: [exc({}), exc({ id: 'e2', proxyName: 'other-v1', environments: ['prod'] }), exc({ id: 'e3', proxyName: 'old-v1', validTo: '2026-01-01' }), exc({ id: 'e4', proxyName: 'orders-v1' }), exc({ id: 'e5', proxyName: 'own-v1', rule: 'OWN_AUTH' })],
      today: '2026-06-01',
      meta: { generatedBy: 'test' },
    });
    expect(f.path).toBe('security/environments/dev.json');
    expect(f.content).toMatchObject({ schema: 'apim-security v1', environment: 'dev', kvm: 'security-profiles', prune: true });
    expect(f.content.entries.map((e) => e.key)).toEqual(['SETTINGS', 'P.keys-v1', 'P.orders-v1', 'P.legacy-v1']);
    expect(f.content.entries[0].value).toEqual({ schema: 'apim-security v1', requireProfile: true, unregisteredThreat: false, maxPayloadBytes: 10240 * 1024, version: 2 });
    expect(f.content.entries[3].value).toEqual({ schema: 'apim-security v1', exception: true, rule: 'NO_PROFILE', validTo: '2026-12-31T23:59:59Z' });
    expect(f.registered).toEqual(['keys-v1', 'orders-v1']);
    expect(f.excepted).toEqual(['legacy-v1']);
    expect(f.skipped).toEqual([{ proxy: 'gone-v1', reason: 'profile public-pkce not found' }]);
    expect(JSON.stringify(f.content)).not.toMatch(/secret|password|token"/i);
  });

  it('writes one proxy per registration file and refuses an environment the profile cannot serve', () => {
    const r = registrationFile('dev', sec(), profiles, { generatedBy: 'test' });
    expect(r.path).toBe(registrationPath('dev', 'orders-v1'));
    expect(r.path).toBe('security/registrations/dev/orders-v1.json');
    expect(r.content).toMatchObject({ environment: 'dev', prune: false });
    expect(r.content.entries.map((e) => e.key)).toEqual(['P.orders-v1']);
    expect(() => registrationFile('prod', sec(), profiles, { generatedBy: 'test' })).toThrow(/cannot use internal-jwt in prod/);
  });

  it('lists only unexpired exceptions for the quality gate', () => {
    const f = exceptionsFile([exc({}), exc({ id: 'old', validTo: '2026-01-01' })], '2026-06-01');
    expect(f.exceptions).toEqual([{ id: 'e1', proxy: 'legacy-v1', rule: 'NO_PROFILE', environments: ['dev'], validTo: '2026-12-31', apimTask: null }]);
  });

  it('compares the live KVM with the file independent of key order', () => {
    const expected = [{ key: 'SETTINGS', value: { a: 1, b: [1, { c: 2, d: 3 }] } }, { key: 'P.x', value: { profile: 'p', version: 2 } }, { key: 'P.y', value: { version: 1 } }];
    const live = [
      { name: 'SETTINGS', value: '{"b":[1,{"d":3,"c":2}],"a":1}' },
      { name: 'P.x', value: '{"version":1,"profile":"p"}' },
      { name: 'P.z', value: '{}' },
      { name: 'OTHER', value: 'x' },
    ];
    expect(kvmDiff(expected, live)).toEqual({ missing: ['P.y'], stale: ['P.x'], extra: ['P.z'] });
    expect(canonical({ b: 1, a: [2, { d: 1, c: 0 }] })).toBe('{"a":[2,{"c":0,"d":1}],"b":1}');
  });
});

// ================================================================= quality gate + release policy
describe('F2 quality gate "security"', () => {
  const gate = (files: { path: string; content: string }[], o: Record<string, any> = {}) =>
    qualityGates().securityGate({ kind: 'proxy', artifact: 'customer-accounts-v1', files, exceptions: null, env: 'dev', setting: 'block', today: '2026-06-01', ...o });
  const profileProxy = () => proxyFiles(generate().files);
  const legacyProxy = () => proxyFiles(generate({ security: { authType: 'OAUTH2_CC', mtlsRequired: true, scopes: ['accounts.read'] }, resources: raw().resources.map(({ claimMatch: _c, ...r }: any) => r) }).files);
  const exceptions = (rule: string, environments = ['dev']) => ({ exceptions: [{ id: 'e1', proxy: 'customer-accounts-v1', rule, environments, validTo: '2026-12-31' }] });
  const ownAuth = { path: 'apiproxy/policies/VA-Extra.xml', content: '<?xml version="1.0"?>\n<!-- extra -->\n<VerifyAPIKey name="VA-Extra"><APIKey ref="request.header.x"/></VerifyAPIKey>' };

  it('passes a generated profile proxy and fails one with its own authentication (unless excepted)', () => {
    expect(gate(profileProxy()).status).toBe('PASS');
    const r = gate([...profileProxy(), ownAuth]);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toMatch(/own authentication VA-Extra next to the security baseline/);
    expect(gate([...profileProxy(), ownAuth], { exceptions: exceptions('OWN_AUTH') }).status).toBe('WARN');
    expect(gate([...profileProxy(), ownAuth], { exceptions: exceptions('OWN_AUTH', ['prod']) }).status).toBe('FAIL');
    expect(gate([...profileProxy(), ownAuth], { setting: 'warn' }).status).toBe('WARN');
    expect(gate([...profileProxy(), ownAuth], { setting: 'off' }).status).toBe('SKIP');
  });

  it('warns about legacy proxies and fails a proxy without any authentication', () => {
    expect(gate(legacyProxy()).status).toBe('WARN');
    expect(gate(legacyProxy()).detail).toMatch(/move it to a profile/);
    const none = legacyProxy().filter((f) => !/OA-VerifyAccessToken|VA-|FC-Security/.test(f.path));
    expect(gate(none).status).toBe('FAIL');
    expect(gate(none, { exceptions: exceptions('NO_PROFILE') })).toMatchObject({ status: 'PASS', detail: expect.stringMatching(/exception e1 until 2026-12-31/) });
    expect(gate(none, { exceptions: { exceptions: [{ ...exceptions('NO_PROFILE').exceptions[0], validTo: '2026-05-31' }] } }).status).toBe('FAIL');
    expect(gate([{ path: 'apiproxy/policies/FC-Auth.xml', content: '<FlowCallout name="FC-Auth"><SharedFlowBundle>SF-AUTH</SharedFlowBundle></FlowCallout>' }]).status).toBe('WARN');
    expect(gate(none, { kind: 'sharedflow' }).status).toBe('SKIP');
  });

  it('lets only Security relax the gate in the release policy', () => {
    const policy = (securityBaseline: 'off' | 'warn' | 'block') => ({ path: ['dev', 'prod'], stages: {}, rollbackApprovals: [], requireSameBundle: true, gates: { ...qualityGates().DEFAULT_SETTINGS, securityBaseline } }) as unknown as ReleasePolicy;
    expect(qualityGates().DEFAULT_SETTINGS.securityBaseline).toBe('warn');
    expect(changedFields(policy('warn'), policy('block'))).toEqual({ security: true, securityWeakened: false, other: false });
    expect(changedFields(policy('block'), policy('warn'))).toEqual({ security: true, securityWeakened: true, other: false });
    expect(changedFields(policy('warn'), policy('off')).securityWeakened).toBe(true);
    expect(qualityGates().loadSettings('{"securityBaseline":"nope"}').securityBaseline).toBe('warn');
  });
});

// ================================================================= shared flow bundles
describe('sf-security-baseline-v1 / sf-authz-claim-match-v1 bundles', () => {
  const policyFiles = (flow: string) => fs.readdirSync(path.join(SF, flow, 'sharedflowbundle/policies')).map((f) => f.replace(/\.xml$/, ''));

  it('has a policy file for every step and runs every check with continueOnError (failures become AUTH errors)', () => {
    for (const flow of ['sf-security-baseline-v1', 'sf-authz-claim-match-v1']) {
      const steps = [...read(flow, 'sharedflowbundle/sharedflows/default.xml').matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);
      for (const s of steps) expect(policyFiles(flow), `${flow}: ${s}`).toContain(s);
    }
    for (const p of ['KVM-SecGet', 'JTP-SecJson', 'XTP-SecXml', 'REP-SecInjection', 'VA-SecApiKey', 'OA-SecVerifyToken', 'VJ-SecJwtRS256', 'VJ-SecJwtES256', 'VJ-SecGoogle'])
      expect(read(BASE, `policies/${p}.xml`), p).toMatch(/continueOnError="true"/);
    // the policies whose result variables the JavaScript reads exist under these names
    for (const p of ['VA-SecApiKey', 'OA-SecVerifyToken', 'VJ-SecJwtRS256', 'VJ-SecGoogle']) expect(identityJs).toContain(p.replace('RS256', ''));
    for (const p of ['JTP-SecJson', 'XTP-SecXml', 'REP-SecInjection']) expect(threatJs).toContain(p);
    expect(read(BASE, 'policies/VJ-SecJwtRS256.xml')).toMatch(/<Algorithm>RS256<\/Algorithm>[\s\S]*uriRef="secbase.jwt.jwksUri"/);
    expect(read(BASE, 'policies/VJ-SecGoogle.xml')).toContain('https://www.googleapis.com/oauth2/v3/certs');
  });

  it('is called from the Pre-proxy hook wrapper after the trace context, with continueOnError false', () => {
    const hook = read('sf-hook-preproxy-v1', 'sharedflowbundle/sharedflows/default.xml');
    expect(hook.indexOf('FC-TraceContext')).toBeLessThan(hook.indexOf('FC-SecurityBaseline'));
    expect(read('sf-hook-preproxy-v1', 'sharedflowbundle/policies/FC-SecurityBaseline.xml')).toMatch(/continueOnError="false"[\s\S]*sf-security-baseline-v1/);
  });

  it('removes the identity headers a client sends before the gateway sets them', () => {
    const h = read(BASE, 'policies/AM-SecHeaderHygiene.xml');
    for (const n of ['X-Apim-Client-Id', 'X-Apim-Subject', 'X-Apim-Profile', 'X-Apim-Scopes']) expect(h).toContain(n);
  });
});

// ================================================================= runtime JavaScript
describe('security-resolve.js', () => {
  it('leaves proxies without a profile alone, unless the environment requires a profile', () => {
    const v = resolve({});
    expect(v).toMatchObject({ 'secbase.mode': 'UNREGISTERED', 'secbase.result.raise': 'false', 'secbase.apply.auth': 'false', 'secbase.apply.json': 'false' });
    expect(resolve({ 'secbase.kvm.settings': '{"requireProfile":true}' })).toMatchObject({ 'secbase.result.raise': 'true', 'secbase.result.code': 'PROFILE_MISSING', 'secbase.result.status': '403' });
    // CORS preflight carries no credentials
    expect(resolve({ 'secbase.kvm.settings': '{"requireProfile":true}', 'request.verb': 'OPTIONS', 'request.header.Access-Control-Request-Method': 'POST' })['secbase.result.raise']).toBe('false');
    expect(resolve({ 'secbase.kvm.settings': '{"unregisteredThreat":true,"maxPayloadBytes":100}', 'request.header.Content-Length': '101' })).toMatchObject({ 'secbase.result.code': 'PAYLOAD_TOO_LARGE', 'secbase.result.status': '413' });
    expect(resolve({ 'secbase.kvm.entry': 'not json' })['secbase.mode']).toBe('UNREGISTERED');
  });

  it('honours an exception only until its end', () => {
    const settings = '{"requireProfile":true}';
    expect(resolve({ 'secbase.kvm.settings': settings, 'secbase.kvm.entry': '{"exception":true,"rule":"NO_PROFILE","validTo":"2026-12-31T23:59:59Z"}' })).toMatchObject({ 'secbase.mode': 'EXCEPTION', 'secbase.result.raise': 'false' });
    expect(resolve({ 'secbase.kvm.settings': settings, 'secbase.kvm.entry': '{"exception":true,"rule":"NO_PROFILE","validTo":"2026-01-01T00:00:00Z"}' })).toMatchObject({ 'secbase.mode': 'UNREGISTERED', 'secbase.result.code': 'PROFILE_MISSING' });
  });

  it('applies threat protection and the payload ceiling of the profile', () => {
    expect(resolve({ 'secbase.kvm.entry': entry({}), 'request.header.x-api-key': 'k' })).toMatchObject({ 'secbase.mode': 'PROFILE', 'secbase.profile': 'internal-apikey', 'secbase.apply.json': 'true', 'secbase.apply.regex': 'true', 'secbase.apply.apikey': 'true', 'secbase.apply.auth': 'true' });
    expect(resolve({ 'secbase.kvm.entry': entry({ threat: { json: false, xml: false, regex: true, maxPayloadBytes: 10 } }), 'request.header.Content-Length': '11' })).toMatchObject({ 'secbase.result.code': 'PAYLOAD_TOO_LARGE', 'secbase.apply.auth': 'false' });
  });

  it('checks that the credentials of the mechanism are present', () => {
    expect(resolve({ 'secbase.kvm.entry': entry({}) })).toMatchObject({ 'secbase.result.code': 'MISSING_CREDENTIALS', 'secbase.result.status': '401' });
    const partner = entry({ profile: 'partner-mtls-oauth', mechanism: 'OAUTH2_CC', mtls: true, certBinding: true });
    expect(resolve({ 'secbase.kvm.entry': partner, 'request.header.authorization': 'Bearer abc' })['secbase.result.code']).toBe('CERT_REQUIRED');
    // X-Client-Cert-Present passing the mTLS gate is ONLY safe because the load balancer writes this header on every
    // backend service (overwriting any client-sent copy); see docs/06-security-guidelines.md 2.3 and go-live 4.4.
    // Without that LB config a caller can forge the header — do not treat this header as trustworthy on its own.
    expect(resolve({ 'secbase.kvm.entry': partner, 'request.header.X-Client-Cert-Present': 'true' })['secbase.result.code']).toBe('MISSING_CREDENTIALS');
    expect(resolve({ 'secbase.kvm.entry': partner, 'request.header.X-Client-Cert-Present': 'true', 'request.header.authorization': 'Bearer abc' })).toMatchObject({ 'secbase.result.raise': 'false', 'secbase.apply.oauth': 'true', 'secbase.apply.certBinding': 'true' });
  });

  it('chooses the JWT policy by the token algorithm and refuses other algorithms', () => {
    const e = entry({ profile: 'internal-jwt', mechanism: 'JWT', jwt: { issuer: 'https://idp', jwksUri: 'https://idp/jwks', audience: 'api://o', algorithms: ['RS256'] } });
    expect(resolve({ 'secbase.kvm.entry': e, 'request.header.authorization': jwt('RS256') })).toMatchObject({ 'secbase.apply.jwt': 'RS256', 'secbase.jwt.issuer': 'https://idp', 'secbase.jwt.jwksUri': 'https://idp/jwks', 'secbase.jwt.audience': 'api://o' });
    for (const alg of ['ES256', 'HS256', 'none']) expect(resolve({ 'secbase.kvm.entry': e, 'request.header.authorization': jwt(alg) })['secbase.result.code'], alg).toBe('INVALID_TOKEN');
    expect(resolve({ 'secbase.kvm.entry': e, 'request.header.authorization': 'Bearer opaque-token' })['secbase.result.code']).toBe('INVALID_TOKEN');
    const google = entry({ profile: 'system-gcp', mechanism: 'GOOGLE_ID_TOKEN', google: { audience: 'https://o', serviceAccounts: [] } });
    expect(resolve({ 'secbase.kvm.entry': google, 'request.header.authorization': jwt('RS256') })).toMatchObject({ 'secbase.apply.google': 'true', 'secbase.google.audience': 'https://o' });
  });

  it('lets the CORS preflight of a browser API through without credentials', () => {
    const e = entry({ profile: 'public-pkce', mechanism: 'JWT', cors: true });
    expect(resolve({ 'secbase.kvm.entry': e, 'request.verb': 'OPTIONS', 'request.header.Access-Control-Request-Method': 'GET' })).toMatchObject({ 'secbase.preflight': 'true', 'secbase.result.raise': 'false', 'secbase.apply.auth': 'false' });
  });
});

describe('sf-mtls-cert-binding-v1 normalize-fingerprints.js', () => {
  it('matches the LB base64 fingerprint against the hex app attribute (no Java bridge needed)', () => {
    // The GCLB header arrives base64; the app attribute is colon-hex. This is the real 8443 path and must match.
    expect(binding(hexFp, b64Fp)['mtls.fingerprint.match']).toBe('true');
  });

  it('matches hex against hex, with or without colons', () => {
    expect(binding(hexFp, hexFp)['mtls.fingerprint.match']).toBe('true');
    expect(binding(hexNoColon, hexFp)['mtls.fingerprint.match']).toBe('true');
    expect(binding(hexFp, b64Fp.replace(/=+$/, ''))['mtls.fingerprint.match']).toBe('true'); // base64 without padding
  });

  it('refuses a different fingerprint', () => {
    const other = 'CD:'.repeat(31) + 'CD';
    expect(binding(hexFp, other)['mtls.fingerprint.match']).toBe('false');
    expect(binding(hexFp, Buffer.from(other.replace(/:/g, ''), 'hex').toString('base64'))['mtls.fingerprint.match']).toBe('false');
  });

  it('fails closed when the header or the attribute is missing', () => {
    expect(binding(hexFp, null)['mtls.fingerprint.match']).toBe('false');
    expect(binding(null, b64Fp)['mtls.fingerprint.match']).toBe('false');
    expect(binding('', '')['mtls.fingerprint.match']).toBe('false');
  });

  it('accepts either of two bound fingerprints during a certificate-renewal overlap', () => {
    const renewed = 'EF:'.repeat(31) + 'EF';
    const both = `${hexFp},${renewed}`;
    expect(binding(both, b64Fp)['mtls.fingerprint.match']).toBe('true'); // old cert still presented
    expect(binding(both, Buffer.from(renewed.replace(/:/g, ''), 'hex').toString('base64'))['mtls.fingerprint.match']).toBe('true'); // new cert
    expect(binding(both, Buffer.from(('CD:'.repeat(31) + 'CD').replace(/:/g, ''), 'hex').toString('base64'))['mtls.fingerprint.match']).toBe('false');
  });
});

describe('security-identity.js', () => {
  const identity = (vars: Record<string, unknown>) => {
    const c = ctx(vars);
    c.exec(identityJs);
    return c.v;
  };

  it('accepts a valid API key and refuses an invalid one', () => {
    expect(identity({ 'secbase.mechanism': 'API_KEY', 'verifyapikey.VA-SecApiKey.client_id': 'app-1' })).toMatchObject({ 'secbase.applied': 'true', 'secbase.clientId': 'app-1' });
    expect(identity({ 'secbase.mechanism': 'API_KEY', 'oauthV2.VA-SecApiKey.failed': 'true', 'oauthV2.VA-SecApiKey.fault.name': 'InvalidApiKey' })).toMatchObject({ 'secbase.result.code': 'INVALID_API_KEY' });
    expect(identity({ 'secbase.mechanism': 'API_KEY', 'oauthV2.VA-SecApiKey.failed': 'true', 'oauthV2.VA-SecApiKey.fault.name': 'InvalidApiKeyForGivenResource' })['secbase.result.code']).toBe('FORBIDDEN');
  });

  it('maps OAuth failures and checks the API-wide scopes', () => {
    const e = JSON.stringify({ scopes: ['accounts.read'] });
    expect(identity({ 'secbase.mechanism': 'OAUTH2_CC', 'oauthV2.OA-SecVerifyToken.failed': 'true', 'oauthV2.OA-SecVerifyToken.fault.name': 'access_token_expired' })['secbase.result.code']).toBe('TOKEN_EXPIRED');
    expect(identity({ 'secbase.mechanism': 'OAUTH2_CC', 'secbase.kvm.entry': e, client_id: 'c1', scope: 'accounts.write' })['secbase.result.code']).toBe('INSUFFICIENT_SCOPE');
    expect(identity({ 'secbase.mechanism': 'OAUTH2_CC', 'secbase.kvm.entry': e, client_id: 'c1', scope: 'accounts.read accounts.write' })).toMatchObject({ 'secbase.applied': 'true', 'secbase.scopes': 'accounts.read accounts.write' });
  });

  it('reads identity and scopes from a valid JWT', () => {
    const payload = JSON.stringify({ sub: 'u1', azp: 'spa', scope: 'orders.read', tenant: 't1' });
    const v = identity({ 'secbase.mechanism': 'JWT', 'secbase.apply.jwt': 'ES256', 'jwt.VJ-SecJwtES256.valid': 'true', 'jwt.VJ-SecJwtES256.payload-json': payload });
    expect(v).toMatchObject({ 'secbase.applied': 'true', 'secbase.subject': 'u1', 'secbase.clientId': 'spa', 'secbase.scopes': 'orders.read' });
    expect(JSON.parse(v['secbase.claims'])).toMatchObject({ tenant: 't1' });
    expect(identity({ 'secbase.mechanism': 'JWT', 'secbase.apply.jwt': 'RS256', 'jwt.VJ-SecJwtRS256.valid': 'false', 'jwt.VJ-SecJwtRS256.error': 'The Token has expired' })['secbase.result.code']).toBe('TOKEN_EXPIRED');
    expect(identity({ 'secbase.mechanism': 'JWT', 'secbase.apply.jwt': 'RS256' })).toMatchObject({ 'secbase.result.code': 'INVALID_TOKEN', 'secbase.result.raise': 'true' });
  });

  it('allows only the listed, verified service accounts for system-gcp', () => {
    const e = JSON.stringify({ google: { audience: 'https://o', serviceAccounts: ['Job@P.iam.gserviceaccount.com'] } });
    const g = (claims: object) => identity({ 'secbase.mechanism': 'GOOGLE_ID_TOKEN', 'secbase.kvm.entry': e, 'jwt.VJ-SecGoogle.valid': 'true', 'jwt.VJ-SecGoogle.payload-json': JSON.stringify(claims) });
    expect(g({ email: 'job@p.iam.gserviceaccount.com', email_verified: true, sub: '1' })).toMatchObject({ 'secbase.applied': 'true', 'secbase.clientId': 'job@p.iam.gserviceaccount.com' });
    expect(g({ email: 'other@p.iam.gserviceaccount.com', email_verified: true })['secbase.result.code']).toBe('FORBIDDEN');
    expect(g({ email: 'job@p.iam.gserviceaccount.com', email_verified: false })['secbase.result.code']).toBe('FORBIDDEN');
  });

  it('never authenticates on an internal error', () => {
    const v = ctx({ 'secbase.mechanism': 'API_KEY' });
    v.v['verifyapikey.VA-SecApiKey.client_id'] = { toString: () => { throw new Error('boom'); } };
    v.exec(identityJs);
    expect(v.v).toMatchObject({ 'secbase.applied': 'false', 'secbase.result.raise': 'true' });
  });
});

describe('security-threat-check.js', () => {
  it('turns a failed threat policy into 400 AUTH.THREAT_DETECTED without echoing the content', () => {
    const c = ctx({ 'regularexpressionprotection.REP-SecInjection.failed': true });
    c.exec(threatJs);
    expect(c.v).toMatchObject({ 'secbase.result.raise': 'true', 'secbase.result.code': 'THREAT_DETECTED', 'secbase.result.status': '400' });
    const ok = ctx({ 'jsonattack.JTP-SecJson.failed': 'false' });
    ok.exec(threatJs);
    expect(ok.v['secbase.result.raise']).toBeUndefined();
  });
});

describe('authz-check.js (sf-authz-claim-match-v1)', () => {
  const authz = (vars: Record<string, unknown>) => {
    const c = ctx({ 'secbase.applied': 'true', ...vars });
    c.exec(authzJs);
    return c.v;
  };
  const claimCheck = { 'authz.input.claim': 'account_id', 'authz.input.pathTemplate': '/accounts/{accountId}', 'authz.input.param': 'accountId' };

  it('fails closed without the baseline', () => {
    expect(authz({ 'secbase.applied': 'false' })).toMatchObject({ 'authz.result.raise': 'true', 'authz.result.code': 'INSUFFICIENT_SCOPE' });
  });

  it('requires every scope of the operation', () => {
    expect(authz({ 'authz.input.scopes': 'a b', 'secbase.scopes': 'a' })['authz.result.code']).toBe('INSUFFICIENT_SCOPE');
    expect(authz({ 'authz.input.scopes': 'a b', 'secbase.scopes': 'b c a' })['authz.result.raise']).toBe('false');
  });

  it('matches the token claim with the object id in the path (BOLA)', () => {
    const claims = JSON.stringify({ account_id: 'A 1' });
    expect(authz({ ...claimCheck, 'secbase.claims': claims, 'proxy.pathsuffix': '/accounts/A%201' })['authz.result.raise']).toBe('false');
    expect(authz({ ...claimCheck, 'secbase.claims': claims, 'proxy.pathsuffix': '/accounts/B2' })['authz.result.code']).toBe('OBJECT_FORBIDDEN');
    expect(authz({ ...claimCheck, 'secbase.claims': JSON.stringify({ account_id: ['X', 'B2'] }), 'proxy.pathsuffix': '/accounts/B2/' })['authz.result.raise']).toBe('false');
    expect(authz({ ...claimCheck, 'accesstoken.account_id': 'B2', 'proxy.pathsuffix': '/accounts/B2' })['authz.result.raise']).toBe('false');
    expect(authz({ ...claimCheck, 'proxy.pathsuffix': '/accounts/B2' })['authz.result.code']).toBe('OBJECT_FORBIDDEN');
  });
});
