/**
 * F1 API Design Governance: the shared standards library and its bundler (LIB-003), the library rules LIB-001 / LIB-002,
 * IDEM-001, the DATA-004 library skip, rule waivers in the lint (NOT_WAIVABLE), waiver validation and owners, the naming
 * registry (NAME-001 / NAME-002), the review checklist, the generator using the library, the samples and migration 017.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { lintSpec, NOT_WAIVABLE } from '../src/modules/governance/ruleEngine';
import { RULES } from '../src/modules/governance/rules';
import {
  bundleStandards, canonicalRef, findComponent, inLibraryComponent, libraryComponents, loadLibrary, lookalike, modifiedStandards, standardCopy,
  STANDARD_MARKER, usedStandards,
} from '../src/modules/governance/standards';
import {
  addDays, basePathOf, checklistProblems, MAX_WAIVER_DAYS, nameTokens, registryFindings, REGISTRY_RULES, REVIEW_CHECKLIST, similarity,
  waivableRules, waiverOwner, waiverProblems, type RegistryEntry,
} from '../src/modules/designgov/designgov.standard';

const ROOT = path.resolve(__dirname, '../../..');
const sample = (f: string) => YAML.parse(fs.readFileSync(path.join(ROOT, 'templates/samples', f), 'utf8'));
const LIB = 'api-standards/v1/common.yaml#/components';

/** A minimal valid spec; `extra` is merged into the document. */
function spec(extra: any = {}): any {
  const base: any = {
    openapi: '3.0.3',
    info: {
      title: 'Order Management', version: '1.0.0', description: 'Orders of the shop.',
      contact: { name: 'Team', email: 'team@example.com' },
      'x-api-metadata': { apiName: 'order-management', domain: 'sales', consumerType: 'INTERNAL', dataClassification: 'INTERNAL' },
    },
    servers: [{ url: 'https://api.example.com/sales/orders/v1' }],
    paths: {},
    components: { schemas: {} },
  };
  return { ...base, ...extra, components: { ...base.components, ...(extra.components ?? {}) } };
}
const ids = (r: { violations: { ruleId: string }[] }) => r.violations.map((v) => v.ruleId);

describe('F1 standards library', () => {
  it('loads v1/common.yaml with the agreed components', () => {
    const files = loadLibrary();
    expect(files.map((f) => `${f.version}/${f.file}`)).toContain('v1/common');
    const names = libraryComponents().map((c) => `${c.kind}.${c.name}`);
    for (const n of ['schemas.Error', 'schemas.ProblemDetails', 'schemas.Money', 'schemas.Address', 'schemas.Pagination', 'parameters.limit', 'parameters.offset',
      'parameters.idempotencyKey', 'parameters.correlationId', 'responses.BadRequest', 'responses.TooManyRequests', 'responses.ServerError', 'headers.XCorrelationId'])
      expect(names).toContain(n);
  });

  it('is itself a valid OpenAPI document and every internal $ref resolves inside the library', async () => {
    const f = loadLibrary().find((x) => x.file === 'common')!;
    const report = await lintSpec(f.doc, {}, undefined);
    expect(ids(report)).not.toContain('OAS-SCHEMA');
    expect(ids(report)).not.toContain('LIB-003');
  });

  it('finds components by any path prefix of the canonical ref', () => {
    expect(findComponent(`${LIB}/schemas/Money`)?.ref).toBe(canonicalRef('v1', 'common', 'schemas', 'Money'));
    expect(findComponent(`../../api-standards/v1/common.yaml#/components/schemas/Money`)?.name).toBe('Money');
    expect(findComponent(`${LIB}/schemas/Nope`)).toBeNull();
    expect(findComponent('#/components/schemas/Money')).toBeNull();
  });
});

