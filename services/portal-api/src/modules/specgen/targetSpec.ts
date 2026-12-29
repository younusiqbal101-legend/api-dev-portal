/**
 * Reads the specification of the TARGET API a designer shares and turns it into one neutral model (TargetApi):
 *   - OpenAPI 3.0 / 3.1 and Swagger 2.0 files (YAML or JSON) – complete: operations, parameters, payload schemas
 *   - API specification documents (PDF, Word, text) – the operations written as "GET /customers/{id}" and the JSON samples
 * Every operation of the target is kept: the generated API must have the same resources as the target.
 * All schemas come out in OpenAPI 3.0 form with local references (#/components/schemas/<Name>).
 */
import YAML from 'yaml';
import { camel, pascal, uniqueName, words } from './naming';

export const TARGET_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head'] as const;
const CREDENTIAL_HEADERS = /^(authorization|proxy-authorization|cookie|x-?api-?key|api-?key|apikey|x-auth-token|x-access-token)$/i;
const IGNORED_HEADERS = /^(accept|content-type|content-length|host)$/i;

export type MediaMap = Record<string, { schema?: any; example?: any; examples?: any }>;
export interface TargetParameter {
  name: string;
  in: 'query' | 'path' | 'header' | 'cookie';
  required: boolean;
  description?: string;
  schema: any;
  [k: string]: any;
}
export interface TargetOperation {
  method: string; // upper case
  /** path relative to the target's base path */
  path: string;
  /** path exactly as written in the target specification */
  sourcePath: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags: string[];
  deprecated?: boolean;
  parameters: TargetParameter[];
  requestBody?: { required: boolean; description?: string; content: MediaMap };
  responses: Record<string, { description?: string; headers?: Record<string, any>; content?: MediaMap }>;
}
export interface TargetApi {
  fileName: string;
  format: 'OpenAPI 3.0' | 'OpenAPI 3.1' | 'Swagger 2.0' | 'Document';
  title: string;
  description?: string;
  version?: string;
  host?: string;
  basePath: string;
  authentication: string[];
  tags: { name: string; description?: string }[];
  operations: TargetOperation[];
  schemas: Record<string, any>;
  notes: string[];
  openQuestions: string[];
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const isObj = (v: any): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The parsed document when the text is OpenAPI / Swagger, null when it is something else; throws when it is broken YAML / JSON. */
export function parseStructured(fileName: string, text: string): Record<string, any> | null {
  const structured = /\.(ya?ml|json)$/i.test(fileName);
  if (!structured && !/^\s*["']?(openapi|swagger)["']?\s*:/m.test(text)) return null;
  let doc: any;
  try {
    // clone: YAML anchors become separate objects
    doc = clone(YAML.parse(text));
  } catch (e: any) {
    if (!structured) return null;
    throw new Error(`${fileName}: not valid YAML / JSON – ${String(e.message).split('\n')[0]}`);
  }
  if (isObj(doc) && (/^3\.[01]/.test(String(doc.openapi ?? '')) || /^2/.test(String(doc.swagger ?? '')))) return doc;
  if (!structured) return null;
  throw new Error(`${fileName}: not an OpenAPI 3.x or Swagger 2.0 document. Export the target's specification in one of these formats, or upload its API document as PDF, Word or text.`);
}

// ---------------------------------------------------------------- schemas (3.0 / 3.1 / 2.0 -> 3.0)
const SCHEMA_KEYS = new Set([
  'title', 'multipleOf', 'maximum', 'exclusiveMaximum', 'minimum', 'exclusiveMinimum', 'maxLength', 'minLength', 'pattern', 'maxItems', 'minItems', 'uniqueItems',
  'maxProperties', 'minProperties', 'required', 'enum', 'type', 'not', 'allOf', 'oneOf', 'anyOf', 'items', 'properties', 'additionalProperties', 'description',
  'format', 'default', 'nullable', 'discriminator', 'readOnly', 'writeOnly', 'example', 'externalDocs', 'deprecated', 'xml',
]);

class SchemaReader {
  /** pointer -> component name */
  private names = new Map<string, string>();
  private used = new Set<string>(['Error']); // reserved for the APIM standard error
  schemas: Record<string, any> = {};
  dropped = new Set<string>();

  constructor(private doc: any) {}

  resolve(ref: string): any {
    return ref.slice(2).split('/').reduce((a: any, k) => (a === undefined || a === null ? undefined : a[decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~')]), this.doc);
  }
  /** Follows references of parameters, bodies, responses … (not schemas). */
  deref(o: any): any {
    for (let i = 0; i < 20 && typeof o?.$ref === 'string'; i++) o = this.resolve(o.$ref);
    return o;
  }

  /** Component name of a schema reference; the schema is read once, so recursive schemas stay references. */
  private component(ref: string): string {
    const known = this.names.get(ref);
    if (known) return known;
    const target = this.resolve(ref);
    if (target === undefined) throw new Error(`the reference ${ref} does not exist in the document`);
    const last = ref.split('/').pop()!;
    const base = decodeURIComponent(last).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'Schema';
    const name = uniqueName(base === 'Error' ? 'TargetError' : base, this.used);
    this.names.set(ref, name);
    this.schemas[name] = {}; // keeps the order of first use
    this.schemas[name] = this.read(target);
    return name;
  }

  read(node: any): any {
    if (node === true || node === undefined || node === null) return {};
    if (node === false) return { not: {} };
    if (!isObj(node)) return {};
    if (typeof node.$ref === 'string') return { $ref: `#/components/schemas/${this.component(node.$ref)}` };
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === 'properties' && isObj(v)) out.properties = Object.fromEntries(Object.entries(v).map(([n, s]) => [n, this.read(s)]));
      else if (k === 'items') out.items = this.read(Array.isArray(v) ? (v.length === 1 ? v[0] : { oneOf: v }) : v);
      else if (k === 'not') out.not = this.read(v);
      else if (k === 'additionalProperties') out.additionalProperties = isObj(v) ? this.read(v) : v;
      else if (['allOf', 'oneOf', 'anyOf'].includes(k) && Array.isArray(v)) {
        const parts = v.filter((s) => s?.type !== 'null');
        if (parts.length < v.length) out.nullable = true;
        if (parts.length) out[k] = parts.map((s) => this.read(s));
      } else if (k === 'required') {
        if (Array.isArray(v) && v.length) out.required = [...new Set(v)];
      } else if (k === 'enum') {
        if (Array.isArray(v) && v.length) out.enum = v;
      } else if (k === 'type' && Array.isArray(v)) {
        const types = v.filter((t) => t !== 'null');
        if (types.length < v.length) out.nullable = true;
        if (types.length === 1) out.type = types[0];
        else if (types.length > 1) out.anyOf = types.map((type) => ({ type, ...(type === 'array' ? { items: {} } : {}) }));
      } else if (k === 'type' && v === 'file') Object.assign(out, { type: 'string', format: 'binary' });
      else if (k === 'const') out.enum = [v];
      else if (k === 'examples' && Array.isArray(v)) out.example ??= v[0];
      else if (k === 'x-nullable') out.nullable = v === true;
      else if ((k === 'exclusiveMinimum' || k === 'exclusiveMaximum') && typeof v === 'number') Object.assign(out, { [k]: true, [k === 'exclusiveMinimum' ? 'minimum' : 'maximum']: v });
      else if (k === 'discriminator') {
        const d = typeof v === 'string' ? { propertyName: v } : { ...(v as any) };
        if (isObj(d.mapping))
          d.mapping = Object.fromEntries(Object.entries(d.mapping).map(([n, r]) => [n, typeof r === 'string' && r.startsWith('#/') ? `#/components/schemas/${this.component(r)}` : r]));
        out.discriminator = d;
      } else if (k.startsWith('x-') || SCHEMA_KEYS.has(k)) out[k] = v;
      else this.dropped.add(k);
    }
    if (out.type === 'array' && !out.items) out.items = {};
    return out;
  }
}

/** References to other files or URLs are refused, never fetched. */
function externalRefs(node: any, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((n) => externalRefs(n, out));
  else if (isObj(node)) {
    if (typeof node.$ref === 'string' && !node.$ref.startsWith('#/')) out.add(node.$ref);
    for (const [k, v] of Object.entries(node)) if (k !== 'example' && k !== 'examples') externalRefs(v, out);
  }
  return out;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function describeAuth(schemes: Record<string, any>): string[] {
  return Object.values<any>(schemes ?? {})
    .filter(isObj)
    .map((s) =>
      s.type === 'apiKey' ? `API key in ${s.in} "${s.name}"`
      : s.type === 'basic' || (s.type === 'http' && String(s.scheme).toLowerCase() === 'basic') ? 'HTTP Basic'
      : s.type === 'http' ? `HTTP ${s.scheme}`
      : s.type === 'oauth2' ? `OAuth 2.0 (${s.flow ?? Object.keys(s.flows ?? {}).join(', ')})`
      : String(s.type ?? 'unknown'));
}

function serverOf(doc: any): { host?: string; basePath: string } {
  if (doc.swagger) return { host: text(doc.host), basePath: cleanBase(text(doc.basePath) ?? '/') };
  const s = Array.isArray(doc.servers) ? doc.servers[0] : undefined;
  const url = String(s?.url ?? '').replace(/\{([^}]+)\}/g, (_, v) => String(s?.variables?.[v]?.default ?? v));
  const m = /^(?:https?:)?\/\/([^/]+)(\/.*)?$/i.exec(url);
  return m ? { host: m[1], basePath: cleanBase(m[2] ?? '/') } : { basePath: cleanBase(url || '/') };
}
const cleanBase = (p: string) => `/${p.split(/[?#]/)[0].split('/').filter(Boolean).join('/')}`;

/** /api/v1/customers, /api/v1/orders -> base path + /api/v1: the version belongs to the server URL, and the backend URL stays the same. */
function liftVersion(t: TargetApi) {
  const first = t.operations[0].path.split('/').filter(Boolean);
  const at = first.findIndex((s) => /^v\d+(\.\d+)*$/i.test(s));
  if (at < 0) return;
  const prefix = first.slice(0, at + 1);
  if (prefix.some((s) => s.includes('{'))) return;
  const start = `/${prefix.join('/')}/`;
  if (!t.operations.every((o) => o.path.startsWith(start) && o.path.length > start.length)) return;
  for (const o of t.operations) o.path = o.path.slice(start.length - 1);
  t.basePath = cleanBase(`${t.basePath}/${prefix.join('/')}`);
}

export function readOpenApi(fileName: string, input: Record<string, any>): TargetApi {
  const ext = [...externalRefs(input)];
  if (ext.length)
    throw new Error(`${fileName}: refers to other files (${ext.slice(0, 3).join(', ')}${ext.length > 3 ? ', …' : ''}). Bundle the specification into one file first, then upload it again.`);
  const doc = input;
  const v2 = !!doc.swagger;
  const reader = new SchemaReader(doc);
  const notes: string[] = [];
  const openQuestions: string[] = [];
  const operations: TargetOperation[] = [];
  const skipped: string[] = [];
  let credentialHeaders = false;

  const media = (content: any): MediaMap =>
    Object.fromEntries(
      Object.entries<any>(content ?? {}).map(([ct, m]) => [ct, { ...(m?.schema !== undefined ? { schema: reader.read(m.schema) } : {}), ...(m?.example !== undefined ? { example: m.example } : {}), ...(isObj(m?.examples) ? { examples: Object.fromEntries(Object.entries(m.examples).map(([n, e]) => [n, reader.deref(e)])) } : {}) }]),
    );

  try {
    for (const [path, rawItem] of Object.entries<any>(doc.paths ?? {})) {
      const item = reader.deref(rawItem);
      if (!path.startsWith('/') || !isObj(item)) continue;
      for (const m of ['options', 'trace']) if (item[m]) skipped.push(`${m.toUpperCase()} ${path}`);
      for (const method of TARGET_METHODS) {
        const op = item[method];
        if (!isObj(op)) continue;
        const merged = new Map<string, any>();
        for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])].map((x: any) => reader.deref(x))) if (p?.name && p.in) merged.set(`${p.in}:${p.name}`, p);
        const all = [...merged.values()];
        const parameters: TargetParameter[] = [];
        for (const p of all.filter((x) => ['query', 'path', 'header', 'cookie'].includes(x.in))) {
          if (p.in === 'header' && IGNORED_HEADERS.test(p.name)) continue;
          if (p.in === 'header' && CREDENTIAL_HEADERS.test(p.name)) {
            credentialHeaders = true;
            continue;
          }
          const { name, in: where, description, required, schema, content, collectionFormat, example, examples, style, explode, allowReserved, deprecated, ...rest } = p;
          const s = v2 ? reader.read(Object.fromEntries(Object.entries(rest).filter(([k]) => SCHEMA_KEYS.has(k) || k === 'x-nullable'))) : reader.read(schema ?? Object.values<any>(content ?? {})[0]?.schema);
          parameters.push({
            name, in: where, required: where === 'path' ? true : required === true, ...(text(description) ? { description: description.trim() } : {}), schema: s,
            ...(v2 && s.type === 'array' && where === 'query' ? { style: 'form', explode: collectionFormat === 'multi' } : {}),
            ...(style ? { style } : {}), ...(explode !== undefined ? { explode } : {}), ...(allowReserved !== undefined ? { allowReserved } : {}),
            ...(deprecated ? { deprecated: true } : {}), ...(example !== undefined ? { example } : {}),
          });
        }
        // a path parameter the target forgot to declare
        for (const [, n] of path.matchAll(/\{([^}]+)\}/g))
          if (!parameters.some((p) => p.in === 'path' && p.name === n)) parameters.push({ name: n, in: 'path', required: true, schema: { type: 'string' } });
        for (let i = parameters.length - 1; i >= 0; i--) if (parameters[i].in === 'path' && !path.includes(`{${parameters[i].name}}`)) parameters.splice(i, 1);

        let requestBody: TargetOperation['requestBody'];
        if (v2) {
          const consumes: string[] = op.consumes ?? doc.consumes ?? ['application/json'];
          const body = all.find((p) => p.in === 'body');
          const form = all.filter((p) => p.in === 'formData');
          if (body) requestBody = { required: body.required === true, ...(text(body.description) ? { description: body.description.trim() } : {}), content: Object.fromEntries((consumes.length ? consumes : ['application/json']).map((ct) => [ct, { schema: reader.read(body.schema) }])) };
          else if (form.length) {
            const req = form.filter((f) => f.required === true).map((f) => f.name);
            const schema = reader.read({ type: 'object', ...(req.length ? { required: req } : {}), properties: Object.fromEntries(form.map((f) => [f.name, Object.fromEntries(Object.entries(f).filter(([k]) => SCHEMA_KEYS.has(k) && k !== 'required'))])) });
            const ct = form.some((f) => f.type === 'file') || consumes.includes('multipart/form-data') ? 'multipart/form-data' : 'application/x-www-form-urlencoded';
            requestBody = { required: req.length > 0, content: { [ct]: { schema } } };
          }
        } else if (op.requestBody) {
          const rb = reader.deref(op.requestBody);
          if (isObj(rb?.content) && Object.keys(rb.content).length) requestBody = { required: rb.required === true, ...(text(rb.description) ? { description: rb.description.trim() } : {}), content: media(rb.content) };
        }

        const responses: TargetOperation['responses'] = {};
        for (const [code, raw] of Object.entries<any>(op.responses ?? {})) {
          if (code.startsWith('x-')) continue;
          // failures are replaced by the APIM standard error: only the status code matters
          if (/^[45]/.test(code)) {
            responses[code.toUpperCase()] = {};
            continue;
          }
          const r = reader.deref(raw) ?? {};
          const headers = Object.fromEntries(
            Object.entries<any>(r.headers ?? {}).map(([n, h0]) => {
              const h = reader.deref(h0) ?? {};
              const schema = v2 ? reader.read(Object.fromEntries(Object.entries(h).filter(([k]) => SCHEMA_KEYS.has(k) && k !== 'description'))) : reader.read(h.schema);
              return [n, { ...(text(h.description) ? { description: h.description.trim() } : {}), schema }];
            }),
          );
          const produces: string[] = op.produces ?? doc.produces ?? ['application/json'];
          const content = v2
            ? r.schema ? Object.fromEntries((produces.length ? produces : ['application/json']).map((ct) => [ct, { schema: reader.read(r.schema), ...(r.examples?.[ct] !== undefined ? { example: r.examples[ct] } : {}) }])) : undefined
            : isObj(r.content) && Object.keys(r.content).length ? media(r.content) : undefined;
          responses[code.toUpperCase()] = { ...(text(r.description) ? { description: r.description.trim() } : {}), ...(Object.keys(headers).length ? { headers } : {}), ...(content ? { content } : {}) };
        }
        if (op.callbacks) openQuestions.push(`${method.toUpperCase()} ${path}: the target calls the consumer back (callbacks). Callbacks are not part of the generated API – decide how consumers receive them.`);
        operations.push({
          method: method.toUpperCase(), path, sourcePath: path, operationId: text(op.operationId), summary: text(op.summary), description: text(op.description),
          tags: (Array.isArray(op.tags) ? op.tags : []).filter((x: any) => typeof x === 'string'), ...(op.deprecated === true ? { deprecated: true } : {}), parameters, ...(requestBody ? { requestBody } : {}), responses,
        });
      }
    }
  } catch (e: any) {
    throw new Error(`${fileName}: ${e.message}`);
  }
  if (!operations.length) throw new Error(`${fileName}: the specification has no operations (paths).`);
  if (skipped.length) notes.push(`${skipped.join(', ')}: not generated – the gateway answers OPTIONS (CORS) itself and TRACE is not allowed.`);
  if (credentialHeaders) notes.push('Credential headers of the target (Authorization, API key …) are not part of the consumer contract: consumers authenticate at the gateway, the gateway authenticates at the target.');
  if (reader.dropped.size) notes.push(`JSON Schema keywords without an OpenAPI 3.0 equivalent were left out: ${[...reader.dropped].sort().join(', ')}.`);
  const { host, basePath } = serverOf(doc);
  if (!host) openQuestions.push(`${fileName}: the target host is not in the specification – add x-backend.host before the design is submitted.`);
  const t: TargetApi = {
    fileName, format: v2 ? 'Swagger 2.0' : /^3\.1/.test(String(doc.openapi)) ? 'OpenAPI 3.1' : 'OpenAPI 3.0',
    title: text(doc.info?.title) ?? titleFromFile(fileName), description: text(doc.info?.description), version: text(String(doc.info?.version ?? '')),
    host, basePath, authentication: [...new Set(describeAuth(v2 ? doc.securityDefinitions : doc.components?.securitySchemes))],
    tags: (Array.isArray(doc.tags) ? doc.tags : []).filter((x: any) => text(x?.name)).map((x: any) => ({ name: x.name, description: text(x.description) })),
    operations, schemas: reader.schemas, notes, openQuestions,
  };
  liftVersion(t);
  return t;
}

