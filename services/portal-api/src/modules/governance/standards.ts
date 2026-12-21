/**
 * F1 shared schema library ("api-standards"): templates/api-standards/<version>/<file>.yaml, owned by the architects and
 * changed only by pull request. Specs reference it with a relative $ref, e.g.
 *     $ref: 'api-standards/v1/common.yaml#/components/schemas/Money'
 * and the portal bundles the referenced components into the spec at upload (marked x-standard), so every downstream
 * consumer (generator, Confluence, catalog, Apigee) sees a self-contained document.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { config } from '../../config';

export const STANDARDS_DIR_NAME = 'api-standards';
export const STANDARD_MARKER = 'x-standard';
export const LIBRARY_KINDS = ['schemas', 'parameters', 'responses', 'headers'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

/** api-standards/v1/common.yaml#/components/schemas/Money – optionally with a leading path or URL (../, https://host/…/). */
export const LIB_REF_RE = /^(?:.*\/)?api-standards\/(v\d+)\/([a-z0-9-]+)\.yaml#\/components\/(schemas|parameters|responses|headers)\/([A-Za-z0-9_.-]+)$/;
export const canonicalRef = (version: string, file: string, kind: string, name: string) => `${STANDARDS_DIR_NAME}/${version}/${file}.yaml#/components/${kind}/${name}`;

export interface LibraryFile {
  version: string;
  file: string;
  /** info.version of the file (semantic version of the library content) */
  release: string;
  doc: any;
}
export interface LibraryComponent {
  version: string;
  file: string;
  kind: LibraryKind;
  name: string;
  ref: string;
  description: string | null;
  content: any;
}

let cache: { dir: string; files: LibraryFile[] } | null = null;

/** Directory of the library (templates/api-standards); overridable in tests. */
export const standardsDir = () => path.join(config.templatesDir, STANDARDS_DIR_NAME);

/** Loads every <version>/<file>.yaml of the library (cached per directory). */
export function loadLibrary(dir = standardsDir()): LibraryFile[] {
  if (cache?.dir === dir) return cache.files;
  const files: LibraryFile[] = [];
  if (fs.existsSync(dir))
    for (const version of fs.readdirSync(dir).filter((v) => /^v\d+$/.test(v)).sort()) {
      for (const f of fs.readdirSync(path.join(dir, version)).filter((x) => /^[a-z0-9-]+\.yaml$/.test(x)).sort()) {
        const doc = YAML.parse(fs.readFileSync(path.join(dir, version, f), 'utf8'));
        files.push({ version, file: f.replace(/\.yaml$/, ''), release: String(doc?.info?.version ?? '0.0.0'), doc });
      }
    }
  cache = { dir, files };
  return files;
}
export const resetLibraryCache = () => {
  cache = null;
};

export function libraryComponents(files = loadLibrary()): LibraryComponent[] {
  const out: LibraryComponent[] = [];
  for (const f of files)
    for (const kind of LIBRARY_KINDS)
      for (const [name, content] of Object.entries<any>(f.doc?.components?.[kind] ?? {}))
        out.push({ version: f.version, file: f.file, kind, name, ref: canonicalRef(f.version, f.file, kind, name), description: content?.description ?? null, content });
  return out;
}

export function findComponent(ref: string, files = loadLibrary()): LibraryComponent | null {
  const m = LIB_REF_RE.exec(ref);
  if (!m) return null;
  const [, version, file, kind, name] = m;
  const f = files.find((x) => x.version === version && x.file === file);
  const content = f?.doc?.components?.[kind]?.[name];
  return content ? { version, file, kind: kind as LibraryKind, name, ref: canonicalRef(version, file, kind, name), description: content.description ?? null, content } : null;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
/** Stable JSON for comparison (key order ignored, the marker ignored). */
export function stable(v: any): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .filter((k) => k !== STANDARD_MARKER)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

export interface BundleProblem {
  ruleId: 'LIB-003';
  severity: 'error';
  message: string;
  path: string;
}
export interface BundleResult {
  doc: any;
  /** canonical refs of the library components now in the document (bundled now or before) */
  used: string[];
  /** canonical refs bundled by this call */
  bundled: string[];
  problems: BundleProblem[];
}

/** Internal refs (#/components/<kind>/<name>) inside a library component. */
function internalRefs(node: any, out: { kind: string; name: string }[] = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((n) => internalRefs(n, out));
    return out;
  }
  if (typeof node.$ref === 'string') {
    const m = /^#\/components\/(schemas|parameters|responses|headers)\/([A-Za-z0-9_.-]+)$/.exec(node.$ref);
    if (m) out.push({ kind: m[1], name: m[2] });
  }
  for (const v of Object.values(node)) internalRefs(v, out);
  return out;
}

/**
 * Replaces every library $ref with a local one and copies the referenced components (and the components they refer to)
 * into the document, marked x-standard. A component entry that is itself a library $ref with the same name is replaced
 * in place. Returns a new document; the input is not changed.
 */
