/**
 * F5 target and service callout logging: runs obs-payload.js + obs-target-log.js / obs-callout-log.js against a simulated
 * Apigee message context, and checks the bundles, the quality gate calloutLogging, the settings, the generator wiring and
 * F3 maskFields against the portal's standard.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { generateAll } from '../src/modules/generator';
import { buildFlowPlan, TARGET_FAULT_CONDITION, TARGET_FAULT_STEP } from '../src/modules/generator/flowPlan';
import { BASELINE_MASK, emptyMask, maskFieldsOf, MASK_FIELDS_MAX } from '../src/modules/data/data.standard';
import { DEFAULT_SETTINGS, environmentFile, logMetricsFile } from '../src/modules/observability/observability.files';
import { OBS_STAFF, PAYLOAD_DECIDERS } from '../src/modules/observability/observability.routes';
import {
  CALLOUT_LOG_FLOW, CALLOUT_LOG_SCHEMA, calloutLogSnippet, CLIENT_IP_HEADERS, FLOW_HOOKS, LOG_LABELS, OBS_SHARED_FLOWS, PAYLOAD_MAX_BYTES, PROXY_FAULT_PATH_FLOWS, TARGET_LOG_FLOW,
  TARGET_LOG_SCHEMA,
} from '../src/modules/observability/observability.standard';
import { PLATFORM_ARTIFACTS } from '../src/modules/platform/platform.artifacts';
import { normalizePolicy, qualityGates } from '../src/modules/releases/release.standard';
import { partnerConfig } from './generator.test';

const REPO = path.join(__dirname, '../../../templates/apim-repo');
const SF = path.join(REPO, 'sharedflows');
const read = (...p: string[]) => fs.readFileSync(path.join(SF, ...p), 'utf8');
const payloadJs = read('sf-target-logging-v1/sharedflowbundle/resources/jsc/obs-payload.js');
const targetJs = read('sf-target-logging-v1/sharedflowbundle/resources/jsc/obs-target-log.js');
const calloutJs = read('sf-callout-log-v1/sharedflowbundle/resources/jsc/obs-callout-log.js');

/** Apigee message context; <IncludeURL> runs obs-payload.js in the same scope before the builder. */
function run(builder: string, initial: Record<string, unknown>) {
  const v: Record<string, any> = { messageid: 'rrt-9', 'system.timestamp': '1750000000500', 'apiproxy.name': 'orders-v1', 'apiproxy.revision': '4', 'environment.name': 'eval', ...initial };
  const context = {
    getVariable: (n: string) => (n in v ? v[n] : null),
    setVariable: (n: string, x: any) => (v[n] = x),
    removeVariable: (n: string) => delete v[n],
  };
  vm.runInNewContext(`${payloadJs}\n${builder}`, { context, Math, Date, JSON, Object, decodeURIComponent, parseInt, isNaN, String });
  return v;
}
const ON = JSON.stringify({ enabled: true, maxBytes: 8192 });
const api = (cls: string, maskFields?: string[]) => JSON.stringify({ schema: 'apim-data v1', class: cls, retentionDays: 90, masked: 3, version: '1.0.0', ...(maskFields ? { maskFields } : {}) });

/** A backend call as the Post-target hook sees it. */
const targetCall = (extra: Record<string, unknown> = {}) => ({
  'obs.correlationId': 'corr-1',
  'obs.trace.traceId': '4bf92f3577b34da6a3ce929d0e0e4736',
  'obs.input.operation': 'createOrder',
  'target.name': 'createOrder',
  'loadbalancing.targetserver': 'orders-backend',
  'target.scheme': 'https',
  'target.host': 'orders.internal.example.com',
  'target.port': '443',
  'target.basepath': '/v1/orders',
  'request.path': '/v1/orders/jane@example.com',
  'request.verb': 'POST',
  'request.headers.names': '[Content-Type, Authorization, X-Correlation-ID, X-Session-Id, X-Customer-Email]',
  'request.header.Content-Type': 'application/json',
  'request.header.Authorization': 'Bearer eyJsecret',
  'request.header.X-Correlation-ID': 'corr-1',
  'request.header.X-Session-Id': 'sess-123',
  'request.header.X-Customer-Email': 'jane@example.com',
  'request.content': JSON.stringify({ customer: { email: 'jane@example.com', name: 'Jane' }, password: 'p4ss', items: [{ sku: 'A1', card: '4111111111111111' }] }),
  'response.status.code': '201',
  'response.headers.names': ['Content-Type', 'Set-Cookie'],
  'response.header.Content-Type': 'application/json; charset=utf-8',
  'response.header.Set-Cookie': 'sid=abc',
  'response.content': JSON.stringify({ id: 'o-1', access_token: 'tok', customer: { email: 'jane@example.com' } }),
  'target.sent.start.timestamp': '1750000000100',
  'target.received.end.timestamp': '1750000000340',
  ...extra,
});
const target = (extra: Record<string, unknown> = {}) => JSON.parse(run(targetJs, targetCall(extra))['obs.target.message']);

