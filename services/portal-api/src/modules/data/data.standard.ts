/**
 * F3 Data Governance & Privacy – the standard.
 *
 *   classes        PUBLIC < INTERNAL < CONFIDENTIAL < RESTRICTED. The API's class is x-api-metadata.dataClassification;
 *                  a field is classified explicitly (x-data-classification), through a catalogue term (x-data-term) or
 *                  inherits the API's class. x-pii marks personal data (at least CONFIDENTIAL).
 *   policies       per class (DATA owns them in the portal): log retention, DATA review of the design, caching.
 *   field catalogue business terms (customer.email, customer.nationalId …) with class, owner, purposes, retention and
 *                  the property names (aliases) the portal suggests the term for.
 *   mask sets      Apigee debug masks are per ENVIRONMENT (one mask for every proxy): the portal masks only the fields
 *                  marked sensitive (x-pii, or class CONFIDENTIAL / RESTRICTED explicitly or through the term) plus a
 *                  baseline of credentials – never every inherited field, which would mask the same path in every API.
 *   KVM entries    data-governance / A.<proxy> = {class, retentionDays} – read by sf-logging-v1 (dataClass in the log,
 *                  so Cloud Logging routes entries to the retention of the class).
 * Single source for the portal, the lint rules (DATA-001…004) and the generator; tests/data.test.ts keeps it in step
 * with migration 016 and sf-logging-v1.
 */
import type { Role } from '../../types/domain';

export const DATA_SCHEMA = 'apim-data v1';
export const DATA_KVM = 'data-governance';
export const DATA_ARTIFACT = 'platform';
export const apiKey = (proxy: string) => `A.${proxy}`;
export const envFilePath = (folder: string) => `data/environments/${folder}.json`;
export const registrationPath = (folder: string, proxy: string) => `data/registrations/${folder}/${proxy}.json`;
export const RETENTION_FILE = 'data/logging/retention.json';

// ---------------------------------------------------------------- roles
/** every staff role can read the catalogue and the coverage */
export const DATA_STAFF: Role[] = ['DATA', 'SECURITY', 'ARCHITECT', 'OPS', 'DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'];
/** DATA owns the catalogue, the class policies and reviews designs with confidential / restricted data */
export const DATA_OWNERS: Role[] = ['DATA'];
/** deploy mask sets (OPS deploys, the data team and architects may) */
export const DATA_DEPLOYERS: Role[] = ['DATA', 'OPS', 'ARCHITECT'];

// ---------------------------------------------------------------- classes
export const DATA_CLASSES = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'] as const;
export type DataClass = (typeof DATA_CLASSES)[number];
export const isDataClass = (v: unknown): v is DataClass => typeof v === 'string' && (DATA_CLASSES as readonly string[]).includes(v.toUpperCase());
export const rank = (c: DataClass) => DATA_CLASSES.indexOf(c);
export const maxClass = (...cs: (DataClass | null | undefined)[]): DataClass =>
  cs.filter((c): c is DataClass => !!c).reduce<DataClass>((a, b) => (rank(b) > rank(a) ? b : a), 'PUBLIC');
export const normClass = (v: unknown): DataClass | null => (isDataClass(v) ? (String(v).toUpperCase() as DataClass) : null);
export const isSensitive = (c: DataClass | null | undefined) => !!c && rank(c) >= rank('CONFIDENTIAL');

export type CacheRule = 'ALLOWED' | 'PRIVATE' | 'NEVER';
export interface ClassPolicy {
  class: DataClass;
  title: string;
  description: string;
  /** days the structured log entries of APIs of this class are kept (Cloud Logging bucket) */
  logRetentionDays: number;
  /** the design needs the DATA review before the design reviewer approves it (RESTRICTED always) */
  dataReview: boolean;
  /** ALLOWED: gateway / client caching allowed · PRIVATE: no shared cache, Cache-Control no-store · NEVER: no cache at all */
  cache: CacheRule;
}
export const DEFAULT_CLASS_POLICIES: ClassPolicy[] = [
  { class: 'PUBLIC', title: 'Public', description: 'May be published without restriction', logRetentionDays: 365, dataReview: false, cache: 'ALLOWED' },
  { class: 'INTERNAL', title: 'Internal', description: 'For the company and contracted partners; no personal data', logRetentionDays: 90, dataReview: false, cache: 'ALLOWED' },
  { class: 'CONFIDENTIAL', title: 'Confidential', description: 'Personal or commercially sensitive data; need to know', logRetentionDays: 30, dataReview: true, cache: 'PRIVATE' },
  { class: 'RESTRICTED', title: 'Restricted', description: 'Special categories, national ids, card data, credentials; DPO agreement and DATA approval', logRetentionDays: 30, dataReview: true, cache: 'NEVER' },
];
export const MAX_LOG_RETENTION_DAYS = 3650;

