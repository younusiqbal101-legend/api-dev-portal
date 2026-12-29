/** External $refs in uploaded specifications: reported as a blocking OAS-SCHEMA finding, never fetched or opened. */
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import YAML from 'yaml';
import { externalRefs } from '../src/modules/governance/externalRefs';
import { lintSpec } from '../src/modules/governance/ruleEngine';

const sample = () => YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const withRef = ($ref: string) => {
  const doc = sample();
  doc.components.schemas.Linked = { $ref };
  return doc;
};
const external = async (doc: any, opts = {}) => (await lintSpec(doc, {}, undefined, opts)).violations.filter((v) => v.ruleId === 'OAS-SCHEMA');

let server: http.Server;
let base = '';
const requests: string[] = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'external-refs-'));
beforeAll(async () => {
  server = http.createServer((q, r) => {
    requests.push(q.url!);
    r.end('{"type":"string"}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  fs.writeFileSync(path.join(dir, 'schema.json'), '{"type":"string"}');
});
afterAll(() => {
  server.close();
  fs.rmSync(dir, { recursive: true });
});

describe('external references', () => {
  it('sends no request for web addresses and blocks them', async () => {
    for (const ref of [`http://${base}/a.json`, `http://${base}/a.yaml#/components/schemas/X`, `//${base}/b.json`, `HTTP://${base}/c`, `http://${base}/api-standards/v1/common.yaml#/components/schemas/Nope`]) {
      const report = await lintSpec(withRef(ref));
      expect(report.valid, ref).toBe(false);
      expect(report.violations.some((v) => ['OAS-SCHEMA', 'LIB-003'].includes(v.ruleId) && v.message.includes(ref)), ref).toBe(true);
    }
    expect(requests).toEqual([]);
  });

  it('opens no file and does not tell whether it exists', async () => {
    const spies = [vi.spyOn(fs, 'readFile'), vi.spyOn(fs.promises, 'readFile'), vi.spyOn(fs.promises, 'open')];
    const existing = path.join(dir, 'schema.json');
    const missing = path.join(dir, 'missing.json');
    const text = async (ref: string) => (await external(withRef(ref))).map((v) => v.message.replace(ref, 'REF'));
    for (const prefix of ['', 'file://']) expect(await text(prefix + existing)).toEqual(await text(prefix + missing));
    expect(await text('other.yaml#/X')).toEqual([expect.stringMatching(/^External reference "REF" is not allowed/)]);
    const opened = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0])));
    spies.forEach((s) => s.mockRestore());
    expect(opened.filter((f) => f.includes(dir) || f.includes('other.yaml'))).toEqual([]);
  });

  it('cannot be waived or switched off', async () => {
    const doc = withRef('https://example.com/x.json');
    const report = await lintSpec(doc, { 'OAS-SCHEMA': { enabled: false, severity: 'info' } }, undefined, { waivers: [{ id: 'w', ruleId: 'OAS-SCHEMA', pathPrefix: null, validTo: '2099-01-01' }] });
    expect(report.valid).toBe(false);
    expect(report.violations.filter((v) => v.ruleId === 'OAS-SCHEMA')).toEqual([{ ruleId: 'OAS-SCHEMA', severity: 'error', message: expect.any(String), path: 'components.schemas.Linked' }]);
  });

  it('keeps local and standards library references working', async () => {
    expect(await external(withRef('#/components/schemas/Error'))).toEqual([]);
    const report = await lintSpec(withRef('api-standards/v1/common.yaml#/components/schemas/Money'));
    expect(report.violations.filter((v) => v.severity === 'error')).toEqual([]);
    expect((await external(withRef('#/components/schemas/Missing'))).length).toBe(1); // broken local references are still found
  });

  it('finds references, not sample data', () => {
    const ref = { $ref: 'x.yaml' };
    expect(externalRefs({ paths: { '/a': { get: { responses: { default: ref }, parameters: [ref] } }, '/b': ref } }).map((r) => r.path)).toEqual(['paths./a.get.responses.default', 'paths./a.get.parameters[0]', 'paths./b']);
    // a property may be called like a keyword
    expect(externalRefs({ properties: { example: ref, value: ref, properties: ref } })).toHaveLength(3);
    expect(externalRefs({ content: { 'application/json': { examples: { one: ref, two: { value: ref } } } } }).map((r) => r.path)).toEqual(['content.application/json.examples.one']);
    expect(externalRefs({ example: ref, default: ref, enum: [ref], examples: [ref] })).toEqual([]);
  });
});
