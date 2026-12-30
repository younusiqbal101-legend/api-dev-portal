/**
 * Request and response fields of a STANDARD specification as the designer edits them (YAML generator → Standard payloads).
 * The fields are read from the current YAML and written back into it: everything else in the YAML – also what the designer
 * changed by hand – stays. A pass-through API has no editable payloads: it publishes the target's.
 */
import { z } from 'zod';
import { BadRequest } from '../../common/errors';
import { STANDARD_MARKER, standardCopy } from '../governance/standards';
import { applyDataGovernance, type TermAliases } from './dataGovernance';
import { camel } from './naming';
import { FIELDS_REQUIRED, LIBRARY_SCHEMAS, TARGET_FIELDS_MARKER } from './standardPayload';
import { sampleOf, TARGET_NAME_MARKER } from './targetBuilder';

export const SIMPLE_TYPES = ['string', 'integer', 'number', 'boolean', 'date', 'date-time', 'email', 'uuid', 'object'] as const;
const NAME = /^[a-z][a-zA-Z0-9]*$/;
const OBJECT_NAME = /^[A-Z][A-Za-z0-9]*$/;

export const PayloadField = z.object({
  /** name before this change; empty for a new field */
  was: z.string().max(80).optional(),
  name: z.string().trim().min(1).max(80).regex(NAME, 'camelCase, e.g. orderNumber'),
  /** a simple type or the name of another object, e.g. Money or OrderLine */
  type: z.string().min(1).max(80),
  list: z.boolean().default(false),
  required: z.boolean().default(false),
  readOnly: z.boolean().default(false),
  description: z.string().trim().max(500).optional(),
  maxLength: z.number().int().min(1).max(100_000).optional(),
  enum: z.array(z.string().trim().regex(/^[A-Z][A-Z0-9_]*$/, 'UPPER_SNAKE_CASE, e.g. IN_TRANSIT').max(60)).max(100).optional(),
  /** field of the target it is filled from (mapping for the developer) */
  target: z.string().trim().max(200).optional(),
});
export type PayloadField = z.infer<typeof PayloadField>;
export const PayloadChange = z.object({
  objects: z
    .array(z.object({ name: z.string().trim().min(2).max(80).regex(OBJECT_NAME, 'PascalCase, e.g. OrderLine'), fields: z.array(PayloadField).min(1, 'enter at least one field').max(300) }))
    .min(1)
    .max(100),
});
export type PayloadChange = z.infer<typeof PayloadChange>;

export interface PayloadObject {
  name: string;
  description?: string;
  /** the generator could not derive the fields: the designer has to enter them */
  incomplete: boolean;
  /** why the fields can only be changed in the YAML */
  locked?: string;
  usedBy: { operationId: string; method: string; path: string; as: 'request' | 'response' | 'nested' }[];
  fields: PayloadField[];
}

const REF = '#/components/schemas/';
const refName = (s: any): string | undefined => (typeof s?.$ref === 'string' && s.$ref.startsWith(REF) ? s.$ref.slice(REF.length) : undefined);
/** { $ref } or { allOf: [{ $ref }], … } (a reference with a description or a marker) */
const objectOf = (s: any): string | undefined => refName(s) ?? (Array.isArray(s?.allOf) && s.allOf.length === 1 ? refName(s.allOf[0]) : undefined);
const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head'];

function* contents(doc: any): Generator<{ op: any; method: string; path: string; as: 'request' | 'response'; media: any }> {
  for (const [path, item] of Object.entries<any>(doc.paths ?? {}))
    for (const v of VERBS) {
      const op = item?.[v];
      if (!op) continue;
      for (const m of Object.values<any>(op.requestBody?.content ?? {})) yield { op, method: v.toUpperCase(), path, as: 'request', media: m };
      for (const [code, r] of Object.entries<any>(op.responses ?? {})) if (/^2/.test(code)) for (const m of Object.values<any>(r?.content ?? {})) yield { op, method: v.toUpperCase(), path, as: 'response', media: m };
    }
}

function refsIn(node: any, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((n) => refsIn(n, out));
  else if (node && typeof node === 'object') {
    const n = refName(node);
    if (n) out.add(n);
    for (const [k, v] of Object.entries(node)) if (k !== 'example' && k !== 'examples') refsIn(v, out);
  }
  return out;
}
/** { items: [X], total }: the standard list; its structure is fixed, the designer edits X */
const listItem = (s: any): string | undefined => {
  const names = Object.keys(s?.properties ?? {});
  return names.includes('items') && names.every((n) => ['items', 'total'].includes(n)) ? objectOf(s.properties.items?.items) : undefined;
};

