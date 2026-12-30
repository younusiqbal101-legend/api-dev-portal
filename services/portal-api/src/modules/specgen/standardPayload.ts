/**
 * Standard payloads: a STANDARD API never publishes the payload of its target. Before the specification is built, the
 * payloads of the target model are rewritten to the portal's payload standard (design guidelines §6 and §7):
 *   - the consumer gets the business object itself: envelopes of the target (status, code, message, data …) are removed
 *   - collections are { items, total }; objects are named after the business entity: Order, OrderCreate, OrderUpdate, OrderList
 *   - identifiers are opaque strings named <entity>Id; audit fields are createdAt / updatedAt / createdBy / updatedBy
 *   - abbreviations of the target are written out (cust_nm -> customerName), enum values are UPPER_SNAKE_CASE
 *   - amounts with a currency are the library schema Money, postal addresses the library schema Address
 *   - an operation that only reports an outcome answers with the library schema OperationResult
 *   - what the target does not describe is taken from the same entity elsewhere in the API; where that is not possible the
 *     payload is marked x-fields-required and the designer enters its fields (rule SCHEMA-003 blocks the upload until then)
 * Where a field comes from stays in the specification (x-target-name, x-target-fields, x-target-type, x-target-values and
 * x-target-payload on the operation): it is the mapping the developer builds in the proxy.
 */
import { lookalike } from '../governance/standards';
import { camel, entityName, FORBIDDEN_VERBS, pascal, words } from './naming';
import type { MediaMap, TargetApi, TargetOperation } from './targetSpec';

export const FIELDS_REQUIRED = 'x-fields-required';
export const TARGET_FIELDS_MARKER = 'x-target-fields';
export const TARGET_TYPE_MARKER = 'x-target-type';
export const TARGET_VALUES_MARKER = 'x-target-values';
/** on the operation: where the business object is inside the target's payload */
export const TARGET_PAYLOAD_MARKER = 'x-target-payload';
/** The markers that say where a standard field comes from (Confluence mediation pages). "x-target-name" is also set by the target builder. */
export const fieldSourceMarkers = { name: 'x-target-name', fields: TARGET_FIELDS_MARKER, type: TARGET_TYPE_MARKER, values: TARGET_VALUES_MARKER, payload: TARGET_PAYLOAD_MARKER } as const;
/** library schemas the standard payloads use */
export const LIBRARY_SCHEMAS = ['Money', 'Address', 'OperationResult'] as const;

const REF = '#/components/schemas/';
const refTo = (n: string) => ({ $ref: `${REF}${n}` });
const nameOfRef = (s: any): string | undefined => (typeof s?.$ref === 'string' ? s.$ref.split('/').pop() : undefined);
const key = (n: string) => words(n).join('');

// ---------------------------------------------------------------- names
const ABBREVIATIONS: Record<string, string> = {
  cust: 'customer', acct: 'account', acc: 'account', addr: 'address', amt: 'amount', qty: 'quantity', nbr: 'number', num: 'number', nm: 'name', descr: 'description',
  desc: 'description', dt: 'date', tel: 'phone', telno: 'phoneNumber', ccy: 'currency', curr: 'currency', sts: 'status', stat: 'status', cd: 'code', prod: 'product', emp: 'employee',
  dept: 'department', txn: 'transaction', trx: 'transaction', pmt: 'payment', fname: 'firstName', lname: 'lastName', mob: 'mobile', cntry: 'country', ctry: 'country', lang: 'language',
  org: 'organization', dob: 'dateOfBirth', upd: 'updated', cre: 'created',
};
const CREATED = new Set(['created', 'createdon', 'createdat', 'createddate', 'createddatetime', 'createddt', 'createdtime', 'createdtimestamp', 'creationdate', 'creationtime', 'creationdatetime', 'createdate', 'createtime', 'createdatetime', 'datecreated', 'timecreated', 'insertdate']);
const UPDATED = new Set(['updated', 'updatedon', 'updatedat', 'updateddate', 'updateddatetime', 'updatedtime', 'updatedtimestamp', 'updatedate', 'updatetime', 'dateupdated', 'modified', 'modifiedon', 'modifiedat', 'modifieddate', 'modificationdate', 'datemodified', 'lastmodified', 'lastmodifieddate', 'lastmodifiedat', 'lastmodifiedon', 'lastupdated', 'lastupdate', 'lastupdatedate', 'lastupdateddate', 'lastchanged', 'changedat', 'changedon']);
const CREATED_BY = new Set(['createdby', 'createdbyuser', 'createuser', 'creator']);
const UPDATED_BY = new Set(['updatedby', 'modifiedby', 'lastmodifiedby', 'lastupdatedby', 'updateuser']);
const AUDIT = new Set(['createdAt', 'updatedAt', 'createdBy', 'updatedBy']);

