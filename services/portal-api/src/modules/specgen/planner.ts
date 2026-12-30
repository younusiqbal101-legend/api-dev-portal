/**
 * Decides what is built from what:
 *   - target specifications decide the resources of their API; the requirement documents add traceability and descriptions
 *   - integration points without a target specification are built from the documents AFTER the designer confirmed the resources
 */
import { BadRequest } from '../../common/errors';
import { actionSegment, camel, capabilityName, entityName, resourceSegment, singularize, TECH_WORDS, words } from './naming';
import { buildOpenApi, type BuiltOperation } from './specBuilder';
import type { Blueprint, BlueprintApi, BlueprintOperation, GenerationInput, ResourcePlan, StoredAnalysis } from './specgen.schema';
import { EMPTY_CONTEXT, opKey, type TargetContext } from './targetBuilder';
import type { TargetApi, TargetOperation } from './targetSpec';

const singularWords = (s: string) => words(s).map(singularize);
const describeOp = (o: BlueprintOperation, resource: string) => `${o.kind === 'ACTION' ? o.actionName : o.kind.toLowerCase()} ${singularWords(resource).join(' ')}`;

/** How well a target operation fits an operation of the requirement documents (0 = not at all). */
function fit(o: BlueprintOperation, resource: string, t: TargetOperation): number {
  const segs = t.path.split('/').filter(Boolean);
  const all = new Set([...segs.filter((s) => !s.startsWith('{')).flatMap(singularWords), ...singularWords(t.operationId ?? '')]);
  const wanted = singularWords(resource);
  if (!wanted.every((w) => all.has(w))) return 0;
  // "/getOrderMilestones/{order_id}" is the milestone list of one order, "/orders/{order_id}" is one order
  const id = /\{([^}]+)\}[^{]*$/.exec(segs[segs.length - 1] ?? '')?.[1];
  const idOf = singularWords(id ?? '').filter((w) => !['id', 'key', 'number', 'no', 'code'].includes(w));
  const byParent = !!id && idOf.length > 0 && idOf.every((w) => wanted.includes(w)) && !wanted.every((w) => idOf.includes(w));
  const byId = !!id && !byParent;
  const has = (...v: string[]) => v.some((x) => all.has(singularize(x)));
  const kind = (() => {
    switch (o.kind) {
      case 'LIST': return t.method === 'GET' ? (byId ? 0 : 3) : t.method === 'POST' && has('search', 'list', 'query', 'find') ? 2 : 0;
      case 'GET': return t.method === 'GET' ? (byId ? 3 : 1) : t.method === 'POST' && has('get', 'fetch', 'retrieve') ? 2 : 0;
      case 'CREATE': return t.method === 'POST' && !has('update', 'delete', 'get', 'search', 'cancel', 'remove') ? (byId ? 1 : 3) : 0;
      case 'UPDATE': return ['PATCH', 'PUT'].includes(t.method) ? 3 : t.method === 'POST' && has('update', 'modify', 'change') ? 2 : 0;
      case 'REPLACE': return t.method === 'PUT' ? 3 : 0;
      case 'DELETE': return t.method === 'DELETE' ? 3 : t.method === 'POST' && has('delete', 'remove') ? 2 : 0;
      case 'ACTION': {
        const names = [...words(o.actionName ?? ''), ...words(actionSegment(o.actionName ?? ''))];
        return t.method !== 'GET' && names.some((n) => all.has(singularize(n))) ? 4 : 0;
      }
    }
  })();
  if (!kind) return 0;
  // the last noun of the path is the resource itself; anywhere else it is only a parent
  const last = [...segs].reverse().find((s) => !s.startsWith('{')) ?? '';
  return kind + (wanted.every((w) => singularWords(last).includes(w)) || o.kind === 'ACTION' ? 4 : 0);
}

const nameWords = (s: string) => words(capabilityName(s, s)).map(singularize).filter((w) => !TECH_WORDS.has(w) && !['management', 'target', 'swagger', 'openapi'].includes(w));

