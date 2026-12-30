/**
 * Standard headers of every operation (rules HDR-001 and HDR-002, design guidelines §4.3):
 *   request   X-Client-Identifier, X-Client-CorrelationId
 *   response  X-Client-Identifier, X-Client-CorrelationId, X-APIMsgRefId – on every documented response, errors included
 * The definitions live in the API standards library. The lint checks them, the YAML generator and the button "Add standard
 * headers" of the design editor add them with the same code, which also replaces an outdated error object (RESP-003). At runtime sf-hook-postproxy-v1 sets the response headers.
 */
import YAML from 'yaml';
import type { OpenApiDoc } from './rules';
import { isStandardError } from './standardError';
import { canonicalRef, findComponent, LIB_REF_RE, stable, standardCopy, STANDARD_MARKER, type LibraryKind } from './standards';

export const REQUEST_HEADERS = [
  { name: 'X-Client-Identifier', component: 'clientIdentifier' },
  { name: 'X-Client-CorrelationId', component: 'clientCorrelationId' },
] as const;
export const RESPONSE_HEADERS = [
  { name: 'X-Client-Identifier', component: 'XClientIdentifier' },
  { name: 'X-Client-CorrelationId', component: 'XClientCorrelationId' },
  { name: 'X-APIMsgRefId', component: 'XAPIMsgRefId' },
] as const;
const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];
const same = (a: unknown, b: string) => String(a ?? '').toLowerCase() === b.toLowerCase();

/** Follows local references and references to the standards library (a text that is not bundled yet). */
function deref(doc: OpenApiDoc, o: any): any {
  for (let i = 0; i < 10 && typeof o?.$ref === 'string'; i++) {
    if (LIB_REF_RE.test(o.$ref)) return findComponent(o.$ref)?.content;
    if (!o.$ref.startsWith('#/')) return undefined;
    o = o.$ref.slice(2).split('/').reduce((a: any, k: string) => a?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc);
  }
  return o;
}

/** Standard request headers an operation does not declare (the parameters of the path item count). */
export function missingRequestHeaders(doc: OpenApiDoc, path: string, op: any): string[] {
  const params = [...(doc.paths?.[path]?.parameters ?? []), ...(op?.parameters ?? [])].map((p: any) => deref(doc, p));
  return REQUEST_HEADERS.map((h) => h.name).filter((n) => !params.some((p: any) => p?.in === 'header' && same(p.name, n)));
}
export function missingResponseHeaders(doc: OpenApiDoc, response: any): string[] {
  const names = Object.keys(deref(doc, response)?.headers ?? {});
  return RESPONSE_HEADERS.map((h) => h.name).filter((n) => !names.some((x) => same(x, n)));
}

interface Edit {
  path: (string | number)[];
  value: unknown;
}

/**
 * Adds the missing standard headers and brings outdated copies of the library responses and of the error object up to date.
 * asReference: the text refers to the library itself ("api-standards/v1/…"), so the new components are references too.
 * Changes the document and returns the changes, so the same can be applied to a YAML text without losing its comments.
 */