/** Problems with a class policy edited by DATA. */
export function policyProblems(p: ClassPolicy): string[] {
  const out: string[] = [];
  if (!Number.isInteger(p.logRetentionDays) || p.logRetentionDays < 1 || p.logRetentionDays > MAX_LOG_RETENTION_DAYS) out.push(`log retention 1–${MAX_LOG_RETENTION_DAYS} days`);
  if (p.class === 'RESTRICTED' && !p.dataReview) out.push('RESTRICTED data always needs the DATA review');
  if (p.class === 'RESTRICTED' && p.cache !== 'NEVER') out.push('RESTRICTED data is never cached');
  if (p.class === 'CONFIDENTIAL' && p.cache === 'ALLOWED') out.push('CONFIDENTIAL data cannot be cached by shared caches (PRIVATE or NEVER)');
  return out;
}

// ---------------------------------------------------------------- field catalogue
export interface DataTerm {
  name: string;
  title: string;
  description: string;
  class: DataClass;
  pii: boolean;
  category: string;
  purposes: string[];
  /** record retention of the business data (days); null = as long as the business relationship */
  retentionDays: number | null;
  ownerTeam: string;
  /** property / parameter names the portal suggests this term for (case-insensitive) */
  aliases: string[];
  status: 'ACTIVE' | 'DEPRECATED';
}
export const TERM_RE = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,3}$/;
export const ALIAS_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
export const TERM_CATEGORIES = ['identity', 'contact', 'financial', 'credential', 'location', 'device', 'business', 'other'] as const;

const T = (name: string, title: string, cls: DataClass, pii: boolean, category: string, aliases: string[], description: string, purposes = ['service-delivery'], retentionDays: number | null = null): DataTerm => ({
  name, title, description, class: cls, pii, category, purposes, retentionDays, ownerTeam: 'Data Governance', aliases, status: 'ACTIVE',
});
/** Seeded into data_terms by migration 016 (kept in step by a test). */
export const DEFAULT_TERMS: DataTerm[] = [
  T('customer.id', 'Customer id', 'INTERNAL', false, 'identity', ['customerId', 'clientNumber'], 'Pseudonymous customer number (not personal data on its own)'),
  T('customer.name', 'Customer name', 'CONFIDENTIAL', true, 'identity', ['firstName', 'lastName', 'fullName', 'givenName', 'familyName', 'surname'], 'Name of a natural person'),
  T('customer.email', 'E-mail address', 'CONFIDENTIAL', true, 'contact', ['email', 'emailAddress'], 'Personal e-mail address', ['service-delivery', 'customer-contact']),
  T('customer.phone', 'Phone number', 'CONFIDENTIAL', true, 'contact', ['phone', 'phoneNumber', 'mobile', 'mobileNumber', 'msisdn'], 'Personal phone / mobile number', ['service-delivery', 'customer-contact']),
  T('customer.address', 'Postal address', 'CONFIDENTIAL', true, 'contact', ['address', 'street', 'addressLine1', 'addressLine2', 'postcode', 'postalCode', 'zipCode'], 'Home or postal address'),
  T('customer.dateOfBirth', 'Date of birth', 'CONFIDENTIAL', true, 'identity', ['dateOfBirth', 'dob', 'birthDate'], 'Date of birth of a natural person', ['service-delivery', 'regulatory-reporting']),
  T('customer.nationalId', 'National identifier', 'RESTRICTED', true, 'identity', ['nationalId', 'ssn', 'socialSecurityNumber', 'nino', 'taxId', 'tin'], 'National id, social security or tax number', ['regulatory-reporting', 'fraud-prevention'], 3650),
  T('customer.passportNumber', 'Passport number', 'RESTRICTED', true, 'identity', ['passportNumber', 'passportNo'], 'Passport or identity document number', ['regulatory-reporting'], 3650),
  T('device.ipAddress', 'IP address', 'CONFIDENTIAL', true, 'device', ['ipAddress', 'clientIp'], 'IP address of a person’s device', ['fraud-prevention'], 90),
  T('location.geo', 'Geolocation', 'CONFIDENTIAL', true, 'location', ['latitude', 'longitude', 'geoLocation'], 'Precise location of a person'),
  T('account.iban', 'Account number', 'CONFIDENTIAL', true, 'financial', ['iban', 'accountNumber', 'bban'], 'Bank account number of a person', ['service-delivery', 'payments']),
  T('account.balance', 'Account balance', 'CONFIDENTIAL', false, 'financial', ['balance', 'availableBalance'], 'Balance of an account'),
  T('payment.cardNumber', 'Card number (PAN)', 'RESTRICTED', true, 'financial', ['cardNumber', 'pan', 'primaryAccountNumber'], 'Payment card number – PCI DSS', ['payments']),
  T('payment.cardSecurityCode', 'Card security code', 'RESTRICTED', false, 'credential', ['cvv', 'cvc', 'securityCode'], 'CVV / CVC – must never be stored', ['payments'], 0),
  T('auth.password', 'Password / PIN', 'RESTRICTED', false, 'credential', ['password', 'passcode', 'pin'], 'Secret of a user – never returned by an API', ['service-delivery'], 0),
];