describe('F1 bundler', () => {
  it('copies a referenced component (and the components it refers to) into the document, marked x-standard', () => {
    const doc = spec({ paths: { '/orders': { get: { responses: { '400': { $ref: `${LIB}/responses/BadRequest` } } } } } });
    const b = bundleStandards(doc);
    expect(b.problems).toEqual([]);
    expect(b.doc.paths['/orders'].get.responses['400'].$ref).toBe('#/components/responses/BadRequest');
    expect(b.doc.components.responses.BadRequest[STANDARD_MARKER]).toBe(canonicalRef('v1', 'common', 'responses', 'BadRequest'));
    // transitive: BadRequest refers to #/components/schemas/Error
    expect(b.doc.components.schemas.Error[STANDARD_MARKER]).toBe(canonicalRef('v1', 'common', 'schemas', 'Error'));
    expect(b.bundled.sort()).toEqual(
      [canonicalRef('v1', 'common', 'responses', 'BadRequest'), canonicalRef('v1', 'common', 'schemas', 'Error'), ...['XClientIdentifier', 'XClientCorrelationId', 'XAPIMsgRefId'].map((h) => canonicalRef('v1', 'common', 'headers', h))].sort(),
    );
    expect(usedStandards(b.doc)).toEqual(b.bundled.sort());
    // the input is not changed
    expect(doc.paths['/orders'].get.responses['400'].$ref).toBe(`${LIB}/responses/BadRequest`);
  });

  it('replaces component entries that are library refs in place, and keeps alias names', () => {
    const b = bundleStandards(spec({ components: { schemas: { Error: { $ref: `${LIB}/schemas/Error` }, Amount: { $ref: `${LIB}/schemas/Money` } } } }));
    expect(b.problems).toEqual([]);
    expect(b.doc.components.schemas.Error[STANDARD_MARKER]).toContain('/schemas/Error');
    expect(b.doc.components.schemas.Amount).toEqual({ $ref: '#/components/schemas/Money' });
    expect(b.doc.components.schemas.Money[STANDARD_MARKER]).toContain('/schemas/Money');
  });

  it('is idempotent: bundling a bundled document changes nothing', () => {
    const once = bundleStandards(spec({ components: { schemas: { Price: { type: 'object', properties: { total: { $ref: `${LIB}/schemas/Money` } } } } } })).doc;
    const twice = bundleStandards(once);
    expect(twice.problems).toEqual([]);
    expect(twice.bundled).toEqual([]);
    expect(twice.doc).toEqual(once);
  });

  it('accepts an unmarked local copy identical to the library and marks it', () => {
    const b = bundleStandards(spec({
      components: { schemas: { Money: standardCopy('schemas', 'Money'), Line: { type: 'object', properties: { price: { $ref: `${LIB}/schemas/Money` } } } } },
    }));
    expect(b.problems).toEqual([]);
    const plain = spec({ components: { schemas: { Money: (({ [STANDARD_MARKER]: _m, ...rest }) => rest)(standardCopy('schemas', 'Money')), L: { $ref: `${LIB}/schemas/Money` } } } });
    expect(bundleStandards(plain).doc.components.schemas.Money[STANDARD_MARKER]).toContain('Money');
  });

  it('LIB-003: unknown library component, wrong kind, and a clash with a different local component', () => {
    const unknown = bundleStandards(spec({ paths: { '/a': { get: { responses: { '200': { $ref: `${LIB}/responses/Nope` } } } } } }));
    expect(unknown.problems.map((p) => p.ruleId)).toEqual(['LIB-003']);
    const wrongKind = bundleStandards(spec({ components: { schemas: { Money: { $ref: `${LIB}/responses/BadRequest` } } } }));
    expect(wrongKind.problems[0].message).toMatch(/is a responses component/);
    const clash = bundleStandards(spec({ components: { schemas: { Money: { type: 'string' }, Line: { properties: { p: { $ref: `${LIB}/schemas/Money` } } } } } }));
    expect(clash.problems[0]).toMatchObject({ ruleId: 'LIB-003', severity: 'error' });
    expect(clash.problems[0].message).toMatch(/already exists and differs/);
  });

  it('does not touch $refs inside examples', () => {
    const b = bundleStandards(spec({ components: { schemas: { X: { type: 'object', example: { $ref: `${LIB}/schemas/Nope` } } } } }));
    expect(b.problems).toEqual([]);
  });

  it('LIB-003 blocks the upload and is never waivable', async () => {
    const doc = spec({ paths: { '/a': { get: { responses: { '200': { $ref: `${LIB}/responses/Nope` } } } } } });
    const r = await lintSpec(doc, {}, undefined, { waivers: [{ id: 'w1', ruleId: 'LIB-003', pathPrefix: null, validTo: '2099-01-01' }] });
    expect(r.valid).toBe(false);
    expect(r.violations.find((v) => v.ruleId === 'LIB-003')?.waived).toBeUndefined();
  });
});

