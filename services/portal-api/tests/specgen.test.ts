import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { analyzeHeuristically } from '../src/modules/specgen/analyzers/heuristicAnalyzer';
import { buildOpenApi } from '../src/modules/specgen/specBuilder';
import { Blueprint, GenerationInput } from '../src/modules/specgen/specgen.schema';
import { lintSpec } from '../src/modules/governance/ruleEngine';

const SAMPLES = path.join(__dirname, '../../../templates/samples/spec-generation');
const TYPES: Record<string, any> = { '01': 'BRD', '02': 'USER_STORIES', '03': 'SOLUTION_DESIGN' };
const docs = () =>
  fs.readdirSync(SAMPLES).filter((f) => f.endsWith('.md')).map((f) => ({ fileName: f, docType: TYPES[f.slice(0, 2)] ?? 'OTHER', text: fs.readFileSync(path.join(SAMPLES, f), 'utf8') }));
const input = (over: Partial<GenerationInput> = {}) =>
  GenerationInput.parse({ title: 'Partner Order Fulfilment', consumerType: 'PARTNER', dataClassification: 'CONFIDENTIAL', domain: 'order', ownerTeam: 'partner-channel', contactName: 'API Team', contactEmail: 'api@company.com', ...over });
const meta = { jobId: 'test', analyzer: 'test', sources: ['doc.md'] };

/** A deliberately messy blueprint, as an LLM might return it. */
export const messyBlueprint = (): Blueprint =>
  Blueprint.parse({
    summary: 'test',
    apis: [
      {
        apiName: 'SAP Purchase Order Service',
        title: 'Purchase Orders',
        description: 'short',
        backend: { name: 'SAP ECC', host: 'https://sap.internal.company.com/sap/po' },
        resources: [
          {
            name: 'Purchase Order',
            entity: {
              name: 'purchase_orders',
              fields: [
                { name: 'PO_Number', type: 'string', required: true },
                { name: 'status', type: 'string', enum: ['open', 'in progress', 'Closed'] },
                { name: 'id', type: 'string' },
                { name: 'password', type: 'string' },
                { name: 'tags', type: 'array' },
              ],
            },
            operations: [
              { kind: 'LIST', filters: ['status', 'password', 'created_by'] },
              { kind: 'CREATE', sourceRefs: ['US-1'] },
              { kind: 'GET' },
              { kind: 'REPLACE' },
              { kind: 'DELETE' },
              { kind: 'ACTION', actionName: 'approve request', sourceRefs: ['US-2'] },
              { kind: 'ACTION', actionName: 'add item' },
            ],
          },
          { name: 'line items', parent: 'Purchase Order', entity: { name: 'Line Item', fields: [] }, operations: [{ kind: 'LIST' }, { kind: 'UPDATE' }] },
          { name: 'notes', parent: 'unknown-parent', entity: { name: 'Note', fields: [{ name: 'text', type: 'string' }] }, operations: [{ kind: 'CREATE' }] },
        ],
      },
    ],
  });

describe('YAML generator', () => {
  it('splits the sample documents into one API per integration point', () => {
    const bp = analyzeHeuristically(docs(), input());
    expect(bp.apis.map((a) => a.apiName)).toEqual(['order-management', 'shipment-tracking']);
    const orders = bp.apis[0].resources.find((r) => r.name === 'orders')!;
    expect(orders.operations.map((o) => o.kind)).toEqual(expect.arrayContaining(['CREATE', 'LIST', 'GET', 'ACTION', 'UPDATE']));
    expect(bp.apis[0].resources.find((r) => r.name === 'order lines')?.parent).toBe('orders');
  });

  it.each(['PARTNER', 'EXTERNAL', 'INTERNAL', 'BROWSER_APP'] as const)('generates compliant YAML for %s consumers', async (consumerType) => {
    for (const api of analyzeHeuristically(docs(), input({ consumerType })).apis) {
      const built = buildOpenApi(api, input({ consumerType }), meta);
      const report = await lintSpec(YAML.parse(built.yaml));
      expect(report.violations).toEqual([]);
      if (consumerType === 'PARTNER' || consumerType === 'EXTERNAL') expect(built.doc['x-mtls-required']).toBe(true);
      if (consumerType === 'BROWSER_APP') expect(built.doc.components.securitySchemes.oauth2.flows.authorizationCode).toBeDefined();
    }
  });

  it.each(['OAUTH2_CC', 'JWT', 'API_KEY'] as const)('normalises a messy blueprint (internal %s)', async (internalAuth) => {
    // LineItem has no fields in the blueprint: the designer enters them (SCHEMA-003), nothing else is wrong
    const built = buildOpenApi(messyBlueprint().apis[0], input({ consumerType: 'INTERNAL', internalAuth, dataClassification: 'RESTRICTED' }), meta);
    const report = await lintSpec(YAML.parse(built.yaml));
    expect(report.violations.map((v) => `${v.ruleId} ${v.path}`)).toEqual(['SCHEMA-003 components.schemas.LineItem']);
    expect(built.apiName).toBe('purchase-order');
    expect(Object.keys(built.doc.paths)).toEqual(
      expect.arrayContaining(['/purchase-orders', '/purchase-orders/{purchaseOrderId}', '/purchase-orders/{purchaseOrderId}/approval-request', '/purchase-orders/{purchaseOrderId}/line-items', '/notes']),
    );
    const listParams = built.doc.paths['/purchase-orders'].get.parameters.map((p: any) => p.name ?? p.$ref);
    expect(listParams).not.toContain('password'); // SEC-005
    expect(built.doc.components.schemas.PurchaseOrder.properties.status.enum).toEqual(['OPEN', 'IN_PROGRESS', 'CLOSED']);
    expect(built.doc['x-generation'].securityReviewRequired).toBe(true);
    expect(built.traceability.map((t) => t.ref)).toEqual(['US-1', 'US-2']);
  });
});
