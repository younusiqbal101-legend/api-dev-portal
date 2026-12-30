/**
 * Target response handling: runs sf-target-response-v1's script against a simulated Apigee context (JSON, XML, SOAP answers),
 * and checks the captured rules, the generated proxy and KVM files, the pipeline scripts and the lists that stay in step.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig, normalizeConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { buildFlowPlan } from '../src/modules/generator/flowPlan';
import { frameworkKvms, frameworkSharedFlows } from '../src/modules/generator/frameworks';
import { resourceTargets, targetResponseRules } from '../src/modules/generator/targets';
import { configCheck, mapRepo, platformKvms } from '../src/modules/config/config.standard';
import { RESERVED_KVM_DEFAULTS } from '../src/modules/kvmconfig/kvmconfig.standard';
import { patternByName, patternsUsed } from '../src/modules/patterns/patterns.standard';
import { PLATFORM_ARTIFACTS } from '../src/modules/platform/platform.artifacts';
import { TARGET_LOG_SCHEMA } from '../src/modules/observability/observability.standard';
import {
  DEFAULT_RESPONSE, JSON_FIELD_RE, responseProblems, responseText, rulesValue, TARGET_RESPONSE_FLOW, TARGET_RESPONSE_KVM, TargetResponse, XML_FIELD_RE,
} from '../src/modules/targetresponse/targetresponse.standard';
import { partnerConfig } from './generator.test';

const REPO = path.join(__dirname, '../../../templates/apim-repo');
const BUNDLE = path.join(REPO, 'sharedflows', TARGET_RESPONSE_FLOW, 'sharedflowbundle');
const source = fs.readFileSync(path.join(BUNDLE, 'resources/jsc/tresp-check.js'), 'utf8');
const script = new vm.Script(source);

const rules = (o: Partial<TargetResponse>): TargetResponse => ({ ...DEFAULT_RESPONSE, ...o });
/** Runs the script like the shared flow does; r = null: no KVM entry. */
function check(r: Partial<TargetResponse> | null | string, status: number | null, body = '', endpoint = 'getAccount') {
  const v: Record<string, any> = {
    'tresp.kvm.rules': r === null ? null : typeof r === 'string' ? r : JSON.stringify({ default: rulesValue(rules(r)) }),
    'tresp.input.endpoint': endpoint, 'response.status.code': status, 'response.content': body,
  };
  const read: string[] = [];
  const context = {
    getVariable: (n: string) => (read.push(n), v[n] ?? null),
    setVariable: (n: string, x: any) => (v[n] = x),
    removeVariable: (n: string) => delete v[n],
  };
  script.runInNewContext({ context }, { timeout: 3000 });
  const t = (n: string) => v[`tresp.${n}`];
  return {
    outcome: t('outcome'), by: t('decidedBy'), raise: t('result.raise'), system: t('result.system'), code: t('result.code'), status: t('result.status'),
    reason: t('result.reason'), message: t('result.message'), warning: t('warning'), log: t('log'), read, vars: v,
  };
}