/** Standard name of a field; entity = the object that owns it (names its "id"). */
export function standardFieldName(raw: string, entity?: string): string {
  const w = words(raw).map((x, i, all) => (x === 'no' && i > 0 && i === all.length - 1 ? 'number' : ABBREVIATIONS[x] ?? x));
  const name = camel(w.join(' '));
  const k = name.toLowerCase();
  if (CREATED.has(k)) return 'createdAt';
  if (UPDATED.has(k)) return 'updatedAt';
  if (CREATED_BY.has(k)) return 'createdBy';
  if (UPDATED_BY.has(k)) return 'updatedBy';
  if (entity && ['id', 'uuid', 'guid'].includes(k)) return camel(`${entity} id`);
  return name;
}

const NOISE = new Set(['dto', 'response', 'resp', 'res', 'rs', 'request', 'req', 'rq', 'type', 'vo', 'model', 'entity', 'payload', 'body', 'input', 'output', 'data', 'object', 'obj', 'record', 'message', 'msg', 'result', 'details', 'detail', 'info', 'list', 'collection', 'array', 'page', 'schema', 'definition', 'json']);
const REQUEST_VERBS = new Set([...FORBIDDEN_VERBS, 'new', 'patch', 'replace', 'edit', 'change', 'post', 'put', 'insert', 'register']);
/** Business entity named by a schema of the target: "CustomerResponseDTO" -> Customer; undefined when nothing is left. */
export function entityOfSchema(name: string): string | undefined {
  let w = words(name);
  while (w.length && (NOISE.has(w[w.length - 1]) || REQUEST_VERBS.has(w[w.length - 1]))) w = w.slice(0, -1);
  while (w.length && REQUEST_VERBS.has(w[0])) w = w.slice(1);
  w = w.filter((x) => !['dto', 'vo'].includes(x)).map((x) => ABBREVIATIONS[x] ?? x);
  if (!w.length || w.every((x) => /^\d+$/.test(x) || NOISE.has(x) || x === 'inline')) return undefined;
  return entityName(w.join(' '));
}
/** Business entity of an address: the last noun before an id, "/orders/{id}/lines" -> OrderLine for a generic noun. */
function entityOfPath(path: string): string | undefined {
  const nouns = path.split('/').filter((s) => s && !s.startsWith('{') && !/^v\d+$/.test(s)).map((s) => words(s).filter((x) => !FORBIDDEN_VERBS.includes(x))).filter((w) => w.length && !(w.length === 1 && ['api', 'rest', 'services', 'service'].includes(w[0])));
  const last = nouns[nouns.length - 1];
  return last ? entityName(last.join(' ')) : undefined;
}

