/**
 * F9 API testing & quality: ci/scripts/api-tests.js (suite generation from the contract, contract validator, runner,
 * record line, CLI end to end against a local server), the portal side (suite options, generated file, failures,
 * release policy integration), the pipelines and migration 019.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig, normalizeConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { normalizePolicy, qualityGates } from '../src/modules/releases/release.standard';
import { apiTests, failuresOf, runFromRecord, suiteOptions, testSuitePath } from '../src/modules/testing/testing.standard';

const ROOT = path.join(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'templates/apim-repo/ci/scripts/api-tests.js');
const readCi = (f: string) => fs.readFileSync(path.join(ROOT, 'templates/apim-repo/ci', f), 'utf8');
const spec = YAML.parse(fs.readFileSync(path.join(ROOT, 'templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const t = apiTests();

const raw = (over: Record<string, any> = {}) => ({
  proxyName: 'customer-accounts-v1',
  basePath: '/customer-accounts/v1',
  consumerType: 'PARTNER',
  resources: [
    { path: '/accounts', verb: 'GET', operationId: 'listAccounts' },
    { path: '/accounts', verb: 'POST', operationId: 'createAccount' },
    { path: '/accounts/{accountId}', verb: 'GET', operationId: 'getAccount' },
  ],
  security: { authType: 'OAUTH2_CC', profile: 'partner-mtls-oauth', mtlsRequired: true, scopes: ['accounts.read'] },
  traffic: { spikeArrest: '50ps', quota: { limit: 10000, interval: 1, timeUnit: 'day' } },
  cors: {},
  ipAllowlist: { enabled: false, cidrs: [] },
  threatProtection: { maxPayloadKb: 64 },
  target: { serverName: 'customer-core-backend', host: 'customer-core.internal.example.com', basePath: '/core/customers' },
  kvms: [],
  sharedFlows: {},
  consumers: [{ kind: 'APP_GROUP', consumerName: 'Partner Inc', appGroupName: 'partner-inc', appName: 'partner-inc-accounts', certFingerprint: 'AB:'.repeat(31) + 'AB' }],
  product: { name: 'customer-accounts-v1-product', displayName: 'Customer Accounts v1' },
  ...over,
});
const cfgOf = (over: Record<string, any> = {}) => {
  const r = DevRequestConfig.safeParse(normalizeConfig(raw(over)));
  if (!r.success) throw new Error(JSON.stringify(r.error.issues));
  return r.data;
};

// a small contract with every negative test
const mini = {
  openapi: '3.0.3',
  info: { title: 'Orders', version: '1.0.0' },
  security: [{ oauth: ['orders.read'] }],
  paths: {
    '/orders': {
      post: {
        operationId: 'createOrder',
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/NewOrder' }, example: { item: 'book', qty: 1 } } } },
        responses: { '201': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, '400': { description: 'bad' } },
      },
    },
    '/orders/{orderId}': {
      parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string', pattern: '^ORD-[0-9]{4}$' }, example: 'ORD-1234' }],
      get: {
        operationId: 'getOrder',
        responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, '404': { description: 'nf' } },
      },
    },
  },
  components: {
    schemas: {
      NewOrder: { type: 'object', required: ['item', 'qty'], properties: { item: { type: 'string', maxLength: 20 }, qty: { type: 'integer', minimum: 1 } } },
      Order: { type: 'object', required: ['id', 'status'], additionalProperties: false, properties: { id: { type: 'string' }, status: { type: 'string', enum: ['NEW', 'DONE'] }, createdAt: { type: 'string', format: 'date-time' } } },
    },
  },
};
const opts = { proxy: 'orders-v1', basePath: '/orders/v1', payloadLimitBytes: 1024 };

describe('F9 suite generation (api-tests.js)', () => {
  const s = t.generateSuite(mini, opts);
  const ids = s.tests.map((x) => x.id);
  it('generates positive and every negative test the contract and the proxy allow', () => {
    expect(ids).toEqual([
      'createOrder.POSITIVE', 'createOrder.AUTH_MISSING', 'createOrder.SCOPE_WRONG', 'createOrder.BODY_INVALID', 'createOrder.STRING_TOO_LONG', 'createOrder.PAYLOAD_TOO_LARGE',
      'getOrder.POSITIVE', 'getOrder.AUTH_MISSING', 'getOrder.SCOPE_WRONG', 'getOrder.NOT_FOUND', 'getOrder.RATE_LIMIT',
    ]);
    expect(t.coverage(s)).toEqual({ operations: 2, withPositive: 2, withNegative: 2, covered: 2, pct: 100 });
    expect(s.hash).toBe(t.suiteHash(s));
    expect(s.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  it('uses the examples, builds an unknown id that still matches the pattern, and invalid / over-long bodies', () => {
    const by = (id: string) => s.tests.find((x) => x.id === id)!;
    expect(by('getOrder.POSITIVE').path).toBe('/orders/ORD-1234');
    expect(by('getOrder.NOT_FOUND').path).toBe('/orders/ORD-9999');
    expect(by('createOrder.POSITIVE').body).toEqual({ item: 'book', qty: 1 });
    expect(by('createOrder.BODY_INVALID').body).toEqual({});
    expect((by('createOrder.STRING_TOO_LONG').body as any).item).toHaveLength(21);
    expect(by('createOrder.PAYLOAD_TOO_LARGE').bodySize).toBe(2048);
    expect(by('createOrder.AUTH_MISSING').expect).toEqual({ status: [401], errorModel: true });
    expect(by('getOrder.SCOPE_WRONG').auth).toBe('limited');
  });
  it('skips positives whose path parameters have no example (the designer adds one) and generates no scope test for API keys', () => {
    const ref = t.generateSuite(spec, suiteOptions(cfgOf()));
    expect(ref.tests.find((x) => x.id === 'getAccount.POSITIVE')!.skip).toMatch(/no example for path parameter/);
    const keys = t.generateSuite(mini, { ...opts, scopesEnforced: false });
    expect(keys.tests.some((x) => x.kind === 'SCOPE_WRONG')).toBe(false);
    expect(t.generateSuite(mini, { ...opts, mtls: true }).tests.find((x) => x.kind === 'AUTH_MISSING')!.expect.status).toEqual([401, 403]);
  });
  it('profiles: production runs read-only positives and missing-auth only; the rate-limit test only in "traffic"', () => {
    const smoke = s.tests.filter(t.PROFILES.smoke).map((x) => x.id);
    expect(smoke).toEqual(['createOrder.AUTH_MISSING', 'getOrder.POSITIVE', 'getOrder.AUTH_MISSING']);
    expect(s.tests.filter(t.PROFILES.full).some((x) => x.kind === 'RATE_LIMIT')).toBe(false);
    expect(s.tests.filter(t.PROFILES.traffic).some((x) => x.kind === 'RATE_LIMIT')).toBe(true);
  });
});

describe('F9 contract validator', () => {
  const root = { components: mini.components };
  const v = (value: unknown, schema: unknown = { $ref: '#/components/schemas/Order' }) => t.validateSchema(schema, value, root);
  it('accepts a valid answer and reports paths and rules – never values', () => {
    expect(v({ id: 'o1', status: 'NEW', createdAt: '2026-01-01T10:00:00Z' })).toEqual([]);
    const out = v({ status: 'SECRET-VALUE-123', extra: 'ALSO-SECRET', createdAt: 'yesterday' });
    expect(out).toEqual(expect.arrayContaining([{ path: '$.id', rule: 'required' }, { path: '$.status', rule: 'enum' }, { path: '$.extra', rule: 'additionalProperties' }, { path: '$.createdAt', rule: 'format:date-time' }]));
    expect(JSON.stringify(out)).not.toMatch(/SECRET|yesterday/);
  });
  it('handles types, nullable, arrays, oneOf and numbers', () => {
    expect(v('x', { type: 'integer' })).toEqual([{ path: '$', rule: 'type:integer' }]);
    expect(v(null, { type: 'string', nullable: true })).toEqual([]);
    expect(v(null, { type: 'string' })).toEqual([{ path: '$', rule: 'nullable' }]);
    expect(v([1, 'a'], { type: 'array', items: { type: 'integer' }, maxItems: 1 })).toEqual([{ path: '$', rule: 'maxItems' }, { path: '$[1]', rule: 'type:integer' }]);
    expect(v(5, { oneOf: [{ type: 'integer' }, { type: 'number' }] })).toEqual([{ path: '$', rule: 'oneOf' }]);
    expect(v(0, { type: 'integer', minimum: 0, exclusiveMinimum: true })).toEqual([{ path: '$', rule: 'minimum' }]);
  });
});

describe('F9 runner', () => {
  const s = t.generateSuite(mini, opts);
  const err = (code: string) => JSON.stringify({ code, message: 'm', reason: 'R', APIMsgRefId: 'c', timestamp: '2026-12-30T10:00:00.000Z' });
  type Req = { method: string; url: string; headers: Record<string, string>; body?: string };
  const seen: Req[] = [];
  const server = async (req: Req) => {
    seen.push(req);
    if (req.url.endsWith('/token')) return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ access_token: 'tok-primary' }) };
    const auth = req.headers.Authorization;
    if (!auth) return { status: 401, headers: { 'content-type': 'application/json' }, body: err('AUTH.MISSING') };
    if (req.body && req.body.length > 1024) return { status: 413, headers: { 'content-type': 'application/json' }, body: err('PAYLOAD_TOO_LARGE') };
    if (req.method === 'POST') {
      const b = JSON.parse(req.body ?? '{}');
      if (!b.item || b.item.length > 20) return { status: 400, headers: { 'content-type': 'application/json' }, body: err('BAD') };
      return { status: 201, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'o1', status: 'NEW', secretField: 'S3CR3T' }) };
    }
    if (req.url.endsWith('ORD-9999')) return { status: 404, headers: { 'content-type': 'application/json' }, body: '{"oops":true}' };
    return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'o1', status: 'NEW' }) };
  };
  it('runs, checks status, the response schema and the error model, and skips what needs a missing credential', async () => {
    const creds = { clientId: 'cid', clientSecret: 'very-secret-pw', tokenUrl: 'https://idp/token' };
    const results = await t.runSuite(s, { baseUrl: 'https://api.example.com', credentials: creds, request: server });
    const by = (id: string) => results.find((r) => r.id === id)!;
    expect(by('getOrder.POSITIVE').status).toBe('PASS');
    expect(by('createOrder.AUTH_MISSING').status).toBe('PASS');
    expect(by('createOrder.BODY_INVALID').status).toBe('PASS');
    expect(by('createOrder.STRING_TOO_LONG').status).toBe('PASS');
    expect(by('createOrder.PAYLOAD_TOO_LARGE').status).toBe('PASS');
    expect(by('createOrder.SCOPE_WRONG')).toMatchObject({ status: 'SKIP', reason: expect.stringMatching(/limited/) });
    // contract: an extra field in the 201 answer; error model: the 404 body is not the standard error
    expect(by('createOrder.POSITIVE')).toMatchObject({ status: 'FAIL', violations: [{ path: '$.secretField', rule: 'additionalProperties', contract: true }] });
    expect(by('getOrder.NOT_FOUND').violations).toEqual(expect.arrayContaining([expect.objectContaining({ path: '$.code', rule: 'required', errorModel: true })]));
    expect(results.some((r) => r.kind === 'RATE_LIMIT')).toBe(false);
    // one token request, used as Bearer; the base path is prefixed
    expect(seen.filter((r) => r.url.endsWith('/token'))).toHaveLength(1);
    expect(seen.find((r) => r.url === 'https://api.example.com/orders/v1/orders/ORD-1234')?.headers.Authorization).toBe('Bearer tok-primary');
    // results never hold credentials, tokens or answer values
    expect(JSON.stringify(results)).not.toMatch(/very-secret-pw|tok-primary|S3CR3T/);

    const sum = t.summarize(s, results);
    expect(sum).toMatchObject({ result: 'fail', failed: 2, skipped: 2, contract: 2, security: 0, coverage: 100 });
  });
  it('without a credential only the tests that need none run', async () => {
    const results = await t.runSuite(s, { baseUrl: 'https://api.example.com', request: server });
    expect(results.filter((r) => r.status !== 'SKIP').map((r) => r.id)).toEqual(['createOrder.AUTH_MISSING', 'getOrder.AUTH_MISSING']);
    expect(t.summarize(s, results)).toMatchObject({ result: 'pass', coverage: 0 });
  });
});

describe('F9 record line', () => {
  it('formats and parses, also next to the F8 release record in one build description', () => {
    const line = t.formatTestRecord({ artifact: 'orders-v1', env: 'uat', rev: '7', suite: 'sha256:ab', profile: 'full', result: 'fail', passed: 9, failed: 2, skipped: 1, contract: 1, security: 0, coverage: 100 });
    expect(line).toBe('apim-tests artifact=orders-v1 env=uat rev=7 suite=sha256:ab profile=full result=fail passed=9 failed=2 skipped=1 contract=1 security=0 coverage=100');
    const description = `apim-release kind=proxy artifact=orders-v1 env=uat rev=7 bundle=sha256:cd action=deploy gates=pass\n${line}`;
    expect(qualityGates().parseRecord(description)).toMatchObject({ artifact: 'orders-v1', rev: '7', gates: 'pass' });
    const rec = t.parseTestRecord(description)!;
    expect(rec).toMatchObject({ artifact: 'orders-v1', env: 'uat', rev: '7', result: 'fail' });
    expect(runFromRecord(rec)).toEqual({ result: 'fail', passed: 9, failed: 2, skipped: 1, contract: 1, security: 0, coverage: 100 });
    expect(t.parseTestRecord('apim-release kind=proxy artifact=x env=dev rev=1')).toBeNull();
  });
  it('keeps only ids, codes and violation paths / rules of failed tests', () => {
    const f = failuresOf({ results: [{ id: 'a.POSITIVE', kind: 'POSITIVE', category: 'FUNCTIONAL', status: 'FAIL', httpStatus: 500, violations: [{ path: '$.x', rule: 'required', extra: 'v' }], body: 'secret' }, { id: 'b', status: 'PASS' }] });
    expect(f).toEqual([{ id: 'a.POSITIVE', kind: 'POSITIVE', category: 'FUNCTIONAL', httpStatus: 500, reason: null, violations: [{ path: '$.x', rule: 'required' }] }]);
    expect(failuresOf(null)).toEqual([]);
  });
});

describe('F9 CLI end to end', () => {
  let srv: http.Server;
  let base = '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apitests-'));
  beforeAll(async () => {
    srv = http.createServer((req, res) => {
      const ok = req.headers['x-api-key'] === 'k-123';
      res.setHeader('content-type', 'application/json');
      if (!ok) {
        res.statusCode = 401;
        res.end(JSON.stringify({ code: 'AUTH', message: 'no', reason: 'R', APIMsgRefId: 'c', timestamp: '2026-12-30T10:00:00.000Z' }));
      } else if (req.url?.endsWith('ORD-9999')) {
        res.statusCode = 404;
        res.end(JSON.stringify({ code: 'NF', message: 'no', reason: 'R', APIMsgRefId: 'c', timestamp: '2026-12-30T10:00:00.000Z' }));
      } else {
        res.statusCode = 200;
        res.end(JSON.stringify({ id: 'o1', status: 'BROKEN' }));
      }
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(srv.address() as any).port}`;
    const suite = t.generateSuite({ ...mini, paths: { '/orders/{orderId}': mini.paths['/orders/{orderId}'] } }, { ...opts, scopesEnforced: false });
    fs.writeFileSync(path.join(dir, 'suite.json'), JSON.stringify(suite));
  });
  afterAll(() => srv.close());
  // async: the local server answers in this process
  const cli = (gate: string, env: Record<string, string> = {}) =>
    new Promise<{ code: number | null; out: string; record: string; report: any }>((resolve) => {
      fs.writeFileSync(path.join(dir, 'gates.json'), JSON.stringify({ apiTests: gate }));
      execFile(process.execPath, [SCRIPT, 'run', '--suite', 'suite.json', '--env', 'dev', '--rev', '3', '--base-url', base, '--settings', 'gates.json'], { cwd: dir, env: { PATH: process.env.PATH ?? '', ...env } }, (e, stdout, stderr) =>
        resolve({ code: e ? ((e as any).code ?? 1) : 0, out: stdout + stderr, record: fs.readFileSync(path.join(dir, '.test-record'), 'utf8'), report: JSON.parse(fs.readFileSync(path.join(dir, 'api-tests-report.json'), 'utf8')) }));
    });
  it('runs against a host, writes the record and the report, and fails the job only when the gate blocks', async () => {
    const creds = { APIM_TEST_CREDENTIALS: JSON.stringify({ apiKey: 'k-123' }) };
    const warn = await cli('warn', creds);
    expect(warn.code).toBe(0);
    expect(warn.record.trim()).toBe('apim-tests artifact=orders-v1 env=dev rev=3 suite=' + JSON.parse(fs.readFileSync(path.join(dir, 'suite.json'), 'utf8')).hash + ' profile=full result=fail passed=2 failed=1 skipped=0 contract=1 security=0 coverage=100');
    expect(warn.out).toMatch(/FAIL 200 getOrder.POSITIVE \$.status enum/);
    expect(warn.out + JSON.stringify(warn.report)).not.toContain('k-123');
    expect(warn.report.results).toHaveLength(3);
    expect((await cli('block', creds)).code).toBe(1);
    const off = await cli('off', creds);
    expect([off.code, off.record.trim()]).toEqual([0, expect.stringContaining('result=off')]);
  });
});

describe('F9 portal integration', () => {
  it('derives the suite options from the development request and commits the suite with every provisioning', () => {
    const cfg = cfgOf();
    expect(suiteOptions(cfg)).toMatchObject({ proxy: 'customer-accounts-v1', basePath: '/customer-accounts/v1', mtls: true, payloadLimitBytes: 65536, apiScopes: ['accounts.read'], scopesEnforced: true });
    expect(suiteOptions({ ...cfg, security: { ...cfg.security, authType: 'API_KEY', profile: undefined } }).scopesEnforced).toBe(false);
    const files = generateAll({ config: cfg, specJson: spec, env: 'dev', meta: { title: 'T', version: '1', designUrl: 'x', devHost: 'api-dev', branch: 'b' } });
    const f = files.find((x) => x.path === testSuitePath('customer-accounts-v1'));
    expect(f).toBeDefined();
    const suite = JSON.parse(f!.content);
    expect(suite).toMatchObject({ schema: 'apim-tests v1', proxy: 'customer-accounts-v1', basePath: '/customer-accounts/v1' });
    expect(suite.tests.length).toBeGreaterThan(5);
    expect(f!.content).not.toMatch(/AB:AB:AB/);
    const readme = files.find((x) => x.path.endsWith('/README.md'))!;
    expect(readme.content).toContain('tests/api/customer-accounts-v1.json');
  });
  it('release policy: the apiTests gate (default warn) and the "passing API tests" stage rule', () => {
    expect(qualityGates().DEFAULT_SETTINGS.apiTests).toBe('warn');
    expect(qualityGates().loadSettings('{"apiTests":"block"}').apiTests).toBe('block');
    expect(qualityGates().loadSettings('{"apiTests":"maybe"}').apiTests).toBe('warn');
    const envs = [{ name: 'dev', production: false }, { name: 'uat', production: false }, { name: 'prod', production: true }] as any;
    const p = normalizePolicy({ path: ['dev', 'uat', 'prod'], stages: { uat: { approvals: [], changeTicket: false, evidence: false, securityForSensitive: false, tests: true } } as any }, () => 'uat' as any, envs);
    expect(p.stages.uat.tests).toBe(true);
    expect(p.stages.prod.tests).toBe(false);
    expect(JSON.parse(readCi('quality-gates.json')).apiTests).toBe('warn');
  });
});

describe('F9 pipelines and migration', () => {
  it('every deploying proxy pipeline runs the suite after deploying and records the result', () => {
    for (const [f, profile] of [['Jenkinsfile.proxy', 'full'], ['Jenkinsfile.promote', 'full'], ['Jenkinsfile.release-prod', 'smoke']] as const) {
      const j = readCi(f);
      expect(j, f).toContain("stage('API tests')");
      expect(j, f).toContain('node ci/scripts/api-tests.js run');
      expect(j, f).toContain(`--profile ${profile}`);
      expect(j, f).toContain("readFile('.test-record')");
      expect(j, f).toContain('api-tests-report.json');
      expect(j, f).toContain('CredentialNotFoundException');
      // a "$(" inside a Groovy """ string must be escaped
      for (const block of j.match(/"""[\s\S]*?"""/g) ?? []) expect(block, f).not.toMatch(/(^|[^\\])\$\(/);
      const api = j.indexOf("stage('API tests')");
      expect(api).toBeGreaterThan(j.indexOf(f === 'Jenkinsfile.proxy' ? "stage('Release record')" : "stage('Deploy"));
    }
  });
  it('migration 019 creates the runs, scenarios and defects tables', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../src/db/migrations/019_testing_quality.sql'), 'utf8');
    for (const table of ['test_runs', 'test_scenarios', 'defects']) expect(sql).toMatch(new RegExp(`CREATE TABLE ${table}`));
    expect(sql).toContain("CHECK (category IN ('FUNCTIONAL','CONTRACT','SECURITY','PERFORMANCE','MEDIATION'))");
    expect(sql).toMatch(/record_key\s+text NOT NULL UNIQUE/);
  });
});