/** Problems with a term edited by DATA. */
export function termProblems(t: DataTerm): string[] {
  const out: string[] = [];
  if (!TERM_RE.test(t.name)) out.push('name: lower-case dotted, e.g. customer.email');
  if (t.pii && !isSensitive(t.class)) out.push('personal data (pii) is at least CONFIDENTIAL');
  if (!(TERM_CATEGORIES as readonly string[]).includes(t.category)) out.push(`category: one of ${TERM_CATEGORIES.join(', ')}`);
  if (!t.purposes.length) out.push('at least one allowed purpose');
  for (const a of t.aliases) if (!ALIAS_RE.test(a)) out.push(`alias "${a}" is not a property name`);
  if (t.retentionDays !== null && (!Number.isInteger(t.retentionDays) || t.retentionDays < 0 || t.retentionDays > 36500)) out.push('retention 0–36500 days (or empty)');
  return out;
}

/** Property / parameter names that look like personal data (lint DATA-004, independent of the catalogue). */
export const PERSONAL_NAME_RE =
  /^(e-?mail(address)?|(mobile|phone)(number)?|msisdn|(first|last|full|given|family|middle)name|surname|dob|dateofbirth|birthdate|nationalid|ssn|socialsecuritynumber|nino|taxid|tin|passport(number|no)?|iban|bban|accountnumber|cardnumber|pan|primaryaccountnumber|cvv|cvc|(home|postal)?address|addressline[12]|postcode|postalcode|zipcode|ipaddress|clientip)$/i;
export const looksPersonal = (name: string) => PERSONAL_NAME_RE.test(name.replace(/[_-]/g, ''));

// ---------------------------------------------------------------- markers in the OpenAPI document
export const CLASS_MARKER = 'x-data-classification';
export const TERM_MARKER = 'x-data-term';
export const PII_MARKER = 'x-pii';

export const apiClassOf = (doc: any): DataClass | null => normClass(doc?.info?.['x-api-metadata']?.dataClassification);

export interface MarkedNode {
  kind: 'property' | 'parameter';
  /** location in the document, e.g. components.schemas.Customer.properties.email */
  loc: string;
  name: string;
  /** raw value of x-data-classification (may be invalid) */
  rawClass: unknown;
  explicitClass: DataClass | null;
  term: string | null;
  pii: boolean;
  /** where a parameter is sent (header, query, path, cookie) */
  in?: string;
}