// ---------------------------------------------------------------- envelopes
const DATA_KEYS = new Set(['data', 'result', 'results', 'response', 'payload', 'body', 'content', 'record', 'records', 'item', 'items', 'value', 'values', 'entity', 'entities', 'object', 'objects', 'list', 'rows', 'return', 'resultset', 'd']);
const OUTCOME = new Set(['success', 'issuccess', 'successful', 'message', 'msg', 'statusmessage', 'statusdesc', 'statusdescription', 'code', 'statuscode', 'returncode', 'returnmessage', 'responsecode', 'responsemessage', 'responsedescription', 'resultcode', 'resultmessage', 'errorcode', 'errormessage', 'error', 'errors', 'fault', 'ok']);
const TOTAL = new Set(['total', 'totalcount', 'totalrecords', 'totalitems', 'totalelements', 'totalresults', 'count', 'recordcount', 'numberofrecords']);
const PAGING = new Set([...TOTAL, 'page', 'pagenumber', 'pageno', 'pagesize', 'pages', 'totalpages', 'size', 'limit', 'offset', 'skip', 'top', 'next', 'previous', 'prev', 'first', 'last', 'hasmore', 'hasnext', 'nextpagetoken', 'nextlink', 'links', 'cursor', 'pagination', 'paging', 'numberofelements', 'sort', 'pageable', 'empty']);
const TECHNICAL = new Set(['timestamp', 'requestid', 'responseid', 'traceid', 'correlationid', 'transactionid', 'messageid', 'meta', 'metadata', 'header', 'headers', 'responseheader', 'version', 'apiversion', 'path', 'duration', 'warnings']);

interface Found {
  kind: 'object' | 'list' | 'outcome' | 'none' | 'other';
  /** the business object, or the item of the list */
  schema?: any;
  /** where it is in the target's payload, e.g. data.orders[] */
  path: string;
  total?: string;
}

const isArray = (s: any) => s?.type === 'array' || (!!s?.items && !s?.properties);

/** Finds the business object of a payload. */
export function unwrap(schema: any, schemas: Record<string, any>): Found {
  const follow = (s: any) => {
    for (let i = 0; i < 20 && nameOfRef(s); i++) s = schemas[nameOfRef(s)!];
    return s;
  };
  /** properties of an object, those of allOf parts included */
  const propsOf = (s0: any, depth = 0): Record<string, any> => {
    const s = follow(s0);
    if (!s || depth > 8) return {};
    return Object.assign({}, ...(Array.isArray(s.allOf) ? s.allOf.map((x: any) => propsOf(x, depth + 1)) : []), s.properties ?? {});
  };
  let node = schema;
  const at: string[] = [];
  let total: string | undefined;
  for (let depth = 0; depth < 4; depth++) {
    const s = follow(node);
    if (!s || !Object.keys(s).length) return { kind: 'none', path: at.join('.') };
    if (isArray(s)) {
      const path = `${at.join('.')}[]`;
      return s.items && Object.keys(follow(s.items) ?? {}).length ? { kind: 'list', schema: s.items, path, total } : { kind: 'none', path };
    }
    if (s.oneOf || s.anyOf) return { kind: 'object', schema: node, path: at.join('.') };
    const props = propsOf(node);
    const names = Object.keys(props);
    if (!names.length) return { kind: s.type && s.type !== 'object' ? 'other' : 'none', schema: node, path: at.join('.') };
    const k = new Map(names.map((n) => [n, key(n)]));
    const outcome = names.filter((n) => OUTCOME.has(k.get(n)!));
    const statusIsMeta = outcome.length > 0 || names.some((n) => DATA_KEYS.has(k.get(n)!));
    // { items: [...], total: 12.5 } is a shopping cart, not a page: a count is a whole number
    const count = (n: string) => !TOTAL.has(k.get(n)!) || follow(props[n])?.type !== 'number';
    const meta = names.filter((n) => OUTCOME.has(k.get(n)!) || (PAGING.has(k.get(n)!) && count(n)) || TECHNICAL.has(k.get(n)!) || (['status', 'state'].includes(k.get(n)!) && statusIsMeta));
    const rest = names.filter((n) => !meta.includes(n));
    if (!rest.length) return outcome.length ? { kind: 'outcome', schema: node, path: at.join('.') } : { kind: 'object', schema: node, path: at.join('.') };
    const inner = rest.length === 1 ? follow(props[rest[0]]) : undefined;
    const isList = isArray(inner);
    const isObject = !!inner && (Object.keys(propsOf(inner)).length > 0 || (DATA_KEYS.has(k.get(rest[0])!) && (!inner.type || inner.type === 'object')));
    const named = rest.length === 1 && DATA_KEYS.has(k.get(rest[0])!);
    // { orders: [...], total: 5 }, { data: {...} }, { success: true, customer: {...} }, { customer: {...} } – but not an entity with one nested object
    if (rest.length === 1 && ((isList && (named || meta.length === names.length - 1)) || (isObject && (named || outcome.length > 0 || names.length === 1)))) {
      const t = meta.find((n) => TOTAL.has(k.get(n)!));
      if (t) total = [...at, t].join('.');
      at.push(rest[0]);
      node = props[rest[0]];
      continue;
    }
    return { kind: 'object', schema: node, path: at.join('.') };
  }
  return { kind: 'object', schema: node, path: at.join('.') };
}

