/**
 * Builds the API specification from the specification of the target API. Both build types keep EXACTLY the target's
 * resources (one operation per target operation, recorded in x-target-operation) and replace every failure by the APIM
 * standard error:
 *   PASS_THROUGH  paths, parameters and success / request payloads stay as the target defines them
 *   STANDARD      the same resources with the names of the design guidelines (kebab-case nouns, limits, pagination, idempotency)
 *                 and the portal's standard payloads instead of the target's (standardPayload.ts); a field that differs from
 *                 the target keeps its origin in x-target-name / x-target-fields
 * Security, metadata and data governance are added by assembleSpec, as for documents.
 */
import type { GenerationInput } from './specgen.schema';
import { apiNameFor, assembleSpec, ERR, exampleFor, securityModel, type BuildMeta, type BuiltOperation, type BuiltSpec, type TraceEntry } from './specBuilder';
import { camel, FORBIDDEN_VERBS, kebab, pascal, pluralize, uniqueName, words } from './naming';
import { standardCopy } from '../governance/standards';
import { LIBRARY_SCHEMAS, libraryMatch, moneyFields, standardEnum, standardFieldName, standardisePayloads, standardValue, TARGET_FIELDS_MARKER, TARGET_PAYLOAD_MARKER, type Standardised } from './standardPayload';
import { derivedOperationId, freeForm, type MediaMap, type TargetApi, type TargetOperation } from './targetSpec';

/** What the requirement documents say about one target operation. */
export interface OperationDetails {
  refs: string[];
  description?: string;
}
export interface TargetContext {
  integrationPoint?: string;
  /** backend details found in the documents, used when the target specification has none */
  host?: string;
  basePath?: string;
  /** "GET /customers/{id}" (as written in the target) -> details */
  operations: Record<string, OperationDetails>;
  /** field name (camelCase) -> description from the documents */
  fields: Record<string, string>;
}
export const EMPTY_CONTEXT: TargetContext = { operations: {}, fields: {} };
export const opKey = (method: string, path: string) => `${method.toUpperCase()} ${path}`;

export const TARGET_SCHEMA_MARKER = 'x-target-schema';
export const TARGET_OP_MARKER = 'x-target-operation';
export const TARGET_NAME_MARKER = 'x-target-name';
const LIBRARY_ERRORS: Record<string, string> = { '400': 'BadRequest', '401': 'Unauthorized', '403': 'Forbidden', '404': 'NotFound', '409': 'Conflict', '422': 'UnprocessableEntity', '429': 'TooManyRequests', '500': 'ServerError' };
const ERROR_TEXT: Record<string, string> = { '402': 'Payment required', '405': 'Method not allowed', '406': 'Not acceptable', '408': 'Request timeout', '410': 'Gone', '412': 'Precondition failed', '413': 'Payload too large', '415': 'Unsupported media type', '501': 'Not implemented', '502': 'Bad gateway', '503': 'Service unavailable', '504': 'Gateway timeout' };
/** Same words as the governance rule SEC-005, as whole words. */
const SENSITIVE_WORDS = /(^| )(password|passwd|secret|token|apikey|api key|ssn|pan|card number|cardnumber|cvv|pin)( |$)/;
const SEC005 = /(password|passwd|secret|token|apikey|api_key|ssn|pan|cardnumber|cvv|pin)/i;

const VERB_NOUN: Record<string, string> = { get: 'retrieval', fetch: 'retrieval', retrieve: 'retrieval', list: 'listing', create: 'creation', add: 'addition', update: 'modification', modify: 'modification', save: 'storage', set: 'assignment', delete: 'deletion', remove: 'removal' };
const anonymous = (p: string) => p.replace(/\{[^}]*\}/g, '{}');

interface Segment { text: string; param?: string; verb?: string }