/** The document API that describes the same system: same host, or a common word in the name. */
function sameSystem(api: BlueprintApi, t: TargetApi): number {
  const host = (h?: string) => h?.replace(/^https?:\/\//, '').split(/[/:]/)[0].toLowerCase();
  if (host(api.backend.host) && host(api.backend.host) === host(t.host)) return 10;
  const a = new Set([...nameWords(api.integrationPoint ?? ''), ...nameWords(api.title)]);
  return [...nameWords(t.title), ...nameWords(t.fileName.replace(/\.[^.]+$/, ''))].filter((w) => a.has(w)).length ? 5 : 0;
}

export interface MatchResult {
  /** context per target, same order */
  contexts: TargetContext[];
  /** document APIs without a target specification */
  uncovered: BlueprintApi[];
  openQuestions: string[];
}

export function matchDocuments(blueprint: Pick<Blueprint, 'apis'> | null, targets: TargetApi[]): MatchResult {
  const contexts: TargetContext[] = targets.map(() => structuredClone(EMPTY_CONTEXT));
  const uncovered: BlueprintApi[] = [];
  const openQuestions: string[] = [];
  const labels = new Map<number, number>(); // target -> strength of its integration point name
  for (const api of blueprint?.apis ?? []) {
    const systems = targets.map((t) => sameSystem(api, t));
    const best = Math.max(0, ...systems);
    // a named integration point only maps to its own system; without one (single API from the title) every target is a candidate
    const candidates = targets.map((_, i) => i).filter((i) => (best ? systems[i] === best : true));
    const unmatched: string[] = [];
    let hits = 0;
    let total = 0;
    for (const r of api.resources)
      for (const o of r.operations) {
        total++;
        let top = { score: 0, i: -1, op: undefined as TargetOperation | undefined };
        for (const i of candidates) for (const op of targets[i].operations) {
          const score = fit(o, r.name, op);
          if (score > top.score) top = { score, i, op };
        }
        if (!top.op) {
          if (o.sourceRefs.length) unmatched.push(`${o.sourceRefs.join(', ')} (${describeOp(o, r.name)})`);
          continue;
        }
        hits++;
        const ctx = contexts[top.i];
        const d = (ctx.operations[opKey(top.op.method, top.op.sourcePath)] ??= { refs: [] });
        d.refs.push(...o.sourceRefs);
        d.description ??= o.description;
        for (const f of r.entity.fields) if (f.description) ctx.fields[camel(f.name)] ??= f.description;
      }
    if (!best && hits * 2 < total) {
      uncovered.push(api);
      // its hits were coincidences of single words
      continue;
    }
    if (best) {
      const i = systems.indexOf(best);
      if ((labels.get(i) ?? 0) < best) {
        labels.set(i, best);
        if (api.integrationPoint) contexts[i].integrationPoint = api.integrationPoint;
        contexts[i].host ??= api.backend.host;
        contexts[i].basePath ??= api.backend.basePath;
      }
    }
    if (unmatched.length)
      openQuestions.push(`Required in the documents but not offered by the target (${candidates.map((i) => targets[i].fileName).join(', ')}), so not generated: ${unmatched.slice(0, 10).join('; ')}${unmatched.length > 10 ? ` and ${unmatched.length - 10} more` : ''}. Agree with the target team or adapt the requirement.`);
  }
  return { contexts, uncovered, openQuestions };
}

// ---------------------------------------------------------------- confirmation by the designer
export interface PlannedApi {
  index: number;
  title: string;
  integrationPoint?: string;
  apiName: string;
  operations: BuiltOperation[];
}
const PLAN_META = { jobId: 'plan', analyzer: 'plan', sources: [] };

/** The resources the documents ask for, with the addresses they will get. */
export const planOf = (analysis: Pick<StoredAnalysis, 'apis'>, input: GenerationInput): PlannedApi[] =>
  analysis.apis.map((api, index) => {
    const b = buildOpenApi(api, input, PLAN_META);
    return { index, title: api.title, integrationPoint: api.integrationPoint, apiName: b.apiName, operations: b.operations };
  });

/** The analysis reduced / extended to what the designer confirmed. New resources get a minimal entity to complete in the YAML. */
export function applyPlan(analysis: StoredAnalysis, plan: ResourcePlan): StoredAnalysis {
  const openQuestions = [...analysis.openQuestions];
  const assumptions = [...analysis.assumptions];
  const seenApis = new Set<number>();
  const apis: BlueprintApi[] = [];
  for (const p of plan.apis) {
    const base = analysis.apis[p.index];
    if (!base || seenApis.has(p.index)) throw BadRequest('Unknown API in the resource list – reload the page');
    seenApis.add(p.index);
    if (!p.operations.length) continue;
    const seg = (n: string) => resourceSegment(n);
    const seen = new Set<string>();
    const resources = new Map<string, BlueprintApi['resources'][number]>();
    for (const o of p.operations) {
      const key = `${seg(o.resource)} ${o.kind} ${o.kind === 'ACTION' ? actionSegment(o.actionName!) : ''}`;
      if (seen.has(key)) throw BadRequest(`${base.title}: "${o.resource}" has the operation ${o.kind === 'ACTION' ? o.actionName : o.kind} twice`);
      seen.add(key);
      const known = base.resources.find((r) => seg(r.name) === seg(o.resource));
      let r = resources.get(seg(o.resource));
      if (!r) {
        r = known
          ? { ...known, operations: [] }
          : { name: o.resource, ...(o.parent ? { parent: o.parent } : {}), entity: { name: entityName(o.resource), fields: [] }, operations: [] };
        resources.set(seg(o.resource), r);
        if (!known) openQuestions.push(`"${o.resource}" was added by the designer: enter the fields of ${entityName(o.resource)} under "Standard payloads".`);
      }
      const existing = known?.operations.find((x) => x.kind === o.kind && (o.kind !== 'ACTION' || actionSegment(x.actionName ?? '') === actionSegment(o.actionName!)));
      r.operations.push(existing ?? { kind: o.kind, ...(o.kind === 'ACTION' ? { actionName: o.actionName } : {}), filters: [], sourceRefs: [] });
    }
    const dropped = base.resources.flatMap((r) => r.operations.filter((o) => o.sourceRefs.length && !resources.get(seg(r.name))?.operations.includes(o)).map((o) => `${o.sourceRefs.join(', ')} (${describeOp(o, r.name)})`));
    if (dropped.length) assumptions.push(`${base.title}: left out by the designer – ${dropped.join('; ')}.`);
    apis.push({ ...base, resources: [...resources.values()], sourceRefs: [...new Set([...resources.values()].flatMap((r) => r.operations.flatMap((o) => o.sourceRefs)))] });
  }
  return { ...analysis, assumptions, openQuestions, apis };
}