function readField(name: string, s0: any, required: boolean): PayloadField {
  const isList = s0?.type === 'array';
  const s = isList ? s0.items : s0;
  const type = objectOf(s) ?? (s?.type === 'string' && ['date', 'date-time', 'email', 'uuid'].includes(s.format) ? s.format : (SIMPLE_TYPES as readonly string[]).includes(s?.type) ? s.type : s?.properties || !s?.type ? 'object' : 'string');
  const fields = s0?.[TARGET_FIELDS_MARKER] ?? s?.[TARGET_FIELDS_MARKER];
  const parts = fields && typeof fields === 'object' ? [...new Set(Object.values<string>(fields))].join(', ') : undefined;
  return {
    was: name, name, type, list: isList, required, readOnly: s0?.readOnly === true,
    ...(s0?.description ? { description: String(s0.description) } : {}),
    ...(s?.maxLength ? { maxLength: s.maxLength } : {}),
    ...(Array.isArray(s?.enum) ? { enum: s.enum.map(String) } : {}),
    ...(s0?.[TARGET_NAME_MARKER] ? { target: String(s0[TARGET_NAME_MARKER]) } : parts ? { target: parts } : {}),
  };
}

export function payloadsOf(doc: any): PayloadObject[] {
  const schemas: Record<string, any> = doc?.components?.schemas ?? {};
  const out = new Map<string, PayloadObject>();
  const visit = (name: string, use: PayloadObject['usedBy'][number]) => {
    const s = schemas[name];
    if (!s || s[STANDARD_MARKER]) return;
    const item = listItem(s);
    if (item) return visit(item, use);
    let o = out.get(name);
    if (!o) {
      const locked = s.allOf || s.oneOf || s.anyOf ? 'combined of several schemas' : s.type && s.type !== 'object' ? `a plain ${s.type}` : undefined;
      const required = new Set<string>(Array.isArray(s.required) ? s.required : []);
      o = {
        name, ...(s.description ? { description: String(s.description) } : {}), incomplete: s[FIELDS_REQUIRED] === true, ...(locked ? { locked } : {}), usedBy: [],
        fields: locked ? [] : Object.entries<any>(s.properties ?? {}).map(([n, p]) => readField(n, p, required.has(n))),
      };
      out.set(name, o);
      for (const child of refsIn(s)) if (child !== name) visit(child, { ...use, as: 'nested' });
    }
    if (!o.usedBy.some((u) => u.operationId === use.operationId && u.as === use.as)) o.usedBy.push(use);
  };
  for (const c of contents(doc)) for (const n of refsIn(c.media.schema)) visit(n, { operationId: String(c.op.operationId ?? ''), method: c.method, path: c.path, as: c.as });
  return [...out.values()].filter((o) => o.name !== 'NoContentRequest').sort((a, b) => Number(b.incomplete) - Number(a.incomplete));
}

/** Schema of one field; an existing field keeps what the table does not show (pattern, minimum, markers …). */
function writeField(f: PayloadField, before: any, known: (n: string) => boolean): any {
  const base = (): any => {
    if (!(SIMPLE_TYPES as readonly string[]).includes(f.type)) {
      if (!known(f.type)) throw BadRequest(`Field "${f.name}": there is no object "${f.type}". Add it first, or choose another type.`);
      return { $ref: `${REF}${f.type}` };
    }
    const old = f.list ? before?.items : before;
    const was = before ? readField(f.name, before, false) : undefined;
    const keep = was && was.type === f.type && was.list === f.list ? structuredClone(old) : {};
    for (const k of ['description', 'readOnly', 'example', 'enum', 'maxLength', TARGET_NAME_MARKER]) delete keep[k];
    if (f.type === 'object') return Object.keys(keep).length ? keep : { type: 'object', additionalProperties: true };
    if (['date', 'date-time', 'email', 'uuid'].includes(f.type)) return { ...keep, type: 'string', format: f.type, ...(f.type === 'email' ? { maxLength: f.maxLength ?? 254 } : {}) };
    if (f.type !== 'string') return { ...keep, type: f.type };
    if (f.enum?.length) return { ...keep, type: 'string', enum: [...new Set(f.enum)] };
    return { ...keep, type: 'string', maxLength: f.maxLength ?? 255 };
  };
  let s = base();
  if (f.list) s = { type: 'array', maxItems: before?.type === 'array' ? before.maxItems ?? 100 : 100, items: s };
  const old = before ? readField(f.name, before, false) : undefined;
  const extra: Record<string, unknown> = {
    ...(f.description ? { description: f.description } : {}),
    ...(f.readOnly ? { readOnly: true } : {}),
    // the parts of Money / Address keep their detailed origin while the text is unchanged
    ...(f.target && before?.[TARGET_FIELDS_MARKER] && f.target === old?.target ? { [TARGET_FIELDS_MARKER]: before[TARGET_FIELDS_MARKER], ...(before[TARGET_NAME_MARKER] ? { [TARGET_NAME_MARKER]: before[TARGET_NAME_MARKER] } : {}) }
      : f.target && f.target !== f.name ? { [TARGET_NAME_MARKER]: f.target } : {}),
    ...(before && old?.type === f.type ? Object.fromEntries(Object.entries(before).filter(([k]) => ['x-pii', 'x-data-term', 'x-data-classification'].includes(k))) : {}),
  };
  // OpenAPI 3.0 allows nothing next to $ref
  return s.$ref ? (Object.keys(extra).length ? { allOf: [s], ...extra } : s) : { ...s, ...extra };
}

