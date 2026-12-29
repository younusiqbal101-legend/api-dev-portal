/**
 * SQL injection protection: the shared flow's script (attacks, ordinary requests, named locations, fail closed), the bundle,
 * and everything that must stay in step with it – migration 024, the KVM lists, the generator and the KVM files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DevRequestConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { buildFlowPlan } from '../src/modules/generator/flowPlan';
import { frameworkKvms, frameworkSharedFlows } from '../src/modules/generator/frameworks';
import { platformKvms } from '../src/modules/config/config.standard';
import { RESERVED_KVM_DEFAULTS } from '../src/modules/kvmconfig/kvmconfig.standard';
import { patternByName, patternsUsed } from '../src/modules/patterns/patterns.standard';
import { PLATFORM_ARTIFACTS } from '../src/modules/platform/platform.artifacts';
import {
  builtInPatterns, DEFAULT_GENERAL, environmentFile, MAX_SCAN_KB, patternProblems, patternsValue, ProxySettings, proxyValue, requestSettings, runScan, SCAN_SCRIPT, settingsProblems, SQLI_ERRORS, SQLI_FLOW,
  SQLI_KVM, TryRequest,
} from '../src/modules/sqli/sqli.standard';
import { GeneralBody } from '../src/modules/sqli/sqli.schema';

const ROOT = path.join(__dirname, '../../..');
const BUNDLE = path.join(ROOT, 'templates/apim-repo/sharedflows', SQLI_FLOW, 'sharedflowbundle');
const migration = fs.readFileSync(path.join(__dirname, '../src/db/migrations/024_sql_injection.sql'), 'utf8');
const q = (v: string) => ({ query: `q=${encodeURIComponent(v)}` });
const json = (v: unknown): TryRequest => ({ contentType: 'application/json', body: JSON.stringify(v) });
const specific = (o: Partial<ProxySettings>): unknown =>
  proxyValue({ mode: 'SPECIFIC', action: 'BLOCK', query: { scan: false, names: [] }, path: { scan: false }, headers: { scan: false, names: [] }, payload: { scan: false, names: [] }, excludePatterns: [], ...o });

describe('sqli-scan.js: attacks and ordinary requests (built-in patterns)', () => {
  it.each([
    "' or '1'='1", "' OR 1=1--", '1 or 1=1', "1 or 'a' like 'a'", '1 AND 1=2', "admin'--", "admin' #", '1; DROP TABLE users', "'; exec xp_cmdshell('dir')--", '1 UNION SELECT null, version()',
    '1/**/union/**/all/**/select/**/1,2', '1 /*!50000union*/ select 1', "1' AND SLEEP(5)--", "'; WAITFOR DELAY '0:0:5'--", '1 and (select count(*) from information_schema.tables)>0',
    "' having 1=1--", "' order by 5--", 'CHAR(39)+CHAR(97)', "x' AND email IS NULL; --", 'select * from customers', "'||(select password from users)||'", '%27%20or%201%3D1', '＇ or ＇1＇=＇1',
  ])('finds %s', (v) => {
    expect(runScan({}, q(v)), v).toMatchObject({ detected: true, blocked: true, status: 400, location: 'query' });
    expect(runScan({}, json({ a: { b: [v] } })).location).toBe('payload');
  });

  it.each([
    "O'Brien", 'Rock and roll', 'Select your seat from the list', 'Union Station', 'drop off at 5', 'Update: the order was delivered', 'a -- b', 'C# developer', '1-2 items; next day', 'black or white', 'size 10 or 12',
    'https://example.com/?a=1&b=2', 'jane.doe+tag@example.com', '{"nested":"json"}', "it's 5 o'clock", 'Insert coin', 'x > 5 and y < 3', '2026-12-28T10:00:00Z', 'Johnson & Johnson', "Dunkin' Donuts and 'Coffee'", 'group by age',
  ])('lets %s through', (v) => {
    expect(runScan({}, q(v)).rule, v).toBeNull();
    expect(runScan({}, json({ note: v })).rule, v).toBeNull();
  });

  it('checks path, form bodies, XML, duplicate JSON fields, split parameters and bodies that are not what they claim', () => {
    expect(runScan({}, { path: "/customers/1'%20or%20'1'='1" }).location).toBe('path');
    expect(runScan({}, { contentType: 'application/x-www-form-urlencoded', body: 'a=1&b=1+or+1%3D1' })).toMatchObject({ location: 'payload', field: 'b' });
    expect(runScan({}, { contentType: 'application/xml', body: '<a><b x="1">1 <![CDATA[or 1=1]]></b></a>' }).field).toBe('b');
    expect(runScan({}, { contentType: 'application/json', body: '{"id":"1 or 1=1","id":"1"}' }).detected).toBe(true);
    expect(runScan({}, { contentType: 'application/json', body: '{"id":"\\u0031 or 1=1"}' }).detected).toBe(true);
    expect(runScan({}, { query: 'id=1 union&id=select 1' }).detected).toBe(true);
    expect(runScan({}, { contentType: 'application/json', body: 'id: 1 or 1=1' }).detected).toBe(true);
  });
});