// ---------------------------------------------------------------- the rewrite
export interface Standardised {
  api: TargetApi;
  /** component name in the rewritten target -> name in the specification */
  names: Map<string, string>;
  /** component name in the rewritten target -> entity whose id it holds */
  owners: Map<string, string>;
  /** operation (index) -> where the business objects are in the target's payload */
  payloads: { request?: string; response?: string; total?: string }[];
  assumptions: string[];
  openQuestions: string[];
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const list = (a: string[]) => `${a.slice(0, 8).join(', ')}${a.length > 8 ? ` and ${a.length - 8} more` : ''}`;
const isBinary = (ct: string) => /pdf|octet-stream|image|zip|csv|excel|spreadsheet|msword|text\/plain|multipart|form/i.test(ct);

export function standardisePayloads(source: TargetApi): Standardised {
  const t = clone(source);
  const names = new Map<string, string>();
  const owners = new Map<string, string>();
  const taken = new Set<string>(['Error', ...LIBRARY_SCHEMAS]);
  const payloads: Standardised['payloads'] = t.operations.map(() => ({}));
  const label = (o: TargetOperation) => `${o.method} ${o.sourcePath}`;
  const envelopes: string[] = [];
  const outcomes: string[] = [];
  const reused: string[] = [];
  const missing: string[] = [];
  const noTotal: string[] = [];
  const xml: string[] = [];

  /** Adds or names a component of the rewritten target. */
  const give = (component: string, wanted: string, owner?: string) => {
    if (!names.has(component)) {
      let n = wanted;
      if (taken.has(n)) n = pascal(component);
      for (let i = 2; taken.has(n); i++) n = `${wanted}${i}`;
      taken.add(n);
      names.set(component, n);
      if (owner) owners.set(component, owner);
    }
    return component;
  };
  const add = (wanted: string, schema: any, owner?: string) => {
    let c = wanted;
    for (let i = 2; t.schemas[c]; i++) c = `${wanted}~${i}`;
    t.schemas[c] = schema;
    give(c, wanted, owner);
    return c;
  };
  const json = (ref: any, m?: MediaMap): MediaMap => {
    const ct = Object.keys(m ?? {}).find((x) => /merge-patch/.test(x));
    return { [ct ?? 'application/json']: { schema: ref } };
  };
  const mediaOf = (content: MediaMap | undefined) => {
    const entries = Object.entries(content ?? {});
    const e = entries.find(([ct]) => /json/i.test(ct) || ct === '*/*') ?? entries.find(([ct]) => /xml|soap/i.test(ct)) ?? entries[0];
    return e ? { ct: e[0], schema: e[1].schema } : undefined;
  };

  // 0) parameters of the address: {id} is named after its resource
  for (const o of t.operations) {
    const segs = o.path.split('/');
    segs.forEach((s, i) => {
      if (!/^\{(id|uuid|guid|key)\}$/i.test(s)) return;
      const owner = entityOfPath(segs.slice(0, i).join('/'));
      const old = s.slice(1, -1);
      const next = owner ? camel(`${owner} id`) : old;
      if (!owner || o.path.includes(`{${next}}`)) return;
      segs[i] = `{${next}}`;
      const p = o.parameters.find((x) => x.in === 'path' && x.name === old);
      if (p) p.name = next;
      o.path = segs.join('/');
    });
    for (const p of o.parameters) if (p.in === 'path' && p.schema?.type === 'integer' && /id$/i.test(p.name)) p.schema = { type: 'string', maxLength: 64 };
  }

  // 1) success payloads: entity, list or outcome
  const entityByPath = new Map<string, string>(); // "/orders" -> component of the entity
  const collectionOf = (o: TargetOperation) => o.path.replace(/\/\{[^}]+\}$/, '').toLowerCase();
  const pending: { o: TargetOperation; i: number; code: string }[] = [];
  t.operations.forEach((o, i) => {
    let codes = Object.keys(o.responses).filter((c) => /^2/.test(c) && c !== '204');
    if (!codes.length && o.responses.DEFAULT?.content) codes = ['DEFAULT'];
    if (!codes.length && !o.responses['204']) {
      if (o.method === 'DELETE') return;
      o.responses['200'] = { description: 'Successful response' };
      codes = ['200'];
    }
    for (const code of codes) {
      const r = o.responses[code];
      const m = mediaOf(r.content);
      if (m && isBinary(m.ct) && !/json/i.test(m.ct)) continue; // files stay files
      const f = m?.schema ? unwrap(m.schema, t.schemas) : ({ kind: 'none', path: '' } as Found);
      const pathEntity = entityOfPath(o.path);
      if (m && /xml|soap/i.test(m.ct)) xml.push(label(o));
      if (f.kind === 'none') {
        pending.push({ o, i, code });
        continue;
      }
      if (f.kind === 'outcome') {
        r.content = json(refTo('OperationResult'));
        outcomes.push(label(o));
        payloads[i].response = '';
        continue;
      }
      if (f.path && f.path !== '[]') envelopes.push(label(o));
      const own = nameOfRef(f.schema);
      const entity = (own && entityOfSchema(own)) ?? pathEntity ?? pascal(o.operationId ?? 'Resource');
      let component = own;
      if (f.kind === 'other' || (f.kind === 'list' && !own && f.schema?.type && f.schema.type !== 'object')) {
        // a plain value or a list of plain values
        if (f.kind === 'other') {
          const c = add(`${entity}Result`, { type: 'object', required: ['value'], properties: { value: f.schema } });
          r.content = json(refTo(c));
          payloads[i].response = f.path;
          continue;
        }
      } else component = own ? give(own, entity, entity) : add(entity, f.schema, entity);
      const item = component ? refTo(component) : f.schema;
      if (component && !entityByPath.has(collectionOf(o))) entityByPath.set(collectionOf(o), component);
      payloads[i].response = f.path;
      if (f.kind === 'list') {
        if (f.total) payloads[i].total = f.total;
        else noTotal.push(label(o));
        const wanted = `${component ? names.get(component) : entity}List`;
        const known = [...names].find(([c, n]) => n === wanted && t.schemas[c]?.properties?.items && JSON.stringify(t.schemas[c].properties.items.items) === JSON.stringify(item) && !!t.schemas[c].required.includes('total') === !!f.total)?.[0];
        const c = known ?? add(wanted, {
          type: 'object',
          required: f.total ? ['items', 'total'] : ['items'],
          properties: { items: { type: 'array', maxItems: 100, items: item }, total: { type: 'integer', minimum: 0, description: 'Number of items that match the request' } },
        });
        r.content = json(refTo(c));
      } else r.content = json(item);
    }
  });