/** Splits a path; in STANDARD mode verbs are taken out of the segments ("getCustomer" -> customer) and mixed segments are split. */
function standardSegments(path: string): { segments: Segment[]; verbs: string[] } {
  const segments: Segment[] = [];
  const verbs: string[] = [];
  for (const raw of path.split('/').filter(Boolean)) {
    for (const part of raw.split(/(\{[^}]+\})/).filter((x) => x && /[A-Za-z0-9]/.test(x))) {
      const param = /^\{(.+)\}$/.exec(part);
      if (param) {
        segments.push({ text: '', param: param[1] });
        continue;
      }
      const w = words(part);
      if (w.length === 1 && /^v\d+$/.test(w[0])) continue; // the version belongs to the server URL
      while (w.length && (FORBIDDEN_VERBS.includes(w[0]) || (w[0] === 'all' && w.length > 1))) {
        if (FORBIDDEN_VERBS.includes(w[0])) verbs.push(w[0]);
        w.shift();
      }
      if (w.length) segments.push({ text: w.join('-') });
    }
  }
  return { segments, verbs };
}

function standardPaths(ops: TargetOperation[]) {
  const parsed = ops.map((o) => standardSegments(o.path));
  // a segment followed by an id is a collection: plural everywhere in this API
  const collections = new Set(parsed.flatMap(({ segments }) => segments.filter((s, i) => s.text && segments[i + 1]?.param).map((s) => s.text)));
  const plural = (t: string) => t.replace(/[^-]+$/, (last) => pluralize(last));
  return parsed.map(({ segments, verbs }) => ({
    verbs,
    path: `/${segments.map((s) => (s.param ? `{${s.param}}` : collections.has(s.text) ? plural(s.text) : s.text)).join('/')}`,
  }));
}

