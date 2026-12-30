/**
 * Rule-based analyzer used when no AI provider is configured (or as an explicit choice).
 * It recognises the structures described in the "Preparing documents" section of the
 * Designer YAML Generation guide:
 *   - integration points   "Integration point: Order Management (host: orders.internal.company.com)"
 *   - entities with fields "Entity: Order"  followed by bullets "- orderDate (date, required): …"
 *   - user stories         "US-101: As a customer, I want to cancel an order so that …"
 * Results are a draft: the designer reviews and edits the generated YAML.
 */
import type { Blueprint, BlueprintField, BlueprintOperation, GenerationInput, SourceDocument } from '../specgen.schema';
import { FIELD_TYPES } from '../specgen.schema';
import { capabilityName, pluralize, singularize, words } from '../naming';

interface IntegrationPoint {
  label: string;
  section: string;
  host?: string;
  basePath?: string;
}
interface EntityDraft {
  key: string; // singular lowercase words joined by space
  display: string;
  description?: string;
  parent?: string;
  fields: BlueprintField[];
  explicitFields: boolean;
  operations: BlueprintOperation[];
  mentions: string; // text where the entity was found, used for allocation
}

const INTEGRATION_RE =
  /^\s*(?:#+\s*)?(?:\d+[.)]\s*)?(?:integration\s*point|integration|interface|system\s+of\s+record|backend\s+system|source\s+system|target\s+system|downstream\s+system|provider\s+system)\s*(?:\d+|[A-Z])?\s*[:\-–]\s*(.+)$/i;
const ENTITY_RE = /^\s*(?:#+\s*)?(?:data\s+)?(?:entity|resource|business\s+object|data\s+object)\s*[:\-–]\s*([A-Za-z][A-Za-z0-9 _-]{1,50})\s*$/i;
const BULLET_RE = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;
const STORY_RE =
  /(?:\b((?:US|STORY|REQ|FR|[A-Z]{2,10})[-_ ]?\d+)\b\s*[:.)\-–]?\s*)?\bAs\s+an?\s+([^,]{2,60}),\s*I\s+(?:want|need|would\s+like|should\s+be\s+able)\s+to\s+(?:be\s+able\s+to\s+)?([a-z]+)\s+(.{2,120}?)(?:\s+so\s+that\b|[.;]|$)/gi;

const VERB_KIND: Record<string, BlueprintOperation['kind'] | 'READ'> = {};
for (const v of ['list', 'search', 'browse', 'find', 'filter', 'query']) VERB_KIND[v] = 'LIST';
for (const v of ['view', 'see', 'get', 'check', 'track', 'retrieve', 'display', 'read', 'fetch', 'look', 'download', 'review'])
  VERB_KIND[v] = 'READ';
for (const v of ['create', 'add', 'register', 'submit', 'place', 'book', 'raise', 'open', 'record', 'capture', 'initiate', 'request', 'upload', 'schedule', 'generate', 'enter', 'log', 'onboard'])
  VERB_KIND[v] = 'CREATE';
for (const v of ['update', 'edit', 'change', 'modify', 'amend', 'correct']) VERB_KIND[v] = 'UPDATE';
VERB_KIND.replace = 'REPLACE';
for (const v of ['delete', 'remove', 'purge']) VERB_KIND[v] = 'DELETE';
for (const v of ['cancel', 'approve', 'reject', 'confirm', 'close', 'assign', 'dispatch', 'ship', 'refund', 'suspend', 'activate', 'deactivate', 'reopen', 'renew', 'publish', 'archive', 'return', 'verify', 'release', 'block', 'unblock'])
  VERB_KIND[v] = 'ACTION';

const NOISE_START = new Set(['a', 'an', 'the', 'all', 'my', 'our', 'their', 'new', 'existing', 'list', 'of', 'details', 'detail', 'status', 'current', 'latest', 'any', 'each', 'single', 'specific', 'pending', 'open', 'active']);
const NOISE_END = new Set(['details', 'detail', 'status', 'information', 'info', 'history', 'list', 'record', 'records', 'data']);
const PII_RE = /(^|[a-z])(name|email|phone|mobile|address|dob|birth|ssn|pan|aadhaar|passport|gender)/i;

const TYPE_MAP: [RegExp, BlueprintField['type']][] = [
  [/date[\s-]?time|timestamp|datetime/i, 'date-time'],
  [/\bdate\b/i, 'date'],
  [/e-?mail/i, 'email'],
  [/uuid|guid/i, 'uuid'],
  [/bool|flag|yes\/no/i, 'boolean'],
  [/\b(int|integer|long|count|qty|quantity)\b/i, 'integer'],
  [/decimal|float|double|amount|money|number|numeric|price/i, 'number'],
  [/list|array|collection/i, 'array'],
  [/object|json|map|struct/i, 'object'],
  [/string|text|varchar|char|code|enum/i, 'string'],
];

const STOP_RE = /\b(?:by|with|for|from|to|in|on|at|of|using|into|via|within|before|after|when|while|that|which|if|so|because|once|until|as|including)\b/i;

/** Extracts the business object from a story phrase: "all order lines of an order" -> "order line". */
function entityKey(phrase: string): { key: string; filters: string[] } {
  const filters: string[] = [];
  const byMatch = phrase.match(/\b(?:by|using)\s+([a-z][a-z ]{1,30}?)(?:\s+(?:so|to|in|for|and\s+then)\b|$)/i);
  if (byMatch) filters.push(...byMatch[1].split(/\s+(?:and|or)\s+|,\s*/).map((f) => f.trim()).filter(Boolean));
  for (const segment of phrase.split(STOP_RE)) {
    let w = words(segment);
    while (w.length && NOISE_START.has(w[0])) w.shift();
    while (w.length > 1 && NOISE_END.has(w[w.length - 1])) w.pop();
    if (!w.length) continue;
    w = w.slice(-2);
    w[w.length - 1] = singularize(w[w.length - 1]);
    return { key: w.join(' '), filters };
  }
  return { key: '', filters };
}

function parseField(line: string): BlueprintField | null {
  const m = line.match(/^([A-Za-z][A-Za-z0-9 _]{0,40}?)\s*(?:\(([^)]*)\))?\s*(?:[:\-–]\s*(.*))?$/);
  if (!m) return null;
  const [, rawName, paren = '', rest = ''] = m;
  if (words(rawName).length > 4) return null;
  const meta = `${paren} ${rest.split(/[.;]/)[0]}`;
  // the type in parentheses wins; otherwise look at the first words of the description
  const type = (TYPE_MAP.find(([re]) => re.test(paren))?.[1] ??
    TYPE_MAP.find(([re]) => re.test(rest.split(/\s+/).slice(0, 2).join(' ')))?.[1] ??
    'string') as BlueprintField['type'];
  const enumMatch = rest.match(/(?:one of|values?|allowed)\s*[:\-]?\s*([A-Z0-9_]+(?:\s*(?:,|\||\/|or)\s*[A-Z0-9_]+)+)/i);
  return {
    name: rawName.trim(),
    type: FIELD_TYPES.includes(type) ? type : 'string',
    description: rest.trim() || undefined,
    required: /required|mandatory/i.test(meta),
    readOnly: /read[- ]?only|system[- ]generated|generated/i.test(meta),
    pii: PII_RE.test(rawName.replace(/\s/g, '')),
    enum: enumMatch ? enumMatch[1].split(/\s*(?:,|\||\/|\bor\b)\s*/).filter(Boolean) : undefined,
  };
}