  // 2) what the target does not describe: the same entity, the outcome, or the designer
  for (const { o, i, code } of pending) {
    const component = entityByPath.get(collectionOf(o));
    const r = o.responses[code];
    const isAction = o.method === 'POST' && /\}\/[^/{]+$/.test(o.path) && !entityByPath.has(o.path.toLowerCase());
    if (o.method === 'DELETE' || (!component && o.method !== 'GET') || (isAction && code !== '201')) {
      r.content = json(refTo('OperationResult'));
      outcomes.push(label(o));
      continue;
    }
    if (component) {
      const isList = o.method === 'GET' && !o.path.endsWith('}');
      const listName = [...names].find(([, n]) => n === `${names.get(component)}List`)?.[0];
      r.content = json(refTo(isList ? listName ?? add(`${names.get(component)}List`, { type: 'object', required: ['items'], properties: { items: { type: 'array', maxItems: 100, items: refTo(component) }, total: { type: 'integer', minimum: 0 } } }) : component));
      reused.push(label(o));
      continue;
    }
    const c = add(entityOfPath(o.path) ?? pascal(o.operationId ?? 'Response'), { type: 'object', description: 'Response payload: the target specification does not describe it. Enter the standard fields.', properties: {}, [FIELDS_REQUIRED]: true });
    r.content = json(refTo(c));
    entityByPath.set(collectionOf(o), c);
    missing.push(`${label(o)} (response)`);
    payloads[i].response = undefined;
  }

