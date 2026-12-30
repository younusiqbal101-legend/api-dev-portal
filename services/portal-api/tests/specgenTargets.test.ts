/**
 * YAML generator with target specifications: reading OpenAPI 3.0 / 3.1, Swagger 2.0 and API documents, pass-through and
 * standard builds (same resources as the target, APIM errors, security, data governance), matching with the requirement
 * documents, the confirmation of the resources and the relaxed naming rules of pass-through APIs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { analyzeHeuristically } from '../src/modules/specgen/analyzers/heuristicAnalyzer';
import { buildFromTarget, coverageOf, EMPTY_CONTEXT, sampleOf, type TargetContext } from '../src/modules/specgen/targetBuilder';
import { applyPlan, matchDocuments, planOf } from '../src/modules/specgen/planner';
import { findOperations, parseStructured, readDocument, readOpenApi, schemaFromSample, type TargetApi } from '../src/modules/specgen/targetSpec';
import { matchField, DEFAULT_ALIASES } from '../src/modules/specgen/dataGovernance';
import { GenerationInput, ResourcePlan } from '../src/modules/specgen/specgen.schema';
import { lintSpec } from '../src/modules/governance/ruleEngine';

const SAMPLES = path.join(__dirname, '../../../templates/samples/spec-generation');
const WEB_SAMPLES = path.join(__dirname, '../../../apps/portal-web/public/samples/spec-generation');
const TYPES: Record<string, any> = { '01': 'BRD', '02': 'USER_STORIES', '03': 'SOLUTION_DESIGN' };
const docs = () => fs.readdirSync(SAMPLES).filter((f) => f.endsWith('.md')).map((f) => ({ fileName: f, docType: TYPES[f.slice(0, 2)], text: fs.readFileSync(path.join(SAMPLES, f), 'utf8') }));
const input = (over: Record<string, unknown> = {}) =>
  GenerationInput.parse({ title: 'Partner Order Fulfilment', consumerType: 'PARTNER', dataClassification: 'INTERNAL', domain: 'order', ownerTeam: 'partner-channel', contactName: 'API Team', contactEmail: 'api@company.com', ...over });
const meta = () => ({ jobId: 'test', analyzer: 'test', sources: ['t.yaml'] });
const sample = (name: string) => {
  const f = path.join(SAMPLES, 'target', name);
  return readOpenApi(name, parseStructured(name, fs.readFileSync(f, 'utf8'))!);
};
const orders = () => sample('order-management-target.yaml');
const shipments = () => sample('shipment-tracking-target.yaml');
const target = (paths: any, extra: any = {}): TargetApi => readOpenApi('t.yaml', JSON.parse(JSON.stringify({ openapi: '3.0.1', info: { title: 'Customer Service', version: '1' }, servers: [{ url: 'https://crm.internal/base' }], paths, ...extra })));
const ok = (schema: any = { type: 'object', properties: { id: { type: 'string' } } }) => ({ '200': { description: 'ok', content: { 'application/json': { schema } } } });
const build = (t: TargetApi, over: Record<string, unknown> = {}, ctx: TargetContext = EMPTY_CONTEXT) => buildFromTarget(t, ctx, input(over), meta());
const errorsOf = async (yaml: string) => (await lintSpec(YAML.parse(yaml))).violations.filter((v) => v.severity === 'error');
const opsOf = (doc: any) => Object.entries<any>(doc.paths).flatMap(([p, item]) => Object.entries<any>(item).filter(([v]) => v !== 'parameters').map(([v, op]) => ({ path: p, verb: v, op })));

describe('reading target specifications', () => {
  it('reads Swagger 2.0: base path, bodies, headers and authentication', () => {
    const t = orders();
    expect(t).toMatchObject({ format: 'Swagger 2.0', host: 'sap-orders.internal.company.com', basePath: '/sap/opu/odata/sap/API_SALES_ORDER_SRV/api/v1' });
    expect(t.operations.map((o) => `${o.method} ${o.path}`)).toEqual([
      'GET /orders', 'POST /orders', 'GET /orders/{order_id}', 'PUT /orders/{order_id}', 'POST /orders/{order_id}/cancelOrder', 'POST /orders/{order_id}/lines', 'GET /getOrderMilestones/{order_id}',
    ]);
    expect(t.operations[0].sourcePath).toBe('/api/v1/orders');
    expect(t.operations[0].parameters.map((p) => p.name)).toEqual(['order_status']); // Authorization is not part of the contract
    expect(t.authentication).toEqual(['OAuth 2.0 (application)']);
    expect(t.schemas).not.toHaveProperty('sap_fault'); // error payloads are not read
  });

  it('converts OpenAPI 3.1 schemas to 3.0', async () => {
    const t = readOpenApi('n.yaml', {
      openapi: '3.1.0', info: { title: 'Customer Service', version: '1' }, servers: [{ url: 'https://{env}.crm.internal/x', variables: { env: { default: 'prod' } } }],
      paths: { '/customers': { get: { responses: ok({ type: 'object', properties: { nick: { type: ['string', 'null'], examples: ['joe'] }, kind: { const: 'A' }, age: { type: 'integer', exclusiveMinimum: 0 }, either: { type: ['string', 'integer'] }, ref: { anyOf: [{ $ref: '#/components/schemas/Deep/properties/inner' }, { type: 'null' }] }, p: { patternProperties: { x: {} } } } }) } } },
      components: { schemas: { Deep: { type: 'object', properties: { inner: { type: 'object', properties: { a: { type: 'string' } } } } } } },
    });
    expect(t.format).toBe('OpenAPI 3.1');
    expect(t.host).toBe('prod.crm.internal');
    const props = (t.operations[0].responses['200'].content!['application/json'].schema as any).properties;
    expect(props.nick).toEqual({ type: 'string', nullable: true, example: 'joe' });
    expect(props.kind).toEqual({ enum: ['A'] });
    expect(props.age).toEqual({ type: 'integer', minimum: 0, exclusiveMinimum: true });
    expect(props.ref).toEqual({ nullable: true, anyOf: [{ $ref: '#/components/schemas/inner' }] });
    expect(t.notes.join()).toMatch(/patternProperties/);
    for (const buildMode of ['PASS_THROUGH', 'STANDARD']) expect(await errorsOf(build(t, { buildMode }).yaml)).toEqual([]);
  });

  it('refuses references to other files or URLs, broken files and other formats', () => {
    expect(() => target({ '/a': { get: { responses: ok({ $ref: 'file:///etc/passwd' }) } } })).toThrow(/refers to other files \(file:\/\/\/etc\/passwd\)/);
    expect(() => target({ '/a': { get: { responses: ok({ $ref: '#/components/schemas/Nope' }) } } })).toThrow(/does not exist/);
    expect(() => target({})).toThrow(/no operations/);
    expect(() => parseStructured('x.json', '{"info": {}}')).toThrow(/not an OpenAPI/);
    expect(() => parseStructured('x.yaml', 'openapi: [3.0.0')).toThrow(/not valid YAML/);
    expect(parseStructured('notes.md', 'The openapi file follows')).toBeNull();
    expect(parseStructured('spec.txt', 'openapi: 3.0.0\npaths: {}')).not.toBeNull();
  });

  it('reads operations and JSON samples from an API document without copying sample values', () => {
    const t = readDocument('Loan target API.docx', `Base URL: https://loans.internal.company.com/loan/api
GET /customers/{custId}/loans – Lists the loans of a customer
Response:
[ { "loan_no": "L-77", "holder_name": "Jane Real", "opened": "2024-02-01", "amount": 12.5 } ]
| POST | /loans |
Request body: { "holder_name": "Jane Real", "terms": { "months": 12 } }
Response 201: { "loan_no": "L-78" }
Error response 400: { "err": "x" }
DELETE https://loans.internal.company.com/loans/:loanNo
See GET /customers/<custId>/loans for the list.`);
    expect(t.operations.map((o) => `${o.method} ${o.path}`)).toEqual(['GET /customers/{custId}/loans', 'POST /loans', 'DELETE /loans/{loanNo}']);
    expect(t).toMatchObject({ host: 'loans.internal.company.com', basePath: '/loan/api', format: 'Document', title: 'Loan' });
    expect(t.operations[0].responses['200'].content!['application/json'].schema).toEqual({ type: 'array', items: { type: 'object', properties: { loan_no: { type: 'string' }, holder_name: { type: 'string' }, opened: { type: 'string', format: 'date' }, amount: { type: 'number' } } } });
    expect(t.operations[1].requestBody!.content['application/json'].schema.properties.terms).toEqual({ type: 'object', properties: { months: { type: 'integer' } } });
    expect(t.operations[1].responses).toHaveProperty('201');
    expect(build(t).yaml).not.toMatch(/Jane|L-7/);
    expect(() => readDocument('x.pdf', 'nothing here')).toThrow(/no operations found/);
  });

  it('finds path-first tables and ignores duplicates', () => {
    expect(findOperations('/orders | GET\n/orders/{id} | DELETE\n/orders/{x} | DELETE').map((o) => `${o.method} ${o.path}`)).toEqual(['GET /orders', 'DELETE /orders/{id}']);
    // table cells of a Word document, one per line, in both column orders
    expect(findOperations('Method\n\nPath\n\nGET\n\n/orders\n\nPOST\n\n/orders\n').map((o) => `${o.method} ${o.path}`)).toEqual(['GET /orders', 'POST /orders']);
    expect(findOperations('/orders\n\nList\n\nGET\n\n/orders/{id}\n\nRead\n\nPUT').map((o) => `${o.method} ${o.path}`)).toEqual(['GET /orders', 'PUT /orders/{id}']);
    expect(schemaFromSample({ a: null, b: [] })).toEqual({ type: 'object', properties: { a: { nullable: true }, b: { type: 'array', items: {} } } });
  });
});

describe('pass-through APIs', () => {
  it('keeps paths and success payloads, replaces every failure by the APIM standard error', async () => {
    const t = orders();
    const b = build(t, { buildMode: 'PASS_THROUGH' });
    expect(Object.keys(b.doc.paths)).toEqual(['/orders', '/orders/{orderId}', '/orders/{orderId}/cancelOrder', '/orders/{orderId}/lines', '/getOrderMilestones/{orderId}']);
    expect(Object.keys(b.doc.components.schemas.order.properties)).toEqual(['order_number', 'partner_reference', 'order_status', 'requested_delivery_date', 'total_amount', 'currency', 'contact_name', 'contact_email', 'delivery_address', 'order_lines']);
    expect(b.doc.paths['/orders'].get.parameters[0].name).toBe('order_status');
    // structure identical to the target apart from the markers
    const strip = (x: any): any => (Array.isArray(x) ? x.map(strip) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith('x-')).map(([k, v]) => [k, strip(v)])) : x);
    for (const n of ['order', 'order_create', 'order_line', 'milestone', 'delivery_address']) expect(strip(b.doc.components.schemas[n])).toEqual(t.schemas[n]);
    for (const { op } of opsOf(b.doc))
      for (const [code, r] of Object.entries<any>(op.responses).filter(([c]) => /^[45]/.test(c))) {
        const resolved = r.$ref ? b.doc.components.responses[r.$ref.split('/').pop()] : r;
        expect(resolved.content['application/json'].schema.$ref, code).toBe('#/components/schemas/Error');
      }
    expect(b.yaml).not.toMatch(/fault_code|sap_fault/);
    expect(await errorsOf(b.yaml)).toEqual([]);
    const warned = (await lintSpec(YAML.parse(b.yaml))).violations.filter((v) => /pass-through API/.test(v.message));
    expect(new Set(warned.map((v) => v.ruleId))).toEqual(new Set(['PATH-001', 'SCHEMA-001']));
  });

  it('writes complete examples, scopes named after the resource and only the parameters it uses', () => {
    const { doc } = build(orders(), { buildMode: 'PASS_THROUGH' });
    const [order] = doc.paths['/orders'].get.responses['200'].content['application/json'].example;
    expect(order.order_lines[0]).toEqual({ line_number: 1, product_code: expect.any(String), quantity: 1, unit_price: 10.5 });
    expect(doc.paths['/getOrderMilestones/{orderId}'].get.security).toEqual([{ oauth2: ['order-milestones.read'] }]);
    expect(Object.keys(doc.components.parameters)).toEqual(['clientIdentifier', 'clientCorrelationId']);
  });

  it('stays fast on odd documents', () => {
    const start = Date.now();
    for (const t of ['GET /' + '{a'.repeat(60_000), 'GET '.repeat(50_000), '/a'.repeat(100_000)]) findOperations(t);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('matches a list that is addressed by its parent', () => {
    const analysis = analyzeHeuristically(docs(), input());
    const m = matchDocuments(analysis, [orders(), shipments()]);
    expect(m.contexts[0].operations['GET /api/v1/getOrderMilestones/{order_id}'].refs).toEqual(['US-203']);
    expect(m.openQuestions.join()).toMatch(/US-304.*US-302/);
    expect(m.openQuestions.join()).not.toMatch(/US-203/);
  });

  it('leaves recursive objects out of examples', () => {
    const schemas: any = { Node: { type: 'object', properties: { id: { type: 'integer' }, parent: { $ref: '#/components/schemas/Node' }, children: { type: 'array', items: { $ref: '#/components/schemas/Node' } } } }, Loop: { type: 'array', items: { $ref: '#/components/schemas/Loop' } } };
    expect(JSON.stringify(sampleOf({ $ref: '#/components/schemas/Node' }, schemas))).not.toMatch(/\{\}/);
    expect(() => sampleOf({ $ref: '#/components/schemas/Loop' }, schemas)).not.toThrow();
  });

  it("keeps the target's own error schema out and its other codes in", async () => {
    const b = build(shipments(), { buildMode: 'PASS_THROUGH' });
    expect(b.doc.components.schemas.Error.required).toEqual(expect.arrayContaining(['code', 'message', 'correlationId']));
    expect(b.doc.paths['/shipments/{shipmentId}'].get.responses['503'].content['application/json'].schema.$ref).toMatch(/Error$/);
    expect(await errorsOf(b.yaml)).toEqual([]);
  });

  it('only relaxes naming of what comes from the target', async () => {
    const doc = YAML.parse(build(orders(), { buildMode: 'PASS_THROUGH' }).yaml);
    doc.components.schemas.Mine = { type: 'object', properties: { my_field: { type: 'string', maxLength: 5 } } };
    doc.paths['/getThings'] = JSON.parse(JSON.stringify(doc.paths['/orders']));
    doc.paths['/getThings'].get.operationId = 'things';
    doc.paths['/getThings'].post.operationId = 'thingsPost';
    doc['x-mtls-required'] = false;
    const errs = (await lintSpec(doc)).violations.filter((v) => v.severity === 'error').map((v) => v.ruleId);
    expect(errs).toEqual(expect.arrayContaining(['SCHEMA-001', 'PATH-001', 'SEC-003']));
    const standard = YAML.parse(build(orders(), { buildMode: 'PASS_THROUGH' }).yaml);
    standard.info['x-api-metadata'].buildMode = 'STANDARD';
    expect((await lintSpec(standard)).valid).toBe(false);
  });
});

describe('standard APIs from a target specification', () => {
  it('has the same number of resources with guideline names', async () => {
    const t = orders();
    const b = build(t);
    expect(opsOf(b.doc)).toHaveLength(t.operations.length);
    expect(Object.keys(b.doc.paths)).toEqual(['/orders', '/orders/{orderId}', '/orders/{orderId}/cancel-order', '/orders/{orderId}/lines', '/order-milestones/{orderId}']);
    expect(b.doc.components.schemas.Order.properties.partnerReference).toMatchObject({ type: 'string', maxLength: 35, 'x-target-name': 'partner_reference' });
    expect(b.doc.components.schemas.Order.required).toEqual(['orderNumber', 'partnerReference']);
    expect(b.doc.components.schemas.Order.properties.deliveryAddress).toEqual({ allOf: [{ $ref: '#/components/schemas/Address' }], 'x-target-fields': { addressLine1: 'street_name', city: 'city', postalCode: 'postal_code', country: 'country' }, 'x-target-name': 'delivery_address', 'x-pii': true, 'x-data-term': 'customer.address' });
    expect(b.doc.paths['/orders'].get.parameters.map((p: any) => p.name ?? p.$ref.split('/').pop())).toEqual(['orderStatus', 'limit', 'offset', 'clientIdentifier', 'clientCorrelationId']);
    expect(b.doc.paths['/orders'].post.parameters[0].$ref).toMatch(/idempotencyKey/);
    expect(b.doc.paths['/orders'].post.requestBody.content['application/json'].example).toHaveProperty('partnerReference');
    const report = await lintSpec(YAML.parse(b.yaml));
    expect(report.violations).toEqual([]);
    const c = coverageOf(b.doc, t);
    expect(c).toMatchObject({ targetCount: 7, generatedCount: 7, missing: [], added: [] });
  });

  it('never merges or loses operations of RPC-style targets', async () => {
    const post = (id: string) => ({ post: { operationId: id, requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { ID: { type: 'string' } } } } } }, responses: ok() } });
    const t = target({
      '/createCustomer': post('createCustomer'), '/updateCustomer': post('updateCustomer'), '/deleteCustomer': post('deleteCustomer'), '/removeCustomer': post('removeCustomer'), '/removecustomer/': post('remove2'),
      '/customer/get/{id}': { get: { responses: ok() } }, '/customer/{customer_id}': { get: { operationId: 'get customer', responses: ok() }, patch: { responses: {} } }, '/create': post('create'),
    });
    for (const buildMode of ['STANDARD', 'PASS_THROUGH']) {
      const b = build(t, { buildMode });
      expect(opsOf(b.doc), buildMode).toHaveLength(9);
      expect(coverageOf(b.doc, t).missing).toEqual([]);
      expect(new Set(opsOf(b.doc).map((o) => o.op.operationId)).size).toBe(9);
      expect(await errorsOf(b.yaml), buildMode).toEqual([]);
    }
  });

  it('keeps recursive schemas, renames colliding fields and reports what the target does not describe', async () => {
    const t = target(
      { '/nodes/{id}/nodes/{id2}': { get: { responses: ok({ $ref: '#/components/schemas/tree_node' }) } }, '/ping': { get: { responses: { '200': { description: 'ok' } } }, options: { responses: {} } }, '/jobs': { post: { responses: { default: { description: 'd' } } } } },
      { components: { schemas: { tree_node: { type: 'object', required: ['node_id'], properties: { node_id: { type: 'string' }, nodeId: { type: 'string' }, children: { type: 'array', items: { $ref: '#/components/schemas/tree_node' } } } } } } },
    );
    const b = build(t);
    expect(Object.keys(b.doc.components.schemas.TreeNode.properties)).toEqual(['nodeId', 'nodeId2', 'children']);
    expect(b.openQuestions.join('\n')).toMatch(/No standard payload could be derived for GET \/ping \(response\)/);
    expect(b.assumptions.join('\n')).toMatch(/POST \/jobs: the target reports only an outcome/);
    expect(b.assumptions.join('\n')).toMatch(/OPTIONS \/ping: not generated/);
    expect((await errorsOf(b.yaml)).map((v) => v.ruleId)).toEqual(['SCHEMA-003']);
    expect(() => sampleOf({ $ref: '#/components/schemas/TreeNode' }, b.doc.components.schemas)).not.toThrow();
  });

  it('blocks sensitive parameters instead of hiding them', async () => {
    const t = target({ '/cards/{card_number}': { get: { parameters: [{ name: 'card_number', in: 'path', required: true, schema: { type: 'string' } }], responses: ok() } } });
    const b = build(t);
    expect(b.openQuestions.join()).toMatch(/SEC-005/);
    expect((await errorsOf(b.yaml)).map((v) => v.ruleId)).toContain('SEC-005');
  });
});

describe('security and data governance by consumer', () => {
  it.each([
    ['PARTNER', 'OAUTH2_CC'], ['EXTERNAL', 'OAUTH2_CC'], ['BROWSER_APP', 'OAUTH2_CC'], ['INTERNAL', 'JWT'], ['INTERNAL', 'API_KEY'],
  ])('%s / %s: both build types comply and the target authentication never leaks', async (consumerType, internalAuth) => {
    for (const buildMode of ['PASS_THROUGH', 'STANDARD'])
      for (const t of [orders(), shipments()]) {
        const b = build(t, { consumerType, internalAuth, buildMode });
        expect(await errorsOf(b.yaml)).toEqual([]);
        expect(b.doc['x-mtls-required']).toBe(['PARTNER', 'EXTERNAL'].includes(consumerType) ? true : undefined);
        expect(Object.keys(b.doc.components.securitySchemes)).toHaveLength(1);
        expect(b.doc.components.securitySchemes).not.toHaveProperty('hubKey');
      }
  });

  it('marks personal data, raises the classification and asks before it goes to partners or the public', () => {
    const b = build(orders(), { consumerType: 'EXTERNAL', dataClassification: 'PUBLIC', buildMode: 'PASS_THROUGH' });
    expect(b.doc.components.schemas.order.properties.contact_email).toMatchObject({ 'x-pii': true, 'x-data-term': 'customer.email' });
    expect(b.doc.info['x-api-metadata'].dataClassification).toBe('CONFIDENTIAL');
    expect(b.doc['x-generation'].securityReviewRequired).toBe(true);
    expect(b.openQuestions.join()).toMatch(/Public third parties will receive personal data: contact_email/);
    expect(build(orders(), { consumerType: 'INTERNAL' }).openQuestions.join()).not.toMatch(/will receive personal data/);
    const r = build(target({ '/people': { get: { responses: ok({ type: 'object', properties: { national_id: { type: 'string' }, isMobile: { type: 'boolean' } } }) } } }), { dataClassification: 'INTERNAL' });
    expect(r.doc.info['x-api-metadata'].dataClassification).toBe('RESTRICTED');
    expect(r.yaml).toMatch(/isMobile:\n\s+type: boolean\n(?!\s+x-pii)/);
  });

  it('matches field names by their last words', () => {
    expect(matchField('cust_mobile_number', DEFAULT_ALIASES)).toMatchObject({ personal: true, term: { term: 'customer.phone' } });
    expect(matchField('order_status', DEFAULT_ALIASES)).toEqual({ personal: false });
  });
});

describe('requirement documents with target specifications', () => {
  it('links the user stories to the target operations and lists what the target does not offer', () => {
    const bp = analyzeHeuristically(docs(), input());
    const m = matchDocuments(bp, [orders(), shipments()]);
    expect(m.uncovered).toEqual([]);
    expect(m.contexts.map((c) => c.integrationPoint)).toEqual(['Order Management', 'Shipment Tracking']);
    const o = m.contexts[0].operations;
    expect(o['POST /api/v1/orders'].refs).toEqual(['US-101']);
    expect(o['GET /api/v1/orders'].refs).toEqual(['US-202']);
    expect(o['GET /api/v1/orders/{order_id}'].refs).toEqual(['US-201']);
    expect(o['POST /api/v1/orders/{order_id}/cancelOrder'].refs).toEqual(['US-303']);
    expect(m.openQuestions.join()).toMatch(/US-304 \(confirm order\)/);
    const b = build(orders(), {}, m.contexts[0]);
    expect(b.apiName).toBe('order-management');
    expect(b.traceability).toEqual(expect.arrayContaining([expect.objectContaining({ ref: 'US-303', operationId: 'cancelOrder' })]));
    expect(b.doc.components.schemas.Order.properties.partnerReference.description).toMatch(/purchase order reference/);
  });

  it('leaves integration points without a target specification to the documents', () => {
    const m = matchDocuments(analyzeHeuristically(docs(), input()), [shipments()]);
    expect(m.uncovered.map((a) => a.apiName)).toEqual(['order-management']);
    expect(Object.keys(m.contexts[0].operations)).toHaveLength(3);
  });

  it('gives two targets with the same name different API names', () => {
    const shared = { ...meta(), usedNames: new Set<string>() };
    const names = [1, 2].map(() => buildFromTarget(orders(), EMPTY_CONTEXT, input(), shared)).map((b) => [b.apiName, b.doc.servers[0].url]);
    expect(names).toEqual([['order', 'https://api.company.com/order/v1'], ['order-2', 'https://api.company.com/order-2/v1']]);
  });
});

describe('confirmation of the resources (no target specification)', () => {
  const analysis = () => analyzeHeuristically(docs(), input());
  it('plans the addresses and builds exactly the confirmed resources', async () => {
    const plan = planOf(analysis(), input());
    expect(plan.map((p) => p.operations.length)).toEqual([10, 3]);
    const chosen = ResourcePlan.parse({
      apis: [{ index: 0, operations: [{ resource: 'orders', kind: 'LIST' }, { resource: 'orders', kind: 'CREATE' }, { resource: 'orders', kind: 'ACTION', actionName: 'cancel' }, { resource: 'returns', kind: 'CREATE' }] }, { index: 1, operations: [] }],
    });
    const a = applyPlan(analysis(), chosen);
    const [p] = planOf(a, input());
    expect(p.operations.map((o) => `${o.method} ${o.path}`)).toEqual(['GET /orders', 'POST /orders', 'POST /orders/{orderId}/cancellation', 'POST /returns']);
    expect(p.operations[2].sourceRefs).toEqual(['US-303']);
    expect(a.apis).toHaveLength(1);
    expect(a.assumptions.join()).toMatch(/US-304 \(confirm order\)/);
    expect(a.openQuestions.join()).toMatch(/"returns" was added by the designer/);
  });
  it('refuses duplicates, unknown APIs and actions without a name', () => {
    expect(() => applyPlan(analysis(), { apis: [{ index: 0, operations: [{ resource: 'orders', kind: 'LIST' }, { resource: 'Order', kind: 'LIST' }] }] })).toThrow(/twice/);
    expect(() => applyPlan(analysis(), { apis: [{ index: 9, operations: [] }] })).toThrow(/Unknown API/);
    expect(ResourcePlan.safeParse({ apis: [{ index: 0, operations: [{ resource: 'orders', kind: 'ACTION' }] }] }).success).toBe(false);
  });
});

it('the sample target specifications of the portal and the repository are identical', () => {
  for (const f of fs.readdirSync(path.join(SAMPLES, 'target'))) expect(fs.readFileSync(path.join(WEB_SAMPLES, 'target', f), 'utf8')).toBe(fs.readFileSync(path.join(SAMPLES, 'target', f), 'utf8'));
});