const apiNameFrom = (label: string, fallback: string) => capabilityName(label, fallback);

export function analyzeHeuristically(docs: SourceDocument[], input: GenerationInput): Blueprint {
  const assumptions: string[] = ['Draft produced by the rule-based analyzer – review resource names, fields and operations.'];
  const openQuestions: string[] = [];

  // ---------- 1. integration points (with the text that belongs to each) ----------
  const integrations: IntegrationPoint[] = [];
  for (const d of docs) {
    let current: IntegrationPoint | null = null;
    for (const line of d.text.split(/\r?\n/)) {
      const m = line.match(INTEGRATION_RE);
      if (m) {
        const label = m[1].replace(/\(.*?\)/g, '').split(/\s[-–]\s|:/)[0].trim();
        current = integrations.find((i) => i.label.toLowerCase() === label.toLowerCase()) ?? null;
        if (!current) integrations.push((current = { label, section: '' }));
      } else if (current && /^\s*#{1,3}\s/.test(line) && !ENTITY_RE.test(line)) current = null;
      if (current) {
        current.section += `${line}\n`;
        const host = line.match(/\bhost\s*[:=]\s*([a-z0-9.-]+\.[a-z]{2,})/i) ?? line.match(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(\/[^\s)]*)?/i);
        if (host && !current.host) {
          current.host = host[1];
          if (host[2]) current.basePath = host[2];
        }
        const bp = line.match(/base\s*path\s*[:=]\s*(\/[^\s,)]*)/i);
        if (bp) current.basePath = bp[1];
      }
    }
  }
  if (!integrations.length) {
    integrations.push({ label: input.title, section: docs.map((d) => d.text).join('\n') });
    assumptions.push('No integration point section found – all resources were placed in a single API.');
  }

  // ---------- 2. explicit entities with fields ----------
  const entities = new Map<string, EntityDraft>();
  const getEntity = (key: string, context: string) => {
    let e = entities.get(key);
    if (!e) entities.set(key, (e = { key, display: key, fields: [], explicitFields: false, operations: [], mentions: '' }));
    e.mentions += `\n${context}`;
    return e;
  };
  for (const d of docs) {
    const lines = d.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(ENTITY_RE);
      if (!m) continue;
      const { key } = entityKey(m[1]);
      if (!key) continue;
      const e = getEntity(key, lines.slice(Math.max(0, i - 3), i + 1).join('\n'));
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        if (!l.trim()) {
          if (e.fields.length) break;
          continue;
        }
        if (ENTITY_RE.test(l) || INTEGRATION_RE.test(l) || /^\s*#/.test(l)) break;
        const parent = l.match(/^\s*(?:[-*•]\s*)?(?:parent|belongs\s+to|child\s+of)\s*[:\-]\s*([A-Za-z][\w ]+)/i);
        if (parent) {
          e.parent = entityKey(parent[1]).key;
          continue;
        }
        const desc = l.match(/^\s*(?:description)\s*[:\-]\s*(.+)/i);
        if (desc) {
          e.description = desc[1].trim();
          continue;
        }
        const b = l.match(BULLET_RE);
        if (!b) {
          if (!e.description && !e.fields.length) e.description = l.trim();
          continue;
        }
        const f = parseField(b[1].trim());
        if (f) {
          e.fields.push(f);
          e.explicitFields = true;
        }
      }
    }
  }

  // ---------- 3. user stories -> operations ----------
  let storyCounter = 0;
  for (const d of docs) {
    for (const m of d.text.matchAll(STORY_RE)) {
      storyCounter++;
      const ref = (m[1] ?? `US-${String(storyCounter).padStart(3, '0')}`).replace(/[_ ]/, '-').toUpperCase();
      const verb = m[3].toLowerCase();
      const kindRaw = VERB_KIND[verb];
      if (!kindRaw) continue;
      const { key, filters } = entityKey(m[4]);
      if (!key) continue;
      const firstSegment = m[4].split(STOP_RE).find((seg) => words(seg).some((x) => !NOISE_START.has(x) && !NOISE_END.has(x))) ?? m[4];
      const lastWord = words(firstSegment).filter((x) => !NOISE_END.has(x)).pop() ?? '';
      const plural = lastWord !== singularize(lastWord) || /\b(all|list|search)\b/i.test(m[0]);
      const kind: BlueprintOperation['kind'] = kindRaw === 'READ' ? (plural ? 'LIST' : 'GET') : kindRaw;
      const e = getEntity(key, m[0]);
      const existing = e.operations.find((o) => o.kind === kind && (kind !== 'ACTION' || o.actionName === verb));
      const lineEnd = d.text.indexOf('\n', m.index ?? 0);
      const sentence = d.text.slice(m.index ?? 0, lineEnd === -1 ? undefined : lineEnd).trim().replace(/\s+/g, ' ');
      if (existing) {
        existing.sourceRefs.push(ref);
        if (kind === 'LIST') existing.filters.push(...filters);
      } else
        e.operations.push({
          kind,
          actionName: kind === 'ACTION' ? verb : undefined,
          description: `Supports: "${sentence.replace(/^(?:[A-Z]+[-_ ]?\d+\s*[:.)\-–]?\s*)/, '')}"`,
          filters: kind === 'LIST' ? filters : [],
          sourceRefs: [ref],
        });
    }
  }
  if (!storyCounter) openQuestions.push('No user stories in the format "As a <role>, I want to <action> <object>" were found – operations were assumed (list, create, get, update).');

  // ---------- 4. defaults & completeness ----------
  for (const e of entities.values()) {
    if (!e.operations.length) {
      e.operations.push(
        { kind: 'LIST', filters: [], sourceRefs: [] },
        { kind: 'CREATE', filters: [], sourceRefs: [] },
        { kind: 'GET', filters: [], sourceRefs: [] },
        { kind: 'UPDATE', filters: [], sourceRefs: [] },
      );
      assumptions.push(`"${e.key}": no user story referenced it – standard list / create / get / update operations assumed.`);
    }
    const kinds = new Set(e.operations.map((o) => o.kind));
    if ((kinds.has('CREATE') || kinds.has('UPDATE') || kinds.has('ACTION') || kinds.has('DELETE')) && !kinds.has('GET')) {
      e.operations.push({ kind: 'GET', filters: [], sourceRefs: [] });
      assumptions.push(`"${e.key}": a GET by id was added so created/changed resources can be retrieved (Location header).`);
    }
    if (!e.explicitFields) {
      e.fields = [
        { name: 'name', type: 'string', required: true, readOnly: false, pii: false, description: `Name of the ${e.key}` },
        { name: 'description', type: 'string', required: false, readOnly: false, pii: false, maxLength: 1000 },
        { name: 'status', type: 'string', required: false, readOnly: true, pii: false },
      ];
      openQuestions.push(`"${e.key}": no field list found – placeholder fields (name, description, status) were used. Enter the real fields under "Standard payloads", or add an "Entity: ${e.key}" section with fields to the document.`);
    }
  }
  if (!entities.size) throw new Error('No entities or user stories could be recognised. Use the document structure described in the Designer YAML Generation guide, or enable the AI analyzer.');

  // ---------- 5. allocate entities to integration points ----------
  const byApi = new Map<IntegrationPoint, EntityDraft[]>(integrations.map((i) => [i, []]));
  for (const e of entities.values()) {
    const forms = [e.key, pluralize(e.key)].map((f) => f.toLowerCase());
    let best = integrations[0];
    let bestScore = -1;
    for (const ip of integrations) {
      const text = `${ip.section}`.toLowerCase();
      let score = forms.reduce((s, f) => s + (text.split(f).length - 1), 0);
      if (e.mentions.toLowerCase().includes(ip.label.toLowerCase())) score += 5;
      if (score > bestScore) [best, bestScore] = [ip, score];
    }
    byApi.get(best)!.push(e);
    if (bestScore <= 0 && integrations.length > 1) openQuestions.push(`"${e.key}" could not be linked to an integration point – placed in "${best.label}".`);
  }
  // children follow their parent's API
  for (const [ip, list] of byApi)
    for (const e of [...list])
      if (e.parent) {
        const parentApi = [...byApi.entries()].find(([, l]) => l.some((x) => x.key === e.parent))?.[0];
        if (parentApi && parentApi !== ip) {
          list.splice(list.indexOf(e), 1);
          byApi.get(parentApi)!.push(e);
        }
      }

  const apis = [...byApi.entries()]
    .filter(([, list]) => list.length)
    .map(([ip, list]) => {
      if (!ip.host && integrations.length) openQuestions.push(`Integration point "${ip.label}": backend host not found – add "host: <hostname>" to fill the Southbound details.`);
      return {
        apiName: apiNameFrom(ip.label, pluralize(list[0].key)),
        title: ip.label,
        description: `API for ${list.map((e) => pluralize(e.key)).join(', ')}${ip.label !== input.title ? ` provided by the "${ip.label}" integration point` : ''}.`,
        integrationPoint: ip.label,
        backend: { name: `${apiNameFrom(ip.label, 'backend')}-backend`, host: ip.host, basePath: ip.basePath },
        sourceRefs: [...new Set(list.flatMap((e) => e.operations.flatMap((o) => o.sourceRefs)))],
        resources: list.map((e) => ({
          name: pluralize(e.key),
          description: e.description,
          parent: e.parent ? pluralize(e.parent) : undefined,
          entity: { name: e.key, description: e.description, fields: e.fields },
          operations: e.operations,
        })),
      };
    });

  return {
    summary: `${apis.length} API(s) identified from ${docs.length} document(s): ${apis.map((a) => `${a.apiName} (${a.resources.length} resource(s))`).join(', ')}.`,
    assumptions,
    openQuestions: [...new Set(openQuestions)],
    apis,
  };
}