/** Rewrites every schema name and, in STANDARD mode, every property name and missing limit. */
class SchemaMapper {
  private names = new Map<string, string>();
  readonly schemas: Record<string, any> = {};
  renamed = 0;
  limited = 0;
  constructor(private t: TargetApi, private std: Standardised | null, private used: Set<string>, private fields: Record<string, string>) {
    for (const n of Object.keys(t.schemas)) this.names.set(n, uniqueName(std?.names.get(n) ?? n, used));
    if (std) for (const n of LIBRARY_SCHEMAS) used.add(n);
  }
  private get standard() {
    return !!this.std;
  }
  private name(ref: string) {
    const n = ref.split('/').pop()!;
    return this.names.get(n) ?? n; // a library schema keeps its name
  }
  /** A reference to a component – or to the library schema that has the same content. */
  private reference(ref: string): any {
    const lib = this.std ? libraryMatch(this.t.schemas[ref.split('/').pop()!]) : null;
    if (!lib) return { $ref: `#/components/schemas/${this.name(ref)}` };
    const own = { $ref: `#/components/schemas/${lib.name}` };
    return Object.entries(lib.fields).some(([a, b]) => a !== b) ? { allOf: [own], [TARGET_FIELDS_MARKER]: lib.fields } : own;
  }
  /** Adds a component; returns its reference. */
  component(name: string, schema: any): { $ref: string } {
    const n = uniqueName(name, this.used);
    this.schemas[n] = this.top(schema);
    return { $ref: `#/components/schemas/${n}` };
  }
  private top(schema: any, owner?: string) {
    const s = this.map(schema, owner);
    return this.standard || typeof s.$ref === 'string' ? s : { ...s, [TARGET_SCHEMA_MARKER]: true };
  }
  /** Copies the target components that are used, following their references. */
  collect(roots: any[]) {
    const queue = roots.flatMap((r) => refsOf(r));
    const reverse = new Map([...this.names].map(([a, b]) => [b, a]));
    const done = new Set<string>();
    while (queue.length) {
      const n = queue.pop()!;
      if (done.has(n)) continue;
      done.add(n);
      const original = reverse.get(n);
      if (original && !this.schemas[n]) this.schemas[n] = this.top(this.t.schemas[original], this.std?.owners.get(original));
      queue.push(...refsOf(this.schemas[n]));
    }
  }
  /** owner = the entity whose object this is: it names a field called "id" */
  map(node: any, owner?: string): any {
    if (!node || typeof node !== 'object') return node;
    if (typeof node.$ref === 'string') return this.reference(node.$ref);
    const out: Record<string, any> = this.standard ? standardEnum({ ...node }) : { ...node };
    for (const k of ['items', 'not', 'additionalProperties']) if (node[k] && typeof node[k] === 'object') out[k] = this.map(node[k]);
    for (const k of ['allOf', 'oneOf', 'anyOf']) if (Array.isArray(node[k])) out[k] = node[k].map((s: any) => this.map(s));
    if (node.discriminator?.mapping) out.discriminator = { ...node.discriminator, mapping: Object.fromEntries(Object.entries<any>(node.discriminator.mapping).map(([k, v]) => [k, String(v).startsWith('#/') ? `#/components/schemas/${this.name(v)}` : v])) };
    if (!this.standard) {
      if (node.properties) out.properties = Object.fromEntries(Object.entries(node.properties).map(([n, s]) => [n, this.map(s)]));
      return out;
    }
    delete out.example; // examples carry the target's names: they are generated again
    if (node.properties) {
      const used = new Set<string>();
      const rename = new Map<string, string>();
      const money = moneyFields(node.properties);
      const own = new Set(Object.keys(node.properties));
      out.properties = Object.fromEntries(
        Object.entries<any>(node.properties).filter(([n]) => n !== money?.currency).map(([n, s]) => {
          // "id" next to an existing "orderId" keeps its name
          const wanted = standardFieldName(n, owner);
          const name = uniqueName(wanted !== n && own.has(wanted) ? camel(n) : wanted, used);
          rename.set(n, name);
          if (money?.amounts.includes(n)) {
            this.renamed++;
            return [name, { allOf: [{ $ref: '#/components/schemas/Money' }], ...(s.description ? { description: s.description } : {}), ...(s.readOnly ? { readOnly: true } : {}), [TARGET_FIELDS_MARKER]: { amount: n, currency: money.currency } }];
          }
          let p = standardValue(this.map(s), name);
          if (!p.$ref && !p.description && this.fields[name]) p = { ...p, description: this.fields[name] };
          if (name !== n) {
            this.renamed++;
            // siblings of $ref are not allowed in OpenAPI 3.0
            p = p.$ref ? { allOf: [p], [TARGET_NAME_MARKER]: n } : { ...p, [TARGET_NAME_MARKER]: n };
          }
          return [name, p];
        }),
      );
      if (Array.isArray(out.required)) {
        out.required = out.required.filter((r: string) => r !== money?.currency).map((r: string) => rename.get(r) ?? camel(r));
        if (!out.required.length) delete out.required;
      }
      if (out.discriminator?.propertyName) out.discriminator = { ...out.discriminator, propertyName: rename.get(out.discriminator.propertyName) ?? out.discriminator.propertyName };
    }
    this.limit(out);
    return out;
  }
  limit(s: any) {
    if (!this.standard) return s;
    if (s.type === 'string' && !s.maxLength && !s.enum && !s.format && !s.pattern) (s.maxLength = 255), this.limited++;
    else if (s.type === 'string' && s.pattern && !s.maxLength) (s.maxLength = 255), this.limited++;
    if (s.type === 'array' && !s.maxItems) (s.maxItems = Math.max(100, s.minItems ?? 0)), this.limited++;
    return s;
  }
}
function refsOf(node: any, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => refsOf(n, out));
  else if (node && typeof node === 'object') {
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/components/schemas/')) out.push(node.$ref.split('/').pop()!);
    for (const [k, v] of Object.entries(node)) if (k !== 'example' && k !== 'examples') refsOf(v, out);
  }
  return out;
}

