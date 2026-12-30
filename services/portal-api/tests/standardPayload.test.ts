/**
 * Standard payloads of the YAML generator: a STANDARD API never copies the payload of its target, a PASS_THROUGH API always
 * does; what cannot be derived is entered by the designer (payloadFields.ts, rule SCHEMA-003).
 */
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { lintSpec } from '../src/modules/governance/ruleEngine';
import { applyPayloads, PayloadChange, payloadsOf } from '../src/modules/specgen/payloadFields';
import { entityOfSchema, standardEnum, standardFieldName, unwrap } from '../src/modules/specgen/standardPayload';
import { buildFromTarget, coverageOf, EMPTY_CONTEXT } from '../src/modules/specgen/targetBuilder';
import { readOpenApi } from '../src/modules/specgen/targetSpec';
import { GenerationInput } from '../src/modules/specgen/specgen.schema';

const S = '#/components/schemas/';
const obj = (properties: any, required?: string[]) => ({ type: 'object', properties, ...(required ? { required } : {}) });
const str = { type: 'string', maxLength: 50 };
const body = (schema: any, ct = 'application/json') => ({ content: { [ct]: { schema } } });
const res = (schema: any, code = '200', ct?: string) => ({ [code]: { description: 'ok', ...body(schema, ct) } });
const read = (paths: any, schemas: any = {}) => readOpenApi('t.yaml', structuredClone({ openapi: '3.0.1', info: { title: 'CRM', version: '1' }, servers: [{ url: 'https://crm.internal/base' }], paths, components: { schemas } }));
const input = (buildMode: string) => GenerationInput.parse({ title: 'Customers', buildMode, consumerType: 'INTERNAL', dataClassification: 'INTERNAL', domain: 'customer', ownerTeam: 'crm', contactName: 'API Team', contactEmail: 'api@company.com' });
const build = (t: any, mode = 'STANDARD') => buildFromTarget(t, EMPTY_CONTEXT, input(mode), { jobId: 't', analyzer: 't', sources: [] });
const errors = async (doc: any) => (await lintSpec(YAML.parse(YAML.stringify(doc, { aliasDuplicateObjects: false })))).violations.filter((v) => v.severity === 'error').map((v) => `${v.ruleId} ${v.path}`);
const schemaOf = (doc: any, path: string, verb: string, code = '200') => (Object.values<any>(doc.paths[path][verb].responses[code].content)[0]).schema;
const resolve = (doc: any, s: any) => doc.components.schemas[s.$ref.split('/').pop()];

/** the shape of the API the user reported: standard and target had the same payload */
const customers = () => read(
  {
    '/users': { get: { operationId: 'getCustomers', responses: res({ type: 'array', items: { $ref: `${S}Customer` } }) }, post: { operationId: 'createCustomer', requestBody: body({ $ref: `${S}Customer` }), responses: res({ $ref: `${S}Customer` }, '201') } },
    '/users/{id}': { parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], get: { responses: res({ $ref: `${S}Customer` }) }, patch: { requestBody: body({ $ref: `${S}Customer` }), responses: res({ $ref: `${S}Customer` }) }, delete: { responses: { '200': { description: 'gone' } } } },
  },
  { Customer: obj({ id: { type: 'integer' }, name: str, created_date: { type: 'string' }, status: { type: 'string', enum: ['active', 'on-hold'], default: 'active' } }, ['id', 'name']) },
);

