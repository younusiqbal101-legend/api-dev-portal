/**
 * Deterministic OpenAPI 3.0.3 builder.
 * Analyzers (Claude or heuristic) only PROPOSE the business model (blueprint).
 * This builder ENFORCES the design & security guidelines, so every generated YAML is compliant
 * regardless of what the analyzer produced:
 *   naming (kebab paths, camelCase properties/operationIds, PascalCase schemas), versioned server URL,
 *   x-api-metadata, security by consumer type (mTLS + OAuth CC / PKCE / internal), standard errors,
 *   Error schema, pagination, idempotency, examples, maxLength/maxItems, no sensitive query params.
 */
import YAML from 'yaml';
import type { BlueprintApi, BlueprintField, BlueprintOperation, BlueprintResource, GenerationInput } from './specgen.schema';
import { raiseForPersonalData } from '../data/data.standard';
import { actionSegment, camel, capabilityName, entityName, kebab, pascal, resourceSegment, uniqueName, upperSnake } from './naming';

export interface TraceEntry {
  ref: string;
  apiName: string;
  operationId: string;
  method: string;
  path: string;
}

export interface BuiltSpec {
  apiName: string;
  title: string;
  doc: Record<string, any>;
  yaml: string;
  traceability: TraceEntry[];
}

const SENSITIVE = /(password|passwd|secret|token|apikey|api_key|ssn|pan|cardnumber|cvv|pin)/i;
const ERR = (name: string) => ({ $ref: `#/components/responses/${name}` });

interface ResourceModel {
  res: BlueprintResource;
  segment: string; // orders
  entity: string; // Order
  idParam: string; // orderId
  scope: string; // orders
  tag: string;
  collectionPath: string;
  itemPath: string;
  parentParam?: string;
}

// ---------------------------------------------------------------- schemas & examples
function fieldSchema(f: BlueprintField): Record<string, any> {
  const s: Record<string, any> = {};
  switch (f.type) {
    case 'integer': s.type = 'integer'; break;
    case 'number': s.type = 'number'; break;
    case 'boolean': s.type = 'boolean'; break;
    case 'date': s.type = 'string'; s.format = 'date'; break;
    case 'date-time': s.type = 'string'; s.format = 'date-time'; break;
    case 'email': s.type = 'string'; s.format = 'email'; s.maxLength = 254; break;
    case 'uuid': s.type = 'string'; s.format = 'uuid'; break;
    case 'object': s.type = 'object'; s.additionalProperties = true; break;
    case 'array': s.type = 'array'; s.maxItems = 100; s.items = { type: 'string', maxLength: 255 }; break;
    default:
      s.type = 'string';
      if (f.enum?.length) s.enum = [...new Set(f.enum.map(upperSnake))];
      else s.maxLength = f.maxLength ?? 255;
  }
  if (f.description) s.description = f.description;
  if (f.readOnly) s.readOnly = true;
  if (f.pii) s['x-pii'] = true;
  return s;
}

function exampleFor(name: string, f: BlueprintField | undefined, entity: string): unknown {
  if (f?.example !== undefined && f.example !== null && f.example !== '') return f.example;
  const n = name.toLowerCase();
  const type = f?.type ?? 'string';
  if (f?.enum?.length) return upperSnake(f.enum[0]);
  switch (type) {
    case 'integer': return 1;
    case 'number': return 10.5;
    case 'boolean': return true;
    case 'date': return '2026-01-15';
    case 'date-time': return '2026-01-15T10:00:00Z';
    case 'email': return 'user@example.com';
    case 'uuid': return '3f2b8c1e-6d4a-4f7b-9a2e-1c5d7e9f0a11';
    case 'object': return {};
    case 'array': return [];
  }
  if (n.endsWith('id')) return `${entity.slice(0, 3).toUpperCase()}-1001`;
  if (n.includes('email')) return 'user@example.com';
  if (n.includes('phone')) return '+919800000000';
  if (n.includes('currency')) return 'INR';
  if (n.includes('country')) return 'IN';
  if (n.includes('name')) return `Sample ${entity.toLowerCase()}`;
  return `sample-${kebab(name)}`;
}