/** An example that fits a schema (synthetic values only). */
export function sampleOf(schema: any, schemas: Record<string, any>, name = 'value', depth = 0, hops = 0): any {
  // recursive and deeply nested objects are left out (undefined), never cut to a value of the wrong type
  if (!schema || hops > 24) return undefined;
  if (schema.$ref) return sampleOf(schemas[schema.$ref.split('/').pop()], schemas, name, depth, hops + 1);
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  if (schema.allOf) {
    const parts = schema.allOf.map((s: any) => sampleOf(s, schemas, name, depth, hops + 1));
    const own = schema.properties ? [sampleOf({ ...schema, allOf: undefined }, schemas, name, depth, hops + 1)] : [];
    const all = [...parts, ...own].filter((x) => x !== undefined);
    return all.length && all.every((x) => x && typeof x === 'object' && !Array.isArray(x)) ? Object.assign({}, ...all) : all[0];
  }
  if (schema.oneOf || schema.anyOf) return sampleOf((schema.oneOf ?? schema.anyOf)[0], schemas, name, depth, hops + 1);
  if (schema.type === 'array') {
    const item = sampleOf(schema.items, schemas, name, depth, hops + 1);
    return item === undefined ? [] : [item];
  }
  if (schema.type === 'object' || schema.properties) {
    if (depth > 3) return undefined;
    return Object.fromEntries(Object.entries<any>(schema.properties ?? {}).map(([n, s]) => [n, sampleOf(s, schemas, n, depth + 1, hops + 1)]).filter(([, v]) => v !== undefined));
  }
  if (name === 'total' && schema.type === 'integer') return Math.max(1, schema.minimum ?? 0); // the list examples hold one item
  if (schema.type === 'integer' || schema.type === 'number') return schema.minimum !== undefined ? schema.minimum + (schema.exclusiveMinimum ? 1 : 0) : schema.type === 'integer' ? 1 : 10.5;
  if (schema.type === 'boolean') return true;
  const byFormat: Record<string, string> = { date: '2026-01-15', 'date-time': '2026-01-15T10:00:00Z', email: 'user@example.com', uuid: '3f2b8c1e-6d4a-4f7b-9a2e-1c5d7e9f0a11', uri: 'https://example.com', binary: '', byte: 'c2FtcGxl' };
  const v = byFormat[schema.format] ?? String(exampleFor(name, undefined, 'item'));
  return schema.maxLength ? v.slice(0, schema.maxLength) : v;
}

const isJson = (ct: string) => /json/i.test(ct) || ct === '*/*';