describe('F1 library rules', () => {
  it('LIB-001 finds re-invented Money / Address / ProblemDetails, not the library copies', async () => {
    expect(lookalike({ properties: { amount: {}, currency: {} } })).toBe('Money');
    expect(lookalike({ properties: { street: {}, city: {}, postcode: {} } })).toBe('Address');
    expect(lookalike({ properties: { type: {}, title: {}, status: {}, detail: {} } })).toBe('ProblemDetails');
    expect(lookalike({ properties: { amount: {}, note: {} } })).toBeNull();
    const r = await lintSpec(spec({ components: { schemas: { Price: { type: 'object', properties: { amount: { type: 'string' }, currency: { type: 'string' } } }, Line: { properties: { m: { $ref: `${LIB}/schemas/Money` } } } } } }));
    const lib1 = r.violations.filter((v) => v.ruleId === 'LIB-001');
    expect(lib1.map((v) => v.path)).toEqual(['components.schemas.Price']);
  });

  it('LIB-002 flags a modified library copy and a marker naming an unknown component', () => {
    const changed = { ...standardCopy('schemas', 'Money'), description: 'changed' };
    const doc = spec({ components: { schemas: { Money: changed, Ghost: { type: 'string', [STANDARD_MARKER]: `${'api-standards/v1/common.yaml'}#/components/schemas/Ghost` } } } });
    const m = modifiedStandards(doc);
    expect(m).toEqual([
      { path: 'components.schemas.Money', ref: canonicalRef('v1', 'common', 'schemas', 'Money'), reason: 'modified' },
      { path: 'components.schemas.Ghost', ref: 'api-standards/v1/common.yaml#/components/schemas/Ghost', reason: 'unknown' },
    ]);
  });

  it('IDEM-001 asks for an Idempotency-Key on POST 201, satisfied by the library parameter', async () => {
    const op = (params?: any[]) => spec({ paths: { '/orders': { post: { operationId: 'createOrder', ...(params ? { parameters: params } : {}), responses: { '201': { description: 'Created' } } } } } });
    expect(ids(await lintSpec(op()))).toContain('IDEM-001');
    expect(ids(await lintSpec(op([{ $ref: `${LIB}/parameters/idempotencyKey` }])))).not.toContain('IDEM-001');
    expect(ids(await lintSpec(op([{ name: 'idempotency-key', in: 'header', schema: { type: 'string', maxLength: 64 } }])))).not.toContain('IDEM-001');
  });

  it('DATA-004 does not ask to mark fields inside library components (Address is marked where it is used)', async () => {
    const doc = spec({ components: { schemas: { Customer: { type: 'object', properties: { address: { $ref: `${LIB}/schemas/Address` } } } } } });
    const r = await lintSpec(doc);
    expect(r.violations.filter((v) => v.ruleId === 'DATA-004' && v.path.startsWith('components.schemas.Address'))).toEqual([]);
    expect(inLibraryComponent(bundleStandards(doc).doc, 'components.schemas.Address.properties.city')).toBe(true);
    expect(inLibraryComponent(bundleStandards(doc).doc, 'components.schemas.Customer.properties.address')).toBe(false);
  });

  it('every new rule has a guideline reference and a waiver owner', () => {
    for (const id of ['LIB-001', 'LIB-002', 'IDEM-001']) {
      const r = RULES.find((x) => x.id === id)!;
      expect(r.guideline).toMatch(/^Design §12/);
      expect(waiverOwner(id)).toBe('ARCHITECT');
    }
  });
});

