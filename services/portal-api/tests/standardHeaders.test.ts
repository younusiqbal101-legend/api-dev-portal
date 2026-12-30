/** Standard headers (HDR-001 / HDR-002): the lint, the helper that adds them, and the samples of the portal. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { lintSpec } from '../src/modules/governance/ruleEngine';
import { addStandardHeaders, addStandardHeadersToText, REQUEST_HEADERS, RESPONSE_HEADERS } from '../src/modules/governance/standardHeaders';
import { oasDiff } from '../src/modules/lifecycle/lifecycle.standard';

const SAMPLES = path.join(__dirname, '../../../templates/samples');
const text = (f: string) => fs.readFileSync(path.join(SAMPLES, f), 'utf8');
const LIB = 'api-standards/v1/common.yaml#/components';
const hdr = async (doc: any) => (await lintSpec(doc)).violations.filter((v) => v.ruleId.startsWith('HDR-'));
/** the reference sample without the standard headers, as designs written before the rule */
const old = () => {
  const doc = YAML.parse(text('customer-accounts-v1.yaml'));
  const names = [...REQUEST_HEADERS, ...RESPONSE_HEADERS].map((h) => h.component as string);
  for (const item of Object.values<any>(doc.paths))
    for (const op of Object.values<any>(item)) {
      if (!op?.responses) continue;
      op.parameters = (op.parameters ?? []).filter((p: any) => !names.includes(p.$ref?.split('/').pop()));
      for (const r of Object.values<any>(op.responses)) if (!r.$ref) delete r.headers;
    }
  delete doc.components.headers;
  for (const r of Object.values<any>(doc.components.responses)) delete r.headers;
  for (const n of names) delete doc.components.parameters[n];
  return doc;
};

describe('standard headers', () => {
  it.each(['api-design-template.yaml', 'customer-accounts-v1.yaml'])('the sample %s declares them everywhere', async (f) => {
    const r = await lintSpec(YAML.parse(text(f)));
    expect(r.violations.filter((v) => v.severity === 'error')).toEqual([]);
    expect(addStandardHeadersToText(text(f)).added).toBe(0);
  });

  it('blocks an upload without them, naming the operation and the response', async () => {
    const v = await hdr(old());
    expect(v.every((x) => x.severity === 'error')).toBe(true);
    expect(v.filter((x) => x.ruleId === 'HDR-001')).toHaveLength(3);
    expect(v.map((x) => x.path)).toEqual(expect.arrayContaining(['paths./accounts.get.responses.200', 'paths./accounts.get.responses.400', 'paths./accounts/{accountId}.get.responses.404']));
    expect(v.find((x) => x.path.endsWith('.200'))!.message).toMatch(/X-Client-Identifier, X-Client-CorrelationId, X-APIMsgRefId/);
  });

  it('adds them once, updates old library copies and keeps the rest of the text', async () => {
    const before = `# my comment\n${YAML.stringify(old())}`;
    const r = addStandardHeadersToText(before);
    expect(r.spec).toMatch(/^# my comment/);
    const report = await lintSpec(YAML.parse(r.spec));
    expect(report.violations.filter((v) => /^(HDR|LIB)-/.test(v.ruleId))).toEqual([]);
    expect(report.valid).toBe(true);
    expect(addStandardHeadersToText(r.spec)).toEqual({ spec: r.spec, added: 0, errorUpdated: false });
  });

  it('accepts headers of the path item, any case, and references to the library', async () => {
    const doc = YAML.parse(text('api-design-template.yaml'));
    const item = doc.paths['/items/{itemId}'];
    item.parameters.push({ $ref: `${LIB}/parameters/clientIdentifier` }, { name: 'x-client-correlationid', in: 'header', schema: { type: 'string', maxLength: 64 } });
    for (const v of ['get', 'patch', 'delete']) delete item[v].parameters;
    expect(await hdr(doc)).toEqual([]);
    expect(addStandardHeaders(structuredClone(doc))).toEqual([]);
  });

  it('works for JSON, numeric response codes and names the designer already uses for something else', async () => {
    const doc = old();
    doc.components.headers = { XClientIdentifier: { description: 'mine', schema: { type: 'integer' } } };
    const json = addStandardHeadersToText(JSON.stringify(doc));
    const out = JSON.parse(json.spec);
    expect(out.components.headers.XClientIdentifier.description).toBe('mine');
    expect(out.paths['/accounts'].get.responses['200'].headers['X-Client-Identifier'].$ref).toBe('#/components/headers/standardXClientIdentifier');
    const numeric = YAML.stringify(old()).replace(/"(\d{3})":/g, '$1:');
    expect(await hdr(YAML.parse(addStandardHeadersToText(numeric).spec))).toEqual([]);
    expect(() => addStandardHeadersToText('a: [')).toThrow();
  });

  it('is no breaking change for the consumers of an existing API', () => {
    const next = structuredClone(old());
    addStandardHeaders(next);
    expect(oasDiff().compare(old(), next, '1.0.0', '1.1.0').level).not.toBe('MAJOR');
    expect(oasDiff().diff(old(), next).filter((c: any) => c.level === 'breaking' || c.level === 'MAJOR')).toEqual([]);
  });
});
