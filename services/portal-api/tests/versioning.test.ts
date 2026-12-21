/**
 * F10 API lifecycle, versioning & deprecation: ci/scripts/oas-diff.js (change classification, version check, CLI), the
 * "compat" quality gate, the portal side (baseline selection, compatibility report, states, retirement tasks, contract
 * file in the generated commit, release policy) and migration 020.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig, normalizeConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { normalizePolicy, qualityGates } from '../src/modules/releases/release.standard';
import {
  compatOf, compatReport, contractPath, oasDiff, retirementTasks, selectBaseline, stateOfPhase, STATES,
} from '../src/modules/lifecycle/lifecycle.standard';

const ROOT = path.join(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'templates/apim-repo/ci/scripts/oas-diff.js');
const sample = YAML.parse(fs.readFileSync(path.join(ROOT, 'templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const od = oasDiff();
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const rules = (f: { rule: string }[]) => f.map((x) => x.rule).sort();

const base = {
  openapi: '3.0.3',
  info: { title: 'Orders', version: '1.2.0' },
  servers: [{ url: 'https://api.example.com/orders/v1' }],
  security: [{ oauth: ['orders.read'] }],
  paths: {
    '/orders': {
      get: { operationId: 'listOrders', parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['NEW', 'DONE'] } }], responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Order' } } } } } } },
      post: {
        operationId: 'createOrder',
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/NewOrder' } } } },
        responses: { '201': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, '400': { description: 'bad' } },
      },
    },
    '/orders/{orderId}': {
      parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }],
      get: { operationId: 'getOrder', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } } } },
      delete: { operationId: 'deleteOrder', responses: { '204': { description: 'gone' } } },
    },
  },
  components: {
    schemas: {
      NewOrder: { type: 'object', required: ['item'], properties: { item: { type: 'string', maxLength: 40 }, qty: { type: 'integer' }, channel: { type: 'string', enum: ['WEB', 'APP'] } } },
      Order: {
        type: 'object', required: ['id', 'status'],
        properties: { id: { type: 'string' }, status: { type: 'string', enum: ['NEW', 'DONE'] }, total: { type: 'number' }, parent: { $ref: '#/components/schemas/Order' } },
      },
    },
  },
};

describe('F10 change classification (oas-diff.js)', () => {
  it('finds nothing between identical contracts and classifies every rule with a level', () => {
    expect(od.diff(base, clone(base))).toEqual([]);
    expect(od.diff(sample, clone(sample))).toEqual([]);
    for (const [id, r] of Object.entries(od.RULES)) expect(od.LEVELS, id).toContain(r.level);
  });

  it('breaking: removed operation / response field, new required field or parameter, type change, narrower request enum, new scope', () => {
    const b = clone(base) as any;
    delete b.paths['/orders/{orderId}'].delete;
    delete b.components.schemas.Order.properties.total;
    b.components.schemas.NewOrder.required.push('qty');
    b.paths['/orders'].get.parameters.push({ name: 'region', in: 'query', required: true, schema: { type: 'string' } });
    b.components.schemas.Order.properties.id = { type: 'integer' };
    b.components.schemas.NewOrder.properties.channel.enum = ['WEB'];
    b.components.schemas.NewOrder.properties.item.maxLength = 20;
    b.security = [{ oauth: ['orders.read', 'orders.write'] }];
    const f = od.diff(base, b);
    const breaking = new Set(f.filter((x) => x.level === 'BREAKING').map((x) => x.rule));
    for (const r of ['OP_REMOVED', 'RESP_FIELD_REMOVED', 'REQ_FIELD_REQUIRED_NOW', 'PARAM_REQUIRED_ADDED', 'RESP_TYPE_CHANGED', 'REQ_ENUM_NARROWED', 'REQ_CONSTRAINT_TIGHTENED', 'SCOPE_ADDED'])
      expect(breaking, r).toContain(r);
    expect(f.find((x) => x.rule === 'RESP_FIELD_REMOVED' && x.operation === 'GET /orders/{orderId}')).toMatchObject({ at: 'responses.200 $.total' });
    expect(f.find((x) => x.rule === 'RESP_FIELD_REMOVED' && x.operation === 'GET /orders')).toMatchObject({ at: 'responses.200 $[].total' });
    // Order.parent is recursive: one finding per place, not one per level
    expect(f.filter((x) => x.rule === 'RESP_FIELD_REMOVED').map((x) => x.operation).sort()).toEqual(['GET /orders', 'GET /orders/{orderId}', 'POST /orders']);
    expect(od.requiredBump(f)).toBe('major');
  });

  it('compatible: new operation, optional field and parameter, response field; warnings for new response enum values and removed request fields', () => {
    const b = clone(base) as any;
    b.paths['/orders/{orderId}'].patch = { operationId: 'updateOrder', responses: { '200': { description: 'ok' } } };
    b.components.schemas.NewOrder.properties.note = { type: 'string' };
    b.components.schemas.Order.properties.note = { type: 'string' };
    b.paths['/orders'].get.parameters.push({ name: 'limit', in: 'query', schema: { type: 'integer' } });
    b.components.schemas.Order.properties.status.enum = ['NEW', 'DONE', 'CANCELLED'];
    delete b.components.schemas.NewOrder.properties.channel;
    const f = od.diff(base, b);
    expect(f.filter((x) => x.level === 'BREAKING')).toEqual([]);
    expect(rules(f.filter((x) => x.level === 'COMPATIBLE'))).toEqual(expect.arrayContaining(['OP_ADDED', 'PARAM_OPTIONAL_ADDED', 'REQ_FIELD_OPTIONAL_ADDED', 'RESP_FIELD_ADDED']));
    expect(rules(f.filter((x) => x.level === 'WARNING'))).toEqual(expect.arrayContaining(['REQ_FIELD_REMOVED', 'RESP_ENUM_WIDENED']));
    expect(od.requiredBump(f)).toBe('minor');
  });

  it('renaming a path parameter is not a change; documentation only is a patch; recursive schemas end', () => {
    const b = clone(base) as any;
    b.paths['/orders/{id}'] = b.paths['/orders/{orderId}'];
    b.paths['/orders/{id}'].parameters[0].name = 'id';
    delete b.paths['/orders/{orderId}'];
    b.paths['/orders'].get.summary = 'List the orders';
    const f = od.diff(base, b);
    expect(rules(f)).toEqual(['DOCS_CHANGED']);
    expect(od.requiredBump(f)).toBe('patch');
  });

  it('version check: VER-001 breaking without a major, VER-002 additions as a patch, VER-003 not higher', () => {
    const breaking = [{ rule: 'OP_REMOVED', level: 'BREAKING' as const, operation: 'GET /x', at: '', detail: null }];
    const added = [{ rule: 'OP_ADDED', level: 'COMPATIBLE' as const, operation: 'GET /y', at: '', detail: null }];
    expect(od.checkVersion('1.2.0', '1.3.0', breaking)).toMatchObject({ ok: false, requiredBump: 'major', actualBump: 'minor', problems: [{ rule: 'VER-001', severity: 'error' }] });
    expect(od.checkVersion('1.2.0', '1.3.0', breaking).problems[0]!.message).toMatch(/2\.0\.0, base path \/v2/);
    expect(od.checkVersion('1.2.0', '2.0.0', breaking)).toMatchObject({ ok: true, problems: [] });
    expect(od.checkVersion('1.2.0', '1.2.1', added)).toMatchObject({ ok: true, problems: [{ rule: 'VER-002', severity: 'warn' }] });
    expect(od.checkVersion('1.2.0', '1.2.0', [])).toMatchObject({ ok: false, problems: [{ rule: 'VER-003' }] });
    expect(od.bumpOf('1.9.0', '1.10.0')).toBe('minor');
    expect(od.bumpOf('2.0.0', '1.10.0')).toBe('lower');
  });

  it('CLI: exit 1 for a breaking change without a major version, report written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oasdiff-'));
    const b = clone(base) as any;
    b.info.version = '1.3.0';
    delete b.paths['/orders/{orderId}'].delete;
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(base));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify(b));
    const run = (args: string[]) => new Promise<{ code: number; out: string }>((resolve) =>
      execFile(process.execPath, [SCRIPT, ...args], (err, stdout) => resolve({ code: err ? Number((err as any).code) : 0, out: stdout })));
    const r = await run(['--old', path.join(dir, 'a.json'), '--new', path.join(dir, 'b.json'), '--report', path.join(dir, 'r.json')]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/BREAKING\s+OP_REMOVED/);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'r.json'), 'utf8'))).toMatchObject({ schema: 'apim-oas-diff v1', ok: false });
    b.info.version = '2.0.0';
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify(b));
    expect((await run(['--old', path.join(dir, 'a.json'), '--new', path.join(dir, 'b.json')])).code).toBe(0);
  });
});

describe('F10 compat quality gate (quality-gates.js)', () => {
  const qg = qualityGates() as any;
  const newer = (v: string, drop = false) => {
    const b = clone(base) as any;
    b.info.version = v;
    if (drop) delete b.paths['/orders/{orderId}'].delete;
    return b;
  };
  const gate = (over: Record<string, unknown>) => qg.compatGate({ kind: 'proxy', artifact: 'orders-v1', current: newer('1.3.0', true), base, baseRef: 'FETCH_HEAD', setting: 'warn', ...over });

  it('blocks or warns on a breaking change without a new major version, passes compatible or unchanged contracts', () => {
    expect(gate({ setting: 'block' })).toMatchObject({ status: 'FAIL' });
    expect(gate({}).status).toBe('WARN');
    expect(gate({}).lines.join('\n')).toMatch(/OP_REMOVED/);
    expect(gate({ current: newer('1.3.0') }).status).toBe('PASS');
    expect(gate({ current: clone(base) })).toMatchObject({ status: 'PASS', detail: expect.stringMatching(/unchanged/) });
    expect(gate({ current: newer('2.0.0', true) })).toMatchObject({ status: 'WARN', detail: expect.stringMatching(/new proxy/) });
  });

  it('skips without a contract, a base ref, a base contract, for shared flows and when off', () => {
    expect(gate({ setting: 'off' }).status).toBe('SKIP');
    expect(gate({ kind: 'sharedflow' }).status).toBe('SKIP');
    expect(gate({ current: null }).status).toBe('SKIP');
    expect(gate({ baseRef: '' }).status).toBe('SKIP');
    expect(gate({ base: null }).detail).toMatch(/new API/);
    expect(gate({ current: undefined, setting: 'block' }).status).toBe('FAIL');
  });

  it('settings: breakingChanges off / warn / block (default warn) in the script, the repo file and the release policy', () => {
    expect(qg.DEFAULT_SETTINGS.breakingChanges).toBe('warn');
    expect(qg.ALLOWED.breakingChanges).toEqual(['off', 'warn', 'block']);
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'templates/apim-repo/ci/quality-gates.json'), 'utf8')).breakingChanges).toBe('warn');
    expect(normalizePolicy(null, () => 'dev' as any, []).gates.breakingChanges).toBe('warn');
    const jf = fs.readFileSync(path.join(ROOT, 'templates/apim-repo/ci/Jenkinsfile.proxy'), 'utf8');
    expect(jf).toMatch(/git ls-remote --symref origin HEAD/);
    expect(jf).toMatch(/--base-ref "\$BASE_REF"/);
  });
});

describe('F10 portal side', () => {
  it('baseline: the highest approved / deprecated / retired version below the new one', () => {
    const c = [
      { id: 'a', version: '1.0.0', status: 'APPROVED' },
      { id: 'b', version: '1.4.0', status: 'DEPRECATED' },
      { id: 'c', version: '1.10.0', status: 'APPROVED' },
      { id: 'd', version: '1.11.0', status: 'DRAFT' },
      { id: 'e', version: '2.0.0', status: 'APPROVED' },
    ];
    expect(selectBaseline(c, '1.12.0')?.id).toBe('c');
    expect(selectBaseline(c, '1.5.0')?.id).toBe('b');
    expect(selectBaseline(c, '3.0.0')?.id).toBe('e');
    expect(selectBaseline(c, '0.9.0')).toBeNull();
    expect(selectBaseline([], '1.0.0')).toBeNull();
  });

  it('compatibility record and the 422 report (VER-001 error plus the breaking findings)', () => {
    const b = clone(base) as any;
    delete b.paths['/orders/{orderId}'].delete;
    const c = compatOf({ id: 'x', version: '1.2.0', spec_json: base }, b, '1.3.0');
    expect(c).toMatchObject({ baselineId: 'x', baselineVersion: '1.2.0', ok: false, requiredBump: 'major', actualBump: 'minor', truncated: false });
    const r = compatReport(c);
    expect(r).toMatchObject({ valid: false, errorCount: 1 });
    expect(r.violations[0]).toMatchObject({ ruleId: 'VER-001', severity: 'error' });
    expect(r.violations.some((v) => v.ruleId === 'OP_REMOVED' && v.path === 'DELETE /orders/{orderId}')).toBe(true);
    expect(compatOf(null, base, '1.0.0')).toMatchObject({ ok: true, baselineVersion: null, findings: [] });
  });

  it('states: journey phase LIVE is Published; every framework state has entry and exit criteria', () => {
    expect(stateOfPhase('LIVE')).toBe('PUBLISHED');
    expect(stateOfPhase('DEPRECATED')).toBe('DEPRECATED');
    expect(stateOfPhase('BUILD')).toBe('BUILD');
    expect(STATES.map((s) => s.key)).toEqual(['PLANNED', 'DESIGN', 'BUILD', 'PUBLISHED', 'DEPRECATED', 'RETIRED']);
    for (const s of STATES) expect(s.entry.length && s.exit.length).toBeTruthy();
  });

  it('retirement tasks for OPS (undeploy, revoke) and DATA (retention, data entries)', () => {
    const t = retirementTasks({ name: 'orders', version: '1.2.0', title: 'Orders' }, [
      { environment: 'eval', proxy_name: 'orders-v1', product_name: 'orders-v1-product' },
      { environment: 'prod', proxy_name: 'orders-v1', product_name: 'orders-v1-product' },
    ]);
    expect(t.map((x) => [x.kind, x.role])).toEqual([['OPS_RETIRE', 'OPS'], ['DATA_RETIRE', 'DATA']]);
    expect(t[0]!.detail).toMatch(/orders-v1 in eval, orders-v1 in prod/);
    expect(t[0]!.detail).toMatch(/orders-v1-product/);
    expect(t[1]!.detail).toMatch(/data\/registrations/);
  });

  it('the generated commit carries the approved contract as contracts/<proxy>.json', () => {
    const raw = {
      proxyName: 'customer-accounts-v1', basePath: '/customer-accounts/v1', consumerType: 'INTERNAL',
      resources: [{ path: '/accounts', verb: 'GET', operationId: 'listAccounts' }],
      security: { authType: 'API_KEY' }, traffic: { spikeArrest: '50ps', quota: { limit: 1000, interval: 1, timeUnit: 'day' } },
      cors: {}, ipAllowlist: { enabled: false, cidrs: [] }, threatProtection: {},
      target: { serverName: 'customer-core-backend', host: 'customer-core.internal.example.com', basePath: '/core' },
      kvms: [], sharedFlows: {}, consumers: [{ kind: 'APP_GROUP', consumerName: 'Internal team', appGroupName: 'internal-team', appName: 'internal-team-accounts' }], product: { name: 'customer-accounts-v1-product', displayName: 'Customer Accounts v1' },
    };
    const parsed = DevRequestConfig.safeParse(normalizeConfig(raw));
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
    const files = generateAll({ config: parsed.data, specJson: sample, env: 'dev', meta: { title: 'T', version: '1', designUrl: 'x', devHost: 'api-dev', branch: 'b' } });
    const f = files.find((x) => x.path === contractPath('customer-accounts-v1'));
    expect(f).toBeDefined();
    expect(JSON.parse(f!.content)).toEqual(sample);
    const readme = files.find((x) => x.path.endsWith('README.md'));
    expect(readme?.content).toContain('contracts/customer-accounts-v1.json');
    expect(readme?.content).toContain('oas-diff.js');
  });

  it('migration 020: compat column, planned APIs, retirement tasks', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../src/db/migrations/020_api_lifecycle.sql'), 'utf8');
    expect(sql).toMatch(/ALTER TABLE api_designs ADD COLUMN compat jsonb/);
    expect(sql).toMatch(/CREATE TABLE api_plans[\s\S]*status IN \('PLANNED','STARTED','CANCELLED'\)/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX api_plans_one_open ON api_plans \(name\) WHERE status = 'PLANNED'/);
    expect(sql).toMatch(/CREATE TABLE lifecycle_tasks[\s\S]*kind IN \('OPS_RETIRE','DATA_RETIRE'\)[\s\S]*UNIQUE \(design_id, kind\)/);
  });
});