  // 3) request payloads
  const derived = new Map<string, string>(); // entity + purpose -> component
  /** the fields a consumer may send: without identifier, audit fields and what the target marks readOnly */
  const writable = (component: string): any | undefined => {
    const s = t.schemas[component];
    if (!s?.properties || s.allOf) return undefined;
    const entity = owners.get(component);
    const props = Object.fromEntries(Object.entries<any>(s.properties).filter(([n, p]) => {
      const std = standardFieldName(n, entity);
      return !p?.readOnly && !AUDIT.has(std) && !(entity && std === camel(`${entity} id`));
    }));
    if (!Object.keys(props).length) return undefined;
    const required = (s.required ?? []).filter((n: string) => props[n]);
    return { type: 'object', ...(required.length ? { required } : {}), properties: clone(props) };
  };
  t.operations.forEach((o, i) => {
    if (!o.requestBody || ['GET', 'HEAD', 'DELETE'].includes(o.method)) return;
    const m = mediaOf(o.requestBody.content);
    if (m && isBinary(m.ct) && !/json/i.test(m.ct)) return;
    const f = m?.schema ? unwrap(m.schema, t.schemas) : ({ kind: 'none', path: '' } as Found);
    const entityComponent = entityByPath.get(collectionOf(o));
    const pathEntity = (entityComponent && names.get(entityComponent)) ?? entityOfPath(o.path) ?? pascal(o.operationId ?? 'Resource');
    const byId = o.path.endsWith('}');
    const isAction = o.method === 'POST' && (byId || /\}\/[^/{]+$/.test(o.path)) && !entityByPath.has(o.path.toLowerCase());
    const created = o.method === 'POST' && !isAction;
    const own = nameOfRef(f.schema);
    const entity = (own && entityOfSchema(own)) ?? pathEntity;
    const verbOfOperation = words(o.operationId ?? o.path.split('/').filter((s) => !s.startsWith('{')).pop() ?? '')[0];
    const purpose = created ? (['search', 'find', 'query', 'filter'].includes(verbOfOperation) ? 'Search' : 'Create') : o.method === 'PATCH' ? 'Update' : o.method === 'PUT' ? 'Replace' : 'Request';
    const wanted = purpose === 'Request' ? `${pascal(o.operationId ?? `${entity} ${verbOfOperation}`)}Request` : `${entity}${purpose}`;
    if (f.kind === 'none') {
      const w = entityComponent && purpose !== 'Request' ? writable(entityComponent) : undefined;
      if (w) reused.push(`${label(o)} (request)`);
      else missing.push(`${label(o)} (request)`);
      const c = add(wanted, w ?? { type: 'object', description: 'Request payload: the target specification does not describe it. Enter the standard fields.', properties: {}, [FIELDS_REQUIRED]: true }, w ? entity : undefined);
      o.requestBody.content = json(refTo(c), o.requestBody.content);
      return;
    }
    payloads[i].request = f.path;
    if (f.kind === 'list' || f.kind === 'other' || f.kind === 'outcome') {
      const component = own && f.kind === 'list' ? give(own, entity, entity) : undefined;
      if (f.kind !== 'list') {
        o.requestBody.content = json(f.schema);
        if (own) give(own, wanted);
        return;
      }
      const c = add(`${entity}${purpose === 'Request' ? 'Request' : `${purpose}List`}`, { type: 'object', required: ['items'], properties: { items: { type: 'array', maxItems: 100, items: component ? refTo(component) : f.schema } } });
      o.requestBody.content = json(refTo(c), o.requestBody.content);
      return;
    }
    if (f.path) envelopes.push(`${label(o)} (request)`);
    let component: string;
    if (own && names.has(own)) {
      // the target takes the same object it returns: the consumer sends the fields it may set
      const k = `${own}/${purpose}`;
      const w = purpose === 'Request' ? undefined : writable(own);
      component = derived.get(k) ?? (w ? add(wanted, w, entity) : own);
      derived.set(k, component);
    } else component = own ? give(own, wanted, entity) : add(wanted, f.schema, entity);
    o.requestBody.content = json(refTo(component), o.requestBody.content);
  });

