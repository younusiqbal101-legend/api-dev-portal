import YAML from 'yaml';
import { RULES } from './rules';
import type { RuleOverrides } from './ruleEngine';

/**
 * US-209: exports the active governance ruleset as a Spectral ruleset (.spectral.yaml), so designers get the same
 * feedback in their IDE (Spectral VS Code extension, CLI) and the rules can be loaded as a style guide in Apigee API hub.
 * Only Spectral core functions are used (API hub does not run custom JavaScript functions).
 * A few rules need logic Spectral cannot express (e.g. "depends on x-api-metadata.consumerType"); they are listed in
 * the header as portal-only, and the portal lint stays the gate that blocks uploads.
 */

const OPS = '$.paths[*][get,put,post,delete,patch,head,options]';
const VERBS = ['get', 'create', 'update', 'delete', 'remove', 'list', 'fetch', 'add', 'set', 'retrieve', 'save', 'modify'];

type SpectralRule = { description: string; given: string | string[]; then: Record<string, any> | Record<string, any>[]; resolved?: boolean };

/** Spectral equivalents, keyed by portal rule id. */
export const SPECTRAL_RULES: Record<string, SpectralRule> = {
  'OAS-001': { description: '', given: '$', then: { field: 'openapi', function: 'pattern', functionOptions: { match: '^3\\.(0|1)\\.\\d+$' } } },
  'INFO-001': {
    description: '',
    given: '$.info',
    then: [
      { field: 'title', function: 'truthy' },
      { field: 'description', function: 'truthy' },
      { field: 'version', function: 'pattern', functionOptions: { match: '^\\d+\\.\\d+\\.\\d+(-[0-9A-Za-z.-]+)?$' } },
      { field: 'contact.name', function: 'truthy' },
      { field: 'contact.email', function: 'truthy' },
    ],
  },
  'INFO-002': {
    description: '',
    given: '$.info',
    then: {
      function: 'schema',
      functionOptions: {
        schema: {
          type: 'object',
          required: ['x-api-metadata'],
          properties: {
            'x-api-metadata': {
              type: 'object',
              required: ['apiName', 'domain', 'ownerTeam', 'consumerType', 'dataClassification'],
              properties: {
                apiName: { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' },
                domain: { type: 'string', minLength: 1 },
                ownerTeam: { type: 'string', minLength: 1 },
                consumerType: { enum: ['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP'] },
                dataClassification: { enum: ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'] },
              },
            },
          },
        },
      },
    },
  },
  'SRV-001': { description: '', given: '$.servers[*]', then: { field: 'url', function: 'pattern', functionOptions: { match: '^https://' } } },
  'SRV-002': { description: '', given: '$.servers[*]', then: { field: 'url', function: 'pattern', functionOptions: { match: '/v\\d+/?$' } } },
  'PATH-001': {
    description: '',
    given: '$.paths',
    then: { field: '@key', function: 'pattern', functionOptions: { match: '^(/([a-z0-9]+(-[a-z0-9]+)*|\\{[a-z][a-zA-Z0-9]*\\}))+$' } },
  },
  'PATH-002': { description: '', given: '$.paths', then: { field: '@key', function: 'pattern', functionOptions: { notMatch: '(.+/$)|(/v\\d+(/|$))' } } },
  'PATH-003': {
    description: '',
    given: '$.paths',
    then: { field: '@key', function: 'pattern', functionOptions: { notMatch: `(^|/)(${VERBS.join('|')})(-|/|$|[A-Z])` } },
  },
  'OP-001': { description: '', given: OPS, then: [{ field: 'operationId', function: 'truthy' }, { field: 'operationId', function: 'casing', functionOptions: { type: 'camel' } }] },
  'OP-002': { description: '', given: OPS, then: [{ field: 'summary', function: 'truthy' }, { field: 'description', function: 'truthy' }] },
  'OP-003': { description: '', given: OPS, then: { field: 'tags', function: 'length', functionOptions: { min: 1 } } },
  // OP-004 needs a different requirement per verb group: emitted as two rules (OP004_SPLIT below)
  'OP-004': { description: '', given: '$', then: {} },
  'RESP-001': {
    description: '',
    given: `${OPS}.responses`,
    then: { function: 'schema', functionOptions: { schema: { anyOf: [{ required: ['200'] }, { required: ['201'] }, { required: ['202'] }, { required: ['204'] }] } } },
  },
  'RESP-003': {
    description: '',
    given: `${OPS}.responses[?(@property.match(/^[45]/))].content[*].schema`,
    then: [
      { field: '$ref', function: 'truthy' },
      { field: '$ref', function: 'pattern', functionOptions: { match: '^#/components/schemas/Error$' } },
    ],
    resolved: false,
  },
  'RESP-004': {
    description: '',
    given: `${OPS}.responses[?(@property.match(/^2/))].content[*]`,
    then: { function: 'schema', functionOptions: { schema: { anyOf: [{ required: ['example'] }, { required: ['examples'] }, { properties: { schema: { required: ['example'] } }, required: ['schema'] }] } } },
  },
  'SCHEMA-001': { description: '', given: '$..properties', then: { field: '@key', function: 'pattern', functionOptions: { match: '^([a-z][a-zA-Z0-9]*|APIMsgRefId)$' } } },
  'SCHEMA-002': {
    description: '',
    given: [`${OPS}.requestBody.content[*].schema`, `${OPS}.responses[*].content[*].schema`],
    then: { field: '$ref', function: 'truthy' },
    resolved: false,
  },
  'SEC-002': {
    description: '',
    given: '$.components.securitySchemes[*]',
    then: {
      function: 'schema',
      functionOptions: {
        schema: {
          not: { anyOf: [{ properties: { type: { const: 'http' }, scheme: { const: 'basic' } }, required: ['type', 'scheme'] }, { properties: { type: { const: 'apiKey' }, in: { const: 'query' } }, required: ['type', 'in'] }] },
        },
      },
    },
  },
  'SEC-005': {
    description: '',
    given: ['$.paths[*].parameters[?(@.in == "query" || @.in == "path")]', `${OPS}.parameters[?(@.in == "query" || @.in == "path")]`],
    then: { field: 'name', function: 'pattern', functionOptions: { notMatch: '(?i)(password|passwd|secret|token|apikey|api_key|ssn|pan|cardnumber|cvv|pin)' } },
  },
  'SEC-006': {
    description: '',
    given: ['$..[?(@.type == "string" && !@.enum && !@.format)]', '$..[?(@.type == "array")]'],
    then: { function: 'schema', functionOptions: { schema: { if: { properties: { type: { const: 'array' } } }, then: { required: ['maxItems'] }, else: { required: ['maxLength'] } } } },
  },
};

const OP004_SPLIT = {
  'OP-004-no-body': { given: '$.paths[*][get,delete]', then: { field: 'requestBody', function: 'falsy' } },
  'OP-004-body': { given: '$.paths[*][post,put,patch]', then: { field: 'requestBody', function: 'truthy' } },
};

/** Spectral treats some patterns as JavaScript regex: drop the inline (?i) flag and use a case-insensitive class instead. */
function jsRegexSafe(rule: SpectralRule): SpectralRule {
  const json = JSON.stringify(rule).replace(/\(\?i\)\(([^)]*)\)/g, (_m, words: string) =>
    `(${words.split('|').map((w) => w.replace(/[a-z]/g, (ch) => `[${ch}${ch.toUpperCase()}]`)).join('|')})`,
  );
  return JSON.parse(json);
}

const SPECTRAL_SEVERITY = { error: 'error', warn: 'warn', info: 'info' } as const;

export function portalOnlyRules(): string[] {
  return RULES.filter((r) => !SPECTRAL_RULES[r.id]).map((r) => r.id);
}

/** Builds the Spectral ruleset object for the given overrides (the active ruleset). */
export function toSpectral(overrides: RuleOverrides = {}) {
  const rules: Record<string, any> = {};
  for (const rule of RULES) {
    const mapped = SPECTRAL_RULES[rule.id];
    if (!mapped) continue;
    const o = overrides[rule.id] ?? {};
    const severity = o.enabled === false ? 'off' : SPECTRAL_SEVERITY[o.severity ?? rule.defaultSeverity];
    const base = { description: `${rule.id}: ${rule.description} (${rule.guideline})`, message: `${rule.id}: {{error}}`, severity };
    if (rule.id === 'OP-004') {
      for (const [id, r] of Object.entries(OP004_SPLIT)) rules[`portal-${id.toLowerCase()}`] = { ...base, ...r };
      continue;
    }
    const safe = jsRegexSafe(mapped);
    rules[`portal-${rule.id.toLowerCase()}`] = { ...base, given: safe.given, then: safe.then, ...(safe.resolved === false ? { resolved: false } : {}) };
  }
  return {
    extends: [['spectral:oas', 'recommended']],
    formats: ['oas3'],
    rules,
  };
}

/** YAML text with a header explaining what is and is not covered. */
export function toSpectralYaml(overrides: RuleOverrides = {}, rulesetLabel = 'active ruleset'): string {
  const header = [
    `# Spectral ruleset exported from the API Developer Portal (${rulesetLabel}).`,
    '# Use it in your IDE (Spectral VS Code extension), CI (`spectral lint --ruleset .spectral.yaml api.yaml`)',
    '# or as a style guide in Apigee API hub. The portal lint remains the gate that blocks uploads.',
    `# Portal-only rules (need logic Spectral core functions cannot express): ${portalOnlyRules().join(', ') || 'none'}.`,
    '',
  ].join('\n');
  return header + YAML.stringify(toSpectral(overrides), { lineWidth: 0 });
}
