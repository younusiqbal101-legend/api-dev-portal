/**
 * The standard error object {code, message, reason, APIMsgRefId, timestamp}: one definition in the standards library; lint,
 * YAML text update, generated proxies, shared flows, API tests and the version check follow it.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { describe, expect, it } from 'vitest';
import { policies } from '../src/modules/generator/policies';
import { lintSpec } from '../src/modules/governance/ruleEngine';
import { toSpectralYaml } from '../src/modules/governance/spectralExport';
import { standardErrorFields } from '../src/modules/governance/standardError';
import { addStandardHeadersToText } from '../src/modules/governance/standardHeaders';
import { oasDiff } from '../src/modules/lifecycle/lifecycle.standard';
import { apiTests } from '../src/modules/testing/testing.standard';

const ROOT = path.join(__dirname, '../../../templates');
const FIELDS = ['code', 'message', 'reason', 'APIMsgRefId', 'timestamp'];
const sample = () => YAML.parse(fs.readFileSync(path.join(ROOT, 'samples/customer-accounts-v1.yaml'), 'utf8'));
const OLD = {
  type: 'object',
  required: ['code', 'message', 'correlationId'],
  properties: {
    code: { type: 'string', maxLength: 64 },
    message: { type: 'string', maxLength: 512 },
    correlationId: { type: 'string', maxLength: 64 },
    details: { type: 'array', maxItems: 50, items: { type: 'object', properties: { field: { type: 'string', maxLength: 128 }, issue: { type: 'string', maxLength: 256 } } } },
  },
};
/** the sample as it was before the error object changed; marked = with the library marker */
const old = (marked = true) => {
  const doc = sample();
  doc.components.schemas.Error = { ...structuredClone(OLD), ...(marked ? { 'x-standard': 'api-standards/v1/common.yaml#/components/schemas/Error' } : {}) };
  return doc;
};
const resp003 = async (doc: any) => (await lintSpec(doc)).violations.filter((v) => v.ruleId === 'RESP-003');

describe('standard error object', () => {
  it('has exactly the agreed fields in the library and in the API tests', () => {
    expect(standardErrorFields()).toEqual(FIELDS);
    expect((apiTests() as any).ERROR_MODEL.required).toEqual(FIELDS);
    expect(Object.keys((apiTests() as any).ERROR_MODEL.properties)).toEqual(FIELDS);
  });

  it('the lint accepts it, APIMsgRefId included, and only there', async () => {
    const r = await lintSpec(sample());
    expect(r.violations.filter((v) => v.severity === 'error')).toEqual([]);
    const doc = sample();
    doc.components.schemas.Other = { type: 'object', properties: { APIMsgRefId: { type: 'string', maxLength: 5 } } };
    expect((await lintSpec(doc)).violations.filter((v) => v.ruleId === 'SCHEMA-001').map((v) => v.path)).toEqual(['components.schemas.Other.properties.APIMsgRefId']);
    expect(toSpectralYaml({}, 'x')).toContain('APIMsgRefId');
  });

  it('the lint refuses the old object, missing and additional fields', async () => {
    const v = await resp003(old());
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ severity: 'error', path: 'components.schemas.Error' });
    expect(v[0].message).toMatch(/misses reason, APIMsgRefId, timestamp; has field\(s\) the gateway does not return: correlationId, details/);
    const optional = sample();
    optional.components.schemas.Error.required = ['code', 'message', 'reason', 'APIMsgRefId'];
    expect((await resp003(optional))[0].message).toMatch(/must require timestamp/);
    const second = sample();
    second.components.schemas.ErrorResponse = OLD;
    expect((await resp003(second)).map((x) => x.path)).toEqual(['components.schemas.ErrorResponse']);
  });

  it.each([true, false])('"Update error object" replaces it and keeps the rest of the text (library copy: %s)', async (marked) => {
    const r = addStandardHeadersToText(`# my comment\n${YAML.stringify(old(marked))}`);
    expect(r).toMatchObject({ added: 1, errorUpdated: true });
    expect(r.spec).toMatch(/^# my comment/);
    expect(YAML.parse(r.spec)).toEqual(sample());
    expect(await resp003(YAML.parse(r.spec))).toEqual([]);
  });

  it('is no breaking change of an API, any other change of an error response still is', () => {
    const d = oasDiff().compare(old(), sample(), '1.0.0', '1.1.0');
    expect(d.ok).toBe(true);
    expect(d.requiredBump).toBe('minor');
    expect(new Set(d.findings.map((f: any) => f.rule))).toEqual(new Set(['RESP_ERROR_MODEL']));
    const own = old();
    own.components.schemas.Error.properties.accountState = { type: 'string', maxLength: 5 };
    expect(oasDiff().compare(own, sample(), '1.0.0', '1.1.0').ok).toBe(false);
    const success = sample();
    const schema = Object.entries<any>(success.components.schemas).find(([n, s]) => n !== 'Error' && !s['x-standard'] && s.required?.length)!;
    delete schema[1].properties[schema[1].required[0]];
    expect(oasDiff().compare(old(), success, '1.0.0', '1.1.0').ok).toBe(false);
  });
});

