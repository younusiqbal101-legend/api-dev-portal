/**
 * F3 data governance for generated specifications, whoever proposed the fields (documents, AI or a target specification):
 *   - personal and sensitive fields get x-pii and the catalogue term (x-data-term), so masks, logs and the DATA review see them
 *   - the API is classified as high as the most sensitive data it exposes
 *   - partner and public consumers: the designer is asked to confirm every personal field that leaves the company
 * Markers are annotations only – they never change a payload (pass-through APIs keep the target's structure).
 */
import type { ConsumerType } from '../../types/domain';
import {
  CLASS_MARKER, DEFAULT_TERMS, isSensitive, looksPersonal, maxClass, normClass, operationFields, PII_MARKER, raiseForPersonalData, rank, TERM_MARKER,
  type DataClass, type DataTerm,
} from '../data/data.standard';
import { STANDARD_MARKER } from '../governance/standards';
import { words } from './naming';

export interface TermMatch {
  term: string;
  class: DataClass;
  pii: boolean;
}
/** property name (lower case, without separators) -> catalogue term */
export type TermAliases = Map<string, TermMatch>;

export function termAliases(terms: Pick<DataTerm, 'name' | 'class' | 'pii' | 'aliases'>[]): TermAliases {
  const m: TermAliases = new Map();
  for (const t of terms) for (const a of t.aliases) if (!m.has(a.toLowerCase())) m.set(a.toLowerCase(), { term: t.name, class: t.class, pii: t.pii });
  return m;
}
export const DEFAULT_ALIASES = termAliases(DEFAULT_TERMS);

/** Matches the whole name first, then its last words: contact_email -> email, custMobileNumber -> mobileNumber. */
export function matchField(name: string, aliases: TermAliases): { term?: TermMatch; personal: boolean } {
  const w = words(name);
  const whole = w.join('');
  const exact = aliases.get(whole);
  if (exact || looksPersonal(whole)) return { term: exact, personal: !!exact?.pii || looksPersonal(whole) };
  for (const n of [3, 2, 1]) {
    if (w.length <= n) continue;
    const tail = w.slice(-n).join('');
    const t = aliases.get(tail);
    if (t && (t.pii || isSensitive(t.class))) return { term: t, personal: t.pii || looksPersonal(tail) };
    if (looksPersonal(tail)) return { personal: true };
  }
  return { personal: false };
}

const MARKABLE = new Set([undefined, 'string', 'integer', 'number', 'object', 'array']);

function mark(node: any, name: string, aliases: TermAliases): DataClass | null {
  if (!node || typeof node !== 'object' || typeof node.$ref === 'string' || !MARKABLE.has(node.type)) return null;
  if (node[CLASS_MARKER] === undefined && node[TERM_MARKER] === undefined) {
    const { term, personal } = matchField(name, aliases);
    if (term && (term.pii || isSensitive(term.class))) node[TERM_MARKER] = term.term;
    if (personal) node[PII_MARKER] = true;
  }
  const t = typeof node[TERM_MARKER] === 'string' ? [...aliases.values()].find((x) => x.term === node[TERM_MARKER]) : undefined;
  return t?.class ?? normClass(node[CLASS_MARKER]);
}

export interface GovernanceResult {
  raisedFrom?: DataClass;
  reason?: string;
  openQuestions: string[];
}

export function applyDataGovernance(doc: Record<string, any>, consumerType: ConsumerType, aliases: TermAliases = DEFAULT_ALIASES): GovernanceResult {
  let highest: DataClass = 'PUBLIC';
  let highestField = '';
  const seen = new Set<any>();
  const visit = (node: any) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) return node.forEach(visit);
    if (node[STANDARD_MARKER]) return; // library components are used unchanged (LIB-002)
    const props = node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties) ? node.properties : {};
    for (const [name, child] of Object.entries<any>(props)) {
      const c = mark(child, name, aliases);
      if (c && rank(c) > rank(highest)) [highest, highestField] = [c, name];
      visit(child);
    }
    for (const k of ['items', 'additionalProperties', 'not']) visit(node[k]);
    for (const k of ['allOf', 'oneOf', 'anyOf']) visit(node[k]);
  };
  for (const s of Object.values(doc.components?.schemas ?? {})) visit(s);
  for (const item of Object.values<any>(doc.paths ?? {}))
    for (const p of [...(item.parameters ?? []), ...Object.values<any>(item).flatMap((op) => (Array.isArray(op?.parameters) ? op.parameters : []))])
      if (typeof p?.name === 'string') {
        const c = mark(p, p.name, aliases);
        if (c && rank(c) > rank(highest)) [highest, highestField] = [c, p.name];
      }

  const meta = doc.info['x-api-metadata'];
  const before = normClass(meta.dataClassification) ?? 'INTERNAL';
  let reason = raiseForPersonalData(doc) ? 'personal data' : undefined;
  const after = maxClass(normClass(meta.dataClassification), highest);
  if (after !== normClass(meta.dataClassification)) {
    meta.dataClassification = after;
    reason = `${after} data ("${highestField}")`;
  }

  const openQuestions: string[] = [];
  const outside = { PARTNER: 'Partners', EXTERNAL: 'Public third parties', BROWSER_APP: 'Public web / mobile apps', INTERNAL: '' }[consumerType];
  if (outside) {
    const sent = [...new Set(operationFields(doc).filter((f) => f.direction === 'response' && /^2/.test(f.status ?? '') && f.pii).map((f) => f.name))];
    if (sent.length) openQuestions.push(`${outside} will receive personal data: ${sent.slice(0, 15).join(', ')}${sent.length > 15 ? ` and ${sent.length - 15} more` : ''}. Confirm that each field is needed (data minimisation), or remove it.`);
  }
  return { ...(reason ? { raisedFrom: before, reason } : {}), openQuestions };
}