export const titleFromFile = (fileName: string) =>
  words(fileName.replace(/\.[^.]+$/, '')).filter((w) => !/^(\d+|v\d*|target|spec|specs|specification|openapi|swagger|api|doc|document)$/.test(w)).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'Target';

// ---------------------------------------------------------------- API specification documents (PDF, Word, text)
const MAX_PATH = 500;
const METHOD = '(GET|POST|PUT|PATCH|DELETE|HEAD)';
const URL_PATH = String.raw`(?:https?:\/\/([A-Za-z0-9.-]+)(?::\d+)?)?(\/[A-Za-z0-9_{}:.$()'/-]*[A-Za-z0-9_})])\/?`;
const GAP = String.raw`[ \t:|` + '`' + String.raw`*]{1,8}`;
// within one line: "GET /customers/{id}", or – when the line has none – "/customers/{id} | GET"
const METHOD_FIRST = new RegExp(String.raw`\b${METHOD}\b${GAP}${URL_PATH}`, 'g');
const PATH_FIRST = new RegExp(String.raw`(?:^|[\s|` + '`' + String.raw`])${URL_PATH}${GAP}\(?${METHOD}\b`, 'g');
// table cells extracted from Word / PDF: the method and the path alone on their lines
const ONLY_METHOD = new RegExp(String.raw`^${METHOD}$`);
const ONLY_PATH = new RegExp(String.raw`^${URL_PATH}$`);