describe('obs-payload.js', () => {
  it('is the same file in sf-target-logging-v1 and sf-callout-log-v1', () => {
    expect(read('sf-callout-log-v1/sharedflowbundle/resources/jsc/obs-payload.js')).toBe(payloadJs);
  });

  it('masks the whole F3 credentials baseline, and the same payload bounds as the portal', () => {
    const baseline = /var BASELINE = \[([^\]]+)\]/.exec(payloadJs)![1].match(/"([^"]+)"/g)!.map((s) => s.slice(1, -1));
    for (const n of maskFieldsOf(BASELINE_MASK)) expect(baseline, n).toContain(n);
    expect(payloadJs).toContain(`Math.max(${PAYLOAD_MAX_BYTES.min}, Math.min(${PAYLOAD_MAX_BYTES.max}, m))`);
    expect(payloadJs).toContain(`DEFAULT_MAX_BYTES = ${PAYLOAD_MAX_BYTES.default}`);
  });
});

describe('sf-target-logging-v1 (apim-target v1)', () => {
  it('writes exactly the fields of TARGET_LOG_SCHEMA, in order, with the correlation of the call', () => {
    const e = target({ 'private.obs.payloadCfg': ON, 'data.kvm.api': api('INTERNAL', []) });
    expect(Object.keys(e)).toEqual(TARGET_LOG_SCHEMA.map((f) => f.name));
    expect(e).toMatchObject({
      logType: 'apim.target', correlationId: 'corr-1', traceId: '4bf92f3577b34da6a3ce929d0e0e4736', messageId: 'rrt-9', apiName: 'orders-v1', env: 'eval', operation: 'createOrder',
      targetEndpoint: 'createOrder', targetServer: 'orders-backend', verb: 'POST', status: 201, latencyMs: 240, faultName: null, dataClass: 'INTERNAL', payloadLogged: true,
    });
  });

  it('redacts credentials and the API\'s masked headers, always', () => {
    const e = target({ 'private.obs.payloadCfg': ON, 'data.kvm.api': api('CONFIDENTIAL', ['x-customer-email']) });
    expect(e.requestHeaders).toEqual({ 'Content-Type': 'application/json', Authorization: '***', 'X-Correlation-ID': 'corr-1', 'X-Session-Id': '***', 'X-Customer-Email': '***' });
    expect(e.responseHeaders).toEqual({ 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': '***' });
    expect(JSON.stringify(e)).not.toMatch(/eyJsecret|sess-123|sid=abc/);
  });

  it('never logs a raw client IP: client IP headers are "***" even with payload logging on', () => {
    const ipHeaders = { 'request.headers.names': '[Content-Type, X-Forwarded-For, Forwarded, X-Real-IP, True-Client-IP]', 'request.header.X-Forwarded-For.values.string': '115.98.242.49, 8.233.80.254,10.160.0.8', 'request.header.Forwarded': 'for=203.0.113.7', 'request.header.X-Real-IP': '203.0.113.8', 'request.header.True-Client-IP': '203.0.113.9' };
    for (const cfg of [ON, undefined]) {
      const e = target({ 'private.obs.payloadCfg': cfg, 'data.kvm.api': api('INTERNAL', []), ...ipHeaders });
      expect(e.requestHeaders).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '***', Forwarded: '***', 'X-Real-IP': '***', 'True-Client-IP': '***' });
      expect(JSON.stringify(e)).not.toMatch(/115\.98|203\.0\.113/);
    }
  });

  it('masks every header of CLIENT_IP_HEADERS (portal standard = obs-payload.js)', () => {
    const re = new RegExp(/var CLIENT_IP = \/(.+)\/i;/.exec(payloadJs)![1], 'i');
    for (const h of CLIENT_IP_HEADERS) expect(re.test(h), h).toBe(true);
    expect(re.test('x-forwarded-proto')).toBe(false);
  });

  it('without payload logging only technical header values are logged (names always)', () => {
    const e = target({ 'data.kvm.api': api('INTERNAL', []) });
    expect(e.requestHeaders).toEqual({ 'Content-Type': 'application/json', Authorization: '***', 'X-Correlation-ID': 'corr-1', 'X-Session-Id': '***', 'X-Customer-Email': '[not logged]' });
  });

  it('logs no payload and no backend path when payload logging is off (missing KVM entry = off)', () => {
    for (const cfg of [undefined, JSON.stringify({ enabled: false, maxBytes: 8192 }), 'not json']) {
      const e = target({ 'private.obs.payloadCfg': cfg, 'data.kvm.api': api('INTERNAL', []) });
      expect(e).toMatchObject({ payloadLogged: false, requestBody: null, responseBody: null, requestBodyBytes: null, targetUrl: 'https://orders.internal.example.com/v1/orders' });
      expect(e.payloadNote).toMatch(/off/);
      expect(JSON.stringify(e)).not.toContain('jane@example.com');
    }
  });

  it('masks credentials, the baseline and the API\'s mask set at any depth when payload logging is on', () => {
    const e = target({ 'private.obs.payloadCfg': ON, 'data.kvm.api': api('CONFIDENTIAL', ['email', 'card']) });
    expect(JSON.parse(e.requestBody)).toEqual({ customer: { email: '***', name: 'Jane' }, password: '***', items: [{ sku: 'A1', card: '***' }] });
    expect(JSON.parse(e.responseBody)).toEqual({ id: 'o-1', access_token: '***', customer: { email: '***' } });
    expect(e.targetUrl).toBe('https://orders.internal.example.com/v1/orders/jane@example.com');
    expect(e.requestBodyBytes).toBeGreaterThan(0);
  });

  it('an unregistered API gets the credentials baseline only; a CONFIDENTIAL API without maskFields gets no payloads', () => {
    const unreg = target({ 'private.obs.payloadCfg': ON });
    expect(unreg.dataClass).toBeNull();
    expect(JSON.parse(unreg.requestBody).password).toBe('***');
    const old = target({ 'private.obs.payloadCfg': ON, 'data.kvm.api': api('CONFIDENTIAL') });
    expect(old).toMatchObject({ payloadLogged: false, requestBody: null });
    expect(old.payloadNote).toMatch(/data governance deployment/);
  });

  it('never logs payloads of a RESTRICTED API – headers only', () => {
    const e = target({ 'private.obs.payloadCfg': ON, 'data.kvm.api': api('RESTRICTED', []) });
    expect(e).toMatchObject({ payloadLogged: false, requestBody: null, responseBody: null, dataClass: 'RESTRICTED' });
    expect(e.payloadNote).toMatch(/RESTRICTED/);
    expect(e.requestHeaders.Authorization).toBe('***');
    expect(e.targetUrl).toBe('https://orders.internal.example.com/v1/orders');
  });

  it('caps the masked body (a cut never exposes a masked value)', () => {
    const big = JSON.stringify({ password: 'p', notes: 'x'.repeat(5000) });
    const e = target({ 'private.obs.payloadCfg': JSON.stringify({ enabled: true, maxBytes: 300 }), 'request.content': big, 'data.kvm.api': api('INTERNAL', []) });
    expect(e.requestBody).toHaveLength(300);
    expect(e.requestBodyTruncated).toBe(true);
    expect(e.requestBodyBytes).toBe(big.length);
    expect(e.requestBody.startsWith('{"password":"***"')).toBe(true);
  });

  it('form, XML and other content types', () => {
    const form = target({ 'private.obs.payloadCfg': ON, 'request.header.Content-Type': 'application/x-www-form-urlencoded', 'request.content': 'grant_type=client_credentials&client_secret=s3cr3t&scope=a+b' });
    expect(form.requestBody).toBe('grant_type=client_credentials&client_secret=***&scope=a+b');
    const xml = target({ 'private.obs.payloadCfg': ON, 'data.kvm.api': api('INTERNAL', ['iban']), 'request.header.Content-Type': 'text/xml', 'request.content': '<a:Pay xmlns:a="urn:x" token="t1"><a:Iban>DE89</a:Iban><a:Amount>5</a:Amount></a:Pay>' });
    expect(xml.requestBody).toBe('<a:Pay xmlns:a="urn:x" token="***"><a:Iban>***</a:Iban><a:Amount>5</a:Amount></a:Pay>');
    const html = target({ 'private.obs.payloadCfg': ON, 'response.header.Content-Type': 'text/html', 'response.content': '<p>jane@example.com</p>' });
    expect(html.responseBody).toBe('[not logged: content type text/html]');
    const bad = target({ 'private.obs.payloadCfg': ON, 'request.content': '{not json jane@example.com' });
    expect(bad.requestBody).toBe('[not logged: invalid JSON]');
  });

  it('a backend that did not answer: status null, no response headers, the fault name', () => {
    const e = target({ 'target.received.end.timestamp': undefined, 'response.status.code': '504', 'fault.name': 'GatewayTimeout' });
    expect(e).toMatchObject({ status: null, latencyMs: null, responseHeaders: null, faultName: 'GatewayTimeout' });
  });

  it('proxy fault path fallback: endpoint, latency and fault only – no messages', () => {
    const e = target({ 'obs.target.input.scope': 'proxyFault', 'private.obs.payloadCfg': ON, 'fault.name': 'ErrorResponseCode' });
    expect(e).toMatchObject({ status: null, verb: null, requestHeaders: null, responseHeaders: null, requestBody: null, payloadLogged: false, latencyMs: 240 });
    expect(e.payloadNote).toMatch(/proxy fault path/);
  });

  it('never logs a query string or user info in the URL', () => {
    const e = target({ 'private.obs.payloadCfg': ON, 'request.path': '/v1/orders?ssn=123#x' });
    expect(e.targetUrl).toBe('https://orders.internal.example.com/v1/orders');
    expect(target({ 'target.port': '8443' }).targetUrl).toBe('https://orders.internal.example.com:8443/v1/orders');
  });
});