describe('standard payload', () => {
  it('replaces the payload of the target by the standard objects', async () => {
    const b = build(customers());
    const d = b.doc;
    expect(resolve(d, schemaOf(d, '/users', 'get'))).toMatchObject({ required: ['items'], properties: { items: { maxItems: 100, items: { $ref: `${S}Customer` } }, total: { type: 'integer' } } });
    expect(d.components.schemas.Customer).toMatchObject({
      required: ['customerId', 'name'],
      properties: { customerId: { type: 'string', maxLength: 64, 'x-target-name': 'id', 'x-target-type': 'integer' }, createdAt: { type: 'string', format: 'date-time', 'x-target-name': 'created_date' }, status: { enum: ['ACTIVE', 'ON_HOLD'], default: 'ACTIVE', 'x-target-values': { ACTIVE: 'active', ON_HOLD: 'on-hold' } } },
    });
    expect(Object.keys(d.components.schemas.CustomerCreate.properties)).toEqual(['name', 'status']);
    expect(d.components.schemas.CustomerCreate.required).toEqual(['name']);
    expect(Object.keys(d.components.schemas.CustomerUpdate.properties)).toEqual(['name', 'status']);
    expect(Object.keys(d.paths)).toEqual(['/users', '/users/{userId}']);
    expect(schemaOf(d, '/users/{userId}', 'delete').$ref).toBe(`${S}OperationResult`);
    expect(d.paths['/users'].get.responses['200'].content['application/json'].example).toMatchObject({ items: [{ status: 'ACTIVE' }], total: 1 });
    expect(coverageOf(d, customers())).toMatchObject({ missing: [], added: [] });
    expect(await errors(d)).toEqual([]);
  });

  it('keeps the payload of the target in a pass-through API – with the standard headers', async () => {
    const b = build(customers(), 'PASS_THROUGH');
    expect(schemaOf(b.doc, '/users', 'get').$ref ? resolve(b.doc, schemaOf(b.doc, '/users', 'get')) : schemaOf(b.doc, '/users', 'get')).toMatchObject({ type: 'array' });
    expect(b.doc.components.schemas.Customer.properties).toHaveProperty('created_date');
    expect(b.doc.components.schemas.Customer.properties.status.enum).toEqual(['active', 'on-hold']);
    for (const item of Object.values<any>(b.doc.paths))
      for (const [verb, op] of Object.entries<any>(item)) {
        if (verb === 'parameters') continue;
        expect(op.parameters.map((p: any) => p.$ref)).toEqual(expect.arrayContaining(['#/components/parameters/clientIdentifier', '#/components/parameters/clientCorrelationId']));
        for (const [c, r] of Object.entries<any>(op.responses)) if (/^2/.test(c)) expect(Object.keys(r.headers)).toEqual(expect.arrayContaining(['X-Client-Identifier', 'X-Client-CorrelationId', 'X-APIMsgRefId']));
      }
    expect(await errors(b.doc)).toEqual([]);
  });

  it('removes envelopes and remembers where the business object is', () => {
    const t = read(
      {
        '/orders': { get: { responses: res({ $ref: `${S}OrderListResponse` }) } },
        '/orders/{orderId}': { get: { responses: res(obj({ success: { type: 'boolean' }, message: str, data: { $ref: `${S}OrderDTO` } })) }, put: { requestBody: body(obj({ request: str, order: { $ref: `${S}OrderDTO` } })), responses: res(obj({ code: str, message: str })) } },
      },
      { OrderListResponse: obj({ status: str, response: obj({ orders: { type: 'array', items: { $ref: `${S}OrderDTO` } }, totalCount: { type: 'integer' } }) }), OrderDTO: obj({ order_no: str, cust_nm: str, total_amt: { type: 'number' }, curr: str }) },
    );
    const d = build(t).doc;
    expect(d.paths['/orders'].get['x-target-payload']).toEqual({ response: 'response.orders[]', total: 'response.totalCount' });
    expect(resolve(d, schemaOf(d, '/orders', 'get')).required).toEqual(['items', 'total']);
    expect(schemaOf(d, '/orders/{orderId}', 'get').$ref).toBe(`${S}Order`);
    expect(d.paths['/orders/{orderId}'].get['x-target-payload']).toEqual({ response: 'data' });
    expect(schemaOf(d, '/orders/{orderId}', 'put').$ref).toBe(`${S}OperationResult`);
    expect(Object.keys(d.components.schemas.Order.properties)).toEqual(['orderNumber', 'customerName', 'totalAmount']);
    expect(d.components.schemas.Order.properties.totalAmount).toEqual({ allOf: [{ $ref: `${S}Money` }], 'x-target-fields': { amount: 'total_amt', currency: 'curr' } });
    expect(d.components.schemas.Money['x-standard']).toMatch(/Money$/);
  });

  it('does not mistake business fields for an envelope', () => {
    const kind = (s: any) => unwrap(s, {}).kind;
    expect(kind(obj({ status: str, lines: { type: 'array', items: obj({ sku: str }) } }))).toBe('object');
    expect(kind(obj({ items: { type: 'array', items: obj({ sku: str }) }, total: { type: 'number' } }))).toBe('object');
    expect(kind(obj({ code: str, name: str }))).toBe('object');
    expect(kind(obj({ status: str }))).toBe('object');
    expect(kind(obj({ status: str, message: str }))).toBe('outcome');
    expect(kind({})).toBe('none');
    expect(unwrap({ $ref: `${S}Loop` }, { Loop: obj({ data: { $ref: `${S}Loop` } }) }).kind).toBe('object');
  });

  it('names fields and entities by the standard', () => {
    expect(['cust_nm', 'ID', 'acct-no', 'lastModifiedDate', 'creationDate', 'qty', 'orderNo', 'CountryCd'].map((n) => standardFieldName(n, 'Order'))).toEqual(['customerName', 'orderId', 'accountNumber', 'updatedAt', 'createdAt', 'quantity', 'orderNumber', 'countryCode']);
    expect(['CustomerResponseDTO', 'GetOrdersResponse', 'create_customer_request', 'inline_response_200', 'Response'].map(entityOfSchema)).toEqual(['Customer', 'Order', 'Customer', undefined, undefined]);
    expect(standardEnum({ type: 'string', enum: ['a-b', 'a b'] }).enum).toEqual(['a-b', 'a b']);
  });

  it('answers in JSON for an XML target and leaves files alone', () => {
    const t = read({ '/reports/{reportId}': { get: { responses: res(obj({ title: str }), '200', 'application/xml') } }, '/reports/{reportId}/file': { get: { responses: res({ type: 'string', format: 'binary' }, '200', 'application/pdf') } } });
    const b = build(t);
    expect(Object.keys(b.doc.paths['/reports/{reportId}'].get.responses['200'].content)).toEqual(['application/json']);
    expect(Object.keys(b.doc.paths['/reports/{reportId}/file'].get.responses['200'].content)).toEqual(['application/pdf']);
    expect(b.openQuestions.join()).toMatch(/in XML/);
  });
});

