import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { describe, expect, it } from 'vitest';
import { gradeOf, scoreSpec } from '../src/modules/governance/scorecard';
import { portalOnlyRules, toSpectral, toSpectralYaml } from '../src/modules/governance/spectralExport';
import { compareVersionsDesc, diffSpecs } from '../src/modules/catalog/changelog';
import { apiToMarkdown, catalogToLlmsTxt } from '../src/modules/catalog/markdown';
import { reminderText, reminderThreshold } from '../src/modules/credentials/certReminders';
import { normalisePath } from '../src/modules/analytics/analytics.routes';
import { RULES } from '../src/modules/governance/rules';

const reference = YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));

describe('governance scorecard', () => {
  it('the reference spec scores high in every category', () => {
    const card = scoreSpec(reference);
    expect(card.overall).toBeGreaterThanOrEqual(85);
    expect(['A', 'B']).toContain(card.grade);
    expect(card.categories.security.errors).toBe(0);
  });

  it('missing security and documentation lowers the score and lists the findings, errors first', () => {
    const doc = { openapi: '3.0.3', info: { title: 'x', version: '1.0.0' }, paths: { '/items': { get: { responses: { '200': { description: 'ok' } } } } } };
    const card = scoreSpec(doc);
    expect(card.overall).toBeLessThan(60);
    expect(card.categories.security.score).toBeLessThan(100);
    expect(card.findings.length).toBeGreaterThan(0);
    expect(card.findings[0]!.severity).toBe('error');
  });

  it('a rule only costs points a limited number of times', () => {
    const props = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`field${i}`, { type: 'string' }]));
    const doc = { ...reference, components: { ...reference.components, schemas: { ...reference.components.schemas, Big: { type: 'object', properties: props } } } };
    expect(scoreSpec(doc).categories.security.score).toBeGreaterThanOrEqual(85);
  });

  it('ruleset overrides apply: a disabled rule does not count', () => {
    const doc = { openapi: '3.0.3', info: { title: 'x', version: '1.0.0' }, paths: {} };
    const all = Object.fromEntries(RULES.map((r) => [r.id, { enabled: false }]));
    expect(scoreSpec(doc, all).overall).toBe(100);
  });

  it('grades', () => expect([95, 80, 65, 45, 10].map(gradeOf)).toEqual(['A', 'B', 'C', 'D', 'E']));
});

describe('Spectral export (US-209)', () => {
  it('maps every rule except the documented portal-only ones', () => {
    const rules = toSpectral().rules;
    const exported = new Set(Object.keys(rules).map((k) => k.replace(/^portal-/, '').toUpperCase().replace(/-(NO-)?BODY$/, '')));
    for (const r of RULES) expect(exported.has(r.id) || portalOnlyRules().includes(r.id)).toBe(true);
    expect(portalOnlyRules()).toEqual(expect.arrayContaining(['SEC-003', 'SEC-004']));
  });

  it('follows the ruleset: severities and disabled rules', () => {
    const rules = toSpectral({ 'SRV-001': { severity: 'warn' }, 'OP-003': { enabled: false } }).rules;
    expect(rules['portal-srv-001'].severity).toBe('warn');
    expect(rules['portal-op-003'].severity).toBe('off');
    expect(rules['portal-op-004-body'].severity).toBe('error');
  });

  it('is valid YAML that extends spectral:oas and uses only core functions', () => {
    const text = toSpectralYaml();
    expect(text.startsWith('# Spectral ruleset')).toBe(true);
    const parsed = YAML.parse(text);
    expect(parsed.extends).toEqual([['spectral:oas', 'recommended']]);
    const core = new Set(['truthy', 'falsy', 'pattern', 'casing', 'enumeration', 'length', 'schema', 'defined', 'undefined', 'alphabetical', 'xor']);
    for (const rule of Object.values<any>(parsed.rules)) for (const t of [rule.then].flat()) expect(core.has(t.function)).toBe(true);
    expect(text).not.toContain('(?i)'); // JavaScript regex: inline flags are not supported
  });
});