describe('tresp-check.js: JSON – the HTTP status decides', () => {
  const r = { successCodes: [200, 201, 202], error: { code: '$.error.code', message: '$.error.description', system: '$.error.system' }, errorSystem: 'CORE' };

  it.each([200, 201, 202])('%i is a success and the payload is not even read', (s) => {
    const x = check(r, s, '{"error":{"code":"E1"}}');
    expect(x).toMatchObject({ outcome: 'SUCCESS', raise: 'false', code: undefined });
    expect(x.read).not.toContain('response.content');
  });

  it('every other status is an error with the fields of the payload', () => {
    const body = JSON.stringify({ error: { code: 'E1001', description: 'Account not found', system: 'crm' } });
    expect(check(r, 404, body)).toMatchObject({ outcome: 'ERROR', by: 'HTTP_STATUS', raise: 'true', system: 'CRM', code: 'E1001', status: '404', reason: 'NOT_FOUND', message: 'Account not found', log: 'E1001' });
    expect(check(r, 204, '')).toMatchObject({ outcome: 'ERROR', code: 'HTTP_204' }); // not in this target's list
    expect(check(r, 302)).toMatchObject({ outcome: 'ERROR', status: '502' });
  });

  it('backend 5xx and refused gateway credentials (401, 407) are never passed on as they are', () => {
    for (const s of [500, 503, 504, 401, 407]) expect(check(r, s).status, String(s)).toBe('502');
    for (const s of [400, 403, 404, 409, 422, 429]) expect(check(r, s).status, String(s)).toBe(String(s));
    expect(check({ ...r, errorStatus: 503 }, 500).status).toBe('503');
  });

  it('without usable fields: code HTTP_<status>, the system of the rules, no description', () => {
    for (const body of ['', '<html>502</html>', '{"other":1}', '[]', 'null', '"text"', '{"error":{"code":{"a":1}}}'])
      expect(check(r, 503, body), body).toMatchObject({ system: 'CORE', code: 'HTTP_503', message: '' });
  });

  it('finds names at any depth (nearest first), numbers, arrays and never inherited properties', () => {
    const f = (error: object, body: unknown) => check({ error }, 400, JSON.stringify(body));
    expect(f({ code: 'errorCode' }, { a: { errorCode: 'deep' }, errorCode: 42 }).code).toBe('42');
    expect(f({ code: 'errorCode' }, { data: [{ errorCode: 'E7' }] }).code).toBe('E7');
    expect(f({ code: '$.errors[0].code' }, { errors: [{ code: 'A' }, { code: 'B' }] }).code).toBe('A');
    expect(f({ code: '$.errors[*].code' }, { errors: [{ code: 'A' }] }).code).toBe('A');
    expect(f({ code: 'constructor' }, { a: 1 }).code).toBe('HTTP_400');
  });

  it('never returns stack traces, database errors or paths; long descriptions are cut', () => {
    const m = (message: string) => check({ error: { message: 'message' } }, 400, JSON.stringify({ message })).message;
    for (const x of ['java.lang.NullPointerException: x', 'failed at com.acme.Core.run(Core.java:12)', 'ORA-00942: table or view does not exist', 'SQLSTATE[42S02]', 'delete from customers where id=1', 'cannot open /var/lib/x', 'C:\\app\\x'])
      expect(m(x), x).toBe('');
    for (const x of ['Please select a date from the list', 'The amount is too high', 'Der Betrag ist zu hoch – max. 5 €', 'No exception to this rule']) expect(m(x), x).toBe(x);
    expect(m('a\n\tb')).toBe('a b');
    expect(m('x'.repeat(900))).toHaveLength(503);
  });
});