describe('F1 rule waivers in the lint', () => {
  const doc = () => spec({ paths: { '/orders': { post: { operationId: 'createOrder', responses: { '201': { description: 'Created' } } } }, '/carts': { post: { operationId: 'createCart', responses: { '201': { description: 'Created' } } } } } });

  it('a waiver covers matching findings: shown, marked, not counted', async () => {
    const plain = await lintSpec(doc());
    const waived = await lintSpec(doc(), {}, undefined, { waivers: [{ id: 'w1', ruleId: 'IDEM-001', pathPrefix: null, validTo: '2099-01-01' }], rulesetVersion: 3 });
    const idem = waived.violations.filter((v) => v.ruleId === 'IDEM-001');
    expect(idem).toHaveLength(2);
    expect(idem.every((v) => v.waived?.id === 'w1')).toBe(true);
    expect(waived.warnCount).toBe(plain.warnCount - 2);
    expect(waived.waivedCount).toBe(2);
    expect(waived.rulesetVersion).toBe(3);
  });

  it('a path prefix limits the waiver', async () => {
    const r = await lintSpec(doc(), {}, undefined, { waivers: [{ id: 'w2', ruleId: 'IDEM-001', pathPrefix: 'paths./orders', validTo: '2099-01-01' }] });
    const idem = r.violations.filter((v) => v.ruleId === 'IDEM-001');
    expect(idem.filter((v) => v.waived)).toHaveLength(1);
    expect(idem.find((v) => !v.waived)?.path).toMatch(/carts/);
  });

  it('extra (registry) findings can be waived too; PARSE / OAS-SCHEMA / LIB-003 never', async () => {
    const r = await lintSpec(doc(), {}, undefined, {
      extra: [{ ruleId: 'NAME-001', severity: 'warn', message: 'similar', path: 'info.x-api-metadata.apiName' }],
      waivers: [{ id: 'w3', ruleId: 'NAME-001', pathPrefix: null, validTo: '2099-01-01' }],
    });
    expect(r.violations.find((v) => v.ruleId === 'NAME-001')?.waived?.id).toBe('w3');
    expect(NOT_WAIVABLE).toEqual(['PARSE', 'OAS-SCHEMA', 'LIB-003']);
    expect(waivableRules().map((x) => x.id)).not.toContain('LIB-003');
    expect(waivableRules().map((x) => x.id)).toEqual(expect.arrayContaining(['IDEM-001', 'NAME-001', 'NAME-002']));
  });
});

describe('F1 waiver validation and owners', () => {
  const today = '2026-12-21';
  const ok = { apiName: 'order-management', ruleId: 'IDEM-001', validTo: '2027-03-01' };
  it('accepts a valid request', () => expect(waiverProblems(ok, today)).toEqual([]));
  it('rejects past, today and more than 180 days', () => {
    expect(waiverProblems({ ...ok, validTo: today }, today)).toHaveLength(1);
    expect(waiverProblems({ ...ok, validTo: '2026-01-01' }, today)).toHaveLength(1);
    expect(waiverProblems({ ...ok, validTo: addDays(today, MAX_WAIVER_DAYS) }, today)).toEqual([]);
    expect(waiverProblems({ ...ok, validTo: addDays(today, MAX_WAIVER_DAYS + 1) }, today)[0]).toMatch(/180/);
  });
  it('rejects unwaivable or unknown rules and bad names', () => {
    expect(waiverProblems({ ...ok, ruleId: 'LIB-003' }, today)[0]).toMatch(/cannot be waived/);
    expect(waiverProblems({ ...ok, ruleId: 'OAS-SCHEMA' }, today)[0]).toMatch(/cannot be waived/);
    expect(waiverProblems({ ...ok, ruleId: 'NOPE-1' }, today)[0]).toMatch(/cannot be waived/);
    expect(waiverProblems({ ...ok, apiName: 'Order Management' }, today)[0]).toMatch(/apiName/);
  });
  it('DATA decides DATA-*, SECURITY the security rules, ARCHITECT the rest', () => {
    expect(waiverOwner('DATA-004')).toBe('DATA');
    const sec = RULES.find((r) => r.category === 'security' && !r.id.startsWith('DATA-'));
    expect(sec && waiverOwner(sec.id)).toBe('SECURITY');
    expect(waiverOwner('NAME-001')).toBe('ARCHITECT');
    expect(waiverOwner('IDEM-001')).toBe('ARCHITECT');
  });
});