export function addStandardHeaders(doc: Record<string, any>, asReference = false): Edit[] {
  const edits: Edit[] = [];
  const set = (path: Edit['path'], value: unknown) => {
    let node: any = doc;
    for (const k of path.slice(0, -1)) node = node[k] ??= {};
    node[path[path.length - 1]] = value;
    edits.push({ path, value: JSON.parse(JSON.stringify(value)) });
  };
  const own = new Map<string, string>(); // library component -> local name
  const use = (kind: LibraryKind, name: string): { $ref: string } => {
    const key = `${kind}/${name}`;
    if (!own.has(key)) {
      const lib = standardCopy(kind, name);
      const existing = doc.components?.[kind]?.[name];
      // a component of the designer with the same name but another content stays as it is
      const local = !existing || (typeof existing.$ref === 'string' && LIB_REF_RE.test(existing.$ref)) || existing[STANDARD_MARKER] === lib[STANDARD_MARKER] || stable(existing) === stable(lib) ? name : `standard${name}`;
      if (!existing || local !== name || (typeof existing.$ref !== 'string' && stable(existing) !== stable(lib))) set(['components', kind, local], asReference ? { $ref: lib[STANDARD_MARKER] } : lib);
      own.set(key, local);
    }
    return { $ref: `#/components/${kind}/${own.get(key)}` };
  };
  const addTo = (path: Edit['path'], response: any) => {
    const missing = missingResponseHeaders(doc, response);
    for (const h of RESPONSE_HEADERS) if (missing.includes(h.name)) set([...path, 'headers', h.name], use('headers', h.component));
  };

  // the error object: the gateway returns the one of the library, so an older or own version is replaced
  const error = doc.components?.schemas?.Error;
  if (error && typeof error.$ref !== 'string') {
    const lib = standardCopy('schemas', 'Error');
    if (!isStandardError(error) || (error[STANDARD_MARKER] === lib[STANDARD_MARKER] && stable(error) !== stable(lib)))
      set(['components', 'schemas', 'Error'], asReference ? { $ref: lib[STANDARD_MARKER] } : lib);
  }

  // responses kept under components: library copies are replaced by the current library version, others get the headers
  for (const [name, r] of Object.entries<any>(doc.components?.responses ?? {})) {
    if (!r || typeof r !== 'object' || typeof r.$ref === 'string') continue;
    const ref = r[STANDARD_MARKER];
    if (ref === canonicalRef('v1', 'common', 'responses', name) && findComponent(ref)) {
      const lib = standardCopy('responses', name);
      if (stable(lib) !== stable(r)) set(['components', 'responses', name], lib);
      for (const h of RESPONSE_HEADERS) use('headers', h.component);
      for (const m of JSON.stringify(lib).matchAll(/#\/components\/headers\/([A-Za-z0-9_.-]+)/g)) use('headers', m[1]);
    } else addTo(['components', 'responses', name], r);
  }
  for (const [path, item] of Object.entries<any>(doc.paths ?? {}))
    for (const verb of VERBS) {
      const op = item?.[verb];
      if (!op || typeof op !== 'object') continue;
      const missing = missingRequestHeaders(doc, path, op);
      if (missing.length) {
        const refs = REQUEST_HEADERS.filter((h) => missing.includes(h.name)).map((h) => use('parameters', h.component));
        set(['paths', path, verb, 'parameters'], [...(op.parameters ?? []), ...refs]);
      }
      for (const [code, r] of Object.entries<any>(op.responses ?? {})) if (r && typeof r === 'object' && typeof r.$ref !== 'string') addTo(['paths', path, verb, 'responses', code], r);
    }
  return edits;
}

/** The same for a YAML / JSON text: comments and formatting of everything else stay. errorUpdated: the error object was replaced. */
export function addStandardHeadersToText(text: string): { spec: string; added: number; errorUpdated: boolean } {
  const y = YAML.parseDocument(text);
  if (y.errors.length) throw new Error(y.errors[0].message.split('\n')[0]);
  const doc = y.toJS();
  if (!doc || typeof doc !== 'object') throw new Error('The document is empty');
  const edits = addStandardHeaders(doc, /\$ref['"]?\s*:\s*['"][^'"]*api-standards\/v\d/.test(text));
  if (!edits.length) return { spec: text, added: 0, errorUpdated: false };
  const errorUpdated = edits.some((e) => e.path.join('.') === 'components.schemas.Error');
  // response codes may be written as numbers (200:) in the text
  const real = (path: Edit['path']) => {
    const out: any[] = [];
    let node: any = y.contents;
    for (const k of path) {
      const pair = node?.items?.find?.((i: any) => String(i.key?.value ?? i.key) === String(k));
      out.push(pair ? pair.key?.value ?? pair.key : k);
      node = pair?.value;
    }
    return out;
  };
  for (const e of edits) y.setIn(real(e.path), y.createNode(e.value));
  return { spec: /^\s*\{/.test(text) ? JSON.stringify(doc, null, 2) : y.toString({ lineWidth: 0 }), added: edits.length, errorUpdated };
}