describe('sf-callout-log-v1 (apim-callout v1)', () => {
  const call = (extra: Record<string, unknown> = {}) =>
    JSON.parse(
      run(calloutJs, {
        'obs.correlationId': 'corr-2',
        'callout.input.name': 'SC-GetCustomer',
        'callout.input.request': 'customerRequest',
        'callout.input.response': 'customerResponse',
        'servicecallout.SC-GetCustomer.target.url': 'https://user:pw@crm.example.com/customers/42?apikey=abc',
        'customerRequest.verb': 'GET',
        'customerRequest.headers.names': '[Accept, x-api-key]',
        'customerRequest.header.Accept': 'application/json',
        'customerRequest.header.x-api-key': 'k-123',
        'customerResponse.status.code': '200',
        'customerResponse.headers.names': '[Content-Type]',
        'customerResponse.header.Content-Type': 'application/json',
        'customerResponse.content': JSON.stringify({ id: 42, email: 'jane@example.com', refresh_token: 'r' }),
        ...extra,
      })['obs.callout.message'],
    );

  it('writes exactly the fields of CALLOUT_LOG_SCHEMA, in order', () => {
    const e = call({ 'private.obs.payloadCfg': ON, 'data.kvm.api': api('INTERNAL', ['email']) });
    expect(Object.keys(e)).toEqual(CALLOUT_LOG_SCHEMA.map((f) => f.name));
    expect(e).toMatchObject({ logType: 'apim.callout', correlationId: 'corr-2', calloutName: 'SC-GetCustomer', verb: 'GET', status: 200, failed: false, endpoint: 'https://crm.example.com/customers/42' });
    expect(e.requestHeaders).toEqual({ Accept: 'application/json', 'x-api-key': '***' });
    expect(JSON.parse(e.responseBody)).toEqual({ id: 42, email: '***', refresh_token: '***' });
    expect(JSON.stringify(e)).not.toMatch(/k-123|pw@|apikey=abc/);
  });

  it('refuses private.* message variables and marks a callout without response as failed', () => {
    const e = call({ 'callout.input.request': 'private.secretRequest', 'callout.input.response': 'private.x', 'private.obs.payloadCfg': ON });
    expect(e).toMatchObject({ verb: null, requestHeaders: null, status: null, failed: true, responseBody: null });
  });

  it('defaults the response variable to calloutResponse', () => {
    const e = call({ 'callout.input.response': undefined, 'calloutResponse.status.code': '404' });
    expect(e.status).toBe(404);
  });

  it('the snippet the portal shows passes the gate', () => {
    expect(calloutLogSnippet('SC-X')).toContain('<Parameter name="callout.input.name">SC-X</Parameter>');
  });
});