const SKIP_KEYS = new Set(['example', 'examples', 'default', 'enum', 'x-generation', 'x-backend']);
const markerOf = (node: any, schema?: any) => {
  const pick = (k: string) => (node?.[k] !== undefined ? node[k] : schema?.[k]);
  return { rawClass: pick(CLASS_MARKER), term: typeof pick(TERM_MARKER) === 'string' ? (pick(TERM_MARKER) as string) : null, pii: pick(PII_MARKER) === true };
};

/**
 * Every property and parameter defined in the document, once each (no $ref resolution: a component schema is visited
 * where it is defined). Used by the lint rules.
 */
export function markedNodes(doc: any): MarkedNode[] {
  const out: MarkedNode[] = [];
  const seen = new Set<any>();
  const visit = (node: any, loc: string) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach((v, i) => visit(v, `${loc}[${i}]`));
      return;
    }
    if (node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties))
      for (const [name, child] of Object.entries<any>(node.properties)) {
        if (!child || typeof child !== 'object') continue;
        const m = markerOf(child);
        out.push({ kind: 'property', loc: `${loc}.properties.${name}`, name, rawClass: m.rawClass, explicitClass: normClass(m.rawClass), term: m.term, pii: m.pii });
      }
    if (typeof node.name === 'string' && typeof node.in === 'string' && ['query', 'header', 'path', 'cookie'].includes(node.in)) {
      const m = markerOf(node, node.schema);
      out.push({ kind: 'parameter', loc, name: node.name, rawClass: m.rawClass, explicitClass: normClass(m.rawClass), term: m.term, pii: m.pii, in: node.in });
    }
    for (const [k, v] of Object.entries<any>(node)) {
      if (SKIP_KEYS.has(k)) continue;
      // a properties map is name → schema: visit the schemas (a field may itself be called "properties")
      if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
        seen.add(v);
        for (const [name, child] of Object.entries<any>(v)) visit(child, `${loc}.properties.${name}`);
      } else visit(v, loc ? `${loc}.${k}` : k);
    }
  };
  visit(doc, '');
  return out;
}

// ---------------------------------------------------------------- fields per operation (resolved)
export interface FieldInfo {
  operationId: string;
  verb: string;
  path: string;
  direction: 'request' | 'response';
  location: 'body' | 'header' | 'query' | 'path' | 'cookie';
  name: string;
  /** JSON body fields: JSONPath as Apigee debug masks expect it, e.g. $.customer.email or $.items[*].iban */
  jsonPath?: string;
  /** response status the field belongs to (response fields) */
  status?: string;
  explicitClass: DataClass | null;
  term: string | null;
  pii: boolean;
  /** inside a marked parent field (the parent's mask covers it) or inside a library schema (F1 api-standards, x-standard) */
  covered?: boolean;
}
export type TermIndex = Map<string, { class: DataClass; pii: boolean; status?: string }>;

const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];
const MAX_DEPTH = 10;
const resolve = (doc: any, o: any): any => {
  let cur = o;
  for (let i = 0; i < 20 && cur && typeof cur.$ref === 'string'; i++) {
    if (!cur.$ref.startsWith('#/')) return null;
    cur = cur.$ref.slice(2).split('/').reduce((a: any, k: string) => (a ? a[k.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined), doc);
  }
  return cur ?? null;
};
export const jsonSeg = (name: string) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? `.${name}` : `['${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}']`);

type Emit = (name: string, jp: string, node: any, resolved: any, covered: boolean) => void;
const isMarked = (node: any, r: any) => {
  const m = markerOf(node, r);
  return m.pii || m.rawClass !== undefined || m.term !== null;
};
function walkBody(doc: any, schema: any, jp: string, depth: number, stack: any[], emit: Emit, covered = false) {
  if (!schema || depth > MAX_DEPTH) return;
  const s = resolve(doc, schema);
  if (!s || typeof s !== 'object' || stack.includes(s)) return;
  const next = [...stack, s];
  const inside = covered || typeof s['x-standard'] === 'string';
  for (const k of ['allOf', 'oneOf', 'anyOf']) if (Array.isArray(s[k])) for (const sub of s[k]) walkBody(doc, sub, jp, depth, next, emit, inside);
  if (s.type === 'array' || s.items) {
    if (s.items) walkBody(doc, s.items, `${jp}[*]`, depth + 1, next, emit, inside);
  }
  if (s.properties && typeof s.properties === 'object')
    for (const [name, child] of Object.entries<any>(s.properties)) {
      const r = resolve(doc, child);
      const childJp = `${jp}${jsonSeg(name)}`;
      emit(name, childJp, child, r, inside);
      walkBody(doc, child, childJp, depth + 1, next, emit, inside || isMarked(child, r));
    }
}

