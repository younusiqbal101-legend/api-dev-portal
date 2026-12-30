/**
 * F5: runs the JavaScript of sf-trace-context-v1, sf-logging-v1 and sf-analytics-dimensions-v1 against a simulated
 * Apigee message context (crypto.getSHA256 shim), and checks the bundles against the portal's standard
 * (log schema = allow list, data collectors, latency buckets, step guards).
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import nodeCrypto from 'node:crypto';
import YAML from 'yaml';
import { describe, expect, it } from 'vitest';
import { DATA_COLLECTORS, LOG_SCHEMA, latencyBucket } from '../src/modules/observability/observability.standard';

const SF = path.join(__dirname, '../../../templates/apim-repo/sharedflows');
const read = (...p: string[]) => fs.readFileSync(path.join(SF, ...p), 'utf8');
const traceJs = read('sf-trace-context-v1/sharedflowbundle/resources/jsc/trace-context.js');
const collectJs = read('sf-logging-v1/sharedflowbundle/resources/jsc/obs-collect.js');
const buildLogJs = read('sf-logging-v1/sharedflowbundle/resources/jsc/obs-build-log.js');

const apigeeCrypto = {
  getSHA256: () => {
    const h = nodeCrypto.createHash('sha256');
    return { update: (s: string) => h.update(String(s)), digest: () => h.digest('hex') };
  },
};

function ctx(initial: Record<string, unknown>) {
  const v: Record<string, any> = { messageid: 'rrt-1', 'system.timestamp': '1750000000500', ...initial };
  const removed: string[] = [];
  const context = {
    getVariable: (n: string) => (n in v ? v[n] : null),
    setVariable: (n: string, x: any) => (v[n] = x),
    removeVariable: (n: string) => {
      removed.push(n);
      delete v[n];
    },
  };
  const exec = (src: string) => vm.runInNewContext(src, { context, crypto: apigeeCrypto, Math, Date, JSON });
  return { v, removed, exec };
}

describe('sf-trace-context-v1 (trace-context.js)', () => {
  const tp = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

  it('continues a valid W3C traceparent with a new span id for the backend', () => {
    const c = ctx({ 'request.header.traceparent': tp, 'request.header.tracestate': 'congo=t61rcWkgMzE' });
    c.exec(traceJs);
    expect(c.v['obs.trace.traceId']).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(c.v['obs.trace.parentId']).toBe('00f067aa0ba902b7');
    expect(c.v['obs.trace.flags']).toBe('01');
    expect(c.v['obs.trace.inbound']).toBe('true');
    const out = c.v['request.header.traceparent'] as string;
    expect(out).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/);
    expect(out.split('-')[2]).not.toBe('00f067aa0ba902b7');
    expect(c.removed).not.toContain('request.header.tracestate');
  });

  it.each([
    ['garbage', 'not-a-traceparent'],
    ['all-zero trace id', '00-00000000000000000000000000000000-00f067aa0ba902b7-01'],
    ['all-zero span id', '00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01'],
    ['unknown version', '01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'],
  ])('starts a new trace for an invalid traceparent (%s) and drops tracestate', (_n, header) => {
    const c = ctx({ 'request.header.traceparent': header, 'request.header.tracestate': 'x=1' });
    c.exec(traceJs);
    expect(c.v['obs.trace.inbound']).toBe('false');
    expect(c.v['obs.trace.invalidInbound']).toBe('true');
    expect(c.v['obs.trace.traceId']).toMatch(/^[0-9a-f]{32}$/);
    expect(c.v['obs.trace.traceId']).not.toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(c.v['request.header.traceparent']).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-00$/);
    expect(c.removed).toContain('request.header.tracestate');
  });

  it('creates a trace and uses the trace id as correlation id when the consumer sends neither', () => {
    const c = ctx({});
    c.exec(traceJs);
    expect(c.v['obs.correlationId']).toBe(c.v['obs.trace.traceId']);
    expect(c.v['request.header.X-Correlation-ID']).toBe(c.v['obs.trace.traceId']);
    expect(c.v['obs.correlation.inbound']).toBe('false');
    expect(c.v['obs.correlation.replaced']).toBe('false');
    expect(c.v['obs.trace.invalidInbound']).toBe('false');
  });

  it('two calls get different trace ids', () => {
    const a = ctx({ messageid: 'rrt-1' });
    const b = ctx({ messageid: 'rrt-2' });
    a.exec(traceJs);
    b.exec(traceJs);
    expect(a.v['obs.trace.traceId']).not.toBe(b.v['obs.trace.traceId']);
  });

  it('reuses a valid inbound X-Correlation-ID', () => {
    const c = ctx({ 'request.header.X-Correlation-ID': 'order-2026.12:abc_1' });
    c.exec(traceJs);
    expect(c.v['obs.correlationId']).toBe('order-2026.12:abc_1');
    expect(c.v['obs.correlation.inbound']).toBe('true');
  });

  it.each([
    ['too long', 'a'.repeat(65)],
    ['log injection', 'abc"} {"admin":true'],
    ['spaces', 'abc def'],
    ['leading dash', '-abc'],
  ])('replaces an invalid X-Correlation-ID (%s)', (_n, value) => {
    const c = ctx({ 'request.header.X-Correlation-ID': value });
    c.exec(traceJs);
    expect(c.v['obs.correlationId']).toBe(c.v['obs.trace.traceId']);
    expect(c.v['request.header.X-Correlation-ID']).toBe(c.v['obs.trace.traceId']);
    expect(c.v['obs.correlation.replaced']).toBe('true');
  });

  it('keeps the client headers for the response and removes invalid ones', () => {
    const c = ctx({ 'request.header.X-Client-Identifier': 'mobile-app', 'request.header.X-Client-CorrelationId': 'abc"} {"admin":true' });
    c.exec(traceJs);
    expect(c.v['obs.client.identifier']).toBe('mobile-app');
    expect(c.v['request.header.X-Client-Identifier']).toBe('mobile-app');
    expect(c.v).not.toHaveProperty(['obs.client.correlationId']);
    expect(c.removed).toEqual(['request.header.X-Client-CorrelationId']);
    const none = ctx({});
    none.exec(traceJs);
    expect(Object.keys(none.v).filter((k) => /client/i.test(k))).toEqual([]);
  });

  it('accepts exactly the client header values the standards library documents', () => {
    const p = YAML.parse(fs.readFileSync(path.join(SF, '../../api-standards/v1/common.yaml'), 'utf8')).components.parameters;
    const inScript = /CORRELATION = \/(.+)\/;/.exec(traceJs)![1].replace('\\-', '-');
    expect([p.clientIdentifier.schema.pattern, p.clientCorrelationId.schema.pattern]).toEqual([inScript, inScript]);
  });

  it('returns the standard headers on every response, the client headers only when they were sent', () => {
    const hook = read('sf-hook-postproxy-v1/sharedflowbundle/sharedflows/default.xml');
    const header = (f: string) => /<Header name="([^"]+)">([^<]+)</.exec(read(`sf-hook-postproxy-v1/sharedflowbundle/policies/${f}.xml`))!.slice(1);
    expect(header('AM-MessageReferenceHeader')).toEqual(['X-APIMsgRefId', '{messageid}']);
    expect(header('AM-ClientIdentifierHeader')).toEqual(['X-Client-Identifier', '{obs.client.identifier}']);
    expect(header('AM-ClientCorrelationHeader')).toEqual(['X-Client-CorrelationId', '{obs.client.correlationId}']);
    expect(hook).toContain('<Step><Name>AM-MessageReferenceHeader</Name></Step>');
    expect(hook).toMatch(/AM-ClientIdentifierHeader<\/Name>\s*<Condition>obs\.client\.identifier != null</);
    expect(hook).toMatch(/AM-ClientCorrelationHeader<\/Name>\s*<Condition>obs\.client\.correlationId != null</);
    expect(hook.indexOf('AM-MessageReferenceHeader')).toBeLessThan(hook.indexOf('FC-Logging'));
  });
});

/** Runs the post-proxy chain: collector, then the log builder (sf-logging-v1). */
function logCall(vars: Record<string, unknown>) {
  const c = ctx(vars);
  c.exec(collectJs);
  c.exec(buildLogJs);
  return { v: c.v, entry: JSON.parse(c.v['obs.log.message']) as Record<string, any>, exec: c.exec };
}