  // 4) nested objects of the target are named after their entity as well
  for (const n of Object.keys(t.schemas)) if (!names.has(n)) give(n, entityOfSchema(n) ?? pascal(n), entityOfSchema(n));

  const assumptions: string[] = [];
  const openQuestions: string[] = [];
  if (envelopes.length) assumptions.push(`Envelopes of the target (status, message, data …) were removed from ${list([...new Set(envelopes)])}: consumers get the business object itself. ${TARGET_PAYLOAD_MARKER} says where it is in the target's payload.`);
  if (outcomes.length) assumptions.push(`${list([...new Set(outcomes)])}: the target reports only an outcome, so the standard OperationResult is returned.`);
  if (reused.length) openQuestions.push(`The target specification does not describe the payload of ${list([...new Set(reused)])}. The standard payload of the same entity is used: check it with the target team, or change its fields under "Standard payloads".`);
  if (noTotal.length) assumptions.push(`${list([...new Set(noTotal)])}: the target returns no total, so "total" is optional in the standard list.`);
  if (xml.length) openQuestions.push(`The target answers ${list([...new Set(xml)])} in XML. Standard APIs use JSON: the developer converts the payload in the proxy.`);
  if (missing.length) openQuestions.unshift(`No standard payload could be derived for ${list([...new Set(missing)])}: enter the fields under "Standard payloads". The design cannot be created before that (rule SCHEMA-003).`);
  return { api: t, names, owners, payloads, assumptions, openQuestions };
}

// ---------------------------------------------------------------- fields (used while a schema is copied)
const AMOUNT_WORDS = new Set(['amount', 'price', 'total', 'subtotal', 'balance', 'cost', 'fee', 'charge', 'tax', 'discount', 'value', 'salary', 'rate', 'due', 'paid', 'net', 'gross']);
const ADDRESS_FIELDS: Record<string, string[]> = {
  addressLine1: ['addressline1', 'address1', 'street', 'streetname', 'line1', 'streetaddress', 'addressline'],
  addressLine2: ['addressline2', 'address2', 'line2', 'streetname2'],
  city: ['city', 'town', 'cityname'],
  region: ['region', 'state', 'province', 'county', 'district'],
  postalCode: ['postalcode', 'postcode', 'zip', 'zipcode', 'pincode'],
  country: ['country', 'countrycode'],
};