describe('tresp-check.js: XML – the payload decides on a success status', () => {
  const r: Partial<TargetResponse> = { format: 'XML', errorObject: '/response/error', error: { code: '/response/error/@code', message: '/response/error/text' } };
  const s: Partial<TargetResponse> = { format: 'XML', statusField: 'returnCode', successValues: ['0', 'OK'], error: { code: 'returnCode', message: 'returnText' } };

  it('error object: filled = error, missing or empty = success', () => {
    expect(check(r, 200, '<response><error code="E5"><text>No &lt;funds&gt; &#38; more</text></error></response>'))
      .toMatchObject({ outcome: 'ERROR', by: 'ERROR_OBJECT', code: 'E5', message: 'No <funds> & more', status: '502', system: 'BACKEND' });
    for (const x of ['<response><data>1</data></response>', '<response><error/></response>', '<response><error> </error></response>', '<response><error xsi:nil="true" xmlns:xsi="x"/></response>', '<response><a><error>x</error></a></response>'])
      expect(check(r, 200, x).outcome, x).toBe('SUCCESS');
    expect(check(r, 200, '<response><error code="E5"/></response>').outcome).toBe('ERROR');
  });

  it('status field: its success values, any other value or a missing field is an error', () => {
    expect(check(s, 200, '<r><returnCode>0</returnCode></r>').outcome).toBe('SUCCESS');
    expect(check(s, 200, '<r><returnCode> ok </returnCode></r>').outcome).toBe('SUCCESS');
    expect(check(s, 200, '<r><returnCode>E12</returnCode><returnText>Refused</returnText></r>')).toMatchObject({ outcome: 'ERROR', by: 'STATUS_FIELD', code: 'E12', message: 'Refused' });
    expect(check({ ...s, error: {} }, 200, '<r><returnCode>FAILED</returnCode></r>').code).toBe('FAILED');
    expect(check(s, 200, '<r><x/></r>')).toMatchObject({ outcome: 'ERROR', by: 'STATUS_FIELD', code: 'UNEXPECTED_RESPONSE' });
    expect(check({ ...s, statusField: '/r/@state', successValues: ['done'] }, 200, '<r state="done"/>').outcome).toBe('SUCCESS');
  });

  it('another HTTP status is an error whatever the payload says; the error is read from it', () => {
    expect(check(s, 500, '<r><returnCode>0</returnCode></r>')).toMatchObject({ outcome: 'ERROR', by: 'HTTP_STATUS', status: '502' });
    expect(check(r, 404, '<response><error code="NF"><text>Not found</text></error></response>')).toMatchObject({ code: 'NF', status: '404', message: 'Not found' });
  });

  it('an answer without payload is decided by its status; a payload that is not XML is an error', () => {
    expect(check(s, 204, '').outcome).toBe('SUCCESS');
    expect(check(s, 200, '  ').outcome).toBe('SUCCESS');
    for (const x of ['{"returnCode":0}', 'plain', '<html><body>Login</body></html>', '<!DOCTYPE r [<!ENTITY a SYSTEM "file:///etc/passwd">]><r><returnCode>0</returnCode></r>'])
      expect(check(s, 200, x), x).toMatchObject({ outcome: 'ERROR', by: 'UNREADABLE', code: 'UNEXPECTED_RESPONSE' });
  });

  it('comments, CDATA, processing instructions, prefixes and ">" in attributes do not confuse it', () => {
    const x = '\uFEFF<?xml version="1.0"?><!-- <returnCode>E9</returnCode> --><a:r xmlns:a="u" n="x>y"><![CDATA[<returnCode>E8</returnCode>]]><a:returnCode><![CDATA[0]]></a:returnCode></a:r>';
    expect(check(s, 200, x).outcome).toBe('SUCCESS');
    expect(check(s, 200, '<r><returnCode>&unknown;</returnCode></r>').code).toBe('&unknown;'); // never expanded
    expect(check(s, 200, '<r><returnCode>&unknown;</returnCode></r>').log).toBe('NOT_LOGGABLE');
  });

  it('reads 2 MB within the time limit; malformed tags do not make it slow', () => {
    const big = `<r><returnCode>0</returnCode>${'<item id="1"><name>abc</name></item>'.repeat(55_000)}</r>`;
    const t = Date.now();
    expect(check({ ...s, errorObject: 'failure' }, 200, big).outcome).toBe('SUCCESS');
    const bad = [`<r a="${'>'.repeat(1_000_000)}`, `<returnCode ${'a'.repeat(90_000)}>`, `<returnCode ${'a '.repeat(45_000)}>`, `<r>${'<'.repeat(1_000_000)}`, '<r a="'.repeat(200_000)];
    for (const x of bad) expect(check(s, 200, x).outcome, x.slice(0, 20)).toBe('ERROR');
    for (const x of [`from ${'a'.repeat(1_000_000)}`, 'from '.repeat(200_000), ' '.repeat(1_000_000) + 'x'])
      check({ ...s, error: { message: 'm' } }, 500, `<r><m>${x}</m></r>`);
    expect(Date.now() - t).toBeLessThan(2500);
  });
});