const base = {
  'apiproxy.name': 'orders-v1',
  'apiproxy.revision': '7',
  'environment.name': 'eval',
  'request.verb': 'GET',
  'client.received.start.timestamp': '1750000000000',
  'obs.correlationId': 'corr-1',
  'obs.trace.traceId': '4bf92f3577b34da6a3ce929d0e0e4736',
  'obs.input.operation': 'getOrder',
  'obs.input.pathTemplate': '/orders/{orderId}',
  'developer.app.name': 'partner-inc-orders',
  'apiproduct.name': 'orders-v1-product',
  'apiproduct.tier': 'GOLD',
  'app.tenant': 'Partner Inc',
  client_id: 'SECRET-API-KEY-123',
  'request.header.Authorization': 'Bearer secret-token',
  'proxy.pathsuffix': '/orders/NL91ABNA0417164300',
  'request.querystring': 'email=jane@example.com',
  'proxy.client.ip': '198.51.100.7',
};

describe('sf-logging-v1 (obs-collect.js + obs-build-log.js)', () => {
  it('F3: writes the data class of the API from KVM data-governance, null when not registered or invalid', () => {
    expect(logCall({ ...base, 'data.kvm.api': JSON.stringify({ schema: 'apim-data v1', class: 'CONFIDENTIAL', retentionDays: 30 }) }).entry.dataClass).toBe('CONFIDENTIAL');
    expect(logCall({ ...base, 'data.kvm.api': '{"class":"restricted"}' }).entry.dataClass).toBe('RESTRICTED');
    expect(logCall(base).entry.dataClass).toBeNull();
    expect(logCall({ ...base, 'data.kvm.api': '{"class":"TOP-SECRET"}' }).entry.dataClass).toBeNull();
    expect(logCall({ ...base, 'data.kvm.api': 'not json' }).entry.dataClass).toBeNull();
  });

  it('writes exactly the fields of the log schema, in order', () => {
    const { entry } = logCall({ ...base, 'message.status.code': '200', 'target.sent.start.timestamp': '1750000000100', 'target.received.end.timestamp': '1750000000350' });
    expect(Object.keys(entry)).toEqual(LOG_SCHEMA.map((f) => f.name));
    expect(entry).toMatchObject({
      schemaVersion: 1,
      logType: 'apim.transaction',
      correlationId: 'corr-1',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      apiName: 'orders-v1',
      proxyRevision: '7',
      env: 'eval',
      operation: 'getOrder',
      pathTemplate: '/orders/{orderId}',
      status: 200,
      app: 'partner-inc-orders',
      product: 'orders-v1-product',
      tier: 'GOLD',
      tenant: 'Partner Inc',
      errorCode: null,
      latencyTotalMs: 500,
      latencyTargetMs: 250,
      latencyBucket: '100-499ms',
      backendCalled: true,
    });
  });

  it('never logs keys, tokens, raw paths, query strings or raw IPs', () => {
    const { v } = logCall({ ...base, 'message.status.code': '200', 'private.obs.ipSalt': 'a-long-random-salt-value' });
    const msg = v['obs.log.message'] as string;
    for (const secret of ['SECRET-API-KEY-123', 'secret-token', 'NL91ABNA0417164300', 'jane@example.com', '198.51.100.7']) expect(msg).not.toContain(secret);
  });

  it('logs the client IP only as a salted hash, and not at all without a salt', () => {
    const noSalt = logCall({ ...base, 'message.status.code': '200' }).entry;
    expect(noSalt.clientIpHash).toBeNull();
    const a = logCall({ ...base, 'message.status.code': '200', 'private.obs.ipSalt': 'salt-one-0123456789' }).entry;
    const b = logCall({ ...base, 'message.status.code': '200', 'private.obs.ipSalt': 'salt-two-0123456789' }).entry;
    expect(a.clientIpHash).toMatch(/^[0-9a-f]{32}$/);
    expect(a.clientIpHash).not.toBe(b.clientIpHash);
    // the first X-Forwarded-For entry is the client (the load balancer appends its own address)
    const xff = logCall({ ...base, 'message.status.code': '200', 'private.obs.ipSalt': 'salt-one-0123456789', 'request.header.X-Forwarded-For': '203.0.113.9, 35.191.0.1' }).entry;
    const direct = logCall({ ...base, 'message.status.code': '200', 'private.obs.ipSalt': 'salt-one-0123456789', 'proxy.client.ip': '203.0.113.9' }).entry;
    expect(xff.clientIpHash).toBe(direct.clientIpHash);
  });

  it('takes the error code, system and source from the error framework', () => {
    const { entry } = logCall({ ...base, 'message.status.code': '429', 'fault.name': 'QuotaViolation', 'errfw.result.code': 'QUOTA_PROXY', 'errfw.result.system': 'TRAFFIC', 'errfw.result.source': 'CATALOG', 'traffic.result.level': 'proxy', 'traffic.result.source': 'override' });
    expect(entry).toMatchObject({ status: 429, errorCode: 'QUOTA_PROXY', errorSystem: 'TRAFFIC', errorSource: 'CATALOG', trafficLevel: 'proxy', limitSource: 'override', backendCalled: false, latencyTargetMs: null, latencyBucket: 'none' });
  });

  it('classifies errors outside the error framework as NOT_CATALOGUED', () => {
    const gw = logCall({ ...base, 'message.status.code': '401', 'fault.name': 'InvalidApiKey' }).entry;
    expect(gw).toMatchObject({ errorCode: 'InvalidApiKey', errorSystem: 'GATEWAY', errorSource: 'NOT_CATALOGUED' });
    const be = logCall({ ...base, 'message.status.code': '404', 'target.sent.start.timestamp': '1750000000100', 'target.received.end.timestamp': '1750000000120' }).entry;
    expect(be).toMatchObject({ errorCode: 'HTTP_404', errorSystem: 'BACKEND', errorSource: 'NOT_CATALOGUED', latencyBucket: 'lt100ms' });
  });

  it('falls back to traffic.input.operation (F4) and copes with an early failure (no operation, no trace context)', () => {
    const f4 = logCall({ ...base, 'obs.input.operation': null, 'traffic.input.operation': 'searchOrders', 'message.status.code': '200' }).entry;
    expect(f4.operation).toBe('searchOrders');
    const early = logCall({ 'apiproxy.name': 'orders-v1', 'environment.name': 'eval', 'message.status.code': '401', 'fault.name': 'InvalidApiKey', messageid: 'rrt-9', 'request.header.traceparent': '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' }).entry;
    expect(early).toMatchObject({ operation: null, pathTemplate: null, app: null, correlationId: 'rrt-9', traceId: '4bf92f3577b34da6a3ce929d0e0e4736', latencyTotalMs: null });
  });

  it('collects once per call (hook + fault path)', () => {
    const c = ctx({ ...base, 'message.status.code': '200' });
    c.exec(collectJs);
    c.v['message.status.code'] = '500';
    c.exec(collectJs);
    expect(c.v['obs.result.status']).toBe('200');
  });

  it('uses the same latency buckets as the portal', () => {
    for (const ms of [0, 99, 100, 499, 500, 999, 1000, 2999, 3000, 60000]) {
      const c = ctx({ ...base, 'message.status.code': '200', 'target.sent.start.timestamp': '1000', 'target.received.end.timestamp': String(1000 + ms) });
      c.exec(collectJs);
      expect(c.v['obs.result.latencyBucket']).toBe(latencyBucket(ms));
    }
  });
});