export function bundleStandards(input: any, files = loadLibrary()): BundleResult {
  const doc = clone(input ?? {});
  const problems: BundleProblem[] = [];
  const bundled = new Set<string>();

  const ensure = (c: LibraryComponent, at: string): boolean => {
    doc.components = doc.components ?? {};
    doc.components[c.kind] = doc.components[c.kind] ?? {};
    const existing = doc.components[c.kind][c.name];
    if (existing && !(typeof existing.$ref === 'string' && LIB_REF_RE.test(existing.$ref))) {
      if (existing[STANDARD_MARKER] === c.ref || stable(existing) === stable(c.content)) {
        if (!existing[STANDARD_MARKER]) existing[STANDARD_MARKER] = c.ref;
        return true;
      }
      problems.push({ ruleId: 'LIB-003', severity: 'error', message: `components.${c.kind}.${c.name} already exists and differs from the library component ${c.ref} – rename yours or use the library one`, path: at });
      return false;
    }
    if (!existing || (typeof existing.$ref === 'string' && LIB_REF_RE.test(existing.$ref))) {
      doc.components[c.kind][c.name] = { ...clone(c.content), [STANDARD_MARKER]: c.ref };
      bundled.add(c.ref);
      // components the library component itself refers to (e.g. Error from BadRequest)
      for (const r of internalRefs(c.content)) {
        const dep = findComponent(canonicalRef(c.version, c.file, r.kind, r.name), files);
        if (dep) ensure(dep, at);
        else problems.push({ ruleId: 'LIB-003', severity: 'error', message: `library component ${c.ref} refers to #/components/${r.kind}/${r.name}, which is not in the library`, path: at });
      }
    }
    return true;
  };

  // 1) component entries that are themselves library refs: components.responses.BadRequest: { $ref: 'api-standards/…/BadRequest' }
  for (const kind of LIBRARY_KINDS)
    for (const [name, entry] of Object.entries<any>(doc.components?.[kind] ?? {})) {
      if (typeof entry?.$ref !== 'string' || !LIB_REF_RE.test(entry.$ref)) continue;
      const c = findComponent(entry.$ref, files);
      const at = `components.${kind}.${name}`;
      if (!c) problems.push({ ruleId: 'LIB-003', severity: 'error', message: `${entry.$ref} is not in the API standards library`, path: at });
      else if (c.kind !== kind) problems.push({ ruleId: 'LIB-003', severity: 'error', message: `${entry.$ref} is a ${c.kind} component, used under components.${kind}`, path: at });
      else if (c.name !== name) {
        // an alias name: keep the local name, point it at the library component
        if (ensure(c, at)) doc.components[kind][name] = { $ref: `#/components/${c.kind}/${c.name}` };
      } else ensure(c, at);
    }

  // 2) every other library ref in the document
  const walk = (node: any, at: string) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${at}[${i}]`));
    if (typeof node.$ref === 'string' && LIB_REF_RE.test(node.$ref)) {
      const c = findComponent(node.$ref, files);
      if (!c) problems.push({ ruleId: 'LIB-003', severity: 'error', message: `${node.$ref} is not in the API standards library`, path: at });
      else if (ensure(c, at)) node.$ref = `#/components/${c.kind}/${c.name}`;
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'example' || k === 'examples') continue;
      walk(v, at ? `${at}.${k}` : k);
    }
  };
  walk(doc, '');

  return { doc, used: usedStandards(doc), bundled: [...bundled], problems };
}

/** Canonical refs of the library components a (bundled) document carries. */
export function usedStandards(doc: any): string[] {
  const out: string[] = [];
  for (const kind of LIBRARY_KINDS)
    for (const entry of Object.values<any>(doc?.components?.[kind] ?? {})) if (typeof entry?.[STANDARD_MARKER] === 'string') out.push(entry[STANDARD_MARKER]);
  return [...new Set(out)].sort();
}

/** Library components of a document that differ from the library (modified copies) or name an unknown one (LIB-002). */
export function modifiedStandards(doc: any, files = loadLibrary()): { path: string; ref: string; reason: 'modified' | 'unknown' }[] {
  const out: { path: string; ref: string; reason: 'modified' | 'unknown' }[] = [];
  for (const kind of LIBRARY_KINDS)
    for (const [name, entry] of Object.entries<any>(doc?.components?.[kind] ?? {})) {
      const ref = entry?.[STANDARD_MARKER];
      if (typeof ref !== 'string') continue;
      const c = findComponent(ref, files);
      if (!c) out.push({ path: `components.${kind}.${name}`, ref, reason: 'unknown' });
      else if (stable(entry) !== stable(c.content)) out.push({ path: `components.${kind}.${name}`, ref, reason: 'modified' });
    }
  return out;
}

/** Whether a location (markedNodes loc) lies inside a library component of the document. */
export function inLibraryComponent(doc: any, loc: string): boolean {
  const m = /^components\.(schemas|parameters|responses|headers)\.([^.[]+)/.exec(loc);
  return !!m && typeof doc?.components?.[m[1]]?.[m[2]]?.[STANDARD_MARKER] === 'string';
}

/** Schemas that re-invent a library schema (LIB-001): name of the library schema they look like, or null. */
export function lookalike(schema: any): 'Money' | 'Address' | 'ProblemDetails' | null {
  const props = schema?.properties && typeof schema.properties === 'object' ? Object.keys(schema.properties).map((p) => p.toLowerCase()) : [];
  if (!props.length) return null;
  const has = (...names: string[]) => names.some((n) => props.includes(n.toLowerCase()));
  if (has('amount') && has('currency', 'currencyCode') && props.length <= 4) return 'Money';
  if (has('city', 'town') && has('postalCode', 'postcode', 'zipCode', 'zip') && has('addressLine1', 'street', 'line1', 'streetName')) return 'Address';
  if (has('type') && has('title') && has('status') && has('detail', 'instance')) return 'ProblemDetails';
  return null;
}

/** Library components as the specgen / tests need them: a copy marked x-standard. */
export function standardCopy(kind: LibraryKind, name: string, version = 'v1', file = 'common', files = loadLibrary()): any {
  const c = findComponent(canonicalRef(version, file, kind, name), files);
  if (!c) throw new Error(`API standards library: ${canonicalRef(version, file, kind, name)} is missing`);
  return { ...clone(c.content), [STANDARD_MARKER]: c.ref };
}