describe('tresp-check.js: SOAP', () => {
  const env = (body: string, p = 'soap') => `<?xml version="1.0"?><${p}:Envelope xmlns:${p}="http://schemas.xmlsoap.org/soap/envelope/"><${p}:Header/><${p}:Body>${body}</${p}:Body></${p}:Envelope>`;
  const r: Partial<TargetResponse> = { format: 'SOAP', successCodes: [200] };

  it('a SOAP 1.1 / 1.2 Fault is an error with its code and text, with status 200 and 500', () => {
    const f11 = env('<soap:Fault><faultcode>soap:Server</faultcode><faultstring>Account closed</faultstring></soap:Fault>');
    expect(check(r, 200, f11)).toMatchObject({ outcome: 'ERROR', by: 'SOAP_FAULT', code: 'Server', message: 'Account closed', status: '502' });
    expect(check(r, 500, f11)).toMatchObject({ outcome: 'ERROR', by: 'HTTP_STATUS', code: 'Server', message: 'Account closed', status: '502' });
    const f12 = env('<e:Fault><e:Code><e:Value>e:Sender</e:Value></e:Code><e:Reason><e:Text xml:lang="en">Bad input</e:Text></e:Reason></e:Fault>', 'e');
    expect(check(r, 200, f12)).toMatchObject({ code: 'Sender', message: 'Bad input' });
  });

  it('the fields of the rules come before the standard ones', () => {
    const x = env('<soap:Fault><faultcode>soap:Server</faultcode><faultstring>General</faultstring><detail><ns:err xmlns:ns="u"><ns:code>CB-17</ns:code><ns:origin>core-bank</ns:origin></ns:err></detail></soap:Fault>');
    expect(check({ ...r, error: { code: '/Envelope/Body/Fault/detail/err/code', system: 'origin' } }, 500, x)).toMatchObject({ code: 'CB-17', system: 'CORE-BANK', message: 'General' });
  });

  it('status field and error object in the body; no Envelope = unexpected', () => {
    const s = { ...r, statusField: '/Envelope/Body/getResponse/status', successValues: ['S'] };
    expect(check(s, 200, env('<getResponse><status>S</status></getResponse>')).outcome).toBe('SUCCESS');
    expect(check(s, 200, env('<getResponse><status>F</status></getResponse>'))).toMatchObject({ by: 'STATUS_FIELD', code: 'F' });
    expect(check({ ...r, errorObject: 'errorInfo' }, 200, env('<x><errorInfo><c>1</c></errorInfo></x>'))).toMatchObject({ by: 'ERROR_OBJECT', code: 'BACKEND_ERROR' });
    expect(check(r, 200, '<getResponse/>')).toMatchObject({ by: 'UNREADABLE', code: 'UNEXPECTED_RESPONSE' });
    expect(check(r, 200, env('<getResponse/>')).outcome).toBe('SUCCESS');
  });
});

describe('with sf-error-handler-v1: what the consumer gets', () => {
  const handler = fs.readdirSync(path.join(REPO, 'sharedflows/sf-error-handler-v1/sharedflowbundle/resources/jsc')).sort().reverse() // prepare, then build
    .map((f) => new vm.Script(fs.readFileSync(path.join(REPO, 'sharedflows/sf-error-handler-v1/sharedflowbundle/resources/jsc', f), 'utf8')));
  const params = [...fs.readFileSync(path.join(BUNDLE, 'policies/FC-TrespRaise.xml'), 'utf8').matchAll(/<Parameter name="([^"]+)"(?: ref="([^"]+)"\/>|>([^<]*)<)/g)];
  const answer = (x: ReturnType<typeof check>, kvm: Record<string, string> = {}) => {
    const v: Record<string, any> = { messageid: 'm1', ...kvm };
    for (const [, name, ref, text] of params) v[name] = ref ? x.vars[ref] : text;
    const context = { getVariable: (n: string) => v[n] ?? null, setVariable: (n: string, y: any) => (v[n] = y), removeVariable: (n: string) => delete v[n] };
    for (const h of handler) h.runInNewContext({ context });
    return { status: v['errfw.response.status'], body: JSON.parse(v['errfw.response.body']) };
  };
  const entry = (code: string, status: number, message: string) => JSON.stringify({ errorSystem: 'BACKEND', errorCode: code, httpStatusCode: status, defaultLanguage: 'en', messages: { en: { reason: 'R', message } } });
  const x = check({ error: { code: '$.code', message: '$.text' } }, 404, '{"code":"E1001","text":"No such account"}');

  it('a code that is not in the catalogue: standard error object with the backend\'s details', () => {
    expect(answer(x, { 'errfw.kvm.systemDefault': entry('DEFAULT', 502, 'The backend service returned an error.') }))
      .toEqual({ status: '404', body: { code: 'E1001', message: 'No such account', reason: 'NOT_FOUND', APIMsgRefId: 'm1', timestamp: expect.any(String) } });
    expect(answer(check({}, 500, 'java.lang.Error'), { 'errfw.kvm.systemDefault': entry('DEFAULT', 502, 'The backend service returned an error.') }))
      .toEqual({ status: '502', body: { code: 'HTTP_500', message: 'The backend service returned an error.', reason: 'BACKEND_ERROR', APIMsgRefId: 'm1', timestamp: expect.any(String) } });
  });

  it('a catalogue entry decides status, reason and message', () => {
    expect(answer(x, { 'errfw.kvm.error': entry('E1001', 422, 'Unknown account.') })).toMatchObject({ status: '422', body: { code: 'E1001', message: 'Unknown account.', reason: 'R' } });
  });
});