function buildEntitySchemas(m: ResourceModel, schemas: Record<string, any>, examples: Map<string, any>) {
  const E = m.entity;
  const reserved = new Set([m.idParam, 'id', 'createdAt', 'updatedAt']);
  const seen = new Set<string>();
  const fields = m.res.entity.fields
    .map((f) => ({ ...f, name: camel(f.name) }))
    .filter((f) => !reserved.has(f.name) && !seen.has(f.name) && seen.add(f.name));
  if (!fields.filter((f) => !f.readOnly).length) fields.push({ name: 'name', type: 'string', description: `${E} name`, required: true, readOnly: false, pii: false });

  const props: Record<string, any> = { [m.idParam]: { type: 'string', maxLength: 64, readOnly: true, description: `${E} identifier` } };
  for (const f of fields) props[f.name] = fieldSchema(f);
  props.createdAt = { type: 'string', format: 'date-time', readOnly: true };
  props.updatedAt = { type: 'string', format: 'date-time', readOnly: true };

  const writable = fields.filter((f) => !f.readOnly);
  const createProps = Object.fromEntries(writable.map((f) => [f.name, fieldSchema(f)]));
  const requiredCreate = writable.filter((f) => f.required).map((f) => f.name);

  schemas[E] = {
    type: 'object',
    description: m.res.entity.description ?? m.res.description ?? `${E} resource`,
    required: [m.idParam, ...fields.filter((f) => f.required).map((f) => f.name), 'createdAt'],
    properties: props,
  };
  schemas[`${E}Create`] = { type: 'object', ...(requiredCreate.length ? { required: requiredCreate } : {}), properties: createProps };
  schemas[`${E}Update`] = { type: 'object', description: 'Fields that can be changed. Only supplied fields are updated.', properties: createProps };
  schemas[`${E}List`] = {
    type: 'object',
    required: ['items', 'total'],
    properties: { items: { type: 'array', maxItems: 100, items: { $ref: `#/components/schemas/${E}` } }, total: { type: 'integer', minimum: 0 } },
  };

  const ex: Record<string, unknown> = { [m.idParam]: exampleFor(m.idParam, undefined, E) };
  for (const f of fields) ex[f.name] = exampleFor(f.name, f, E);
  ex.createdAt = '2026-01-15T10:00:00Z';
  ex.updatedAt = '2026-01-15T10:00:00Z';
  examples.set(E, ex);
  examples.set(`${E}Create`, Object.fromEntries(writable.map((f) => [f.name, ex[f.name]])));
  return fields;
}

// ---------------------------------------------------------------- security
function securityModel(input: GenerationInput) {
  const external = input.consumerType === 'EXTERNAL' || input.consumerType === 'PARTNER';
  if (input.consumerType === 'BROWSER_APP')
    return { scheme: 'oauth2', scoped: true, def: (scopes: Record<string, string>) => ({ type: 'oauth2', description: 'OAuth 2.0 Authorization Code with PKCE (public clients – no client secret).', flows: { authorizationCode: { authorizationUrl: input.idp.authorizationUrl, tokenUrl: input.idp.tokenUrl, scopes } } }) };
  if (external || input.internalAuth === 'OAUTH2_CC')
    return {
      scheme: 'oauth2',
      scoped: true,
      def: (scopes: Record<string, string>) => ({
        type: 'oauth2',
        description: external ? 'OAuth 2.0 client credentials over mutual TLS. Access tokens are bound to the client certificate.' : 'OAuth 2.0 client credentials.',
        flows: { clientCredentials: { tokenUrl: `https://${input.gatewayHost}/oauth/v1/token`, scopes } },
      }),
    };
  if (input.internalAuth === 'JWT') return { scheme: 'bearerJwt', scoped: false, def: () => ({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'JWT issued by the corporate identity provider.' }) };
  return { scheme: 'apiKeyHeader', scoped: false, def: () => ({ type: 'apiKey', in: 'header', name: 'x-api-key', description: 'API key issued through the developer portal.' }) };
}

function backendBlock(api: BlueprintApi, apiName: string) {
  const b = api.backend ?? {};
  const url = (b.host ?? '').match(/^(?:https?:\/\/)?([^/:\s]+)(?::(\d+))?(\/\S*)?$/);
  return {
    name: `${capabilityName(b.name ?? '', apiName)}-backend`.replace(/-backend-backend$/, '-backend'),
    ...(url ? { host: url[1] } : {}),
    port: url?.[2] ? Number(url[2]) : 443,
    basePath: b.basePath || url?.[3] || '/',
    protocol: 'https',
  };
}

