/**
 * API design & security governance rules.
 * Every rule maps 1:1 to a section of docs/04-api-design-guidelines.md or docs/06-security-guidelines.md.
 * Severity defaults can be overridden per ruleset by the governance team (Admin > Rulesets).
 * A violation with severity "error" BLOCKS upload/submission of the YAML.
 */
import type { LintViolation, Severity } from '../../types/domain';
import { apiClassOf, CLASS_MARKER, isSensitive, looksPersonal, markedNodes, rank, TERM_MARKER, TERM_RE } from '../data/data.standard';
import { errorSchemaProblems } from './standardError';
import { missingRequestHeaders, missingResponseHeaders } from './standardHeaders';
import { inLibraryComponent, lookalike, modifiedStandards, STANDARD_MARKER } from './standards';

export type OpenApiDoc = Record<string, any>;

export interface RuleContext {
  doc: OpenApiDoc;
  operations: { path: string; verb: string; op: Record<string, any> }[];
}

export interface Rule {
  id: string;
  category: 'design' | 'security' | 'documentation';
  description: string;
  guideline: string; // section reference in guidelines docs
  defaultSeverity: Severity;
  check: (ctx: RuleContext) => Omit<LintViolation, 'ruleId' | 'severity'>[];
}

const HTTP_VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];
const VERB_WORDS = ['get', 'create', 'update', 'delete', 'remove', 'list', 'fetch', 'add', 'set', 'retrieve', 'save', 'modify'];
const SENSITIVE_PARAM = /(password|passwd|secret|token|apikey|api_key|ssn|pan|cardnumber|cvv|pin)/i;
const KEBAB_SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
export const CONSUMER_TYPE_VALUES = ['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP'];
export const DATA_CLASSIFICATION_VALUES = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];

const opLoc = (path: string, verb: string) => `paths.${path}.${verb}`;
const isRef = (o: any): o is { $ref: string } => o && typeof o.$ref === 'string';