export function buildFromTarget(source: TargetApi, ctx: TargetContext, input: GenerationInput, meta: BuildMeta): BuiltSpec {
  // only a pass-through API publishes the target's payloads: a standard API gets the portal's
  const std = input.buildMode === 'STANDARD' ? standardisePayloads(source) : null;
  const standard = !!std;
  const t = std?.api ?? source;
  const apiName = apiNameFor(ctx.integrationPoint ?? t.title, t.title, meta);
  const sec = securityModel(input);
  const assumptions = [...t.notes, ...(std?.assumptions ?? [])];
  const openQuestions = [...(std?.openQuestions ?? []), ...t.openQuestions];
  const usedSchemas = new Set<string>(['Error']);
  const mapper = new SchemaMapper(t, std, usedSchemas, ctx.fields);
  const own: Record<string, any> = {}; // schemas the generator adds
  const addOwn = (name: string, schema: any) => {
    if (!own[name]) usedSchemas.add(name), (own[name] = schema);
    return { $ref: `#/components/schemas/${name}` };
  };
  const paths: Record<string, any> = {};
  const scopes: Record<string, string> = {};
  const tags = new Map<string, string>(t.tags.map((x) => [x.name, x.description ?? `Operations on ${x.name}`]));
  const usedTags = new Set<string>();
  const opIds = new Set<string>();
  const trace: TraceEntry[] = [];
  const built: BuiltOperation[] = [];
  const canonical = new Map<string, string>(); // anonymous path -> path (one template per resource)
  const taken = new Set<string>(); // method + anonymous path
  const moved: string[] = [];
  const noBody: string[] = [];
  const noSuccess: string[] = [];
  const paged: string[] = [];
  const nonJson: string[] = [];

  const wanted = standard ? standardPaths(t.operations) : t.operations.map((o) => ({ path: o.path, verbs: [] as string[] }));

  t.operations.forEach((o, i) => {
    const source = opKey(o.method, o.sourcePath);
    const verb = o.method.toLowerCase();
    // ---- path: camelCase parameters (their names are not on the wire), one template per resource, never two operations in one place
    let path = wanted[i].path.replace(/\{([^}]+)\}/g, (_, n) => `{${camel(n)}}`);
    if (path === '/' && standard) path = `/${kebab(derivedNoun(o, apiName))}`;
    if (taken.has(`${verb} ${anonymous(path)}`)) {
      const base = path === '/' ? '' : path;
      const noun = wanted[i].verbs.map((v) => VERB_NOUN[v]).find(Boolean) ?? 'operation';
      let candidate = `${base}/${noun}`;
      for (let n = 2; taken.has(`${verb} ${anonymous(candidate)}`); n++) candidate = `${base}/${noun}-${n}`;
      moved.push(`${source} → ${o.method} ${candidate}`);
      path = candidate;
    }
    const known = canonical.get(anonymous(path));
    const rename = new Map<string, string>(); // target parameter -> name in the path
    const mine = [...path.matchAll(/\{([^}]+)\}/g)].map(([, n]) => n);
    if (known) {
      const theirs = [...known.matchAll(/\{([^}]+)\}/g)].map(([, n]) => n);
      mine.forEach((n, k) => rename.set(n, theirs[k]));
      path = known;
    } else {
      // two parameters of one path must differ (/a/{id}/b/{id})
      const used = new Set<string>();
      path = path.replace(/\{([^}]+)\}/g, (_, n) => `{${uniqueName(n, used)}}`);
      canonical.set(anonymous(path), path);
    }
    taken.add(`${verb} ${anonymous(path)}`);

    const operationId = uniqueName(o.operationId ? camel(o.operationId) : derivedOperationId({ method: o.method, path }), opIds);
    const Op = pascal(operationId);
    // "/getOrderMilestones" keeps its address in a pass-through API, but its scope and texts name the resource
    const firstSegment = words(path.split('/').find((s) => s && !s.startsWith('{')) ?? apiName);
    const nounAt = firstSegment.findIndex((w) => !FORBIDDEN_VERBS.includes(w));
    const firstNoun = firstSegment.slice(Math.max(0, nounAt)).join('-');
    const scope = kebab(firstNoun);
    const write = !['GET', 'HEAD'].includes(o.method);
    if (sec.scoped) scopes[`${scope}.${write ? 'write' : 'read'}`] = write ? `Create and change ${scope.replace(/-/g, ' ')}` : `Read ${scope.replace(/-/g, ' ')}`;
    const opTags = o.tags.length ? o.tags : [scope];
    for (const g of opTags) {
      usedTags.add(g);
      if (!tags.has(g)) tags.set(g, `Operations on ${g.replace(/-/g, ' ')}`);
    }

    // ---- parameters
    const item = (paths[path] ??= {});
    const names = new Set<string>();
    const parameters: any[] = [];
    for (const p of o.parameters) {
      const isPath = p.in === 'path';
      const name = isPath ? rename.get(camel(p.name)) ?? camel(p.name) : standard && ['query', 'cookie'].includes(p.in) ? uniqueName(standardFieldName(p.name), names) : p.name;
      const schema = mapper.limit(standard ? standardValue(mapper.map(p.schema), name) : mapper.map(p.schema));
      const { schema: _s, name: _n, example, ...rest } = p;
      const param = {
        ...rest, name, description: p.description ?? (isPath ? `${words(name).join(' ')} of the ${firstNoun.replace(/-/g, ' ')}.` : `${words(name).join(' ')}.`), schema,
        ...(example !== undefined && !standard ? { example } : {}), ...(name !== p.name ? { [TARGET_NAME_MARKER]: p.name } : {}),
      };
      const sensitive = ['query', 'path'].includes(p.in) && SENSITIVE_WORDS.test(words(p.name).join(' '));
      if (sensitive) openQuestions.push(`${source}: "${p.name}" is sensitive and is sent in the ${p.in} (blocked by SEC-005). Agree with the target team to move it to a header or the body.`);
      else if (p.in === 'query' && SEC005.test(name)) openQuestions.push(`${source}: rule SEC-005 reports the query parameter "${name}" because of its spelling. If it is not sensitive, request a rule waiver for this API.`);
      if (isPath && !sensitive) {
        const shared = (item.parameters ??= []);
        if (!shared.some((x: any) => x.name === name)) shared.push(param);
      } else parameters.push(param);
    }
    // a parameter of the shared template this operation did not declare under that name
    for (const [, n] of path.matchAll(/\{([^}]+)\}/g))
      if (![...(item.parameters ?? []), ...parameters].some((p: any) => p.in === 'path' && p.name === n)) (item.parameters ??= []).push({ name: n, in: 'path', required: true, description: `${words(n).join(' ')}.`, schema: { type: 'string', maxLength: 255 } });

    // ---- payloads
    const media = (content: MediaMap, name: string): { content: Record<string, any>; empty: boolean } => {
      let entries = Object.entries(content);
      if (standard && entries.some(([ct]) => isJson(ct))) entries = entries.filter(([ct]) => isJson(ct)).slice(0, 1);
      if (standard && !entries.some(([ct]) => isJson(ct) || /form/.test(ct))) nonJson.push(`${source} (${entries.map(([ct]) => ct).join(', ')})`);
      let empty = false;
      let shared: any;
      const out: Record<string, any> = {};
      for (const [ct0, m] of entries) {
        const ct = ct0 === '*/*' ? 'application/json' : ct0;
        const has = m.schema && Object.keys(m.schema).length > 0;
        if (!has) empty = true;
        const schema = !has ? (shared ??= addOwn('TargetPayload', freeForm('response'))) : m.schema.$ref ? mapper.map(m.schema) : (shared ??= mapper.component(name, m.schema));
        out[ct] = { schema, ...(!standard && m.example !== undefined ? { example: m.example } : {}), ...(!standard && m.examples ? { examples: m.examples } : {}) };
      }
      return { content: out, empty };
    };

    const responses: Record<string, any> = {};
    const isError = (c: string) => /^[45]/.test(c);
    let success = Object.entries(o.responses).filter(([c]) => /^[23]/.test(c));
    if (!success.some(([c]) => c.startsWith('2'))) {
      const d = o.responses.DEFAULT;
      success = [...success, [o.method === 'DELETE' && !d?.content ? '204' : '200', d ?? {}]];
      if (!d?.content && o.method !== 'DELETE') noSuccess.push(source);
    }
    for (const [c0, r] of success) {
      const code = c0 === '2XX' ? '200' : c0 === '3XX' ? '302' : c0;
      const entry: any = { description: r.description ?? (code === '204' ? 'No content' : 'Successful response'), ...(r.headers ? { headers: mapHeaders(r.headers, mapper) } : {}) };
      if (code !== '204' && o.method !== 'HEAD') {
        if (r.content) {
          const m = media(r.content, `${Op}Response`);
          entry.content = m.content;
          if (m.empty) noSuccess.push(source);
        } else if (code.startsWith('2')) {
          entry.content = { 'application/json': { schema: addOwn('TargetPayload', freeForm('response')) } };
          if (!noSuccess.includes(source)) noSuccess.push(source);
        }
      } else if (o.method === 'HEAD' && code.startsWith('2') && code !== '204') entry.content = { 'application/json': { schema: addOwn('TargetPayload', freeForm('response')) } };
      responses[code] = entry;
    }
    const codes = new Set(['400', '401', '403', '429', '500', ...(path.includes('{') ? ['404'] : []), ...Object.keys(o.responses).filter((c) => isError(c) && /^\d{3}$/.test(c))]);
    for (const c of [...codes].sort())
      responses[c] = LIBRARY_ERRORS[c] ? ERR(LIBRARY_ERRORS[c]) : { description: ERROR_TEXT[c] ?? 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };

    let requestBody: any;
    if (o.requestBody) {
      requestBody = { ...(o.requestBody.description ? { description: o.requestBody.description } : {}), required: o.requestBody.required, content: media(o.requestBody.content, `${Op}Request`).content };
      if (['GET', 'HEAD', 'DELETE'].includes(o.method)) openQuestions.push(`${source}: the target expects a request body, which the guidelines do not allow for ${o.method} (OP-004). Agree on parameters or a POST with the target team, or request a rule waiver.`);
    } else if (['POST', 'PUT', 'PATCH'].includes(o.method)) {
      requestBody = { required: false, content: { 'application/json': { schema: addOwn('NoContentRequest', { type: 'object', description: 'The target operation takes no request body: send nothing or an empty object.' }), example: {} } } };
      noBody.push(source);
    }

    if (standard && o.method === 'POST' && responses['201']) {
      if (!parameters.some((p) => p.in === 'header' && /^idempotency-key$/i.test(p.name))) parameters.unshift({ $ref: '#/components/parameters/idempotencyKey' });
      responses['201'].headers ??= { Location: { description: 'URL of the created resource', schema: { type: 'string', maxLength: 512 } } };
    }
    if (standard && o.method === 'GET' && !path.endsWith('}') && returnsList(o, t) && !(names.has('limit') && names.has('offset')) && !(names.has('pageSize') && names.has('pageToken'))) {
      if (!names.has('limit')) parameters.push({ $ref: '#/components/parameters/limit' });
      if (!names.has('offset')) parameters.push({ $ref: '#/components/parameters/offset' });
      paged.push(source);
    }

    const details = ctx.operations[source];
    const refs = [...new Set(details?.refs ?? [])];
    const human = words(operationId).join(' ');
    const summary = (o.summary ?? o.description?.split(/(?<=[.!?])\s|\n/)[0] ?? human[0].toUpperCase() + human.slice(1)).slice(0, 80);
    item[verb] = {
      tags: opTags, operationId, summary,
      description: `${o.description ?? details?.description ?? `${summary.replace(/[.\s]+$/, '')}.`}${refs.length ? `\n\nSource requirements: ${refs.join(', ')}` : ''}`,
      ...(o.deprecated ? { deprecated: true } : {}),
      ...(refs.length ? { 'x-source-refs': refs } : {}),
      [TARGET_OP_MARKER]: { method: o.method, path: o.sourcePath, ...(o.operationId ? { operationId: o.operationId } : {}) },
      ...payloadMarker(std?.payloads[i]),
      security: [{ [sec.scheme]: sec.scoped ? [`${scope}.${write ? 'write' : 'read'}`] : [] }],
      ...(parameters.length ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses,
    };
    refs.forEach((ref) => trace.push({ ref, apiName, operationId, method: o.method, path }));
    built.push({ resource: firstNoun, kind: 'ACTION', method: o.method, path, operationId, sourceRefs: refs });
  });

  mapper.collect([paths, mapper.schemas]);
  const schemas = { ...mapper.schemas, ...own };
  if (standard) {
    // library schemas used by the standard payloads
    const used = new Set(refsOf([paths, schemas]));
    for (const n of LIBRARY_SCHEMAS) if (used.has(n)) schemas[n] = standardCopy('schemas', n);
  }
  // examples for success and request payloads the target gave none for
  for (const p of Object.values<any>(paths))
    for (const op of Object.values<any>(p))
      for (const holder of [op?.requestBody, ...Object.entries<any>(op?.responses ?? {}).filter(([c]) => /^2/.test(c)).map(([, r]) => r)])
        for (const [ct, m] of Object.entries<any>(holder?.content ?? {}))
          if (/json/i.test(ct) && m.example === undefined && !m.examples) m.example = sampleOf(m.schema, schemas) ?? {};

  const list = (a: string[]) => `${a.slice(0, 8).join(', ')}${a.length > 8 ? ` and ${a.length - 8} more` : ''}`;
  assumptions.unshift(`${t.operations.length} resource(s) in the target specification ${t.fileName}, ${built.length} generated.`);
  if (standard) {
    if (mapper.renamed) assumptions.push(`${mapper.renamed} field(s) got their standard name or type; ${TARGET_NAME_MARKER} and ${TARGET_FIELDS_MARKER} hold the target's fields for the mapping in the proxy.`);
    if (mapper.limited) assumptions.push(`${mapper.limited} text / list field(s) have no limit in the target specification: 255 characters / 100 entries were set. Check them.`);
    if (paged.length) openQuestions.push(`Pagination (limit, offset) was added to ${list(paged)} because the guidelines require it. Confirm that the target supports it, or how it is mapped.`);
    if (nonJson.length) openQuestions.push(`The target has no JSON payload for ${list(nonJson)}. Standard APIs use JSON: decide on a conversion.`);
    const changed = built.filter((b, i) => anonymous(b.path) !== anonymous(t.operations[i].path));
    if (changed.length) openQuestions.push(`${changed.length} path(s) differ from the target after applying the naming guidelines (see Target resources). The developer has to map them to the target's paths.`);
  }
  if (moved.length) openQuestions.push(`These resources got the same address after applying the naming guidelines and were given a sub-resource: ${list(moved)}. Choose better names if needed.`);
  if (noBody.length) assumptions.push(`No request body in the target for ${list(noBody)}: an optional empty body was declared.`);
  if (noSuccess.length) openQuestions.push(`The target specification does not describe the success payload of ${list([...new Set(noSuccess)])}: the schema accepts any object. Ask the target team for it.`);
  if (t.authentication.length) assumptions.push(`Target authentication: ${t.authentication.join('; ')}. The developer configures it as backend authentication; it is not visible to consumers.`);

  const spec = assembleSpec(
    {
      apiName, title: ctx.integrationPoint ?? t.title, description: t.description, integrationPoint: ctx.integrationPoint ?? t.title,
      backend: { name: ctx.integrationPoint ?? t.title, host: t.host ?? ctx.host, basePath: t.basePath !== '/' ? t.basePath : ctx.basePath ?? '/' },
      sourceRefs: [...new Set(trace.map((x) => x.ref))], tags: [...tags].filter(([n]) => usedTags.has(n)).map(([name, description]) => ({ name, description })),
      paths, schemas, scopes, buildMode: input.buildMode,
      generationExtra: { targetSpecification: { fileName: t.fileName, format: t.format, ...(t.version ? { version: t.version } : {}), resources: t.operations.length } },
    },
    input,
    meta,
  );
  const hostKnown = t.host ?? ctx.host;
  return {
    apiName, title: spec.title, doc: spec.doc, yaml: spec.yaml, traceability: trace, operations: built,
    assumptions: [...assumptions, ...spec.assumptions],
    openQuestions: [...openQuestions.filter((q) => !(hostKnown && /target host (is not|was not)/.test(q))), ...spec.openQuestions],
  };
}