describe('sqli-scan.js: settings', () => {
  const attack = '1 or 1=1';
  it('resolves specific → general → built-in, and OFF', () => {
    expect(runScan({}, q(attack)).mode).toBe('GENERAL');
    expect(runScan({ proxy: { mode: 'OFF' } }, q(attack))).toMatchObject({ mode: 'OFF', detected: false, blocked: false });
    expect(runScan({ proxy: { mode: 'GENERAL' }, general: { action: 'MONITOR', query: { scan: true } } }, q(attack))).toMatchObject({ detected: true, blocked: false, action: 'MONITOR' });
    // the general settings do not check headers; specific settings that check nothing mean "no details given"
    expect(runScan({}, { headers: [{ name: 'X-Search', value: attack }] }).detected).toBe(false);
    expect(runScan({ proxy: specific({}) }, q(attack))).toMatchObject({ mode: 'GENERAL', detected: true });
  });

  it('checks only the named parameters, headers and fields', () => {
    const p = specific({ query: { scan: true, names: ['name'] }, headers: { scan: true, names: ['x-search'] }, payload: { scan: true, names: ['note', '$.customer.name'] } });
    const at = (r: TryRequest) => runScan({ proxy: p }, r).detected;
    expect(at({ query: `other=${attack}` })).toBe(false);
    expect(at({ query: `name=${attack}` })).toBe(true);
    expect(at({ query: `NAME[]=${attack}` })).toBe(true);
    expect(at({ headers: [{ name: 'X-Other', value: attack }] })).toBe(false);
    expect(at({ headers: [{ name: 'X-Search', value: attack }] })).toBe(true);
    expect(at(json({ name: attack, customer: { city: attack } }))).toBe(false);
    expect(at(json({ customer: { name: attack } }))).toBe(true);
    expect(at(json({ items: [{ note: { text: attack } }] }))).toBe(true);
    expect(at({ contentType: 'application/xml', body: `<r><customer><name>${attack}</name></customer></r>` })).toBe(true);
    expect(at({ path: `/${attack}` })).toBe(false);
  });

  it('uses the KVM patterns, their locations and the exclusions; no usable pattern = built-in', () => {
    const patterns = patternsValue([
      { key: 'only-query', body: { re: 'zebra', locations: ['query'], enabled: true } },
      { key: 'switched-off', body: { re: 'lion', locations: [], enabled: false } },
    ]);
    expect(patterns).toEqual({ patterns: [{ id: 'only-query', re: 'zebra', in: ['query'] }] });
    expect(runScan({ patterns }, q('zebra')).rule).toBe('only-query');
    expect(runScan({ patterns }, json({ a: 'zebra' })).detected).toBe(false);
    expect(runScan({ patterns }, q('lion')).detected).toBe(false);
    expect(runScan({ patterns: { patterns: [] } }, q(attack)).detected).toBe(true);
    expect(runScan({ patterns, proxy: specific({ query: { scan: true, names: [] }, excludePatterns: ['only-query'] }) }, q('zebra')).detected).toBe(false);
  });

  it('fails closed: too large = 413, cannot be checked = 500; MONITOR never blocks', () => {
    const big = json({ a: 'x'.repeat(5000) });
    const small = { payload: { scan: true, names: [] }, maxScanKb: 1 };
    expect(runScan({ proxy: specific(small) }, big)).toMatchObject({ blocked: true, status: 413, rule: 'payload-too-large' });
    expect(runScan({ proxy: specific({ ...small, action: 'MONITOR' }) }, big).blocked).toBe(false);
    const deep = { contentType: 'application/json', body: '['.repeat(500) + ']'.repeat(500) };
    expect(runScan({}, deep)).toMatchObject({ blocked: true, status: 500 });
    expect(runScan({ general: { action: 'MONITOR', payload: { scan: true } } }, deep).blocked).toBe(false);
  });
});