describe('tresp-check.js: rules', () => {
  it('uses the endpoint\'s rules, else the default; other formats by status only', () => {
    const doc = JSON.stringify({ default: rulesValue(rules({})), endpoints: { search: rulesValue(rules({ successCodes: [206] })) } });
    expect(check(doc, 206, '', 'search').outcome).toBe('SUCCESS');
    expect(check(doc, 206, '', 'getAccount').outcome).toBe('ERROR');
    expect(check(doc, 200, '', 'toString').outcome).toBe('SUCCESS');
    const o = check({ format: 'OTHER' }, 500, 'binary');
    expect(o).toMatchObject({ outcome: 'ERROR', code: 'HTTP_500' });
    expect(o.read).not.toContain('response.content');
  });

  it('without a (valid) entry the built-in rules equal the portal\'s defaults and never let an error status through', () => {
    for (const x of [null, 'not json', '{}', '{"default":{"success":[]}}']) {
      for (const s of DEFAULT_RESPONSE.successCodes) expect(check(x, s).outcome).toBe('SUCCESS');
      expect(check(x, 500, '{"message":"x"}')).toMatchObject({ outcome: 'ERROR', system: DEFAULT_RESPONSE.errorSystem, status: String(DEFAULT_RESPONSE.errorStatus), message: '' });
      expect(check(x, 200).warning).toBe(x === null ? 'NO_RULES' : 'INVALID_RULES');
    }
  });

  it('never copies the payload to a variable', () => {
    const x = check({ format: 'SOAP' }, 500, '<Envelope><Body><card>4111111111111111</card></Body></Envelope>');
    expect(Object.entries(x.vars).filter(([k, val]) => k.startsWith('tresp.') && String(val).includes('4111'))).toEqual([]);
  });
});