describe('fields entered by the designer', () => {
  const unknown = () => read({ '/jobs': { get: { responses: { '200': { description: 'ok' } } }, post: { requestBody: { content: { 'application/json': {} } }, responses: { '201': { description: 'created' } } } }, '/jobs/{id}': { get: { responses: { '200': { description: 'ok' } } } } });
  const change = (objects: any) => PayloadChange.parse({ objects });

  it('blocks the design until the missing payloads have fields, then fills everything that uses them', async () => {
    const b = build(unknown());
    expect((await errors(b.doc)).every((e) => e.startsWith('SCHEMA-003'))).toBe(true);
    const missing = payloadsOf(b.doc).filter((o) => o.incomplete).map((o) => o.name);
    expect(missing).toContain('Job');
    expect(b.openQuestions[0]).toMatch(/enter the fields under "Standard payloads"/);
    const doc = YAML.parse(b.yaml);
    applyPayloads(doc, change([{ name: 'Job', fields: [{ name: 'jobId', type: 'string', required: true, readOnly: true, maxLength: 36 }, { name: 'contactEmail', type: 'email', target: 'MAIL' }, { name: 'state', type: 'string', enum: ['OPEN', 'DONE'] }, { name: 'price', type: 'Money' }] }]));
    expect(await errors(doc)).toEqual([]);
    expect(Object.keys(doc.components.schemas.JobCreate.properties)).toEqual(['contactEmail', 'state', 'price']);
    expect(doc.components.schemas.Job.properties.contactEmail).toMatchObject({ format: 'email', 'x-target-name': 'MAIL', 'x-pii': true });
    expect(doc.info['x-api-metadata'].dataClassification).toBe('CONFIDENTIAL');
    expect(JSON.stringify(doc.paths['/jobs'].post.responses['201'].content)).toMatch(/"state":"OPEN"/);
    expect(payloadsOf(doc).some((o) => o.incomplete)).toBe(false);
  });

  it('changes fields without losing what the table does not show', async () => {
    const doc = YAML.parse(build(customers()).yaml);
    doc.components.schemas.Customer.properties.name.pattern = '^[A-Z]';
    doc.paths['/users'].get.summary = 'edited by hand';
    const customer = payloadsOf(doc).find((o) => o.name === 'Customer')!;
    expect(customer.usedBy.map((u) => `${u.method} ${u.as}`)).toEqual(expect.arrayContaining(['GET response', 'POST response']));
    const fields = customer.fields.map((f) => (f.name === 'name' ? { ...f, name: 'fullName', maxLength: 80 } : f)).concat([{ name: 'addresses', type: 'Address', list: true, required: false, readOnly: false }]);
    applyPayloads(doc, change([{ name: 'Customer', fields }]));
    const p = doc.components.schemas.Customer.properties;
    expect(p.fullName).toMatchObject({ pattern: '^[A-Z]', maxLength: 80 });
    expect(p.name).toBeUndefined();
    expect(p.customerId).toMatchObject({ 'x-target-name': 'id', 'x-target-type': 'integer' });
    expect(p.addresses).toMatchObject({ type: 'array', maxItems: 100, items: { $ref: `${S}Address` } });
    expect(doc.components.schemas.Address['x-standard']).toBeTruthy();
    expect(doc.paths['/users'].get.summary).toBe('edited by hand');
    expect(doc.paths['/users'].get.responses['200'].content['application/json'].example.items[0]).toHaveProperty('fullName');
    expect(await errors(doc)).toEqual([]);
  });

  it('adds objects and refuses what would break the specification', () => {
    const doc = YAML.parse(build(customers()).yaml);
    const field = { name: 'line', type: 'OrderLine' };
    expect(() => applyPayloads(structuredClone(doc), change([{ name: 'Customer', fields: [field] }]))).toThrow(/there is no object "OrderLine"/);
    applyPayloads(doc, change([{ name: 'Customer', fields: [field] }, { name: 'OrderLine', fields: [{ name: 'sku', type: 'string' }] }]));
    expect(doc.components.schemas.OrderLine.properties.sku).toEqual({ type: 'string', maxLength: 255 });
    expect(() => applyPayloads(structuredClone(doc), change([{ name: 'Error', fields: [field] }]))).toThrow(/standards library/);
    expect(() => applyPayloads(structuredClone(doc), change([{ name: 'CustomerList', fields: [field] }]))).toThrow(/only be changed in the YAML/);
    expect(() => applyPayloads(structuredClone(doc), change([{ name: 'Customer', fields: [field, field] }]))).toThrow(/listed twice/);
    expect(() => change([{ name: 'Customer', fields: [{ name: 'Not_camel', type: 'string' }] }])).toThrow();
    expect(() => change([{ name: 'Customer', fields: [] }])).toThrow();
  });
});
