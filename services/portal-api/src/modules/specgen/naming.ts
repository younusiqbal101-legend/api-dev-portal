/** Naming helpers that enforce the design guideline conventions (docs/04 §3, §6). */

/** Splits any identifier/phrase into lowercase words: "Customer Order_ID" -> [customer, order, id]. */
export function words(input: string): string[] {
  return String(input ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

export const kebab = (s: string) => words(s).join('-') || 'resource';
export const camel = (s: string) => {
  const w = words(s);
  if (!w.length) return 'value';
  const out = w[0] + w.slice(1).map((x) => x[0].toUpperCase() + x.slice(1)).join('');
  return /^[a-z]/.test(out) ? out : `v${out}`;
};
export const pascal = (s: string) => {
  const c = camel(s);
  return c[0].toUpperCase() + c.slice(1);
};
export const upperSnake = (s: string) => words(s).join('_').toUpperCase() || 'VALUE';

const IRREGULAR: Record<string, string> = { person: 'people', child: 'children', status: 'statuses', address: 'addresses' };

export function pluralize(word: string): string {
  const w = word.toLowerCase();
  if (Object.values(IRREGULAR).includes(w)) return w;
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (/(ss|x|z|ch|sh)$/.test(w)) return `${w}es`;
  if (/[^aeiou]y$/.test(w)) return `${w.slice(0, -1)}ies`;
  if (/s$/.test(w)) return w; // already plural
  return `${w}s`;
}

export function singularize(word: string): string {
  const w = word.toLowerCase();
  const irr = Object.entries(IRREGULAR).find(([, p]) => p === w);
  if (irr) return irr[0];
  if (/ies$/.test(w)) return `${w.slice(0, -3)}y`;
  if (/(ss|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (/ss$/.test(w)) return w;
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Plural kebab-case resource segment, e.g. "Purchase Order" -> "purchase-orders". */
export function resourceSegment(name: string): string {
  const w = words(name);
  if (!w.length) return 'resources';
  w[w.length - 1] = pluralize(w[w.length - 1]);
  return stripVerbs(w.join('-'));
}

/** Singular PascalCase entity name, e.g. "orders" -> "Order". */
export function entityName(name: string): string {
  const w = words(name);
  if (!w.length) return 'Resource';
  w[w.length - 1] = singularize(w[w.length - 1]);
  return pascal(w.join(' '));
}

/** Verbs that must never appear as path segments (rule PATH-003). */
export const FORBIDDEN_VERBS = ['get', 'create', 'update', 'delete', 'remove', 'list', 'fetch', 'add', 'set', 'retrieve', 'save', 'modify'];

function stripVerbs(segment: string): string {
  const parts = segment.split('-');
  while (parts.length > 1 && FORBIDDEN_VERBS.includes(parts[0])) parts.shift();
  const s = parts.join('-');
  return FORBIDDEN_VERBS.includes(s) ? `${s}-items` : s;
}

const ACTION_NOUNS: Record<string, string> = {
  cancel: 'cancellation', approve: 'approval', reject: 'rejection', submit: 'submission', confirm: 'confirmation',
  activate: 'activation', deactivate: 'deactivation', close: 'closure', reopen: 'reopening', assign: 'assignment',
  refund: 'refund', dispatch: 'dispatch', ship: 'shipment', track: 'tracking', verify: 'verification', validate: 'validation',
  suspend: 'suspension', resume: 'resumption', renew: 'renewal', publish: 'publication', archive: 'archival', return: 'return',
};

/** Turns an action name ("cancel", "Approve Request") into a noun sub-resource segment ("cancellation"). */
export function actionSegment(action: string): string {
  const w = words(action);
  if (!w.length) return 'actions';
  if (ACTION_NOUNS[w[0]]) w[0] = ACTION_NOUNS[w[0]];
  return stripVerbs(w.join('-'));
}

/** Makes names unique within a set by appending a counter. */
export function uniqueName(base: string, used: Set<string>): string {
  let n = base;
  let i = 2;
  while (used.has(n)) n = `${base}${i++}`;
  used.add(n);
  return n;
}

/** Vendor / technology words that must not appear in consumer-facing API names (guideline: no backend leakage). */
export const TECH_WORDS = new Set(['sap', 'oracle', 'salesforce', 'sfdc', 'system', 'systems', 'service', 'services', 'platform', 'backend', 'api', 'apis', 'db', 'database', 'erp', 'crm', 'legacy', 'mainframe', 'microservice', 'app', 'application', 'ecc', 's4', 's4hana', 'hana', 'the']);

/** Business-capability API name in kebab-case, e.g. "SAP Purchase Order Service" -> "purchase-order". */
export function capabilityName(label: string, fallback = 'api'): string {
  const w = words(label).filter((x) => !TECH_WORDS.has(x));
  return w.length ? w.join('-') : kebab(fallback);
}