export interface FoundOperation {
  method: string;
  path: string;
  host?: string;
  index: number;
  end: number;
}

/** "GET /customers/{id}", "POST: https://host/orders", table rows and "/orders | POST" – each method + path once, in document order. */
export function findOperations(body: string): FoundOperation[] {
  const found: FoundOperation[] = [];
  const push = (method: string, path: string, host: string | undefined, index: number, end: number) => {
    if (path.length > MAX_PATH) return; // no real address; keeps the parsing of odd documents fast
    // :id and <id> style parameters become {id}
    const p = `/${path.split('/').filter(Boolean).map((s) => s.replace(/^:([A-Za-z]\w*)$/, '{$1}')).join('/')}`;
    if (p !== '/') found.push({ method, path: p, host, index, end });
  };
  // same length, so positions stay valid: <id> becomes {id}
  const src = body.replace(/<([A-Za-z]\w*)>/g, '{$1}');
  let at = 0;
  let cell: { method?: string; path?: string; host?: string; index: number; line: number } | null = null;
  for (const [n, line] of src.split('\n').entries()) {
    const before = found.length;
    for (const m of line.matchAll(METHOD_FIRST)) push(m[1], m[3], m[2], at + m.index!, at + m.index! + m[0].length);
    if (found.length === before) for (const m of line.matchAll(PATH_FIRST)) push(m[3], m[2], m[1], at + m.index!, at + m.index! + m[0].length);
    const cellText = line.replace(/[|`*]/g, ' ').trim();
    const method = ONLY_METHOD.exec(cellText)?.[1];
    const url = ONLY_PATH.exec(cellText);
    if (method || url) {
      // the first cell of a pair waits for its partner in one of the next lines
      if (cell && n - cell.line <= 6 && (method ? cell.path : cell.method)) {
        push(method ?? cell.method!, url?.[2] ?? cell.path!, url?.[1] ?? cell.host, cell.index, at + line.length);
        cell = null;
      } else cell = { method, path: url?.[2], host: url?.[1], index: at, line: n };
    }
    at += line.length + 1;
  }
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.index - b.index)
    .filter((o) => {
      const k = `${o.method} ${o.path.replace(/\{[^}]+\}/g, '{}')}`;
      return !seen.has(k) && seen.add(k);
    });
}

/** Schema of a JSON sample. Sample values are never copied: documents may contain real personal data. */
export function schemaFromSample(v: any): any {
  if (Array.isArray(v)) return { type: 'array', items: v.length ? schemaFromSample(v[0]) : {} };
  if (v === null) return { nullable: true };
  if (typeof v === 'object') return { type: 'object', properties: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, schemaFromSample(x)])) };
  if (typeof v === 'number') return { type: Number.isInteger(v) ? 'integer' : 'number' };
  if (typeof v === 'boolean') return { type: 'boolean' };
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/.test(v)) return { type: 'string', format: 'date-time' };
  if (/^\d{4}-\d\d-\d\d$/.test(v)) return { type: 'string', format: 'date' };
  return { type: 'string' };
}

/** JSON objects / arrays in the text, with the words in front of each. */
function jsonSamples(section: string): { value: any; before: string }[] {
  const out: { value: any; before: string }[] = [];
  for (let i = 0; i < section.length; i++) {
    if (section[i] !== '{' && section[i] !== '[') continue;
    let depth = 0;
    let str = false;
    for (let j = i; j < section.length; j++) {
      const c = section[j];
      if (str) {
        if (c === '\\') j++;
        else if (c === '"') str = false;
      } else if (c === '"') str = true;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && --depth === 0) {
        try {
          const value = JSON.parse(section.slice(i, j + 1));
          if (typeof value === 'object' && value && Object.keys(value).length) {
            out.push({ value, before: section.slice(Math.max(0, i - 160), i) });
            i = j;
          }
        } catch {
          /* not JSON: a path parameter or prose */
        }
        break;
      }
    }
  }
  return out;
}

export function readDocument(fileName: string, body: string): TargetApi {
  const ops = findOperations(body);
  if (!ops.length)
    throw new Error(`${fileName}: no operations found. Write each one as method and path (for example "GET /customers/{customerId}"), or share the target's OpenAPI / Swagger file.`);
  const without: string[] = [];
  const operations = ops.map((o, i): TargetOperation => {
    const section = body.slice(o.end, ops[i + 1]?.index ?? body.length);
    const samples = jsonSamples(section);
    const takesBody = ['POST', 'PUT', 'PATCH'].includes(o.method);
    const lastWord = (s: string) => [...s.matchAll(/\b(request|response|returns?|output|input|payload|body)\b/gi)].pop()?.[1].toLowerCase();
    const kindOf = (s: { before: string }) => (/^(request|input)$/.test(lastWord(s.before.replace(/\b(payload|body)\b/gi, '')) ?? '') ? 'req' : /^(response|returns?|output)$/.test(lastWord(s.before.replace(/\b(payload|body)\b/gi, '')) ?? '') ? 'res' : null);
    let req = takesBody ? samples.find((s) => kindOf(s) === 'req') : undefined;
    if (takesBody && !req) req = samples.find((s) => kindOf(s) === null);
    // error samples are not success payloads
    const res = samples.find((s) => s !== req && kindOf(s) !== 'req' && !/\b(error|fault|[45]\d\d)\b/i.test(s.before.slice(-60)));
    const missing = [...(takesBody && !req ? ['request'] : []), ...(o.method !== 'DELETE' && o.method !== 'HEAD' && !res ? ['response'] : [])];
    if (missing.length) without.push(`${o.method} ${o.path} (${missing.join(' and ')})`);
    const summary = section.split('\n')[0].replace(/^[\s:|–—*`-]+|[\s|*`]+$/g, '');
    return {
      method: o.method, path: o.path, sourcePath: o.path, tags: [],
      ...(/^[A-Z][^{}[\]]{5,100}$/.test(summary) ? { summary } : {}),
      parameters: [...o.path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({ name, in: 'path' as const, required: true, schema: { type: 'string' } })),
      ...(takesBody ? { requestBody: { required: !!req, content: { 'application/json': { schema: req ? schemaFromSample(req.value) : freeForm('request') } } } } : {}),
      responses: o.method === 'DELETE' && !res ? { '204': {} } : { [o.method === 'POST' && /\b201\b/.test(section) ? '201' : '200']: { content: { 'application/json': { schema: res ? schemaFromSample(res.value) : freeForm('response') } } } },
    };
  });
  const host = ops.find((o) => o.host)?.host ?? /\b(?:host|base\s*url|endpoint|server)\s*[:=]\s*(?:https?:\/\/)?([a-z0-9.-]+\.[a-z]{2,})/i.exec(body)?.[1];
  const base = /base\s*(?:path|url)\s*[:=]\s*(?:https?:\/\/[^/\s]+)?(\/[A-Za-z0-9_./-]*)/i.exec(body)?.[1];
  const t: TargetApi = {
    fileName, format: 'Document', title: titleFromFile(fileName), host, basePath: cleanBase(base ?? '/'), authentication: [], tags: [], operations, schemas: {},
    notes: ['Read from a document: the operations and JSON samples were recognised in the text. An OpenAPI / Swagger file gives a complete result.'],
    openQuestions: [
      ...(without.length ? [`${fileName}: no payload sample found for ${without.slice(0, 10).join(', ')}${without.length > 10 ? ` and ${without.length - 10} more` : ''} – the schema accepts any object until you add its fields.`] : []),
      ...(host ? [] : [`${fileName}: the target host was not found – add x-backend.host before the design is submitted.`]),
    ],
  };
  if (t.basePath !== '/') for (const o of t.operations) if (o.path.startsWith(`${t.basePath}/`)) o.path = o.path.slice(t.basePath.length);
  liftVersion(t);
  return t;
}
export const freeForm = (what: 'request' | 'response') => ({ type: 'object', additionalProperties: true, description: `The target specification does not describe the fields of this ${what}.` });

/** What the wizard and the job page show about a target specification (no payloads). */
export const summarizeTarget = (t: TargetApi) => ({
  fileName: t.fileName, format: t.format, title: t.title, version: t.version ?? null, host: t.host ?? null, basePath: t.basePath, authentication: t.authentication,
  operations: t.operations.map((o) => ({ method: o.method, path: o.sourcePath, summary: o.summary ?? null })),
  notes: t.notes, openQuestions: t.openQuestions,
});
export const derivedOperationId = (o: Pick<TargetOperation, 'method' | 'path'>) =>
  camel(`${o.method.toLowerCase()} ${o.path.split('/').filter(Boolean).map((s) => (s.includes('{') ? `by ${pascal(s)}` : s)).join(' ')}`);