const payloadMarker = (p?: Standardised['payloads'][number]) => {
  const at = Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => v));
  return Object.keys(at).length ? { [TARGET_PAYLOAD_MARKER]: at } : {};
};

const derivedNoun = (o: TargetOperation, fallback: string) => words(o.operationId ?? '').filter((w) => !FORBIDDEN_VERBS.includes(w)).join('-') || fallback;

const mapHeaders = (headers: Record<string, any>, mapper: SchemaMapper) =>
  Object.fromEntries(Object.entries(headers).map(([n, h]) => [n, { ...h, schema: mapper.limit(mapper.map(h.schema ?? { type: 'string' })) }]));

/** A collection: the success payload is a list, or an object with a list of objects in it. */
function returnsList(o: TargetOperation, t: TargetApi): boolean {
  const follow = (s: any) => (s?.$ref ? t.schemas[s.$ref.split('/').pop()] : s);
  const s = follow(Object.entries(o.responses).find(([c]) => /^2/.test(c))?.[1].content && Object.values(Object.entries(o.responses).find(([c]) => /^2/.test(c))![1].content!)[0]?.schema);
  if (!s) return false;
  if (s.type === 'array') return true;
  const props = Object.entries<any>(s.properties ?? {}).map(([n, x]) => [n, follow(x)] as const);
  return props.length <= 6 && props.some(([, x]) => x?.type === 'array' && !!(x.items?.$ref || x.items?.properties));
}