/** Every request / response field of every operation, with its markers (resolved through $ref). */
export function operationFields(doc: any): FieldInfo[] {
  const out: FieldInfo[] = [];
  for (const [path, item] of Object.entries<any>(doc?.paths ?? {})) {
    if (!item || typeof item !== 'object') continue;
    for (const verb of VERBS) {
      const op = item[verb];
      if (!op) continue;
      const operationId = String(op.operationId ?? `${verb} ${path}`);
      const base = { operationId, verb, path };
      const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p: any) => resolve(doc, p)).filter((p: any) => p && p.name && p.in);
      for (const p of params) {
        const m = markerOf(p, resolve(doc, p.schema));
        out.push({ ...base, direction: 'request', location: p.in, name: p.name, explicitClass: normClass(m.rawClass), term: m.term, pii: m.pii });
      }
      const body = resolve(doc, op.requestBody);
      for (const [ct, media] of Object.entries<any>(body?.content ?? {}))
        if (/json/i.test(ct))
          walkBody(doc, media?.schema, '$', 0, [], (name, jp, node, r, covered) => {
            const m = markerOf(node, r);
            out.push({ ...base, direction: 'request', location: 'body', name, jsonPath: jp, explicitClass: normClass(m.rawClass), term: m.term, pii: m.pii, ...(covered ? { covered } : {}) });
          });
      for (const [status, resp0] of Object.entries<any>(op.responses ?? {})) {
        const resp = resolve(doc, resp0);
        for (const [hname, h0] of Object.entries<any>(resp?.headers ?? {})) {
          const h = resolve(doc, h0);
          const m = markerOf(h, resolve(doc, h?.schema));
          out.push({ ...base, direction: 'response', location: 'header', status, name: hname, explicitClass: normClass(m.rawClass), term: m.term, pii: m.pii });
        }
        for (const [ct, media] of Object.entries<any>(resp?.content ?? {}))
          if (/json/i.test(ct))
            walkBody(doc, media?.schema, '$', 0, [], (name, jp, node, r, covered) => {
              const m = markerOf(node, r);
              out.push({ ...base, direction: 'response', location: 'body', status, name, jsonPath: jp, explicitClass: normClass(m.rawClass), term: m.term, pii: m.pii, ...(covered ? { covered } : {}) });
            });
      }
    }
  }
  return out;
}

/** The class a field has: explicit, else its catalogue term, else the API's class; personal data is at least CONFIDENTIAL. */
export function effectiveClass(f: Pick<FieldInfo, 'explicitClass' | 'term' | 'pii'>, apiClass: DataClass, terms: TermIndex = new Map()): DataClass {
  const termClass = f.term ? terms.get(f.term)?.class ?? null : null;
  const c = f.explicitClass ?? termClass ?? apiClass;
  return f.pii || (f.term && terms.get(f.term)?.pii) ? maxClass(c, 'CONFIDENTIAL') : c;
}

/** A field is masked when it is marked sensitive: x-pii, or CONFIDENTIAL / RESTRICTED explicitly or through its term. */
export function isMaskedField(f: Pick<FieldInfo, 'explicitClass' | 'term' | 'pii'>, terms: TermIndex = new Map()): boolean {
  const t = f.term ? terms.get(f.term) : undefined;
  return f.pii || isSensitive(f.explicitClass) || (!!t && (t.pii || isSensitive(t.class)));
}