describe('F1 naming registry', () => {
  const reg = (over: Partial<RegistryEntry>): RegistryEntry => ({
    id: 'x', name: 'customer-accounts', title: 'Customer Accounts', version: '1.0.0', status: 'APPROVED', domain: 'customer', basePath: '/customer/accounts/v1', resources: [], versions: ['1.0.0'],
    ...over,
  } as RegistryEntry);
  it('tokens ignore stop words and plurals', () => {
    expect(nameTokens('Customer Accounts API')).toEqual(['customer', 'account']);
    expect(similarity('customer-accounts', 'customer-account-service')).toBe(1);
    expect(similarity('customer-accounts', 'order-management')).toBe(0);
  });
  it('NAME-001: similar name or same title; never the API itself', () => {
    const doc = spec({ info: { ...spec().info, title: 'Customer Accounts', 'x-api-metadata': { ...spec().info['x-api-metadata'], apiName: 'customer-account-service' } } });
    expect(registryFindings(doc, [reg({})]).map((f) => f.ruleId)).toEqual(['NAME-001']);
    const self = spec({ info: { ...spec().info, 'x-api-metadata': { ...spec().info['x-api-metadata'], apiName: 'customer-accounts' } } });
    expect(registryFindings(self, [reg({})])).toEqual([]);
  });
  it('NAME-002: same base path', () => {
    const doc = spec({ servers: [{ url: 'https://api.example.com/customer/accounts/v1' }] });
    expect(basePathOf(doc)).toBe('/customer/accounts/v1');
    expect(registryFindings(doc, [reg({ name: 'legacy-thing', title: 'Legacy' })]).map((f) => f.ruleId)).toEqual(['NAME-002']);
    expect(REGISTRY_RULES.map((r) => r.id)).toEqual(['NAME-001', 'NAME-002']);
  });
});

describe('F1 review checklist', () => {
  const all = REVIEW_CHECKLIST.map((i) => i.id);
  it('has the nine agreed items', () => {
    expect(all).toEqual(['consumer-fit', 'resource-model', 'naming-versioning', 'error-model', 'limits-pagination', 'security-scopes', 'data-classification', 'library-reuse', 'examples']);
  });
  it('every item is needed to approve; none to request changes or reject', () => {
    expect(checklistProblems('APPROVED', all)).toEqual([]);
    expect(checklistProblems('APPROVED', all.slice(1))[0]).toMatch(/Consumer need/);
    expect(checklistProblems('APPROVED', undefined)).toHaveLength(1);
    expect(checklistProblems('CHANGES_REQUESTED', [])).toEqual([]);
    expect(checklistProblems('REJECTED', undefined)).toEqual([]);
  });
});

describe('F1 samples and generator', () => {
  it('the reference sample and the blank template lint clean and use the library', async () => {
    for (const f of ['customer-accounts-v1.yaml', 'api-design-template.yaml']) {
      const r = await lintSpec(sample(f));
      expect(r.errorCount, f).toBe(0);
      expect(r.violations.filter((v) => v.ruleId.startsWith('LIB-') || v.ruleId === 'IDEM-001'), f).toEqual([]);
      expect(r.standards?.length ?? 0, f).toBeGreaterThan(5);
    }
  });
  it('the portal-web copies of the samples are identical to templates/samples', () => {
    for (const f of ['customer-accounts-v1.yaml', 'api-design-template.yaml'])
      expect(fs.readFileSync(path.join(ROOT, 'apps/portal-web/public/samples', f), 'utf8'), f).toBe(fs.readFileSync(path.join(ROOT, 'templates/samples', f), 'utf8'));
  });
  it('standardCopy returns a marked copy and throws on a missing component', () => {
    expect(standardCopy('schemas', 'Error')[STANDARD_MARKER]).toBe(canonicalRef('v1', 'common', 'schemas', 'Error'));
    expect(() => standardCopy('schemas', 'Nope')).toThrow(/missing/);
  });
  it('the spec generator takes Error, parameters and responses from the library', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/modules/specgen/specBuilder.ts'), 'utf8');
    expect(src).toMatch(/standardCopy\('schemas', 'Error'\)/);
    expect(src).toMatch(/idempotencyKey/);
  });
});

describe('F1 migration 017', () => {
  const sql = fs.readFileSync(path.resolve(__dirname, '../src/db/migrations/017_design_governance.sql'), 'utf8');
  it('creates the waiver register with the agreed states and owners and one open waiver per scope', () => {
    expect(sql).toMatch(/CREATE TABLE rule_waivers/);
    for (const s of ['REQUESTED', 'APPROVED', 'REJECTED', 'REVOKED', 'EXPIRED', 'ARCHITECT', 'SECURITY', 'DATA']) expect(sql).toContain(`'${s}'`);
    expect(sql).toMatch(/CREATE UNIQUE INDEX rule_waivers_open/);
  });
  it('stores the review checklist with the design review', () => expect(sql).toMatch(/ALTER TABLE design_reviews ADD COLUMN checklist jsonb/));
});