// ---------------------------------------------------------------- coverage: same resources as the target
export interface Coverage {
  fileName: string;
  targetCount: number;
  generatedCount: number;
  mapping: { targetMethod: string; targetPath: string; method: string; path: string; operationId: string }[];
  missing: string[];
  /** operations of the specification that are not in the target */
  added: string[];
}
const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head'];
/** Compares a (possibly edited) specification with the target's resources. */
export function coverageOf(doc: any, target: { fileName: string; operations: { method: string; sourcePath: string }[] }): Coverage {
  const wanted = new Set(target.operations.map((o) => opKey(o.method, o.sourcePath)));
  const mapping: Coverage['mapping'] = [];
  const added: string[] = [];
  const found = new Set<string>();
  let generatedCount = 0;
  for (const [path, item] of Object.entries<any>(doc?.paths ?? {}))
    for (const v of VERBS) {
      const op = item?.[v];
      if (!op) continue;
      generatedCount++;
      const s = op[TARGET_OP_MARKER];
      const key = s ? opKey(String(s.method ?? ''), String(s.path ?? '')) : '';
      if (wanted.has(key) && !found.has(key)) {
        found.add(key);
        mapping.push({ targetMethod: s.method, targetPath: s.path, method: v.toUpperCase(), path, operationId: String(op.operationId ?? '') });
      } else added.push(opKey(v, path));
    }
  return { fileName: target.fileName, targetCount: wanted.size, generatedCount, mapping, missing: [...wanted].filter((k) => !found.has(k)), added };
}