// ---------------------------------------------------------------- debug masks
export interface DebugMask {
  requestJSONPaths: string[];
  responseJSONPaths: string[];
  faultJSONPaths: string[];
  variables: string[];
}
/** Always masked in every environment: credentials and tokens (whatever the API). */
export const BASELINE_MASK: DebugMask = {
  requestJSONPaths: ['$.password', '$.client_secret', '$.refresh_token', '$.code_verifier'],
  responseJSONPaths: ['$.access_token', '$.refresh_token', '$.id_token', '$.client_secret'],
  faultJSONPaths: [],
  variables: [
    'request.header.authorization',
    'request.header.proxy-authorization',
    'request.header.x-api-key',
    'request.header.cookie',
    'response.header.set-cookie',
    'request.queryparam.apikey',
    'request.formparam.client_secret',
    'request.formparam.password',
    'request.formparam.refresh_token',
    'request.formparam.code_verifier',
  ],
};
const MASK_KEYS = ['requestJSONPaths', 'responseJSONPaths', 'faultJSONPaths', 'variables'] as const;
export const emptyMask = (): DebugMask => ({ requestJSONPaths: [], responseJSONPaths: [], faultJSONPaths: [], variables: [] });
export const maskSize = (m: DebugMask) => MASK_KEYS.reduce((n, k) => n + m[k].length, 0);

/** Union of masks, sorted (stable files, no duplicates). */
export function mergeMasks(...masks: DebugMask[]): DebugMask {
  const out = emptyMask();
  for (const k of MASK_KEYS) out[k] = [...new Set(masks.flatMap((m) => m?.[k] ?? []))].sort();
  return out;
}
/** What the expected mask has and the live one does not (paths / variables per kind). */
export function maskMissing(expected: DebugMask, live: Partial<DebugMask> | null): DebugMask {
  const out = emptyMask();
  for (const k of MASK_KEYS) {
    const have = new Set((live?.[k] ?? []).map(String));
    out[k] = expected[k].filter((v) => !have.has(v));
  }
  return out;
}

/** The mask set of one API: JSON paths of its sensitive body fields, variables of its sensitive headers / query parameters. */
export function maskSetOf(doc: any, terms: TermIndex = new Map()): DebugMask {
  const m = emptyMask();
  for (const f of operationFields(doc)) {
    if (!isMaskedField(f, terms)) continue;
    if (f.location === 'body' && f.jsonPath) (f.direction === 'request' ? m.requestJSONPaths : m.responseJSONPaths).push(f.jsonPath);
    else if (f.location === 'header') m.variables.push(`${f.direction}.header.${f.name.toLowerCase()}`);
    else if (f.location === 'query') m.variables.push(`request.queryparam.${f.name}`);
  }
  return mergeMasks(m);
}

/** Classification facts of one API (design data view, coverage). */
export function classifyApi(doc: any, terms: TermIndex = new Map()) {
  const apiClass = apiClassOf(doc) ?? 'INTERNAL';
  const fields = operationFields(doc).map((f) => ({
    ...f,
    effectiveClass: effectiveClass(f, apiClass, terms),
    explicit: !!(f.explicitClass || f.term || f.pii),
    masked: isMaskedField(f, terms),
    unknownTerm: !!f.term && !terms.has(f.term),
    // same decision as lint DATA-004: a field classified explicitly, with a term, under a marked parent or in a library schema is decided
    suspect: !f.pii && !f.explicitClass && !f.term && !f.covered && looksPersonal(f.name),
  }));
  const highest = maxClass(apiClass, ...fields.map((f) => f.effectiveClass));
  return {
    apiClass,
    highestFieldClass: highest,
    restrictedFields: fields.filter((f) => f.effectiveClass === 'RESTRICTED').length,
    fields,
    mask: maskSetOf(doc, terms),
  };
}

/**
 * The YAML generator (specgen) marks personal data with x-pii; an API exposing personal data is at least CONFIDENTIAL.
 * Raises info.x-api-metadata.dataClassification in place and returns true when it changed it.
 */
export function raiseForPersonalData(doc: any): boolean {
  const meta = doc?.info?.['x-api-metadata'];
  if (!meta) return false;
  const c = normClass(meta.dataClassification);
  if (c && isSensitive(c)) return false;
  if (!markedNodes(doc).some((n) => n.pii)) return false;
  meta.dataClassification = 'CONFIDENTIAL';
  return true;
}