/** Amounts next to their currency: { total_amount, currency } -> totalAmount: Money. Only when the pairing is unambiguous. */
export function moneyFields(properties: Record<string, any>): { currency: string; amounts: string[] } | null {
  const names = Object.keys(properties);
  const standard = (n: string) => words(standardFieldName(n));
  const currencies = names.filter((n) => /^currency(code)?$/.test(standard(n).join('')) && (properties[n]?.type ?? 'string') === 'string');
  if (currencies.length !== 1) return null;
  const amounts = names.filter((n) => ['number', 'integer', 'string'].includes(properties[n]?.type) && AMOUNT_WORDS.has(standard(n).slice(-1)[0]) && !(properties[n].type === 'string' && standard(n).slice(-1)[0] !== 'amount') && !(properties[n].type === 'integer' && ['total', 'value', 'rate'].includes(standard(n).slice(-1)[0])));
  // the object that IS an amount with its currency is Money itself
  return amounts.length ? { currency: currencies[0], amounts } : null;
}

/** The library schema an object is equal to, with library field -> target field; null when a field would get lost. */
export function libraryMatch(schema: any): { name: 'Address' | 'Money'; fields: Record<string, string> } | null {
  const props = schema?.properties;
  if (!props || typeof props !== 'object') return null;
  const names = Object.keys(props);
  if (Object.values<any>(props).some((p) => p?.$ref || p?.type === 'object' || p?.type === 'array')) return null;
  const money = moneyFields(props);
  if (money && names.length === 2 && money.amounts.length === 1) return { name: 'Money', fields: { amount: money.amounts[0], currency: money.currency } };
  const fields: Record<string, string> = {};
  for (const n of names) {
    const target = Object.entries(ADDRESS_FIELDS).find(([, a]) => a.includes(key(n)))?.[0];
    if (!target || fields[target]) return null;
    fields[target] = n;
  }
  const camelised = { properties: Object.fromEntries(Object.keys(fields).map((n) => [n, {}])) };
  return fields.country && fields.addressLine1 && fields.city && lookalike(camelised) === 'Address' ? { name: 'Address', fields } : null;
}

/** Identifiers are opaque strings, enum values UPPER_SNAKE_CASE, audit times date-time; what changed is marked. */
export function standardValue(schema: any, name: string): any {
  let s = schema;
  if (!s || typeof s !== 'object' || s.$ref) return s;
  if (/(^id|Id)$/.test(name) && ['integer', 'number'].includes(s.type)) {
    const { type, format: _f, minimum: _a, maximum: _b, exclusiveMinimum: _c, exclusiveMaximum: _d, multipleOf: _e, default: _g, ...rest } = s;
    s = { type: 'string', maxLength: 64, ...rest, [TARGET_TYPE_MARKER]: type };
  }
  if (['createdAt', 'updatedAt'].includes(name) && ['string', 'integer', 'number'].includes(s.type) && s.format !== 'date-time') {
    const was = s.format === 'date' ? 'date' : s.type;
    s = { type: 'string', format: 'date-time', ...(s.description ? { description: s.description } : {}), ...(s.readOnly ? { readOnly: true } : {}), [TARGET_TYPE_MARKER]: was };
  }
  return s;
}

/** Enum values in UPPER_SNAKE_CASE with the target's values in x-target-values; unchanged when two would become equal. */
export function standardEnum(s: any): any {
  if (!Array.isArray(s?.enum) || (s.type && s.type !== 'string') || !s.enum.every((v: any) => typeof v === 'string' && /[A-Za-z]/.test(v))) return s;
  const next = s.enum.map((v: string) => (/^[A-Z][A-Z0-9_]*$/.test(v) ? v : words(v).join('_').toUpperCase()));
  if (new Set(next).size !== s.enum.length || next.every((v: string, i: number) => v === s.enum[i])) return s;
  const values = Object.fromEntries(next.map((v: string, i: number) => [v, s.enum[i]]));
  const d = s.enum.indexOf(s.default);
  return { ...s, enum: next, ...(d >= 0 ? { default: next[d] } : {}), [TARGET_VALUES_MARKER]: values };
}