/** Resolve a local $ref (#/components/...) – enough for lint purposes. */
export function resolveRef(doc: OpenApiDoc, obj: any): any {
  if (!isRef(obj)) return obj;
  if (!obj.$ref.startsWith('#/')) return obj;
  return obj.$ref
    .slice(2)
    .split('/')
    .reduce((acc: any, k: string) => (acc ? acc[k.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined), doc);
}

function effectiveSecurity(doc: OpenApiDoc, op: any): any[] {
  return Array.isArray(op.security) ? op.security : Array.isArray(doc.security) ? doc.security : [];
}

function walkSchemaProps(doc: OpenApiDoc, schema: any, loc: string, out: { name: string; loc: string }[], seen = new Set<any>()) {
  if (!schema || typeof schema !== 'object' || seen.has(schema)) return;
  seen.add(schema);
  const s = resolveRef(doc, schema);
  if (!s || typeof s !== 'object') return;
  if (s.properties) {
    for (const [name, child] of Object.entries<any>(s.properties)) {
      out.push({ name, loc: `${loc}.properties.${name}` });
      walkSchemaProps(doc, child, `${loc}.properties.${name}`, out, seen);
    }
  }
  if (s.items) walkSchemaProps(doc, s.items, `${loc}.items`, out, seen);
  for (const k of ['allOf', 'oneOf', 'anyOf']) if (Array.isArray(s[k])) s[k].forEach((c: any, i: number) => walkSchemaProps(doc, c, `${loc}.${k}[${i}]`, out, seen));
}

export const RULES: Rule[] = [
  // ---------------- Structure & metadata ----------------
  {
    id: 'OAS-001',
    category: 'design',
    description: 'Specification must be OpenAPI 3.0.x or 3.1.x',
    guideline: 'Design §2.1',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      typeof doc.openapi === 'string' && /^3\.(0|1)\.\d+$/.test(doc.openapi)
        ? []
        : [{ message: `openapi must be 3.0.x or 3.1.x (found "${doc.openapi ?? doc.swagger ?? 'none'}")`, path: 'openapi' }],
  },
  {
    id: 'INFO-001',
    category: 'documentation',
    description: 'info.title, info.description, info.version (semver) and info.contact (name, email) are mandatory',
    guideline: 'Design §2.2',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const v: { message: string; path: string }[] = [];
      const info = doc.info ?? {};
      if (!info.title) v.push({ message: 'info.title is required', path: 'info.title' });
      if (!info.description || String(info.description).length < 20) v.push({ message: 'info.description is required (min 20 chars)', path: 'info.description' });
      if (!info.version || !SEMVER.test(String(info.version))) v.push({ message: 'info.version must be semantic version (MAJOR.MINOR.PATCH)', path: 'info.version' });
      if (!info.contact?.name || !info.contact?.email) v.push({ message: 'info.contact.name and info.contact.email are required', path: 'info.contact' });
      return v;
    },
  },
  {
    id: 'INFO-002',
    category: 'design',
    description: 'x-api-metadata extension with apiName, domain, ownerTeam, consumerType, dataClassification is mandatory',
    guideline: 'Design §2.3',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const m = doc.info?.['x-api-metadata'];
      if (!m) return [{ message: 'info.x-api-metadata is required', path: 'info.x-api-metadata' }];
      const v: { message: string; path: string }[] = [];
      if (!m.apiName || !KEBAB_SEGMENT.test(m.apiName)) v.push({ message: 'x-api-metadata.apiName is required and must be kebab-case', path: 'info.x-api-metadata.apiName' });
      if (!m.domain) v.push({ message: 'x-api-metadata.domain is required', path: 'info.x-api-metadata.domain' });
      if (!m.ownerTeam) v.push({ message: 'x-api-metadata.ownerTeam is required', path: 'info.x-api-metadata.ownerTeam' });
      if (!CONSUMER_TYPE_VALUES.includes(m.consumerType)) v.push({ message: `x-api-metadata.consumerType must be one of ${CONSUMER_TYPE_VALUES.join(', ')}`, path: 'info.x-api-metadata.consumerType' });
      if (!DATA_CLASSIFICATION_VALUES.includes(m.dataClassification)) v.push({ message: `x-api-metadata.dataClassification must be one of ${DATA_CLASSIFICATION_VALUES.join(', ')}`, path: 'info.x-api-metadata.dataClassification' });
      return v;
    },
  },
  {
    id: 'SRV-001',
    category: 'security',
    description: 'All servers must use HTTPS',
    guideline: 'Security §3.1',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      if (!Array.isArray(doc.servers) || doc.servers.length === 0) return [{ message: 'At least one server is required', path: 'servers' }];
      return doc.servers
        .map((s: any, i: number) => ({ s, i }))
        .filter(({ s }: any) => !String(s.url).startsWith('https://'))
        .map(({ s, i }: any) => ({ message: `Server URL must be https: ${s.url}`, path: `servers[${i}].url` }));
    },
  },
  {
    id: 'SRV-002',
    category: 'design',
    description: 'Server URL must end with a major version segment (/v1) matching info.version major',
    guideline: 'Design §3.4',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const major = String(doc.info?.version ?? '').replace(/^v/i, '').split('.')[0];
      return (doc.servers ?? [])
        .map((s: any, i: number) => ({ s, i }))
        .filter(({ s }: any) => {
          const m = String(s.url).match(/\/v(\d+)\/?$/);
          return !m || m[1] !== major;
        })
        .map(({ s, i }: any) => ({ message: `Server URL "${s.url}" must end with /v${major || '{major}'}`, path: `servers[${i}].url` }));
    },
  },
  // ---------------- Paths & naming ----------------
  {
    id: 'PATH-001',
    category: 'design',
    description: 'Path segments must be lowercase kebab-case; path parameters camelCase',
    guideline: 'Design §3.1',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const v: { message: string; path: string }[] = [];
      for (const p of Object.keys(doc.paths ?? {})) {
        for (const seg of p.split('/').filter(Boolean)) {
          const param = seg.match(/^\{(.+)\}$/);
          if (param) {
            if (!CAMEL.test(param[1])) v.push({ message: `Path parameter {${param[1]}} must be camelCase`, path: `paths.${p}` });
          } else if (!KEBAB_SEGMENT.test(seg)) v.push({ message: `Path segment "${seg}" must be lowercase kebab-case`, path: `paths.${p}` });
        }
      }
      return v;
    },
  },
  {
    id: 'PATH-002',
    category: 'design',
    description: 'Paths must not have a trailing slash and must not contain the version (version lives in server URL)',
    guideline: 'Design §3.1',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      Object.keys(doc.paths ?? {}).flatMap((p) => {
        const v: { message: string; path: string }[] = [];
        if (p.length > 1 && p.endsWith('/')) v.push({ message: `Trailing slash not allowed: ${p}`, path: `paths.${p}` });
        if (/\/v\d+(\/|$)/.test(p)) v.push({ message: `Version must not be part of the resource path: ${p}`, path: `paths.${p}` });
        return v;
      }),
  },
  {
    id: 'PATH-003',
    category: 'design',
    description: 'Resource paths must be nouns – no verbs (get, create, update, delete...)',
    guideline: 'Design §3.2',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      Object.keys(doc.paths ?? {}).flatMap((p) =>
        p
          .split('/')
          .filter((s) => s && !s.startsWith('{'))
          .filter((s) => VERB_WORDS.some((w) => s === w || s.startsWith(`${w}-`)))
          .map((s) => ({ message: `Path segment "${s}" looks like a verb; model resources as nouns and use HTTP methods`, path: `paths.${p}` })),
      ),
  },
  // ---------------- Operations ----------------
  {
    id: 'OP-001',
    category: 'design',
    description: 'Every operation needs a unique camelCase operationId',
    guideline: 'Design §4.1',
    defaultSeverity: 'error',
    check: ({ operations }) => {
      const seen = new Map<string, string>();
      const v: { message: string; path: string }[] = [];
      for (const { path, verb, op } of operations) {
        const id = op.operationId;
        if (!id) v.push({ message: 'operationId is required', path: opLoc(path, verb) });
        else if (!CAMEL.test(id)) v.push({ message: `operationId "${id}" must be camelCase`, path: opLoc(path, verb) });
        else if (seen.has(id)) v.push({ message: `operationId "${id}" duplicates ${seen.get(id)}`, path: opLoc(path, verb) });
        else seen.set(id, opLoc(path, verb));
      }
      return v;
    },
  },
  {
    id: 'OP-002',
    category: 'documentation',
    description: 'Every operation needs a summary and a description',
    guideline: 'Design §4.1',
    defaultSeverity: 'error',
    check: ({ operations }) =>
      operations.flatMap(({ path, verb, op }) => {
        const v: { message: string; path: string }[] = [];
        if (!op.summary) v.push({ message: 'summary is required', path: opLoc(path, verb) });
        if (!op.description) v.push({ message: 'description is required', path: opLoc(path, verb) });
        return v;
      }),
  },
  {
    id: 'OP-003',
    category: 'documentation',
    description: 'Every operation must have at least one tag declared in the global tags list',
    guideline: 'Design §4.1',
    defaultSeverity: 'warn',
    check: ({ doc, operations }) => {
      const declared = new Set((doc.tags ?? []).map((t: any) => t.name));
      return operations.flatMap(({ path, verb, op }) => {
        if (!Array.isArray(op.tags) || op.tags.length === 0) return [{ message: 'At least one tag is required', path: opLoc(path, verb) }];
        return op.tags.filter((t: string) => !declared.has(t)).map((t: string) => ({ message: `Tag "${t}" is not declared in global tags`, path: opLoc(path, verb) }));
      });
    },
  },
  {
    id: 'OP-004',
    category: 'design',
    description: 'GET/DELETE must not define a requestBody; POST/PUT/PATCH must define one',
    guideline: 'Design §4.2',
    defaultSeverity: 'error',
    check: ({ operations }) =>
      operations.flatMap(({ path, verb, op }) => {
        if (['get', 'delete', 'head'].includes(verb) && op.requestBody) return [{ message: `${verb.toUpperCase()} must not have a requestBody`, path: opLoc(path, verb) }];
        if (['post', 'put', 'patch'].includes(verb) && !op.requestBody) return [{ message: `${verb.toUpperCase()} must define a requestBody`, path: opLoc(path, verb) }];
        return [];
      }),
  },
  // ---------------- Responses & errors ----------------
  {
    id: 'RESP-001',
    category: 'design',
    description: 'Every operation must define at least one 2xx response with a schema (except 204)',
    guideline: 'Design §5.1',
    defaultSeverity: 'error',
    check: ({ doc, operations }) =>
      operations.flatMap(({ path, verb, op }) => {
        const codes = Object.keys(op.responses ?? {});
        const ok = codes.filter((c) => /^2\d\d$/.test(c));
        if (ok.length === 0) return [{ message: 'At least one 2xx response is required', path: opLoc(path, verb) }];
        return ok
          .filter((c) => c !== '204')
          .filter((c) => {
            const r = resolveRef(doc, op.responses[c]);
            return !r?.content || !Object.values<any>(r.content).some((m) => m.schema);
          })
          .map((c) => ({ message: `Response ${c} must define content with a schema`, path: `${opLoc(path, verb)}.responses.${c}` }));
      }),
  },
  {
    id: 'RESP-002',
    category: 'design',
    description: 'Standard error responses required: 400 (with body), 401/403 (secured), 404 (path params), 429, 500',
    guideline: 'Design §5.2',
    defaultSeverity: 'error',
    check: ({ doc, operations }) =>
      operations.flatMap(({ path, verb, op }) => {
        const codes = new Set(Object.keys(op.responses ?? {}));
        const required = ['429', '500'];
        if (op.requestBody || (op.parameters ?? []).length) required.push('400');
        if (effectiveSecurity(doc, op).length) required.push('401', '403');
        if (path.includes('{')) required.push('404');
        const missing = required.filter((c) => !codes.has(c) && !codes.has('default'));
        return missing.length ? [{ message: `Missing error responses: ${missing.join(', ')}`, path: `${opLoc(path, verb)}.responses` }] : [];
      }),
  },
  {
    id: 'RESP-003',
    category: 'design',
    description: 'Error responses (4xx/5xx) must use the standard Error schema (#/components/schemas/Error)',
    guideline: 'Design §5.3',
    defaultSeverity: 'error',
    check: ({ doc, operations }) => {
      const v: { message: string; path: string }[] = [];
      if (!doc.components?.schemas?.Error) v.push({ message: 'components.schemas.Error is required', path: 'components.schemas' });
      // exactly the fields the gateway returns (standards library)
      for (const name of ['Error', 'ErrorResponse']) {
        if (!doc.components?.schemas?.[name]) continue;
        const p = errorSchemaProblems(resolveRef(doc, doc.components.schemas[name]));
        const parts = [
          p.missing.length ? `misses ${p.missing.join(', ')}` : '',
          p.notRequired.length ? `must require ${p.notRequired.join(', ')}` : '',
          p.extra.length ? `has field(s) the gateway does not return: ${p.extra.join(', ')}` : '',
        ].filter(Boolean);
        if (parts.length)
          v.push({ message: `Schema ${name} ${parts.join('; ')} – use "Update error object", or $ref 'api-standards/v1/common.yaml#/components/schemas/Error'`, path: `components.schemas.${name}` });
      }
      for (const { path, verb, op } of operations) {
        for (const [code, resp] of Object.entries<any>(op.responses ?? {})) {
          if (!/^[45]\d\d$/.test(code)) continue;
          const r = resolveRef(doc, resp);
          const schemas = Object.values<any>(r?.content ?? {}).map((m) => m.schema);
          const okRef = schemas.some((s) => isRef(s) && /\/(Error|ErrorResponse)$/.test(s.$ref));
          if (!okRef) v.push({ message: `Response ${code} must reference #/components/schemas/Error`, path: `${opLoc(path, verb)}.responses.${code}` });
        }
      }
      return v;
    },
  },
  {
    id: 'RESP-004',
    category: 'documentation',
    description: 'Successful responses should provide examples',
    guideline: 'Design §5.4',
    defaultSeverity: 'warn',
    check: ({ doc, operations }) =>
      operations.flatMap(({ path, verb, op }) =>
        Object.entries<any>(op.responses ?? {})
          .filter(([c]) => /^2\d\d$/.test(c) && c !== '204')
          .filter(([, r]) => {
            const res = resolveRef(doc, r);
            return !Object.values<any>(res?.content ?? {}).some((m) => m.example || m.examples || resolveRef(doc, m.schema)?.example);
          })
          .map(([c]) => ({ message: `Response ${c} has no example`, path: `${opLoc(path, verb)}.responses.${c}` })),
      ),
  },
  // ---------------- Schemas ----------------
  {
    id: 'SCHEMA-001',
    category: 'design',
    description: 'JSON property names must be camelCase',
    guideline: 'Design §6.1',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const props: { name: string; loc: string }[] = [];
      for (const [name, s] of Object.entries<any>(doc.components?.schemas ?? {})) walkSchemaProps(doc, s, `components.schemas.${name}`, props);
      // APIMsgRefId of the standard error object is written like the header X-APIMsgRefId
      const standard = (p: { name: string; loc: string }) => /^components\.schemas\.(Error|ErrorResponse)\.properties\.APIMsgRefId$/.test(p.loc);
      return props.filter((p) => !CAMEL.test(p.name) && !standard(p)).map((p) => ({ message: `Property "${p.name}" must be camelCase`, path: p.loc }));
    },
  },
  {
    id: 'SCHEMA-002',
    category: 'design',
    description: 'Request/response bodies must reference reusable component schemas ($ref)',
    guideline: 'Design §6.2',
    defaultSeverity: 'warn',
    check: ({ doc, operations }) =>
      operations.flatMap(({ path, verb, op }) => {
        const v: { message: string; path: string }[] = [];
        const rb = resolveRef(doc, op.requestBody);
        for (const [ct, m] of Object.entries<any>(rb?.content ?? {}))
          if (m.schema && !isRef(m.schema) && m.schema.type !== 'array') v.push({ message: `Inline request schema (${ct}); use $ref to components.schemas`, path: `${opLoc(path, verb)}.requestBody` });
        return v;
      }),
  },
  {
    id: 'PAG-001',
    category: 'design',
    description: 'GET on a collection must support pagination (limit + offset, or pageSize + pageToken)',
    guideline: 'Design §7.1',
    defaultSeverity: 'warn',
    check: ({ doc, operations }) =>
      operations
        .filter(({ path, verb }) => verb === 'get' && !path.endsWith('}'))
        .filter(({ op }) => {
          const names = (op.parameters ?? []).map((p: any) => resolveRef(doc, p)?.name);
          return !((names.includes('limit') && names.includes('offset')) || (names.includes('pageSize') && names.includes('pageToken')));
        })
        .map(({ path, verb }) => ({ message: 'Collection GET should support pagination parameters', path: opLoc(path, verb) })),
  },
  // ---------------- Security governance ----------------
  {
    id: 'SEC-001',
    category: 'security',
    description: 'Every operation must be secured (global or operation-level security) unless explicitly marked x-public: true',
    guideline: 'Security §2.1',
    defaultSeverity: 'error',
    check: ({ doc, operations }) =>
      operations
        .filter(({ op }) => op['x-public'] !== true)
        .filter(({ op }) => effectiveSecurity(doc, op).length === 0 || effectiveSecurity(doc, op).some((r: any) => Object.keys(r).length === 0))
        .map(({ path, verb }) => ({ message: 'Operation is not secured', path: opLoc(path, verb) })),
  },
  {
    id: 'SEC-002',
    category: 'security',
    description: 'Only oauth2, openIdConnect, http bearer or header apiKey schemes are allowed (no http basic, no apiKey in query)',
    guideline: 'Security §2.2',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const schemes = doc.components?.securitySchemes ?? {};
      const v: { message: string; path: string }[] = [];
      if (Object.keys(schemes).length === 0) v.push({ message: 'components.securitySchemes must be defined', path: 'components.securitySchemes' });
      for (const [name, s] of Object.entries<any>(schemes)) {
        if (s.type === 'http' && String(s.scheme).toLowerCase() === 'basic') v.push({ message: `HTTP Basic is not allowed (${name})`, path: `components.securitySchemes.${name}` });
        if (s.type === 'apiKey' && s.in !== 'header') v.push({ message: `apiKey must be sent in a header (${name})`, path: `components.securitySchemes.${name}` });
        if (s.type === 'oauth2' && s.flows?.implicit) v.push({ message: `OAuth2 implicit flow is not allowed (${name}); use authorizationCode + PKCE`, path: `components.securitySchemes.${name}` });
        if (s.type === 'oauth2' && s.flows?.password) v.push({ message: `OAuth2 password flow is not allowed (${name})`, path: `components.securitySchemes.${name}` });
      }
      return v;
    },
  },
  {
    id: 'SEC-003',
    category: 'security',
    description: 'EXTERNAL / PARTNER APIs must use OAuth 2.0 client_credentials and declare x-mtls-required: true',
    guideline: 'Security §2.3',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const ct = doc.info?.['x-api-metadata']?.consumerType;
      if (!['EXTERNAL', 'PARTNER'].includes(ct)) return [];
      const v: { message: string; path: string }[] = [];
      const schemes = Object.values<any>(doc.components?.securitySchemes ?? {});
      if (!schemes.some((s) => s.type === 'oauth2' && s.flows?.clientCredentials)) v.push({ message: `${ct} APIs must define an oauth2 clientCredentials security scheme`, path: 'components.securitySchemes' });
      if (doc['x-mtls-required'] !== true) v.push({ message: `${ct} APIs must set top-level x-mtls-required: true`, path: 'x-mtls-required' });
      return v;
    },
  },
  {
    id: 'SEC-004',
    category: 'security',
    description: 'BROWSER_APP APIs must use OAuth 2.0 authorizationCode (PKCE) or openIdConnect',
    guideline: 'Security §2.4',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      if (doc.info?.['x-api-metadata']?.consumerType !== 'BROWSER_APP') return [];
      const schemes = Object.values<any>(doc.components?.securitySchemes ?? {});
      return schemes.some((s) => (s.type === 'oauth2' && s.flows?.authorizationCode) || s.type === 'openIdConnect')
        ? []
        : [{ message: 'BROWSER_APP APIs must use oauth2 authorizationCode (PKCE) or openIdConnect', path: 'components.securitySchemes' }];
    },
  },
  {
    id: 'SEC-005',
    category: 'security',
    description: 'Sensitive data (passwords, tokens, card numbers, SSN...) must never be sent as query or path parameters',
    guideline: 'Security §4.2',
    defaultSeverity: 'error',
    check: ({ doc, operations }) =>
      operations.flatMap(({ path, verb, op }) =>
        (op.parameters ?? [])
          .map((p: any) => resolveRef(doc, p))
          .filter((p: any) => p && ['query', 'path'].includes(p.in) && SENSITIVE_PARAM.test(p.name))
          .map((p: any) => ({ message: `Sensitive parameter "${p.name}" must not be in ${p.in}`, path: opLoc(path, verb) })),
      ),
  },
  {
    id: 'SEC-006',
    category: 'security',
    description: 'String properties should declare maxLength and arrays maxItems (input validation / threat protection)',
    guideline: 'Security §4.1',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const v: { message: string; path: string }[] = [];
      for (const [name, s] of Object.entries<any>(doc.components?.schemas ?? {})) {
        for (const [prop, ps] of Object.entries<any>(resolveRef(doc, s)?.properties ?? {})) {
          const p = resolveRef(doc, ps);
          if (p?.type === 'string' && !p.maxLength && !p.enum && !p.format) v.push({ message: `String "${prop}" should declare maxLength`, path: `components.schemas.${name}.properties.${prop}` });
          if (p?.type === 'array' && !p.maxItems) v.push({ message: `Array "${prop}" should declare maxItems`, path: `components.schemas.${name}.properties.${prop}` });
        }
      }
      return v;
    },
  },
  // ---------------- Traffic & consumption (F4) ----------------
  {
    id: 'TRF-001',
    category: 'design',
    description: 'x-traffic-class must be "standard" or "heavy" (heavy operations get a resource-level quota default)',
    guideline: 'Design §5.5',
    defaultSeverity: 'error',
    check: ({ operations }) =>
      operations
        .filter(({ op }) => op['x-traffic-class'] !== undefined && !['standard', 'heavy'].includes(String(op['x-traffic-class']).toLowerCase()))
        .map(({ path, verb, op }) => ({ message: `x-traffic-class "${op['x-traffic-class']}" is not allowed – use standard or heavy`, path: `${opLoc(path, verb)}.x-traffic-class` })),
  },
  {
    id: 'TRF-002',
    category: 'documentation',
    description: 'The 429 response of heavy operations should document the Retry-After and X-RateLimit-* headers',
    guideline: 'Design §5.5',
    defaultSeverity: 'warn',
    check: ({ doc, operations }) =>
      operations
        .filter(({ op }) => String(op['x-traffic-class'] ?? '').toLowerCase() === 'heavy')
        .flatMap(({ path, verb, op }) => {
          const r = resolveRef(doc, op.responses?.['429']);
          const headers = Object.keys(r?.headers ?? {}).map((h) => h.toLowerCase());
          const missing = ['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'].filter((h) => !headers.includes(h));
          return missing.length ? [{ message: `429 response of a heavy operation should declare headers: ${missing.join(', ')}`, path: `${opLoc(path, verb)}.responses.429` }] : [];
        }),
  },
  // ---------------- F3 data governance: field classification (Security §11)
  {
    id: 'DATA-001',
    category: 'security',
    description: 'x-data-classification on a property or parameter must be PUBLIC, INTERNAL, CONFIDENTIAL or RESTRICTED; x-data-term must name a catalogue term (e.g. customer.email)',
    guideline: 'Security §11.1',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      markedNodes(doc).flatMap((n) => [
        ...(n.rawClass !== undefined && !n.explicitClass ? [{ message: `${CLASS_MARKER} of "${n.name}" must be one of ${DATA_CLASSIFICATION_VALUES.join(', ')}`, path: n.loc }] : []),
        ...(n.term !== null && !TERM_RE.test(n.term) ? [{ message: `${TERM_MARKER} of "${n.name}" is not a catalogue term name (lower-case dotted, e.g. customer.email)`, path: n.loc }] : []),
      ]),
  },
  {
    id: 'DATA-002',
    category: 'security',
    description: 'No field may be classified higher than the API (x-api-metadata.dataClassification is the most sensitive data the API exposes)',
    guideline: 'Security §11.1',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const api = apiClassOf(doc);
      if (!api) return [];
      return markedNodes(doc)
        .filter((n) => n.explicitClass && rank(n.explicitClass) > rank(api))
        .map((n) => ({ message: `"${n.name}" is ${n.explicitClass} but the API is ${api}: raise x-api-metadata.dataClassification`, path: n.loc }));
    },
  },
  {
    id: 'DATA-003',
    category: 'security',
    description: 'Personal data (x-pii: true) is at least CONFIDENTIAL – explicitly or through the API classification',
    guideline: 'Security §11.1',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const api = apiClassOf(doc);
      if (!api) return [];
      return markedNodes(doc)
        .filter((n) => n.pii && !isSensitive(n.explicitClass ?? api))
        .map((n) => ({ message: `"${n.name}" is personal data (x-pii) but classified ${n.explicitClass ?? `${api} (from the API)`}: use CONFIDENTIAL or RESTRICTED`, path: n.loc }));
    },
  },
  {
    id: 'DATA-004',
    category: 'security',
    description: 'Fields that look like personal data (e-mail, phone, name, date of birth, national id, account / card number, address …) should be marked x-pii or classified',
    guideline: 'Security §11.2',
    defaultSeverity: 'warn',
    check: ({ doc }) =>
      markedNodes(doc)
        // a field classified explicitly (any class) or carrying a term is a decision; library schemas are marked where they are used
        .filter((n) => looksPersonal(n.name) && !n.pii && !n.explicitClass && !n.term && !inLibraryComponent(doc, n.loc))
        .map((n) => ({ message: `"${n.name}" looks like personal data: add x-pii: true (and x-data-term) or classify it`, path: n.loc })),
  },
  // ---------------- F1 design governance: shared schema library and create operations (API design guidelines §12)
  {
    id: 'LIB-001',
    category: 'design',
    description: 'Use the library schema instead of re-inventing it (Money, Address, ProblemDetails from api-standards/v1/common.yaml)',
    guideline: 'Design §12.1',
    defaultSeverity: 'warn',
    check: ({ doc }) =>
      Object.entries<any>(doc.components?.schemas ?? {})
        .filter(([, s]) => typeof s?.[STANDARD_MARKER] !== 'string')
        .map(([name, s]) => ({ name, like: lookalike(s) }))
        .filter((x) => x.like)
        .map((x) => ({ message: `Schema "${x.name}" looks like the library schema ${x.like}: $ref: 'api-standards/v1/common.yaml#/components/schemas/${x.like}'`, path: `components.schemas.${x.name}` })),
  },
  {
    id: 'LIB-002',
    category: 'design',
    description: 'Library components (x-standard) are used unchanged; change the library instead (pull request to api-standards)',
    guideline: 'Design §12.1',
    defaultSeverity: 'warn',
    check: ({ doc }) =>
      modifiedStandards(doc).map((m) => ({
        message: m.reason === 'unknown' ? `${m.path} names ${m.ref}, which is not in the library` : `${m.path} differs from the library component ${m.ref} – use it unchanged or remove x-standard`,
        path: m.path,
      })),
  },
  {
    id: 'IDEM-001',
    category: 'design',
    description: 'Create operations (POST answering 201) accept an Idempotency-Key header so that a retry does not create a duplicate',
    guideline: 'Design §12.2',
    defaultSeverity: 'warn',
    check: ({ doc, operations }) =>
      operations
        .filter(({ verb, op }) => verb === 'post' && op?.responses?.['201'])
        .filter(({ path, op }) => {
          const params = [...(doc.paths?.[path]?.parameters ?? []), ...(op.parameters ?? [])].map((p: any) => resolveRef(doc, p));
          return !params.some((p: any) => p?.in === 'header' && String(p?.name ?? '').toLowerCase() === 'idempotency-key');
        })
        .map(({ path, verb }) => ({ message: `Create operation without an Idempotency-Key header: add $ref: 'api-standards/v1/common.yaml#/components/parameters/idempotencyKey'`, path: opLoc(path, verb) })),
  },
  // ---------------- Standard headers (API design guidelines §4.3)
  {
    id: 'HDR-001',
    category: 'design',
    description: 'Every operation declares the request headers X-Client-Identifier and X-Client-CorrelationId',
    guideline: 'Design §4.3',
    defaultSeverity: 'error',
    check: ({ doc, operations }) =>
      operations.flatMap(({ path, verb, op }) => {
        const missing = missingRequestHeaders(doc, path, op);
        return missing.length ? [{ message: `Missing request header(s): ${missing.join(', ')} – use "Add standard headers", or $ref 'api-standards/v1/common.yaml#/components/parameters/clientIdentifier' and …/clientCorrelationId`, path: opLoc(path, verb) }] : [];
      }),
  },
  {
    id: 'HDR-002',
    category: 'design',
    description: 'Every response (success and error) declares the headers X-Client-Identifier, X-Client-CorrelationId and X-APIMsgRefId',
    guideline: 'Design §4.3',
    defaultSeverity: 'error',
    check: ({ doc, operations }) =>
      operations.flatMap(({ path, verb, op }) =>
        Object.entries<any>(op.responses ?? {})
          .map(([code, r]) => ({ code, missing: missingResponseHeaders(doc, r) }))
          .filter((x) => x.missing.length)
          .map((x) => ({ message: `Response ${x.code} misses the header(s) ${x.missing.join(', ')} – use "Add standard headers", or the headers and responses of the standards library`, path: `${opLoc(path, verb)}.responses.${x.code}` })),
      ),
  },
  // ---------------- YAML generator: a standard payload the designer still has to complete
  {
    id: 'SCHEMA-003',
    category: 'design',
    description: 'A payload the YAML generator could not derive (x-fields-required: true) needs its fields before the design is uploaded',
    guideline: 'Design §6.5',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      Object.entries<any>(doc.components?.schemas ?? {})
        .filter(([, s]) => s?.['x-fields-required'] === true)
        .map(([name]) => ({ message: `"${name}" has no fields yet: enter them in the YAML generator (tab Standard payloads), or define them here and remove x-fields-required`, path: `components.schemas.${name}` })),
  },
];

export function buildContext(doc: OpenApiDoc): RuleContext {
  const operations: RuleContext['operations'] = [];
  for (const [path, item] of Object.entries<any>(doc.paths ?? {})) {
    for (const verb of HTTP_VERBS) if (item?.[verb]) operations.push({ path, verb, op: item[verb] });
  }
  return { doc, operations };
}
