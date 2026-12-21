/**
 * F1 API Design Governance: the review checklist, rule waivers (exceptions register), the naming registry's duplicate
 * check and who does what. The style guide itself is the rule engine (modules/governance/rules.ts); the shared schema
 * library is templates/api-standards (modules/governance/standards.ts).
 */
import type { Role } from '../../types/domain';
import { RULES } from '../governance/rules';
import { NOT_WAIVABLE } from '../governance/ruleEngine';

/** Who does what (F1 RACI): ARCH owns the style guide, the ruleset and the waivers of design rules; DES designs; the reviewer checks. */
export const DG_STAFF: Role[] = ['DESIGNER', 'APPROVER', 'ARCHITECT', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER', 'OPS'];
export const RULESET_OWNERS: Role[] = ['ARCHITECT', 'APPROVER', 'SECURITY'];
export const WAIVER_REQUESTERS: Role[] = ['DESIGNER', 'ARCHITECT', 'SECURITY', 'DATA'];
export const MAX_WAIVER_DAYS = 180;

// ---------------------------------------------------------------- review checklist
export interface ChecklistItem {
  id: string;
  label: string;
  hint: string;
}
export const CHECKLIST_VERSION = 1;
/** Every item must be confirmed to approve a design (request changes / reject need none). */
export const REVIEW_CHECKLIST: ChecklistItem[] = [
  { id: 'consumer-fit', label: 'Consumer need and product fit', hint: 'the product owner confirmed the consumers and the scope; no duplicate API in the naming registry' },
  { id: 'resource-model', label: 'Resource model', hint: 'consumer-centric nouns, sensible granularity, no backend or table names' },
  { id: 'naming-versioning', label: 'Naming and versioning', hint: 'kebab-case plural paths, camelCase fields, major version only in the server URL, no breaking change in a minor version' },
  { id: 'error-model', label: 'Error model', hint: 'standard error responses and the library Error schema on every operation' },
  { id: 'limits-pagination', label: 'Limits, pagination, idempotency', hint: 'maxLength / maxItems everywhere, pagination on collections, Idempotency-Key on create' },
  { id: 'security-scopes', label: 'Security scheme and scopes', hint: 'scheme fits the consumer type, least-privilege scopes per operation' },
  { id: 'data-classification', label: 'Data classification', hint: 'API class plausible, personal and sensitive fields marked (x-pii, x-data-term)' },
  { id: 'library-reuse', label: 'Library reuse', hint: 'Error, Money, Address, pagination and headers from api-standards, used unchanged' },
  { id: 'examples', label: 'Examples', hint: 'realistic examples on every response, no real personal data' },
];
export function checklistProblems(decision: string, checked: string[] | undefined): string[] {
  if (decision !== 'APPROVED') return [];
  const have = new Set(checked ?? []);
  const missing = REVIEW_CHECKLIST.filter((i) => !have.has(i.id)).map((i) => i.label);
  return missing.length ? [`Confirm every checklist item before approving (missing: ${missing.join(', ')})`] : [];
}

// ---------------------------------------------------------------- rule waivers
/** Rules that come from the naming registry (need the database, so they run next to the rule engine). */
export const REGISTRY_RULES = [
  { id: 'NAME-001', category: 'design' as const, description: 'No duplicate API: an API with a similar name or title already exists – reuse it or publish a new version of it', guideline: 'Design §12.3', defaultSeverity: 'warn' as const },
  { id: 'NAME-002', category: 'design' as const, description: 'The base path (server URL path) is not used by another API', guideline: 'Design §12.3', defaultSeverity: 'warn' as const },
];
export const waivableRules = () => [...RULES.map((r) => ({ id: r.id, category: r.category, description: r.description })), ...REGISTRY_RULES].filter((r) => !NOT_WAIVABLE.includes(r.id));

/** The role that decides waivers of a rule: DATA for DATA-*, SECURITY for the other security rules, ARCHITECT for the rest. */
export function waiverOwner(ruleId: string): 'ARCHITECT' | 'SECURITY' | 'DATA' {
  if (ruleId.startsWith('DATA-')) return 'DATA';
  return RULES.find((r) => r.id === ruleId)?.category === 'security' ? 'SECURITY' : 'ARCHITECT';
}

export const API_NAME_RE = /^[a-z][a-z0-9-]{1,62}$/;
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000));

export function waiverProblems(w: { apiName: string; ruleId: string; pathPrefix?: string | null; validTo: string }, today: string): string[] {
  const out: string[] = [];
  if (!API_NAME_RE.test(w.apiName)) out.push('apiName: the x-api-metadata.apiName of the API (kebab-case)');
  if (!waivableRules().some((r) => r.id === w.ruleId)) out.push(`${w.ruleId} cannot be waived`);
  if (w.pathPrefix && (w.pathPrefix.length > 300 || /[\n\r]/.test(w.pathPrefix))) out.push('pathPrefix: one location prefix, e.g. paths./orders.post');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(w.validTo) || w.validTo <= today) out.push('validTo: a date after today');
  else if (w.validTo > addDays(today, MAX_WAIVER_DAYS)) out.push(`validTo: at most ${MAX_WAIVER_DAYS} days from today`);
  return out;
}

// ---------------------------------------------------------------- naming registry
const STOP = new Set(['api', 'apis', 'service', 'services', 'svc', 'management', 'mgmt', 'the', 'and', 'of', 'for']);
export const nameTokens = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((t) => t.replace(/s$/, ''))
    .filter((t) => t && !STOP.has(t) && !/^v\d+$/.test(t));
export function similarity(a: string, b: string): number {
  const A = new Set(nameTokens(a));
  const B = new Set(nameTokens(b));
  if (!A.size || !B.size) return 0;
  const inter = [...A].filter((t) => B.has(t)).length;
  return inter / new Set([...A, ...B]).size;
}
export const SIMILARITY_THRESHOLD = 0.6;
/** Base path of a spec: path of the first server URL without the trailing slash. */
export function basePathOf(doc: any): string {
  try {
    return new URL(doc?.servers?.[0]?.url).pathname.replace(/\/$/, '');
  } catch {
    return '';
  }
}

export interface RegistryEntry {
  name: string;
  title: string;
  version: string;
  status: string;
  basePath: string;
}
/** NAME-001 / NAME-002 findings of a spec against the registry (other APIs only; versions of the same API are fine). */
export function registryFindings(doc: any, registry: RegistryEntry[]): { ruleId: string; severity: 'warn'; message: string; path: string }[] {
  const meta = doc?.info?.['x-api-metadata'] ?? {};
  const name = String(meta.apiName ?? '');
  const title = String(doc?.info?.title ?? '');
  const others = registry.filter((r) => r.name !== name);
  const out: { ruleId: string; severity: 'warn'; message: string; path: string }[] = [];
  const similar = others.filter((r) => similarity(r.name, name) >= SIMILARITY_THRESHOLD || (title && r.title.trim().toLowerCase() === title.trim().toLowerCase()));
  for (const r of similar.slice(0, 3))
    out.push({ ruleId: 'NAME-001', severity: 'warn', message: `Similar API already exists: ${r.name} ("${r.title}" v${r.version}, ${r.status}) – reuse it or create a new version of it`, path: 'info.x-api-metadata.apiName' });
  const bp = basePathOf(doc);
  const clash = bp ? others.find((r) => r.basePath && r.basePath === bp) : undefined;
  if (clash) out.push({ ruleId: 'NAME-002', severity: 'warn', message: `Base path ${bp} is already used by ${clash.name} v${clash.version}`, path: 'servers[0].url' });
  return out;
}
