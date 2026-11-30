import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { lintSpec } from '../src/modules/governance/ruleEngine';

const sample = () => YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));

describe('governance rule engine', () => {
  it('accepts the reference specification', async () => {
    const r = await lintSpec(sample());
    expect(r.violations.filter((v) => v.severity === 'error')).toEqual([]);
    expect(r.valid).toBe(true);
  });

  it('blocks verbs in paths, http servers and missing mTLS for partner APIs', async () => {
    const doc = sample();
    doc.paths['/get-accounts'] = doc.paths['/accounts'];
    doc.servers = [{ url: 'http://api.example.com/customer-accounts/v1' }];
    delete doc['x-mtls-required'];
    const r = await lintSpec(doc);
    const ids = r.violations.map((v) => v.ruleId);
    expect(r.valid).toBe(false);
    expect(ids).toEqual(expect.arrayContaining(['PATH-003', 'SRV-001', 'SEC-003']));
  });

  it('honours ruleset overrides', async () => {
    const doc = sample();
    doc.paths['/Accounts'] = doc.paths['/accounts'];
    delete doc.paths['/accounts'];
    const r = await lintSpec(doc, { 'PATH-001': { severity: 'warn' } });
    expect(r.violations.find((v) => v.ruleId === 'PATH-001')?.severity).toBe('warn');
  });
});