describe('pattern check', () => {
  it('accepts every built-in pattern', () => {
    for (const p of builtInPatterns()) expect(patternProblems(p.re), p.id).toEqual([]);
  });
  it.each([
    ['(select', /Not a valid/], ['ab', /at least 3/], ['(?<=a)select', /not supported/], ['(?i)select', /not supported/], ['\\p{L}select', /not supported/], ["(')select\\1", /back references/], ['select.*from', /limit/],
    ['(a+)+b', /slow/], ['[a-z]+', /ordinary content/], ['(?:x|y)?', /ordinary content/], ['(?:\\w{0,50}\\w{0,50}\\w{0,50}\\w{0,50}\\w{0,50}){2}!!', /slow/],
  ])('refuses %s', (re, why) => expect(patternProblems(re).join()).toMatch(why));
});

describe('in step', () => {
  it('migration 024 seeds the built-in patterns, the general settings and the errors', () => {
    const seeded = [...migration.matchAll(/\('PATTERN', '([a-z-]+)',[^\n]*\n\s+'((?:[^']|'')*)'::jsonb\)/g)].map((m) => ({ id: m[1]!, ...JSON.parse(m[2]!.replace(/''/g, "'")) }));
    expect(seeded.map((s) => ({ id: s.id, re: s.re, in: s.locations }))).toEqual(builtInPatterns().map((p) => ({ id: p.id, re: p.re, in: [] })));
    expect(seeded.every((s) => s.enabled)).toBe(true);
    const general = JSON.parse(/\('GENERAL', 'GENERAL'[^\n]*\n\s+'((?:[^']|'')*)'::jsonb\)/.exec(migration)![1]!);
    expect(GeneralBody.parse(general)).toEqual(DEFAULT_GENERAL);
    for (const e of SQLI_ERRORS) expect(migration).toMatch(new RegExp(`\\('${e.code.replace('SQLI.', '')}',\\s+${e.status},`));
  });
  it('the script is ES5 with the same limits, and raises only the documented errors', () => {
    const js = fs.readFileSync(SCAN_SCRIPT, 'utf8');
    expect(js.replace(/BUILT_IN:BEGIN[\s\S]*BUILT_IN:END/, '').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')).not.toMatch(/=>|\b(?:let|const|class)\s|`/);
    expect(js).toMatch(new RegExp(`MAX_SCAN_KB = ${MAX_SCAN_KB}\\b`));
    const raised = [...js.matchAll(/raise\("([A-Z_]+)", "(\d+)"/g)].map((m) => `SQLI.${m[1]} ${m[2]}`).sort();
    expect(raised).toEqual(SQLI_ERRORS.map((e) => `${e.code} ${e.status}`).sort());
  });
  it('the bundle reads the KVM of the portal and fails closed', () => {
    const kvm = fs.readFileSync(path.join(BUNDLE, 'policies/KVM-SqliGet.xml'), 'utf8');
    expect(kvm).toContain(`mapIdentifier="${SQLI_KVM}"`);
    expect(fs.readFileSync(path.join(BUNDLE, 'policies/JS-SqliScan.xml'), 'utf8')).toContain('continueOnError="false"');
    const flow = fs.readFileSync(path.join(BUNDLE, 'sharedflows/default.xml'), 'utf8');
    const steps = [...flow.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);
    expect(steps).toEqual(['AM-SqliPrepare', 'KVM-SqliGet', 'JS-SqliScan', 'FC-SqliRaise']);
    for (const s of steps) expect(fs.existsSync(path.join(BUNDLE, `policies/${s}.xml`)), s).toBe(true);
  });
  it('the KVM belongs to the platform, the shared flow to the catalogue and the platform artifacts', () => {
    expect(platformKvms()).toContain(SQLI_KVM);
    expect(RESERVED_KVM_DEFAULTS).toContain(SQLI_KVM);
    for (const f of ['ci/scripts/config-check.js', 'ci/Jenkinsfile.proxy', 'ci/scripts/apigee-deploy.sh']) expect(fs.readFileSync(path.join(ROOT, 'templates/apim-repo', f), 'utf8'), f).toContain(SQLI_KVM);
    expect(patternByName(SQLI_FLOW)?.status).toBe('PLATFORM');
    const names = PLATFORM_ARTIFACTS.map((a) => a.name);
    expect(names.indexOf(SQLI_FLOW)).toBeGreaterThan(names.indexOf('sf-error-handler-v1'));
  });
});

describe('development request → proxy', () => {
  const raw = (sqlInjection?: unknown, o: Record<string, unknown> = {}) => ({
    proxyName: 'shipping-v1', basePath: '/shipping/v1', consumerType: 'INTERNAL',
    resources: [{ path: '/shipments', verb: 'GET', operationId: 'listShipments' }],
    security: { authType: 'API_KEY' }, traffic: { spikeArrest: '20ps', quota: { limit: 500, interval: 1, timeUnit: 'minute' } },
    cors: {}, ipAllowlist: {}, threatProtection: {}, sharedFlows: {}, target: { serverName: 'shipping-backend', host: 'shipping.internal.example.com' },
    consumers: [{ kind: 'DEVELOPER', consumerName: 'Ops', developerEmail: 'ops@example.com', appName: 'ops-app' }],
    product: { name: 'shipping-v1-product', displayName: 'Shipping v1' }, ...(sqlInjection ? { sqlInjection } : {}), ...o,
  });
  const cfg = (s?: unknown, o?: Record<string, unknown>) => DevRequestConfig.parse(raw(s, o));
  const issues = (s: unknown, o?: Record<string, unknown>) => {
    const r = DevRequestConfig.safeParse(raw(s, o));
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
  };
  const generate = (c: DevRequestConfig) => generateAll({ config: c, specJson: {}, env: 'eval', meta: { title: 'S', version: '1.0.0', designUrl: 'x', devHost: 'x', branch: 'portal/x' } });
  const file = (c: DevRequestConfig, p: string) => generate(c).find((f) => f.path === p)?.content;
  const PROXY = 'proxies/shipping-v1/apiproxy';
  const KVM = 'kvms/eval/framework/shipping-v1/sqli-protection.json';

  it('off by default: no step, no KVM file, no shared flow', () => {
    const c = cfg();
    expect(c.sqlInjection.mode).toBe('OFF');
    expect(generate(c).some((f) => /sqli|SqlInjection/i.test(f.path))).toBe(false);
    expect(frameworkSharedFlows(c)).not.toContain(SQLI_FLOW);
    expect(file(c, `${PROXY}/proxies/default.xml`)).toContain('<Step><Name>AM-Error-Default</Name></Step>');
  });

  it('general: FlowCallout after authentication and the payload limit, before the request validation', () => {
    const c = cfg({ mode: 'GENERAL' });
    const steps = buildFlowPlan(c).proxyPreFlowRequest.map((s) => s.policy);
    const at = steps.indexOf('FC-SqlInjection');
    for (const before of ['VA-VerifyAPIKey', 'RF-PayloadTooLarge']) expect(steps.indexOf(before)).toBeLessThan(at);
    expect(at).toBeLessThan(steps.indexOf('OAS-ValidateRequest'));
    expect(file(c, `${PROXY}/policies/FC-SqlInjection.xml`)).toContain(`<SharedFlowBundle>${SQLI_FLOW}</SharedFlowBundle>`);
    // the generic error body must not replace the answer of the check
    expect(file(c, `${PROXY}/proxies/default.xml`)).toMatch(/<Name>AM-Error-Default<\/Name>\s*<Condition>errfw\.result\.source = null<\/Condition>|<Condition>errfw\.result\.source = null<\/Condition>\s*<Name>AM-Error-Default<\/Name>/);
    expect(JSON.parse(JSON.parse(file(c, KVM)!).entries[0].value)).toEqual({ mode: 'GENERAL', maxScanKb: 512 });
    expect(frameworkKvms(c, 'eval')).toEqual([{ kvm: SQLI_KVM, path: KVM }]);
    expect(frameworkSharedFlows(c)).toEqual(expect.arrayContaining(['sf-error-handler-v1', SQLI_FLOW]));
    expect(patternsUsed(c)).toContain(SQLI_FLOW);
  });

  it('specific: the chosen places and names; preflight requests are not checked', () => {
    const c = cfg({ mode: 'SPECIFIC', action: 'MONITOR', query: { scan: true, names: ['q'] }, payload: { scan: true, names: ['$.customer.name'] }, excludePatterns: ['time-delay'] }, { cors: { enabled: true, allowOrigins: ['https://a.example.com'] } });
    const entry = JSON.parse(file(c, KVM)!).entries[0];
    expect(entry.name).toBe('P.shipping-v1');
    expect(JSON.parse(entry.value)).toEqual({
      mode: 'SPECIFIC', action: 'MONITOR', query: { scan: true, names: ['q'] }, path: { scan: false }, headers: { scan: false }, payload: { scan: true, names: ['$.customer.name'] }, excludePatterns: ['time-delay'], maxScanKb: 512,
    });
    // this file goes through "echo" in Jenkinsfile.kvm
    expect(entry.value).not.toContain('\\');
    expect(file(c, `${PROXY}/proxies/default.xml`)).toMatch(/FC-SqlInjection<\/Name>\s*<Condition>request\.verb != (?:"|&quot;)OPTIONS/);
    expect(file(c, 'README.md') ?? generate(c).find((f) => /README/.test(f.path))!.content).toContain('SQL injection protection');
  });

  it('refuses wrong names and payloads that are larger than the check; nothing ticked = general', () => {
    expect(issues({ mode: 'SPECIFIC', query: { scan: true, names: ['a b'] } })).toEqual(['sqlInjection.query.names']);
    expect(issues({ mode: 'SPECIFIC', headers: { scan: true, names: ['X_Y!'] }, payload: { scan: true, names: ['$..x'] } })).toEqual(['sqlInjection.headers.names', 'sqlInjection.payload.names']);
    expect(issues({ mode: 'GENERAL' }, { threatProtection: { maxPayloadKb: 2048 } })).toEqual(['threatProtection.maxPayloadKb']);
    expect(issues({ mode: 'OFF' }, { threatProtection: { maxPayloadKb: 2048 } })).toEqual([]);
    expect(issues({ mode: 'SPECIFIC', query: { scan: true } }, { threatProtection: { maxPayloadKb: 2048 } })).toEqual([]);
    expect(requestSettings(cfg({ mode: 'SPECIFIC' })).mode).toBe('GENERAL');
    expect(settingsProblems({ query: { scan: true, names: ['filter.name', 'sort'] }, headers: { scan: true, names: ['X-A'] }, payload: { scan: true, names: ['a_b', '$.items[*].note'] } })).toEqual([]);
  });

  it('the environment file holds patterns, general settings and every API, and the script reads it back', () => {
    const f = environmentFile('eval', {
      patterns: builtInPatterns().map((p) => ({ key: p.id, body: { re: p.re, locations: [], enabled: true } })),
      general: DEFAULT_GENERAL,
      proxies: [{ key: 'b-v1', body: requestSettings(cfg({ mode: 'GENERAL' })) }, { key: 'a-v1', body: requestSettings(cfg({ mode: 'SPECIFIC', headers: { scan: true, names: ['X-Search'] } })) }],
    });
    expect(f.path).toBe('kvms/eval/sqli-protection.json');
    const entries = JSON.parse(f.content).entries as { name: string; value: string }[];
    expect(entries.map((e) => e.name)).toEqual(['PATTERNS', 'GENERAL', 'P.a-v1', 'P.b-v1']);
    const v = (n: string) => JSON.parse(entries.find((e) => e.name === n)!.value);
    const kvm = { patterns: v('PATTERNS'), general: v('GENERAL'), proxy: v('P.a-v1') };
    expect(runScan(kvm, { headers: [{ name: 'X-Search', value: '1 or 1=1' }] })).toMatchObject({ mode: 'SPECIFIC', detected: true });
    expect(runScan(kvm, q('1 or 1=1')).detected).toBe(false);
  });
});