describe('errors the proxies and shared flows build themselves', () => {
  const NOW = Date.UTC(2026, 11, 30, 10, 5, 7, 89);
  /** Runs the policy as Apigee does: variables in order, then the payload template. Functions cannot be nested. */
  const run = (xml: string, vars: Record<string, string> = {}) => {
    const v: Record<string, string | number> = { messageid: 'msg-1', 'system.timestamp': NOW, ...vars };
    expect(xml.lastIndexOf('</AssignVariable>')).toBeLessThan(xml.indexOf('<Set>'));
    for (const [, name, value, ref] of xml.matchAll(/<AssignVariable>\s*<Name>([^<]+)<\/Name>\s*<Value>([^<]*)<\/Value>(?:\s*<Ref>([^<]+)<\/Ref>)?\s*<\/AssignVariable>/g)) v[name] = (ref && v[ref]) || value;
    const payload = /<Payload contentType="application\/json">(.*)<\/Payload>/.exec(xml)![1];
    const text = payload.replace(/\{([a-zA-Z][\w.-]*)(?:\(([^(){}]*)\))?\}/g, (_m, name, args) => {
      if (args === undefined) return String(v[name] ?? '');
      const a = args.split(',');
      if (name === 'escapeJSON') return String(v[a[0]] ?? '').replace(/"/g, '\\"');
      expect(name).toBe('timeFormatUTCMs');
      expect(v[a[0]]).toBe("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'");
      return new Date(Number(v[a[1]])).toISOString();
    });
    return JSON.parse(text);
  };
  const certMismatch = fs.readFileSync(path.join(ROOT, 'apim-repo/sharedflows/sf-mtls-cert-binding-v1/sharedflowbundle/policies/RF-CertMismatch.xml'), 'utf8');

  it.each([
    ['RF-mTLS-Required', policies.mtlsRequired(), 'MTLS_REQUIRED', 'FORBIDDEN'],
    ['RF-PayloadTooLarge', policies.payloadTooLarge(), 'PAYLOAD_TOO_LARGE', 'PAYLOAD_TOO_LARGE'],
    ['RF-NotFound', policies.notFound(), 'RESOURCE_NOT_FOUND', 'NOT_FOUND'],
    ['RF-CertMismatch', certMismatch, 'CERTIFICATE_MISMATCH', 'FORBIDDEN'],
  ])('%s returns the standard error object', (_n, xml, code, reason) => {
    const body = run(xml);
    expect(Object.keys(body)).toEqual(FIELDS);
    expect(body).toMatchObject({ code, reason, APIMsgRefId: 'msg-1', timestamp: '2026-12-30T10:05:07.089Z' });
  });

  it('AM-Error-Default takes code and message from the fault, with defaults, without nested functions', () => {
    const body = run(policies.errorDefault(), { 'fault.name': 'InvalidApiKey', 'error.message': 'Invalid "key"' });
    expect(Object.keys(body)).toEqual(FIELDS);
    expect(body).toMatchObject({ code: 'InvalidApiKey', message: 'Invalid "key"', reason: 'GATEWAY_ERROR' });
    expect(run(policies.errorDefault())).toMatchObject({ code: 'GATEWAY_ERROR', message: 'Request could not be processed' });
    expect(policies.errorDefault()).not.toMatch(/\([^)]*\(/);
  });

  it('no policy or template keeps the old object', () => {
    const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of files(path.join(ROOT, 'apim-repo')).filter((x) => x.endsWith('.xml'))) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/"correlationId"\s*:/);
    expect(Object.values(policies).map(String).join('\n')).not.toMatch(/"correlationId"\s*:/);
  });
});