describe('F5 target / callout bundles', () => {
  const bundles = ['sf-target-logging-v1', 'sf-callout-log-v1', 'sf-hook-pretarget-v1', 'sf-hook-posttarget-v1'];
  const steps = (xml: string) => [...xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);

  it.each(bundles)('%s: every step has a policy, every policy is used and continueOnError, every resource exists', (b) => {
    const dir = path.join(SF, b, 'sharedflowbundle');
    const policies = fs.readdirSync(path.join(dir, 'policies')).map((f) => f.replace(/\.xml$/, ''));
    const used = steps(fs.readFileSync(path.join(dir, 'sharedflows/default.xml'), 'utf8'));
    expect([...new Set(used)].sort()).toEqual(policies.sort());
    for (const p of policies) {
      const xml = fs.readFileSync(path.join(dir, 'policies', `${p}.xml`), 'utf8');
      expect(xml, p).toContain('continueOnError="true"');
      for (const m of xml.matchAll(/jsc:\/\/([^<]+)</g)) expect(fs.existsSync(path.join(dir, 'resources/jsc', m[1])), m[1]).toBe(true);
    }
    expect(fs.existsSync(path.join(dir, `${b}.xml`))).toBe(true);
  });

  it('the log messages are only the built JSON, with the schema labels of the standard', () => {
    const t = read('sf-target-logging-v1/sharedflowbundle/policies/ML-TargetLog.xml');
    const c = read('sf-callout-log-v1/sharedflowbundle/policies/ML-CalloutLog.xml');
    expect(t).toContain('<Message contentType="application/json">{obs.target.message}</Message>');
    expect(c).toContain('<Message contentType="application/json">{obs.callout.message}</Message>');
    expect(t).toContain(`<Value>${LOG_LABELS.target}</Value>`);
    expect(c).toContain(`<Value>${LOG_LABELS.callout}</Value>`);
    expect(read('sf-logging-v1/sharedflowbundle/policies/ML-CloudLogging.xml')).toContain(`<Value>${LOG_LABELS.transaction}</Value>`);
  });

  it('one backend call gives one target entry (Post-target hook, target fault rules, proxy fault fallback)', () => {
    const flow = read('sf-target-logging-v1/sharedflowbundle/sharedflows/default.xml').replace(/<!--[\s\S]*?-->/g, '');
    for (const s of ['KVM-ObsGetPayloadCfg', 'AM-DataKey', 'KVM-DataGetClass', 'JS-ObsTargetLog', 'ML-TargetLog'])
      expect(flow).toMatch(new RegExp(`<Name>${s}</Name>\\s*<Condition>\\(?obs.target.logged != "true"`));
    const post = read('sf-hook-postproxy-v1/sharedflowbundle/sharedflows/default.xml');
    expect(post).toContain('<Condition>(obs.target.attempted = "true") and (obs.target.logged != "true")</Condition>');
    expect(read('sf-hook-postproxy-v1/sharedflowbundle/policies/FC-TargetLogFallback.xml')).toMatch(/sf-target-logging-v1[\s\S]*obs.target.input.scope">proxyFault/);
    expect(read('sf-hook-pretarget-v1/sharedflowbundle/policies/AM-ObsTargetStart.xml')).toContain('obs.target.attempted');
  });

  it('the platform token call (sf-target-auth-v1) is logged right after its ServiceCallout, and deployed after sf-callout-log-v1', () => {
    const flow = steps(read('sf-target-auth-v1/sharedflowbundle/sharedflows/default.xml'));
    expect(flow[flow.indexOf('SC-TaToken') + 1]).toBe('FC-TaCalloutLog');
    const names = PLATFORM_ARTIFACTS.map((a) => a.name);
    expect(names.indexOf(CALLOUT_LOG_FLOW)).toBeLessThan(names.indexOf('sf-target-auth-v1'));
  });

  it('deploy order: logging flows before the hook wrappers that call them', () => {
    const names = PLATFORM_ARTIFACTS.map((a) => a.name);
    expect(names.indexOf(TARGET_LOG_FLOW)).toBeLessThan(names.indexOf('sf-hook-posttarget-v1'));
    expect(names.indexOf(TARGET_LOG_FLOW)).toBeLessThan(names.indexOf('sf-hook-postproxy-v1'));
    for (const sf of OBS_SHARED_FLOWS) expect(names, sf).toContain(sf);
    expect(PROXY_FAULT_PATH_FLOWS).toContain(TARGET_LOG_FLOW);
  });
});

describe('quality gate calloutLogging', () => {
  const qg = qualityGates() as any;
  const policy = (name: string, body: string) => ({ path: `apiproxy/policies/${name}.xml`, content: body });
  const sc = policy('SC-GetCustomer', '<ServiceCallout continueOnError="false" enabled="true" name="SC-GetCustomer"><Response>r</Response></ServiceCallout>');
  const logger = (name: string, target: string) => policy(name, calloutLogSnippet(target).replace(/name="FC-CalloutLog-[^"]+"/, `name="${name}"`));
  const flowWith = (steps: string[]) => ({
    path: 'apiproxy/proxies/default.xml',
    content: `<ProxyEndpoint name="default"><PreFlow><Request>${steps.map((s) => `<Step><Name>${s}</Name></Step>`).join('')}</Request><Response/></PreFlow></ProxyEndpoint>`,
  });

  it('passes when every ServiceCallout is logged after it in the same flow', () => {
    const r = qg.calloutGate({ files: [sc, logger('FC-Log', 'SC-GetCustomer'), flowWith(['SC-GetCustomer', 'JS-Use', 'FC-Log'])], setting: 'block' });
    expect(r.status).toBe('PASS');
  });

  it('blocks a missing, misplaced or wrongly named log step; warn only reports; off skips', () => {
    for (const files of [
      [sc, flowWith(['SC-GetCustomer'])],
      [sc, logger('FC-Log', 'SC-GetCustomer'), flowWith(['FC-Log', 'SC-GetCustomer'])],
      [sc, logger('FC-Log', 'SC-Other'), flowWith(['SC-GetCustomer', 'FC-Log'])],
    ]) {
      const r = qg.calloutGate({ files, setting: 'block' });
      expect(r.status).toBe('FAIL');
      expect(r.findings[0]).toContain('SC-GetCustomer');
    }
    expect(qg.calloutGate({ files: [sc, flowWith(['SC-GetCustomer'])], setting: 'warn' }).status).toBe('WARN');
    expect(qg.calloutGate({ files: [sc, flowWith(['SC-GetCustomer'])], setting: 'off' }).status).toBe('SKIP');
    // a ServiceCallout policy that no flow uses does not run
    expect(qg.calloutGate({ files: [sc, flowWith(['JS-Other'])], setting: 'block' }).status).toBe('PASS');
  });

  it('settings: off / warn / block, default block in the script, the repo file and the release policy', () => {
    expect(qg.DEFAULT_SETTINGS.calloutLogging).toBe('block');
    expect(qg.ALLOWED.calloutLogging).toEqual(['off', 'warn', 'block']);
    expect(JSON.parse(fs.readFileSync(path.join(REPO, 'ci/quality-gates.json'), 'utf8')).calloutLogging).toBe('block');
    expect(normalizePolicy(null, () => 'dev' as any, []).gates.calloutLogging).toBe('block');
  });

  it('every platform shared flow passes the gate', () => {
    for (const a of PLATFORM_ARTIFACTS.filter((x) => x.kind === 'sharedflow'))
      expect(qg.calloutGate({ files: qg.readBundle(path.join(REPO, a.path)), setting: 'block' }).status, a.name).toBe('PASS');
  });
});

describe('settings, environment file and generator', () => {
  it('four flow hooks; only the Pre-proxy hook fails closed; payload logging on in non-production, off in production by default', () => {
    expect(Object.keys(FLOW_HOOKS)).toEqual(['PreProxyFlowHook', 'PostProxyFlowHook', 'PreTargetFlowHook', 'PostTargetFlowHook']);
    const f = JSON.parse(environmentFile(DEFAULT_SETTINGS('eval'), { generatedBy: 'x' }).content);
    expect(Object.fromEntries(Object.entries(f.flowHooks.hooks).map(([h, v]: any) => [h, v.continueOnError]))).toEqual({ PreProxyFlowHook: false, PostProxyFlowHook: true, PreTargetFlowHook: true, PostTargetFlowHook: true });
    expect(f.payloadLogging).toEqual({ enabled: true, maxBytes: 8192 });
    expect(JSON.parse(environmentFile(DEFAULT_SETTINGS('prod', true), { generatedBy: 'x' }).content).payloadLogging).toEqual({ enabled: false, maxBytes: 8192 });
    // settings frozen before payload logging existed: the pipeline leaves the KVM entry alone
    const legacy = { ...DEFAULT_SETTINGS('eval') } as any;
    delete legacy.payloadLogging;
    expect(JSON.parse(environmentFile(legacy, { generatedBy: 'x' }).content).payloadLogging).toBeNull();
  });

  it('only SECURITY and DATA decide payload logging; DATA can read the observability pages', () => {
    expect(PAYLOAD_DECIDERS).toEqual(['SECURITY', 'DATA']);
    expect(OBS_STAFF).toContain('DATA');
  });

  it('the pipeline writes the payloadLogging KVM entry; the error metric counts transaction entries only', () => {
    const sh = fs.readFileSync(path.join(REPO, 'ci/scripts/apigee-deploy.sh'), 'utf8');
    expect(sh).toMatch(/obs_ip_salt\s+obs_payload_logging\s+obs_trace/);
    expect(sh).toContain('entries/payloadLogging');
    expect(logMetricsFile().content).toContain('jsonPayload.logType=\\"apim.transaction\\"');
  });

  it('generated TargetEndpoints log a failed backend call first in their fault rules', () => {
    const spec = YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
    const files = generateAll({ config: partnerConfig(), specJson: spec, env: 'dev', meta: { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x', portalUrl: 'https://portal.example.com' } });
    const targets = files.filter((f) => /\/apiproxy\/targets\/[^/]+\.xml$/.test(f.path));
    expect(targets.length).toBeGreaterThan(0);
    const cond = TARGET_FAULT_CONDITION.replace(/"/g, '&quot;');
    for (const t of targets) {
      for (const rule of t.content.match(/<(FaultRule|DefaultFaultRule) name="[^"]+">[\s\S]*?<\/\1>/g)!)
        expect(rule, t.path).toMatch(new RegExp(`^<(Default)?FaultRule name="[^"]+">\\s*<Step>\\s*<Name>${TARGET_FAULT_STEP}</Name>\\s*<Condition>${cond.replace(/[()]/g, '\\$&')}</Condition>`));
    }
    expect(files.find((f) => f.path.endsWith(`/policies/${TARGET_FAULT_STEP}.xml`))!.content).toMatch(/continueOnError="true"[\s\S]*sf-target-logging-v1/);
    const plan = buildFlowPlan(partnerConfig() as any);
    expect(plan.platformPreTarget[0].policy).toBe(FLOW_HOOKS.PreTargetFlowHook);
    expect(plan.platformPostTarget[0].policy).toBe(FLOW_HOOKS.PostTargetFlowHook);
  });
});

describe('F3 maskFields (names masked in logged payloads)', () => {
  it('takes the last JSON path segment, header and query names – lower case, sorted, names only', () => {
    const m = { ...emptyMask(), requestJSONPaths: ['$.customer.email', '$.items[*].cardNumber'], responseJSONPaths: ['$.iban'], variables: ['request.header.X-Customer-Email', 'request.queryparam.ssn', 'weird var'] };
    expect(maskFieldsOf(m)).toEqual(['cardnumber', 'email', 'iban', 'ssn', 'x-customer-email']);
  });
  it('is capped', () => {
    const m = { ...emptyMask(), requestJSONPaths: Array.from({ length: MASK_FIELDS_MAX + 50 }, (_, i) => `$.f${i}`) };
    expect(maskFieldsOf(m)).toHaveLength(MASK_FIELDS_MAX);
  });
});