describe('F5 bundles match the portal standard', () => {
  it('sf-analytics-dimensions-v1 uses the same collector as sf-logging-v1', () => {
    expect(read('sf-analytics-dimensions-v1/sharedflowbundle/resources/jsc/obs-collect.js')).toBe(collectJs);
  });

  it('DataCapture captures exactly the portal data collectors from the right variables', () => {
    const xml = read('sf-analytics-dimensions-v1/sharedflowbundle/policies/DC-ObsDimensions.xml');
    const captured = [...xml.matchAll(/<DataCollector>([^<]+)<\/DataCollector>\s*<Collect ref="([^"]+)"/g)].map((m) => ({ name: m[1], variable: m[2] }));
    expect(captured).toEqual(DATA_COLLECTORS.map((d) => ({ name: d.name, variable: d.variable })));
  });

  it('every log and capture step is guarded, so a call is logged and captured once', () => {
    const logging = read('sf-logging-v1/sharedflowbundle/sharedflows/default.xml');
    for (const p of ['JS-ObsCollect', 'KVM-ObsGetConfig', 'JS-ObsBuildLog', 'ML-CloudLogging'])
      expect(logging).toMatch(new RegExp(`<Name>${p}</Name>\\s*<Condition>[^<]*obs\\.logged != "true"`));
    const dims = read('sf-analytics-dimensions-v1/sharedflowbundle/sharedflows/default.xml');
    expect(dims).toMatch(/<Name>DC-ObsDimensions<\/Name>\s*<Condition>obs\.captured != "true"/);
  });

  it('observability never breaks a call: every F5 policy has continueOnError="true"', () => {
    for (const sf of ['sf-trace-context-v1', 'sf-logging-v1', 'sf-analytics-dimensions-v1', 'sf-hook-preproxy-v1', 'sf-hook-postproxy-v1']) {
      const dir = path.join(SF, sf, 'sharedflowbundle/policies');
      for (const f of fs.readdirSync(dir)) {
        // F2: the security baseline in the Pre-proxy wrapper must stop the call on an authentication failure
        if (sf === 'sf-hook-preproxy-v1' && f === 'FC-SecurityBaseline.xml') continue;
        expect(fs.readFileSync(path.join(dir, f), 'utf8'), `${sf}/${f}`).toContain('continueOnError="true"');
      }
    }
  });

  it('the log message is only the built JSON (no inline variables that could bypass the allow list)', () => {
    const ml = read('sf-logging-v1/sharedflowbundle/policies/ML-CloudLogging.xml');
    expect(ml).toMatch(/<Message contentType="application\/json">\{obs\.log\.message\}<\/Message>/);
  });
});