/** Writes the designer's fields into the specification (changes doc): schemas, examples and the data governance markers. */
export function applyPayloads(doc: any, change: PayloadChange, terms?: TermAliases): { changed: string[] } {
  const schemas: Record<string, any> = ((doc.components ??= {}).schemas ??= {});
  const names = new Set(change.objects.map((o) => o.name));
  if (names.size !== change.objects.length) throw BadRequest('An object is listed twice');
  const library = new Set<string>(LIBRARY_SCHEMAS);
  const known = (n: string) => !!schemas[n] || names.has(n) || library.has(n);
  const changed: string[] = [];

  for (const o of change.objects) {
    const before = schemas[o.name];
    if (library.has(o.name) || before?.[STANDARD_MARKER]) throw BadRequest(`"${o.name}" belongs to the standards library and is used unchanged`);
    if (before && (before.allOf || before.oneOf || before.anyOf || (before.type && before.type !== 'object') || listItem(before))) throw BadRequest(`"${o.name}" can only be changed in the YAML`);
    const seen = new Set<string>();
    const properties: Record<string, any> = {};
    for (const f of o.fields) {
      if (seen.has(f.name)) throw BadRequest(`${o.name}: the field "${f.name}" is listed twice`);
      seen.add(f.name);
      properties[f.name] = writeField(f, f.was ? before?.properties?.[f.was] : undefined, known);
    }
    const required = o.fields.filter((f) => f.required).map((f) => f.name);
    const { properties: _p, required: _r, [FIELDS_REQUIRED]: wasIncomplete, example: _e, minProperties: _m, ...rest } = before ?? {};
    const description = wasIncomplete ? undefined : rest.description;
    delete rest.description;
    schemas[o.name] = { type: 'object', ...(description ? { description } : {}), ...rest, ...(required.length ? { required } : {}), properties };
    changed.push(o.name);
    // the first fields of an entity also fill the objects to create and to change it, when nobody defined those
    if (wasIncomplete)
      for (const purpose of ['Create', 'Replace', 'Update']) {
        const n = `${o.name}${purpose}`;
        const target = schemas[n];
        if (!target || names.has(n) || (target[FIELDS_REQUIRED] !== true && target['x-derived'] !== o.name)) continue;
        const writable = o.fields.filter((f) => !f.readOnly && f.name !== camel(`${o.name} id`) && !['createdAt', 'updatedAt', 'createdBy', 'updatedBy'].includes(f.name));
        if (!writable.length) continue;
        const need = purpose === 'Update' ? [] : writable.filter((f) => f.required).map((f) => f.name);
        schemas[n] = { type: 'object', ...(need.length ? { required: need } : {}), properties: Object.fromEntries(writable.map((f) => [f.name, structuredClone(properties[f.name])])) };
        changed.push(n);
      }
  }
  for (const n of library) if (!schemas[n] && refsIn(schemas).has(n)) schemas[n] = standardCopy('schemas', n);

  // examples of the operations that use a changed object
  const uses = (schema: any): boolean => {
    const queue = [...refsIn(schema)];
    const done = new Set<string>();
    while (queue.length) {
      const n = queue.pop()!;
      if (changed.includes(n)) return true;
      if (done.has(n)) continue;
      done.add(n);
      queue.push(...refsIn(schemas[n]));
    }
    return false;
  };
  for (const c of contents(doc))
    if (uses(c.media.schema)) {
      delete c.media.examples;
      c.media.example = sampleOf(c.media.schema, schemas) ?? {};
    }
  if (doc.info?.['x-api-metadata']) applyDataGovernance(doc, doc.info['x-api-metadata'].consumerType, terms);
  return { changed };
}