// ---------------------------------------------------------------- KVM entry of an API
export interface ApiEntry {
  schema: string;
  class: DataClass;
  retentionDays: number;
  masked: number;
  version: string;
  /** F5 target / callout logging: NAMES of the fields masked in logged payloads and headers (JSON keys, header and
   *  query names of the API's mask set). Names only – never values. Missing = registered before F5 payload logging. */
  maskFields?: string[];
}
/** At most this many names in one A.<proxy> entry (KVM value size; a longer list still masks the baseline). */
export const MASK_FIELDS_MAX = 200;

/** Field names of a mask set for the payload logging of sf-target-logging-v1 / sf-callout-log-v1 (obs-payload.js):
 *  the last segment of each JSON path ($.customer.email → email, $.items[*].card → card), header and query names. */
export function maskFieldsOf(mask: DebugMask): string[] {
  const names = new Set<string>();
  for (const p of [...mask.requestJSONPaths, ...mask.responseJSONPaths, ...mask.faultJSONPaths]) {
    const last = p.replace(/\[[^\]]*\]/g, '').split('.').pop() ?? '';
    if (/^[A-Za-z0-9_\-]{1,64}$/.test(last)) names.add(last.toLowerCase());
  }
  for (const v of mask.variables) {
    const m = /^(?:request|response)\.(?:header|queryparam|formparam)\.([A-Za-z0-9_\-]{1,64})$/.exec(v);
    if (m) names.add(m[1].toLowerCase());
  }
  return [...names].sort().slice(0, MASK_FIELDS_MAX);
}

export const apiEntry = (cls: DataClass, retentionDays: number, masked: number, version: string, maskFields: string[] = []): ApiEntry =>
  ({ schema: DATA_SCHEMA, class: cls, retentionDays, masked, version, maskFields });

/** DATA review of a design: required when its class policy says so, or when any field is RESTRICTED. */
export const dataReviewRequired = (apiClass: DataClass, highestFieldClass: DataClass, policies: Pick<ClassPolicy, 'class' | 'dataReview'>[]) =>
  highestFieldClass === 'RESTRICTED' || apiClass === 'RESTRICTED' || !!policies.find((p) => p.class === apiClass)?.dataReview;

/** Cloud Logging filter of the entries of one class (used in the retention file; sinks route them to a bucket). */
export const retentionFilter = (cls: DataClass, logId: string) => `logName="projects/\${PROJECT}/logs/${logId}" AND jsonPayload.dataClass="${cls}"`;

/** F3 cache rule of a development request: no response-cache shared flow when the class policy of the data says NEVER. */
export function cacheIssues(
  cls: DataClass,
  policies: Pick<ClassPolicy, 'class' | 'cache'>[],
  sharedFlows: { preFlow: string[]; postFlow: string[]; targetPreFlow: string[]; targetPostFlow: string[] },
  /** F6 patterns that keep answers in the Apigee cache (sf-cache-v1, sf-idempotency-v1) */
  patternFlows: string[] = [],
): { path: string; message: string }[] {
  const policy = policies.find((p) => p.class === cls);
  if (policy?.cache !== 'NEVER') return [];
  const out: { path: string; message: string }[] = [];
  const caches = [...new Set([...sharedFlows.preFlow, ...sharedFlows.postFlow, ...sharedFlows.targetPreFlow, ...sharedFlows.targetPostFlow].filter((sf) => /cache/i.test(sf)))];
  if (caches.length) out.push({ path: 'sharedFlows', message: `${cls} data is never cached (data class policy): remove ${caches.join(', ')}` });
  if (patternFlows.includes('sf-cache-v1')) out.push({ path: 'patterns.cache', message: `${cls} data is never cached (data class policy): remove the response cache pattern` });
  if (patternFlows.includes('sf-idempotency-v1'))
    out.push({ path: 'patterns.idempotency', message: `${cls} data is never cached (data class policy): sf-idempotency-v1 keeps answers in the cache – let the backend handle the Idempotency-Key` });
  return out;
}