describe('API changelog between versions', () => {
  const v1 = {
    paths: {
      '/accounts': { get: { summary: 'List', parameters: [{ name: 'limit', in: 'query' }], responses: { '200': {} } }, post: { requestBody: { required: true }, responses: { '201': {} } } },
      '/accounts/{id}': { get: { responses: { '200': {}, '404': {} } }, delete: { responses: { '204': {} } } },
    },
  };

  it('no changes', () => expect(diffSpecs(v1, v1)).toEqual({ added: [], removed: [], changed: [], breaking: false }));

  it('additive changes are not breaking', () => {
    const v2 = structuredClone(v1) as any;
    v2.paths['/accounts/{id}'].patch = { summary: 'Update', responses: { '200': {} } };
    v2.paths['/accounts'].get.parameters.push({ name: 'offset', in: 'query' });
    const d = diffSpecs(v1, v2);
    expect(d.added).toEqual([{ method: 'PATCH', path: '/accounts/{id}', summary: 'Update' }]);
    expect(d.changed[0]).toMatchObject({ method: 'GET', path: '/accounts', changes: ['New optional query parameter "offset"'], breaking: false });
    expect(d.breaking).toBe(false);
  });

  it('removed operations, new required parameters and removed success responses are breaking', () => {
    const v2 = structuredClone(v1) as any;
    delete v2.paths['/accounts/{id}'].delete;
    v2.paths['/accounts'].get.parameters.push({ name: 'region', in: 'query', required: true });
    v2.paths['/accounts/{id}'].get.responses = { '404': {} };
    const d = diffSpecs(v1, v2);
    expect(d.removed).toEqual([{ method: 'DELETE', path: '/accounts/{id}', summary: undefined }]);
    expect(d.changed.find((c) => c.method === 'GET' && c.path === '/accounts')!.breaking).toBe(true);
    expect(d.changed.find((c) => c.path === '/accounts/{id}')!.changes).toContain('Response 200 removed');
    expect(d.breaking).toBe(true);
  });

  it('orders versions newest first', () => expect(['1.2.0', '1.10.0', '2.0.0', '1.9.3'].sort(compareVersionsDesc)).toEqual(['2.0.0', '1.10.0', '1.9.3', '1.2.0']));
});

describe('AI-ready documentation', () => {
  it('renders an API as Markdown with base URLs, auth, operations and examples', () => {
    const md = apiToMarkdown(
      {
        id: 'abc', title: 'Customer Accounts API', version: '1.0.0', description: 'Manage accounts', spec_json: reference,
        deployments: [{ environment: 'dev', gateway_url: 'https://dev.api.example.com/customer-accounts/v1' }],
        authentication: [{ description: 'OAuth 2.0 client credentials', scopes: ['accounts.read'] }],
      },
      'https://portal.example.com',
    );
    expect(md).toContain('# Customer Accounts API (v1.0.0)');
    expect(md).toContain('- dev: https://dev.api.example.com/customer-accounts/v1');
    expect(md).toContain('OAuth 2.0 client credentials (scopes: accounts.read)');
    expect(md).toMatch(/### GET \/accounts/);
    expect(md).toContain('https://portal.example.com/catalog/abc');
  });

  it('llms.txt lists the APIs with links to their Markdown', () => {
    const txt = catalogToLlmsTxt([{ id: 'abc', title: 'Payments', version: '2.0.0', description: 'Take\npayments' }], 'https://portal.example.com');
    expect(txt.startsWith('# Tech Marvaly API Developer Portal')).toBe(true);
    expect(txt).toContain('- [Payments v2.0.0](https://portal.example.com/api/v1/catalog/abc/markdown): Take payments');
  });
});

describe('certificate expiry reminders (US-908)', () => {
  const now = new Date('2026-12-15T00:00:00Z');
  const inDays = (d: number) => new Date(now.getTime() + d * 86400000);
  it('thresholds', () => {
    expect(reminderThreshold(inDays(45), now)).toBeNull();
    expect(reminderThreshold(inDays(30), now)).toBe(30);
    expect(reminderThreshold(inDays(20), now)).toBe(30);
    expect(reminderThreshold(inDays(14), now)).toBe(14);
    expect(reminderThreshold(inDays(3), now)).toBe(7);
    expect(reminderThreshold(inDays(-1), now)).toBe(0);
  });
  it('texts point to the renewal action', () => {
    expect(reminderText('shop-app', 'prod', inDays(10), 14).title).toBe('Client certificate expires in 14 days or less: shop-app');
    expect(reminderText('shop-app', 'prod', inDays(-1), 0).body).toMatch(/expired on .*Renew client certificate/);
  });
});

describe('portal analytics', () => {
  it('replaces ids in paths and drops the query string', () => {
    expect(normalisePath('/catalog/3f2b6c1e-8a4d-4c1b-9b7a-1e2d3c4b5a69?tab=spec')).toBe('/catalog/:id');
    expect(normalisePath(undefined)).toBeNull();
  });
});