// ---------------------------------------------------------------- portal
const spec = YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const meta = { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x' };
const soap = { format: 'SOAP', successCodes: ['200', 200, '202'], error: { code: '/Envelope/Body/Fault/detail/code' }, errorSystem: 'CORE' };
const raw = (): any => ({
  ...partnerConfig(),
  target: { ...partnerConfig().target, response: { format: 'JSON', successCodes: [200], error: { code: '$.error.code' } } },
  targetServers: [{ serverName: 'accounts-soap', host: 'soap.internal.example.com', response: soap }],
  resources: [
    { path: '/accounts', verb: 'GET', operationId: 'listAccounts' },
    { path: '/accounts', verb: 'POST', operationId: 'createAccount', target: { serverName: 'accounts-soap', path: '/ws' } },
    { path: '/accounts/{accountId}', verb: 'GET', operationId: 'getAccount', target: { serverName: 'accounts-soap', path: '/ws', response: { format: 'XML', statusField: 'rc', successValues: ['0'] } } },
  ],
});
const cfg = (r = raw()) => DevRequestConfig.parse(normalizeConfig(r));
const issues = (r: any) => {
  const p = DevRequestConfig.safeParse(normalizeConfig(r));
  return p.success ? [] : p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const all = (c = cfg()) => generateAll({ config: c, specJson: spec, env: 'dev', meta, placeholderFolders: ['dev', 'prod'] });
const ROOT = 'proxies/customer-accounts-v1/apiproxy';

describe('development request', () => {
  it('resource rules, else those of its server, else the default target\'s', () => {
    const t = Object.fromEntries(resourceTargets(cfg()).map((x) => [x.operationId, x.response]));
    expect(t.listAccounts).toMatchObject({ format: 'JSON', successCodes: [200], errorSystem: 'BACKEND' });
    expect(t.createAccount).toMatchObject({ format: 'SOAP', successCodes: [200, 202], errorSystem: 'CORE' });
    expect(t.getAccount).toMatchObject({ format: 'XML', statusField: 'rc', successCodes: DEFAULT_RESPONSE.successCodes });
  });

  it('older requests get the defaults', () => {
    expect(partnerConfig().target.response).toEqual(DEFAULT_RESPONSE);
    expect(targetResponseRules(partnerConfig())).toEqual({ default: { format: 'JSON', success: [200, 201, 202, 204], system: 'BACKEND', errorStatus: 502 } });
  });

  it('refuses incomplete or wrong rules', () => {
    const bad = (response: any) => issues({ ...raw(), target: { ...raw().target, response } }).join();
    expect(bad({ format: 'XML' })).toMatch(/target\.response\.errorObject: XML: enter the error object, or a status field/);
    expect(bad({ format: 'XML', statusField: 'rc' })).toMatch(/success/);
    expect(bad({ format: 'SOAP' })).toBe('');
    expect(bad({ format: 'JSON', error: { code: '/a/b' } })).toMatch(/target\.response\.error\.code: "\/a\/b" is not a JSON field/);
    expect(bad({ format: 'SOAP', error: { code: '$.a' } })).toMatch(/is not an XML field/);
    expect(bad({ successCodes: [500] })).toMatch(/200–399/);
    expect(bad({ successCodes: [] })).toMatch(/at least one/);
    expect(bad({ errorSystem: 'core bank' })).toMatch(/Error system/);
    const r = raw();
    r.resources[2].target.response.successValues = [];
    expect(issues(r).join()).toMatch(/resources\.2\.target\.response\.successValues/);
  });

  it('accepts exactly the fields the script understands', () => {
    for (const f of ['errorCode', '$.error.code', '$.errors[0].code', '$.errors[*].code']) expect(JSON_FIELD_RE.test(f), f).toBe(true);
    for (const f of ['errorCode', 'ns:errorCode', '@code', '/a/b', '/s:a/s:b/@c', 'err/@code']) expect(XML_FIELD_RE.test(f), f).toBe(true);
    for (const f of ['//a', '/a[1]', '/a/', 'a b', '$.a', '']) expect(XML_FIELD_RE.test(f), f).toBe(false);
    expect(check({ format: 'XML', errorObject: 'x', error: { code: 'err/@code' } }, 400, '<r><n:err code="7"/></r>').code).toBe('7');
    expect(check({ format: 'XML', errorObject: 'x', error: { code: '/s:r/s:err' } }, 400, '<r><n:err>8</n:err></r>').code).toBe('8');
    expect(responseProblems(rules({ format: 'OTHER', errorObject: '???' }))).toEqual([]);
  });

  it('describes the rules in one line', () => {
    expect(responseText(cfg().targetServers[0].response!)).toBe('SOAP, success = HTTP 200, 202; error = SOAP Fault; error code /Envelope/Body/Fault/detail/code; error system CORE');
  });
});

describe('generated proxy', () => {
  it('EVERY TargetEndpoint checks the answer first, and lets every status reach the check', () => {
    const files = all();
    const targets = files.filter((f) => f.path.startsWith(`${ROOT}/targets/`));
    expect(targets).toHaveLength(4);
    for (const t of targets) {
      const name = path.basename(t.path, '.xml');
      expect(t.content).toMatch(new RegExp(`<PreFlow name="PreFlow">[\\s\\S]*?<Response>\\s*<Step><Name>FC-TargetResponse-${name}</Name></Step>\\s*</Response>\\s*</PreFlow>`));
      expect(t.content).toContain('<Property name="success.codes">1xx,2xx,3xx,4xx,5xx</Property>');
      expect(t.content).toContain('<Step><Name>AM-Error-Default</Name><Condition>errfw.result.source = null</Condition></Step>');
      const p = files.find((f) => f.path === `${ROOT}/policies/FC-TargetResponse-${name}.xml`)!.content;
      expect(p).toContain('continueOnError="false"');
      expect(p).toContain('<SharedFlowBundle>sf-target-response-v1</SharedFlowBundle>');
      expect(p).toContain('<Parameter name="tresp.input.key">customer-accounts-v1</Parameter>');
      expect(p).toContain(`<Parameter name="tresp.input.endpoint">${name}</Parameter>`);
    }
    expect(files.some((f) => f.path.endsWith('AM-Error-Backend.xml'))).toBe(false);
    expect(buildFlowPlan(cfg()).targetPreFlowResponse).toHaveLength(1);
  });

  it('writes the same KVM entry for every environment, with only the endpoints that differ', () => {
    const files = all();
    const [dev, prod] = ['dev', 'prod'].map((e) => files.find((f) => f.path === `kvms/${e}/framework/customer-accounts-v1/target-responses.json`)!);
    expect(prod.content).toBe(dev.content);
    expect(prod.ifMissing).toBeUndefined();
    const kvm = JSON.parse(dev.content);
    expect(kvm).toMatchObject({ name: TARGET_RESPONSE_KVM, encrypted: true });
    expect(kvm.entries).toHaveLength(1);
    expect(kvm.entries[0].name).toBe('customer-accounts-v1');
    const value = JSON.parse(kvm.entries[0].value);
    expect(value.default).toEqual({ format: 'JSON', success: [200], error: { code: '$.error.code' }, system: 'BACKEND', errorStatus: 502 });
    expect(Object.keys(value.endpoints).sort()).toEqual(['createAccount', 'getAccount']);
    expect(check(kvm.entries[0].value, 200, '<r><rc>9</rc></r>', 'getAccount')).toMatchObject({ outcome: 'ERROR', code: '9' });
    expect(frameworkKvms(cfg(), 'dev')).toContainEqual({ kvm: TARGET_RESPONSE_KVM, path: dev.path, release: true });
    expect(files.filter((f) => f.path.startsWith('targetservers/')).map((f) => f.content).join()).not.toContain('successCodes');
  });

  it('the completeness check asks for the entry in every environment; it is not part of the editable API configuration', () => {
    const files = all();
    const refs = configCheck().bundleReferences(files.filter((f) => f.path.startsWith(`${ROOT}/`)));
    expect(refs.frameworkKvms).toEqual([{ name: TARGET_RESPONSE_KVM, keys: ['customer-accounts-v1'], dynamicKeys: false }]);
    expect(refs.kvms.map((k) => k.name)).not.toContain(TARGET_RESPONSE_KVM);
    const repo = Object.fromEntries(files.map((f) => [f.path, f.content]));
    const status = (map: Record<string, string>) => configCheck().checkCompleteness(refs, mapRepo(map), 'prod').find((i) => i.name === TARGET_RESPONSE_KVM)!.status;
    expect(status(repo)).toBe('OK');
    delete repo['kvms/prod/framework/customer-accounts-v1/target-responses.json'];
    expect(status(repo)).toBe('MISSING_FILE');
    repo['kvms/prod/framework/other-v1/target-responses.json'] = '{"entries":[{"name":"other-v1","value":"{}"}]}';
    expect(status(repo)).toBe('MISSING_KEYS');
  });
});

describe('platform', () => {
  it('is deployed after the flows it calls, reserved, in the catalogue and required by every proxy', () => {
    const names = PLATFORM_ARTIFACTS.map((a) => a.name);
    for (const f of ['sf-error-handler-v1', 'sf-target-logging-v1']) expect(names.indexOf(TARGET_RESPONSE_FLOW)).toBeGreaterThan(names.indexOf(f));
    expect(RESERVED_KVM_DEFAULTS).toContain(TARGET_RESPONSE_KVM);
    expect(platformKvms()).not.toContain(TARGET_RESPONSE_KVM); // the completeness check looks at it
    expect(fs.readFileSync(path.join(REPO, 'sharedflows/sf-config-lookup-v1/sharedflowbundle/resources/jsc/config-input.js'), 'utf8')).toContain(`"${TARGET_RESPONSE_KVM}"`);
    expect(patternByName(TARGET_RESPONSE_FLOW)?.kvm).toBe(TARGET_RESPONSE_KVM);
    expect(patternsUsed(cfg())).toContain(TARGET_RESPONSE_FLOW);
    expect(frameworkSharedFlows(cfg())).toEqual(expect.arrayContaining(['sf-error-handler-v1', TARGET_RESPONSE_FLOW]));
    expect(TARGET_LOG_SCHEMA.at(-1)?.name).toBe('errorCode');
  });

  it('the bundle: policies and steps match, errors are raised, logging never breaks a call, ES5 with double quotes', () => {
    const flow = fs.readFileSync(path.join(BUNDLE, 'sharedflows/default.xml'), 'utf8');
    const steps = [...flow.matchAll(/<Step><Name>([^<]+)/g)].map((m) => m[1]);
    expect(steps).toEqual(['KVM-TrespGetRules', 'JS-TrespCheck', 'FC-TrespLog', 'FC-TrespRaise']);
    expect(fs.readdirSync(path.join(BUNDLE, 'policies')).sort()).toEqual(steps.map((s) => `${s}.xml`).sort());
    const p = (n: string) => fs.readFileSync(path.join(BUNDLE, 'policies', `${n}.xml`), 'utf8');
    expect(p('KVM-TrespGetRules')).toContain(`mapIdentifier="${TARGET_RESPONSE_KVM}"`);
    expect(p('FC-TrespRaise')).toContain('<Parameter name="errfw.input.raise">true</Parameter>');
    expect(p('FC-TrespLog')).toContain('continueOnError="true"');
    for (const x of ['JS-TrespCheck', 'FC-TrespRaise']) expect(p(x)).toContain('continueOnError="false"');
    expect(source).not.toMatch(/\b(let|const)\s|=>|`/);
  });

  it('the migration seeds the default error system', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../src/db/migrations/026_target_response.sql'), 'utf8');
    expect(sql).toContain(`('${DEFAULT_RESPONSE.errorSystem}',`);
    expect(sql).toContain("('UNEXPECTED_RESPONSE',");
  });

  it('apigee-deploy.sh applies the files of all APIs; the shared file wins; unfinished ones are skipped', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kvm-'));
    try {
      const put = (p: string, c: string, mode?: number) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), c, { mode }); };
      const kvm = (...e: [string, string][]) => JSON.stringify({ name: 'm', encrypted: true, entries: e.map(([name, value]) => ({ name, value })) });
      put('bin/gcloud', '#!/bin/sh\necho token\n', 0o755);
      // records every PUT of an entry (key=value) and answers 200
      put('bin/curl', '#!/bin/bash\nfor a in "$@"; do case "$a" in *\'"value"\'*) jq -r \'"\\(.name)=\\(.value)"\' <<<"$a" >> puts;; esac; done\nprintf 200\n', 0o755);
      put('kvms/prod/framework/a-v1/m.json', kvm(['a-v1', 'A'], ['x', 'old']));
      put('kvms/prod/framework/b-v1/m.json', kvm(['b-v1', 'B']));
      put('kvms/prod/framework/c-v1/m.json', kvm(['c-v1', 'CHANGE-ME']));
      const run = () => {
        fs.rmSync(path.join(dir, 'puts'), { force: true });
        execFileSync('bash', [path.join(REPO, 'ci/scripts/apigee-deploy.sh')], {
          cwd: dir, stdio: 'pipe',
          env: { PATH: `${dir}/bin:${process.env.PATH}`, WORKSPACE: dir, KIND: 'kvm', ARTIFACT_NAME: 'm', DEPLOY_ORG: 'o', DEPLOY_ENV: 'e', CONFIG_FOLDER: 'prod', GOOGLE_APPLICATION_CREDENTIALS: 'x' },
        });
        return fs.readFileSync(path.join(dir, 'puts'), 'utf8').trim().split('\n').sort();
      };
      expect(run()).toEqual(['a-v1=A', 'b-v1=B', 'x=old']);
      put('kvms/prod/m.json', kvm(['x', 'new']));
      expect(run()).toEqual(['a-v1=A', 'b-v1=B', 'x=new']);
      fs.rmSync(path.join(dir, 'kvms/prod/framework'), { recursive: true });
      expect(run()).toEqual(['x=new']);
      fs.rmSync(path.join(dir, 'kvms/prod/m.json'));
      expect(run).toThrow();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