// ---------------------------------------------------------------- main
export function buildOpenApi(api: BlueprintApi, input: GenerationInput, meta: { jobId: string; analyzer: string; sources: string[] }): BuiltSpec {
  const apiName = capabilityName(api.apiName, api.title);
  const major = input.version.split('.')[0];
  const sec = securityModel(input);
  const schemas: Record<string, any> = {};
  const examples = new Map<string, any>();
  const paths: Record<string, any> = {};
  const tags: { name: string; description: string }[] = [];
  const scopes: Record<string, string> = {};
  const opIds = new Set<string>();
  const schemaNames = new Set<string>(['Error']);
  const trace: TraceEntry[] = [];

  // ---- resource models (paths, names) ----
  const segUsed = new Set<string>();
  const models: ResourceModel[] = api.resources.map((res) => {
    const segment = uniqueName(resourceSegment(res.name), segUsed).replace(/(\d+)$/, '-$1');
    const entity = uniqueName(entityName(res.entity?.name || res.name), schemaNames);
    schemaNames.add(`${entity}Create`); schemaNames.add(`${entity}Update`); schemaNames.add(`${entity}List`);
    return { res, segment, entity, idParam: camel(`${entity} id`), scope: segment, tag: segment, collectionPath: '', itemPath: '' };
  });
  for (const m of models) {
    const parent = m.res.parent ? models.find((p) => p !== m && (kebab(p.res.name) === kebab(m.res.parent!) || p.segment === resourceSegment(m.res.parent!))) : undefined;
    if (parent && !parent.res.parent) {
      m.parentParam = parent.idParam;
      m.collectionPath = `/${parent.segment}/{${parent.idParam}}/${m.segment}`;
    } else m.collectionPath = `/${m.segment}`;
    m.itemPath = `${m.collectionPath}/{${m.idParam}}`;
  }

  const pathParam = (name: string, entity: string) => ({ name, in: 'path', required: true, description: `${entity} identifier.`, schema: { type: 'string', maxLength: 64 } });

  for (const m of models) {
    const E = m.entity;
    const Plural = pascal(m.segment);
    const fields = buildEntitySchemas(m, schemas, examples);
    tags.push({ name: m.tag, description: m.res.description ?? `Operations on ${m.segment.replace(/-/g, ' ')}` });
    if (sec.scoped) {
      scopes[`${m.scope}.read`] = `Read ${m.segment.replace(/-/g, ' ')}`;
      scopes[`${m.scope}.write`] = `Create and change ${m.segment.replace(/-/g, ' ')}`;
    }
    const secFor = (write: boolean) => [{ [sec.scheme]: sec.scoped ? [`${m.scope}.${write ? 'write' : 'read'}`] : [] }];
    const parentPrefix = m.parentParam ? pascal(models.find((p) => p.idParam === m.parentParam)!.entity) : '';
    // avoid "listOrderOrderLines": skip the parent prefix when the noun already starts with it
    const opId = (verb: string, noun: string) =>
      uniqueName(camel(`${verb} ${parentPrefix && !pascal(noun).startsWith(parentPrefix) ? parentPrefix : ''} ${noun}`), opIds);
    const ensurePath = (p: string) => {
      if (!paths[p]) {
        const params = [...p.matchAll(/\{([^}]+)\}/g)].map(([, n]) => pathParam(n, n === m.idParam ? E : models.find((x) => x.idParam === n)?.entity ?? 'Parent'));
        paths[p] = params.length ? { parameters: params } : {};
      }
      return paths[p];
    };
    const errors = (codes: string[], path: string) => {
      const map: Record<string, any> = {};
      const all = new Set(['400', '401', '403', ...codes, '429', '500']);
      if (path.includes('{')) all.add('404');
      const names: Record<string, string> = { '400': 'BadRequest', '401': 'Unauthorized', '403': 'Forbidden', '404': 'NotFound', '409': 'Conflict', '422': 'UnprocessableEntity', '429': 'TooManyRequests', '500': 'ServerError' };
      for (const c of [...all].sort()) map[c] = ERR(names[c]);
      return map;
    };
    const describe = (o: BlueprintOperation, fallbackSummary: string, fallbackDesc: string) => {
      const refs = o.sourceRefs.filter(Boolean);
      return {
        summary: (o.summary?.trim() || fallbackSummary).slice(0, 80),
        description: `${o.description?.trim() || fallbackDesc}${refs.length ? `\n\nSource requirements: ${refs.join(', ')}` : ''}`,
        ...(refs.length ? { 'x-source-refs': refs } : {}),
      };
    };
    const record = (o: BlueprintOperation, id: string, method: string, path: string) => o.sourceRefs.forEach((ref) => trace.push({ ref, apiName, operationId: id, method, path }));
    const human = m.segment.replace(/-/g, ' ');
    const one = E.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    const aOne = `${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}`;
    const json = (schema: string, example?: unknown) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${schema}` }, ...(example !== undefined ? { example } : {}) } });

    for (const o of m.res.operations) {
      switch (o.kind) {
        case 'LIST': {
          const id = opId('list', Plural);
          const filterParams = o.filters
            .map((f) => camel(f))
            .filter((f, i, a) => a.indexOf(f) === i && !SENSITIVE.test(f) && !['limit', 'offset'].includes(f))
            .map((f) => {
              const fd = fields.find((x) => x.name === f);
              const schema = fd ? fieldSchema({ ...fd, readOnly: false, pii: false }) : { type: 'string', maxLength: 100 };
              delete schema.readOnly; delete schema.description;
              return { name: f, in: 'query', required: false, description: `Filter by ${f}.`, schema };
            });
          ensurePath(m.collectionPath).get = {
            tags: [m.tag], operationId: id, ...describe(o, `List ${human}`, `Returns a paginated list of ${human}.`),
            security: secFor(false),
            parameters: [{ $ref: '#/components/parameters/limit' }, { $ref: '#/components/parameters/offset' }, ...filterParams],
            responses: { '200': { description: `Page of ${human}`, content: json(`${E}List`, { items: [examples.get(E)], total: 1 }) }, ...errors([], m.collectionPath) },
          };
          record(o, id, 'GET', m.collectionPath);
          break;
        }
        case 'CREATE': {
          const id = opId('create', E);
          ensurePath(m.collectionPath).post = {
            tags: [m.tag], operationId: id, ...describe(o, `Create ${aOne}`, `Creates ${aOne} and returns it with its generated identifier.`),
            security: secFor(true),
            parameters: [{ $ref: '#/components/parameters/idempotencyKey' }],
            requestBody: { required: true, content: json(`${E}Create`, examples.get(`${E}Create`)) },
            responses: {
              '201': { description: `${E} created`, headers: { Location: { description: `URL of the created ${one}`, schema: { type: 'string', maxLength: 512 } } }, content: json(E, examples.get(E)) },
              ...errors(['409'], m.collectionPath),
            },
          };
          record(o, id, 'POST', m.collectionPath);
          break;
        }
        case 'GET': {
          const id = opId('get', E);
          ensurePath(m.itemPath).get = {
            tags: [m.tag], operationId: id, ...describe(o, `Get ${aOne}`, `Returns ${aOne} by its identifier.`),
            security: secFor(false),
            responses: { '200': { description: E, content: json(E, examples.get(E)) }, ...errors([], m.itemPath) },
          };
          record(o, id, 'GET', m.itemPath);
          break;
        }
        case 'UPDATE': {
          const id = opId('update', E);
          ensurePath(m.itemPath).patch = {
            tags: [m.tag], operationId: id, ...describe(o, `Update ${aOne}`, `Partially updates ${aOne}; only the supplied fields change.`),
            security: secFor(true),
            requestBody: { required: true, content: { 'application/merge-patch+json': { schema: { $ref: `#/components/schemas/${E}Update` }, example: examples.get(`${E}Create`) } } },
            responses: { '200': { description: `Updated ${one}`, content: json(E, examples.get(E)) }, ...errors(['409'], m.itemPath) },
          };
          record(o, id, 'PATCH', m.itemPath);
          break;
        }
        case 'REPLACE': {
          const id = opId('replace', E);
          ensurePath(m.itemPath).put = {
            tags: [m.tag], operationId: id, ...describe(o, `Replace ${aOne}`, `Replaces ${aOne} with the supplied representation.`),
            security: secFor(true),
            requestBody: { required: true, content: json(`${E}Create`, examples.get(`${E}Create`)) },
            responses: { '200': { description: `Replaced ${one}`, content: json(E, examples.get(E)) }, ...errors(['409'], m.itemPath) },
          };
          record(o, id, 'PUT', m.itemPath);
          break;
        }
        case 'DELETE': {
          const id = opId('delete', E);
          ensurePath(m.itemPath).delete = {
            tags: [m.tag], operationId: id, ...describe(o, `Delete ${aOne}`, `Deletes ${aOne}.`),
            security: secFor(true),
            responses: { '204': { description: `${E} deleted` }, ...errors([], m.itemPath) },
          };
          record(o, id, 'DELETE', m.itemPath);
          break;
        }
        case 'ACTION': {
          const action = o.actionName || 'process';
          const seg = actionSegment(action);
          const actionPath = `${m.itemPath}/${seg}`;
          const reqSchema = uniqueName(`${E}${pascal(seg)}Request`, schemaNames);
          schemas[reqSchema] = { type: 'object', description: `Input for ${action} ${one}.`, properties: { reason: { type: 'string', maxLength: 500 } } };
          const id = opId(action, E);
          ensurePath(actionPath).post = {
            tags: [m.tag], operationId: id, ...describe(o, `${pascal(action).replace(/([a-z])([A-Z])/g, '$1 $2')} ${aOne}`, `Performs the "${action}" action on ${aOne}.`),
            security: secFor(true),
            parameters: [{ $ref: '#/components/parameters/idempotencyKey' }],
            requestBody: { required: true, content: json(reqSchema, { reason: `Requested by customer` }) },
            responses: { '200': { description: `${E} after ${action}`, content: json(E, examples.get(E)) }, ...errors(['409', '422'], actionPath) },
          };
          record(o, id, 'POST', actionPath);
          break;
        }
      }
    }
  }

  schemas.Error = {
    type: 'object',
    required: ['code', 'message', 'correlationId'],
    properties: {
      code: { type: 'string', maxLength: 64 },
      message: { type: 'string', maxLength: 512 },
      correlationId: { type: 'string', maxLength: 64 },
      details: { type: 'array', maxItems: 50, items: { type: 'object', properties: { field: { type: 'string', maxLength: 128 }, issue: { type: 'string', maxLength: 256 } } } },
    },
  };
  const errResp = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });

  const external = input.consumerType === 'EXTERNAL' || input.consumerType === 'PARTNER';
  const title = /\bapi\b/i.test(api.title) ? api.title.trim() : `${api.title.trim()} API`;
  let description = (api.description ?? '').trim();
  if (description.length < 20) description = `${title} – generated from the requirement documents${api.integrationPoint ? ` for integration point "${api.integrationPoint}"` : ''}.`;
  const firstScope = Object.keys(scopes).find((s) => s.endsWith('.read'));

  const doc: Record<string, any> = {
    openapi: '3.0.3',
    info: {
      title,
      version: input.version,
      description,
      contact: { name: input.contactName, email: input.contactEmail },
      'x-api-metadata': {
        apiName,
        domain: input.domain,
        ownerTeam: input.ownerTeam,
        consumerType: input.consumerType,
        dataClassification: input.dataClassification,
      },
    },
    ...(external ? { 'x-mtls-required': true } : {}),
    ...(api.backend?.host || api.backend?.name ? { 'x-backend': backendBlock(api, apiName) } : {}),
    'x-generation': {
      generatedBy: 'api-developer-portal/yaml-generator',
      jobId: meta.jobId,
      analyzer: meta.analyzer,
      integrationPoint: api.integrationPoint ?? null,
      sourceDocuments: meta.sources,
      sourceRefs: api.sourceRefs,
      generatedAt: new Date().toISOString(),
      ...(input.dataClassification === 'RESTRICTED' ? { securityReviewRequired: true } : {}),
    },
    servers: [{ url: `https://${input.gatewayHost}/${apiName}/v${major}`, description: 'API gateway (Apigee X)' }],
    tags,
    security: [{ [sec.scheme]: sec.scoped && firstScope ? [firstScope] : [] }],
    paths,
    components: {
      securitySchemes: { [sec.scheme]: sec.def(scopes) },
      parameters: {
        limit: { name: 'limit', in: 'query', required: false, description: 'Maximum number of items to return.', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        offset: { name: 'offset', in: 'query', required: false, description: 'Number of items to skip.', schema: { type: 'integer', minimum: 0, default: 0 } },
        idempotencyKey: { name: 'Idempotency-Key', in: 'header', required: false, description: 'Unique key so that a retried request is not processed twice.', schema: { type: 'string', maxLength: 64 } },
      },
      responses: {
        BadRequest: errResp('Invalid request'),
        Unauthorized: errResp('Missing or invalid credentials'),
        Forbidden: errResp('Not allowed (scope, permission or certificate)'),
        NotFound: errResp('Resource not found'),
        Conflict: errResp('Conflict with the current state of the resource'),
        UnprocessableEntity: errResp('Business rule violation'),
        TooManyRequests: errResp('Rate limit exceeded'),
        ServerError: errResp('Unexpected error'),
      },
      schemas,
    },
  };

  // F3: an API exposing personal data (x-pii) is at least CONFIDENTIAL (lint DATA-003), whatever the analyzer chose
  const raised = raiseForPersonalData(doc);
  const cls = doc.info['x-api-metadata'].dataClassification;
  const header = `# Generated by the API Developer Portal YAML generator – review before submitting.\n# Integration point: ${api.integrationPoint ?? 'n/a'} | consumer type: ${input.consumerType} | classification: ${cls}${raised ? ` (raised from ${input.dataClassification}: the API exposes personal data)` : ''}\n`;
  return { apiName, title, doc, yaml: header + YAML.stringify(doc, { lineWidth: 0, aliasDuplicateObjects: false }), traceability: trace };
}
