import { resolveRef, type OpenApiDoc } from '../governance/rules';

/**
 * Changelog between two published versions of an API (API page → "Versions & changes").
 * Compares operations, parameters, request bodies and responses. "Breaking" marks changes that can break an existing
 * client: a removed operation, a new required parameter or request body, a removed success response.
 */
export interface OperationRef {
  method: string;
  path: string;
  summary?: string;
}
export interface OperationChange extends OperationRef {
  changes: string[];
  breaking: boolean;
}
export interface SpecDiff {
  added: OperationRef[];
  removed: OperationRef[];
  changed: OperationChange[];
  breaking: boolean;
}

const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];

function operations(doc: OpenApiDoc) {
  const out = new Map<string, { method: string; path: string; op: any; pathParams: any[] }>();
  for (const [path, item] of Object.entries<any>(doc?.paths ?? {})) {
    for (const verb of VERBS) {
      if (item?.[verb]) out.set(`${verb.toUpperCase()} ${path}`, { method: verb.toUpperCase(), path, op: item[verb], pathParams: item.parameters ?? [] });
    }
  }
  return out;
}

function params(doc: OpenApiDoc, o: { op: any; pathParams: any[] }) {
  const map = new Map<string, { required: boolean }>();
  for (const raw of [...o.pathParams, ...(o.op.parameters ?? [])]) {
    const p = resolveRef(doc, raw);
    if (p?.name && p?.in) map.set(`${p.in}:${p.name}`, { required: !!p.required || p.in === 'path' });
  }
  return map;
}

function requestBodyRequired(doc: OpenApiDoc, op: any): boolean | null {
  if (!op.requestBody) return null;
  return !!resolveRef(doc, op.requestBody)?.required;
}

export function diffSpecs(older: OpenApiDoc, newer: OpenApiDoc): SpecDiff {
  const a = operations(older);
  const b = operations(newer);
  const ref = (o: { method: string; path: string; op: any }): OperationRef => ({ method: o.method, path: o.path, summary: o.op.summary });

  const added = [...b.entries()].filter(([k]) => !a.has(k)).map(([, o]) => ref(o));
  const removed = [...a.entries()].filter(([k]) => !b.has(k)).map(([, o]) => ref(o));
  const changed: OperationChange[] = [];

  for (const [key, nb] of b) {
    const na = a.get(key);
    if (!na) continue;
    const changes: string[] = [];
    let breaking = false;

    const pa = params(older, na);
    const pb = params(newer, nb);
    for (const [k, v] of pb) {
      const [where, name] = k.split(':');
      if (!pa.has(k)) {
        changes.push(`New ${v.required ? 'required' : 'optional'} ${where} parameter "${name}"`);
        if (v.required) breaking = true;
      } else if (v.required && !pa.get(k)!.required) {
        changes.push(`${where} parameter "${name}" is now required`);
        breaking = true;
      }
    }
    for (const k of pa.keys()) if (!pb.has(k)) changes.push(`Removed ${k.split(':')[0]} parameter "${k.split(':')[1]}"`);

    const ra = requestBodyRequired(older, na.op);
    const rb = requestBodyRequired(newer, nb.op);
    if (ra === null && rb !== null) {
      changes.push(`New ${rb ? 'required' : 'optional'} request body`);
      if (rb) breaking = true;
    } else if (ra !== null && rb === null) changes.push('Request body removed');
    else if (ra === false && rb === true) {
      changes.push('Request body is now required');
      breaking = true;
    }

    const codesA = Object.keys(na.op.responses ?? {});
    const codesB = Object.keys(nb.op.responses ?? {});
    for (const c of codesB) if (!codesA.includes(c)) changes.push(`New response ${c}`);
    for (const c of codesA) {
      if (codesB.includes(c)) continue;
      changes.push(`Response ${c} removed`);
      if (c.startsWith('2')) breaking = true;
    }

    if (!na.op.deprecated && nb.op.deprecated) changes.push('Operation deprecated');
    if ((na.op.summary ?? '') !== (nb.op.summary ?? '')) changes.push('Summary changed');

    if (changes.length) changed.push({ method: nb.method, path: nb.path, summary: nb.op.summary, changes, breaking });
  }

  return { added, removed, changed, breaking: removed.length > 0 || changed.some((c) => c.breaking) };
}

/** Semantic-version order (newest first); non-semver strings fall back to string order. */
export function compareVersionsDesc(x: string, y: string): number {
  const px = x.split(/[.-]/).map((n) => Number(n));
  const py = y.split(/[.-]/).map((n) => Number(n));
  for (let i = 0; i < Math.max(px.length, py.length); i++) {
    const a = px[i] ?? 0;
    const b = py[i] ?? 0;
    if (Number.isNaN(a) || Number.isNaN(b)) return y.localeCompare(x);
    if (a !== b) return b - a;
  }
  return 0;
}
