/**
 * F6 Reusable mediation & integration patterns: the pattern catalogue, the development-request configuration of the
 * three Next-stage patterns (sf-target-auth-v1, sf-cache-v1, sf-idempotency-v1), what the generator inserts for them and
 * the target-auth KVM file. The catalogue entries of BUILT patterns stay in step with the bundles in
 * templates/apim-repo/sharedflows and with PLATFORM_ARTIFACTS (tested).
 */
import type { Role } from '../../types/domain';
import type { GeneratedFile } from '../generator/xml';

// ---------------------------------------------------------------- roles (F6 RACI)
/** read the catalogue, usage and requests */
export const PATTERN_STAFF: Role[] = ['DEVELOPER', 'REVIEWER', 'ARCHITECT', 'SECURITY', 'DATA', 'OPS', 'DESIGNER', 'APPROVER', 'PRODUCT_OWNER'];
/** propose a new pattern */
export const PATTERN_REQUESTERS: Role[] = ['DEVELOPER', 'REVIEWER', 'ARCHITECT', 'OPS'];
/** ARCHITECT owns the library: accepts / rejects requests and publishes patterns */
export const PATTERN_OWNERS: Role[] = ['ARCHITECT'];

// ---------------------------------------------------------------- catalogue
export type PatternStatus = 'AVAILABLE' | 'PLATFORM' | 'PLANNED';
export type AttachPoint = 'TARGET_PREFLOW' | 'OPERATION_AND_POSTFLOW' | 'OPERATION' | 'FAULT_RULES' | 'FLOW_HOOK' | 'PROXY_PREFLOW' | 'RESPONSE';
export interface PatternParam {
  name: string;
  description: string;
  required: boolean;
  example?: string;
}
export interface Pattern {
  /** shared flow name (semantic version in the name: a breaking change is -v2) */
  name: string;
  title: string;
  version: string;
  status: PatternStatus;
  owner: Role;
  purpose: string;
  attach: AttachPoint;
  /** how a developer gets it */
  howToUse: string;
  inputs: PatternParam[];
  outputs: string[];
  errors: string[];
  kvm?: string;
  /** touches credentials (SECURITY sign-off) / classified data (DATA sign-off) */
  sensitive: { credentials: boolean; data: boolean };
  /** hand-written equivalents the development reviewer refuses */
  replaces: string[];
  /** key in DevRequestConfig.patterns (selectable in the development form) */
  configKey?: 'targetAuth' | 'cache' | 'idempotency';
  framework?: string;
  example?: string;
}

export const TARGET_AUTH_FLOW = 'sf-target-auth-v1';
export const CACHE_FLOW = 'sf-cache-v1';
export const IDEMPOTENCY_FLOW = 'sf-idempotency-v1';
export const TARGET_AUTH_KVM = 'target-auth';

export const PATTERNS: Pattern[] = [
  {
    name: TARGET_AUTH_FLOW, title: 'Backend authentication', version: 'v1', status: 'AVAILABLE', owner: 'ARCHITECT', attach: 'TARGET_PREFLOW', configKey: 'targetAuth',
    purpose: 'Authenticates the call to the backend: OAuth 2.0 client credentials (token cached until shortly before it expires), HTTP Basic or an API key header. Credentials come from Secret Manager through the target-auth KVM and stay in private variables.',
    howToUse: 'Development request → Patterns → Backend authentication: choose the mode, the token URL / scope or header, and enter the credentials (stored in Secret Manager on submit, never in git).',
    inputs: [{ name: 'targetauth.input.key', description: 'key of the API in the target-auth KVM (the proxy name)', required: true, example: 'customer-accounts-v1' }],
    outputs: ['request.header.Authorization (Bearer / Basic) or the API key header', 'targetauth.mode', 'targetauth.tokenCached'],
    errors: ['PATTERN.TARGET_AUTH_CONFIG 500 – no or incomplete configuration in this environment', 'PATTERN.TARGET_AUTH_TOKEN 502 – the token endpoint did not issue a token'],
    kvm: `${TARGET_AUTH_KVM} (environment, encrypted): <proxy> = {mode, tokenUrl, scope, header}; <proxy>.clientId / .clientSecret / .username / .password / .apiKey from Secret Manager`,
    sensitive: { credentials: true, data: false },
    replaces: ['ServiceCallout to a token endpoint in the proxy', 'BasicAuthentication / AssignMessage with backend credentials in the proxy', 'backend auth "Basic from KVM" / "API key from KVM" of the development form'],
    example: `<FlowCallout name="FC-TargetAuth">\n  <SharedFlowBundle>${TARGET_AUTH_FLOW}</SharedFlowBundle>\n  <Parameters><Parameter name="targetauth.input.key">customer-accounts-v1</Parameter></Parameters>\n</FlowCallout>`,
  },
  {
    name: CACHE_FLOW, title: 'Response cache', version: 'v1', status: 'AVAILABLE', owner: 'ARCHITECT', attach: 'OPERATION_AND_POSTFLOW', configKey: 'cache',
    purpose: 'Caches 200 answers of GET operations per consumer (key: proxy, operation, consumer, path and query, Accept) for a TTL; a hit skips the backend. Respects the F3 data class policy: never for RESTRICTED APIs.',
    howToUse: 'Development request → Patterns → Response cache: choose the GET operations and their TTL in seconds.',
    inputs: [
      { name: 'cache.input.phase', description: 'lookup (end of the operation request flow) | respond (start of the PostFlow response)', required: true },
      { name: 'cache.input.operation', description: 'operationId', required: true },
      { name: 'cache.input.ttl', description: 'seconds an answer is kept, 1–86400', required: true, example: '300' },
    ],
    outputs: ['cache.result.hit', 'response header X-Cache: HIT | MISS'],
    errors: ['none – a cache failure is a miss'],
    sensitive: { credentials: false, data: true },
    replaces: ['ResponseCache / LookupCache / PopulateCache policies in the proxy', 'cache shared flows of the teams'],
    example: `<FlowCallout name="FC-Cache-getAccount">\n  <SharedFlowBundle>${CACHE_FLOW}</SharedFlowBundle>\n  <Parameters>\n    <Parameter name="cache.input.phase">lookup</Parameter>\n    <Parameter name="cache.input.operation">getAccount</Parameter>\n    <Parameter name="cache.input.ttl">300</Parameter>\n  </Parameters>\n</FlowCallout>`,
  },
  {
    name: IDEMPOTENCY_FLOW, title: 'Idempotent create', version: 'v1', status: 'AVAILABLE', owner: 'ARCHITECT', attach: 'OPERATION_AND_POSTFLOW', configKey: 'idempotency',
    purpose: 'Handles the Idempotency-Key header of create operations: a retry with the same key and payload returns the first answer (Idempotent-Replayed: true) without calling the backend; the same key with another payload is refused (422).',
    howToUse: 'Development request → Patterns → Idempotency: choose the POST operations, how long a key is remembered and whether the header is required.',
    inputs: [
      { name: 'idem.input.phase', description: 'check (end of the operation request flow) | respond (start of the PostFlow response)', required: true },
      { name: 'idem.input.operation', description: 'operationId', required: true },
      { name: 'idem.input.ttl', description: 'seconds a key is remembered, 60–604800 (default 86400)', required: false, example: '86400' },
      { name: 'idem.input.required', description: 'true = requests without Idempotency-Key are refused', required: false, example: 'false' },
    ],
    outputs: ['idem.result.replay', 'response header Idempotent-Replayed: true on a replay'],
    errors: ['PATTERN.IDEMPOTENCY_KEY_MISSING 400', 'PATTERN.IDEMPOTENCY_KEY_INVALID 400', 'PATTERN.IDEMPOTENCY_KEY_REUSED 422'],
    sensitive: { credentials: false, data: true },
    replaces: ['Idempotency-Key handling in proxy JavaScript'],
    example: `<FlowCallout name="FC-Idem-createAccount">\n  <SharedFlowBundle>${IDEMPOTENCY_FLOW}</SharedFlowBundle>\n  <Parameters>\n    <Parameter name="idem.input.phase">check</Parameter>\n    <Parameter name="idem.input.operation">createAccount</Parameter>\n    <Parameter name="idem.input.ttl">86400</Parameter>\n  </Parameters>\n</FlowCallout>`,
  },
  {
    name: 'sf-error-handler-v1', title: 'Error framework', version: 'v1', status: 'PLATFORM', owner: 'ARCHITECT', attach: 'FAULT_RULES', framework: 'Error framework',
    purpose: 'Standard, localised error responses from the error catalogue (KVM error-catalog).',
    howToUse: 'Error Catalogue page; called by the generated fault rules and by the other patterns.',
    inputs: [{ name: 'errfw.input.system / code / httpStatus / message / reason / override / raise', description: 'see the shared flow header', required: true }],
    outputs: ['error response', 'errfw.result.*'], errors: [], kvm: 'error-catalog', sensitive: { credentials: false, data: false }, replaces: ['RaiseFault / AssignMessage error bodies in proxies'],
  },
  {
    name: 'sf-config-lookup-v1', title: 'Configuration lookup', version: 'v1', status: 'PLATFORM', owner: 'ARCHITECT', attach: 'OPERATION', framework: 'Configuration management',
    purpose: 'Returns the value of a key of an environment KVM managed on the KVM configuration page (secrets only into private.* variables).',
    howToUse: 'KVM configuration page → entry → "Use in a proxy" gives the FlowCallout to paste.',
    inputs: [
      { name: 'config.input.kvm', description: 'environment KVM name (not a platform KVM)', required: true },
      { name: 'config.input.key', description: 'key name', required: true },
      { name: 'config.input.assignTo', description: 'flow variable to set (private.* for a secret)', required: false },
      { name: 'config.input.required', description: 'false = a missing key is not an error', required: false },
      { name: 'config.input.default', description: 'value when the key is missing and not required (plain keys only)', required: false },
    ],
    outputs: ['config.value (plain)', 'private.config.value (secret)', 'config.found', 'config.secret'],
    errors: ['CONFIG.CONFIG_LOOKUP_INVALID 500', 'CONFIG.CONFIG_KEY_NOT_FOUND 500'], kvm: 'any environment KVM of the catalogue', sensitive: { credentials: true, data: false },
    replaces: ['KeyValueMapOperations policies and literal configuration values in proxies'],
  },
  {
    name: 'sf-traffic-policy-v1', title: 'Traffic policy', version: 'v1', status: 'PLATFORM', owner: 'ARCHITECT', attach: 'OPERATION', framework: 'F4 Traffic & consumption',
    purpose: 'Per-consumer quota and spike arrest at product, proxy and resource level from the traffic-limits KVM.',
    howToUse: 'Development request → Frameworks → Traffic framework.', inputs: [{ name: 'traffic.input.operation', description: 'operationId', required: true }],
    outputs: ['traffic.headers.*'], errors: ['TRAFFIC.* 429 / 403'], kvm: 'traffic-limits', sensitive: { credentials: false, data: false }, replaces: ['Quota / SpikeArrest policies with literal limits'],
  },
  {
    name: 'sf-sqli-protection-v1', title: 'SQL injection protection', version: 'v1', status: 'PLATFORM', owner: 'SECURITY', attach: 'PROXY_PREFLOW', framework: 'SQL injection protection',
    purpose: 'Checks query parameters, path, headers and payload for SQL injection with the approved patterns; blocks the call or only logs it.',
    howToUse: 'Development request → Traffic & protection → SQL injection protection. Patterns and settings: Security → SQL Injection.',
    inputs: [], outputs: ['sqli.detected', 'sqli.rule', 'sqli.location', 'sqli.action'],
    errors: ['SQLI.INJECTION_DETECTED 400', 'SQLI.PAYLOAD_TOO_LARGE 413', 'SQLI.SCAN_FAILED 500'], kvm: 'sqli-protection', sensitive: { credentials: false, data: true },
    replaces: ['RegularExpressionProtection policies with SQL patterns in proxies'],
  },
  {
    name: 'sf-target-response-v1', title: 'Target response handling', version: 'v1', status: 'PLATFORM', owner: 'ARCHITECT', attach: 'RESPONSE', framework: 'Target response handling',
    purpose: 'Checks every backend answer (JSON, XML, SOAP) with the rules captured for the target: a success is returned as it is, an error is raised through the error framework.',
    howToUse: 'Development request → Targets → Backend response. The generator adds it to every TargetEndpoint.',
    inputs: [
      { name: 'tresp.input.key', description: 'proxy name (key of the KVM entry)', required: true },
      { name: 'tresp.input.endpoint', description: 'TargetEndpoint name', required: true },
    ],
    outputs: ['tresp.outcome', 'tresp.decidedBy', 'tresp.httpStatus'],
    errors: ['<error system>.<backend code> – status from the catalogue, else the backend 4xx or 502', 'BACKEND.UNEXPECTED_RESPONSE 502'], kvm: 'target-responses', sensitive: { credentials: false, data: true },
    replaces: ['Backend status checks, SOAP Fault checks and error mapping in proxies', 'RaiseFault / AssignMessage for backend errors'],
  },
  {
    name: 'sf-authz-claim-match-v1', title: 'Scopes and object checks', version: 'v1', status: 'PLATFORM', owner: 'SECURITY', attach: 'OPERATION', framework: 'F2 Security profiles',
    purpose: 'Required scopes of an operation and token claim = path parameter (object-level authorization).',
    howToUse: 'Development request → Security profile; claim match per operation.', inputs: [{ name: 'authz.input.*', description: 'generated from the OpenAPI scopes and the claim match', required: false }],
    outputs: [], errors: ['AUTH.INSUFFICIENT_SCOPE 403', 'AUTH.OBJECT_FORBIDDEN 403'], sensitive: { credentials: true, data: false }, replaces: ['scope / ownership checks in proxy JavaScript'],
  },
  {
    name: 'sf-mtls-cert-binding-v1', title: 'Certificate binding', version: 'v1', status: 'PLATFORM', owner: 'SECURITY', attach: 'PROXY_PREFLOW', framework: 'Consumer onboarding (mTLS)',
    purpose: 'Binds the partner client certificate fingerprint to the app.', howToUse: 'Partner APIs with mTLS (or the partner security profile).',
    inputs: [], outputs: [], errors: [], sensitive: { credentials: true, data: false }, replaces: [],
  },
  {
    name: 'sf-security-baseline-v1', title: 'Security baseline', version: 'v1', status: 'PLATFORM', owner: 'SECURITY', attach: 'FLOW_HOOK', framework: 'F2 Security profiles',
    purpose: 'Threat protection and the authentication of the proxy\'s security profile (Pre-proxy flow hook).', howToUse: 'Development request → Security profile.',
    inputs: [], outputs: ['secbase.*'], errors: ['AUTH.*'], kvm: 'security-profiles', sensitive: { credentials: true, data: false }, replaces: ['authentication policies in proxies with a profile'],
  },
  {
    name: 'sf-logging-v1', title: 'Structured logging', version: 'v1', status: 'PLATFORM', owner: 'ARCHITECT', attach: 'FLOW_HOOK', framework: 'F5 Observability',
    purpose: 'One structured log entry per call (Post-proxy flow hook), with the data class (F3).', howToUse: 'Automatic for every proxy.',
    inputs: [], outputs: [], errors: [], sensitive: { credentials: false, data: true }, replaces: ['MessageLogging policies in proxies'],
  },
  {
    name: 'sf-target-logging-v1', title: 'Target logging', version: 'v1', status: 'PLATFORM', owner: 'ARCHITECT', attach: 'FLOW_HOOK', framework: 'F5 Observability',
    purpose: 'One log entry per backend call (Post-target flow hook and TargetEndpoint fault rules): target endpoint, server, URL without query, redacted headers, masked and capped payloads when payload logging is on (never RESTRICTED), status, latency – same correlation id as the call.',
    howToUse: 'Automatic for every proxy (Pre- / Post-target flow hooks); generated TargetEndpoints call it from their fault rules.',
    inputs: [], outputs: [], errors: [], kvm: 'observability-config (payloadLogging), data-governance (class, maskFields)', sensitive: { credentials: false, data: true },
    replaces: ['MessageLogging / JavaScript logging of backend requests and responses in proxies'],
  },
  {
    name: 'sf-callout-log-v1', title: 'Service callout logging', version: 'v1', status: 'PLATFORM', owner: 'ARCHITECT', attach: 'OPERATION', framework: 'F5 Observability',
    purpose: 'One log entry per ServiceCallout: endpoint without query, status, redacted headers, masked and capped payloads when payload logging is on – same correlation id as the call.',
    howToUse: 'Add the FlowCallout right after every ServiceCallout, in the same flow (Observability → Log standard → Service callouts gives the snippet). The quality gate calloutLogging blocks a bundle without it.',
    inputs: [
      { name: 'callout.input.name', description: 'name of the ServiceCallout policy', required: true, example: 'SC-GetCustomer' },
      { name: 'callout.input.request', description: 'its <Request variable="…"> (never a private.* variable)', required: false, example: 'customerRequest' },
      { name: 'callout.input.response', description: 'its <Response> variable (default calloutResponse)', required: false, example: 'customerResponse' },
      { name: 'callout.input.endpoint', description: 'URL to log when the policy URL is not in servicecallout.<name>.target.url', required: false },
    ],
    outputs: [], errors: [], kvm: 'observability-config (payloadLogging), data-governance (class, maskFields)', sensitive: { credentials: false, data: true },
    replaces: ['MessageLogging / JavaScript logging of service callouts in proxies'],
  },
  // ---------------------------------------------------------------- Advanced stage: planned, not built
  ...([
    ['sf-transform-json-xml-v1', 'JSON ↔ XML transformation', 'JSON ↔ XML conversion with namespace and array rules for SOAP / XML backends.', 'RESPONSE'],
    ['sf-field-mapping-v1', 'Declarative field mapping', 'Field mapping from a JSON map (KVM / resource) instead of custom JavaScript.', 'RESPONSE'],
    ['sf-routing-v1', 'Target routing', 'Target selection by header, region, version or feature flag.', 'TARGET_PREFLOW'],
    ['sf-pagination-map-v1', 'Pagination mapping', 'Maps backend paging to the standard limit / offset or cursor.', 'RESPONSE'],
    ['sf-async-callback-v1', 'Asynchronous operation', '202 + operation resource + signed webhook callback for long-running operations.', 'OPERATION'],
  ] as const).map(([name, title, purpose, attach]): Pattern => ({
    name, title, version: 'v1', status: 'PLANNED', owner: 'ARCHITECT', attach, purpose, howToUse: 'Not built yet – propose it or ask the architects (backlog E26).',
    inputs: [], outputs: [], errors: [], sensitive: { credentials: false, data: name === 'sf-field-mapping-v1' }, replaces: [],
  })),
];

export const BUILT_PATTERNS = PATTERNS.filter((p) => p.status === 'AVAILABLE').map((p) => p.name);
export const patternByName = (name: string) => PATTERNS.find((p) => p.name === name);

// ---------------------------------------------------------------- development request configuration
export const TARGET_AUTH_MODES = ['OAUTH2_CC', 'BASIC', 'API_KEY'] as const;
export type TargetAuthMode = (typeof TARGET_AUTH_MODES)[number];
export const CREDENTIAL_KEYS = ['clientId', 'clientSecret', 'username', 'password', 'apiKey'] as const;
export type CredentialKey = (typeof CREDENTIAL_KEYS)[number];
export const NEEDED_CREDENTIALS: Record<TargetAuthMode, CredentialKey[]> = { OAUTH2_CC: ['clientId', 'clientSecret'], BASIC: ['username', 'password'], API_KEY: ['apiKey'] };
const KVM_MODE: Record<TargetAuthMode, string> = { OAUTH2_CC: 'oauth2-cc', BASIC: 'basic', API_KEY: 'apikey' };
export const SECRET_REF_RE = /^projects\/[^/\s]+\/secrets\/[^/\s]+\/versions\/[^/\s]+$/;
export const HEADER_RE = /^[A-Za-z0-9-]{1,64}$/;
export const CACHE_TTL_MAX = 86400;
export const IDEM_TTL = { min: 60, max: 604800, default: 86400 };

export interface TargetAuthConfig {
  mode: TargetAuthMode;
  tokenUrl?: string;
  scope?: string;
  header?: string;
  credentials: { key: CredentialKey; value: string; secretRef?: string }[];
}
export interface PatternsConfig {
  targetAuth?: TargetAuthConfig;
  cache?: { operations: { operationId: string; ttlSec: number }[] };
  idempotency?: { operations: string[]; ttlSec: number; required: boolean };
}
type ResourceLike = { operationId: string; verb: string; enabled: boolean };
interface PatternInput {
  proxyName: string;
  resources: ResourceLike[];
  target: { backendAuth: string };
  patterns?: PatternsConfig;
}

const opsWith = (c: Pick<PatternInput, 'resources'>, verb: string) => new Set(c.resources.filter((r) => r.enabled && r.verb.toUpperCase() === verb).map((r) => r.operationId));
export const cacheOps = (c: Pick<PatternInput, 'patterns' | 'resources'>) => {
  const get = opsWith(c, 'GET');
  return (c.patterns?.cache?.operations ?? []).filter((o) => get.has(o.operationId));
};
export const idempotencyOps = (c: Pick<PatternInput, 'patterns' | 'resources'>) => {
  const post = opsWith(c, 'POST');
  return (c.patterns?.idempotency?.operations ?? []).filter((o) => post.has(o));
};
export const usesTargetAuth = (c: Pick<PatternInput, 'patterns'>) => !!c.patterns?.targetAuth;

/** The F6 shared flows a request uses (validated as deployed in dev, like the frameworks). */
export function patternSharedFlows(c: Pick<PatternInput, 'patterns' | 'resources'>): string[] {
  return [...(usesTargetAuth(c) ? [TARGET_AUTH_FLOW] : []), ...(cacheOps(c).length ? [CACHE_FLOW] : []), ...(idempotencyOps(c).length ? [IDEMPOTENCY_FLOW] : [])];
}

/** Configuration problems (zod superRefine of the development request). Never echoes a credential value. */
export function patternProblems(c: PatternInput): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const p = c.patterns;
  if (!p) return out;
  const ta = p.targetAuth;
  if (ta) {
    if (c.target.backendAuth !== 'NONE')
      out.push({ path: 'patterns.targetAuth', message: `Choose one backend authentication: the pattern ${TARGET_AUTH_FLOW} or "${c.target.backendAuth}" in Target – not both` });
    if (ta.mode === 'OAUTH2_CC' && !(ta.tokenUrl && /^https:\/\/\S+$/.test(ta.tokenUrl))) out.push({ path: 'patterns.targetAuth.tokenUrl', message: 'OAuth client credentials need an https token URL' });
    if (ta.mode === 'API_KEY' && ta.header && (!HEADER_RE.test(ta.header) || /^authorization$/i.test(ta.header)))
      out.push({ path: 'patterns.targetAuth.header', message: 'API key header: letters, digits and "-" (not Authorization)' });
    for (const k of NEEDED_CREDENTIALS[ta.mode]) {
      const cred = ta.credentials.find((x) => x.key === k);
      if (!cred || (!cred.value && !cred.secretRef)) out.push({ path: 'patterns.targetAuth.credentials', message: `${k} is required for ${ta.mode}` });
      else if (cred.secretRef && !SECRET_REF_RE.test(cred.secretRef)) out.push({ path: 'patterns.targetAuth.credentials', message: `${k}: not a Secret Manager reference` });
    }
    for (const cred of ta.credentials)
      if (!NEEDED_CREDENTIALS[ta.mode].includes(cred.key)) out.push({ path: 'patterns.targetAuth.credentials', message: `${cred.key} is not used by ${ta.mode} – remove it` });
  }
  const get = opsWith(c, 'GET');
  for (const o of p.cache?.operations ?? []) {
    if (!get.has(o.operationId)) out.push({ path: 'patterns.cache', message: `Only enabled GET operations can be cached (${o.operationId})` });
    if (!(Number.isInteger(o.ttlSec) && o.ttlSec >= 1 && o.ttlSec <= CACHE_TTL_MAX)) out.push({ path: 'patterns.cache', message: `TTL of ${o.operationId}: 1–${CACHE_TTL_MAX} seconds` });
  }
  const post = opsWith(c, 'POST');
  for (const o of p.idempotency?.operations ?? []) if (!post.has(o)) out.push({ path: 'patterns.idempotency', message: `Only enabled POST operations take an Idempotency-Key (${o})` });
  const ttl = p.idempotency?.ttlSec;
  if (p.idempotency && !(Number.isInteger(ttl) && ttl! >= IDEM_TTL.min && ttl! <= IDEM_TTL.max)) out.push({ path: 'patterns.idempotency.ttlSec', message: `${IDEM_TTL.min}–${IDEM_TTL.max} seconds` });
  return out;
}

/** Advice for the developer and the reviewer (not blocking): hand-written equivalents of a catalogue pattern. */
export function patternHints(c: PatternInput & { sharedFlows?: { newSharedFlows?: { name: string }[] }; kvms?: { name: string }[] }): string[] {
  const out: string[] = [];
  if (['BASIC_FROM_KVM', 'API_KEY_FROM_KVM'].includes(c.target.backendAuth))
    out.push(`Backend authentication "${c.target.backendAuth}" is generated into the proxy: use the pattern ${TARGET_AUTH_FLOW} (Patterns → Backend authentication) – credentials stay in Secret Manager and one fix reaches every API.`);
  for (const s of c.sharedFlows?.newSharedFlows ?? []) {
    const like = /cache/i.test(s.name) ? CACHE_FLOW : /idem/i.test(s.name) ? IDEMPOTENCY_FLOW : /(auth|token|cred)/i.test(s.name) ? TARGET_AUTH_FLOW : null;
    if (like) out.push(`New shared flow ${s.name} looks like the catalogue pattern ${like} – reuse it or propose a change to it.`);
  }
  return out;
}

// ---------------------------------------------------------------- generator
export const TARGET_AUTH_STEP = 'FC-TargetAuth';
export const CACHE_RESPOND_STEP = 'FC-CacheRespond';
export const IDEM_RESPOND_STEP = 'FC-IdemRespond';
export const cacheLookupName = (operationId: string) => `FC-Cache-${operationId}`;
export const idemCheckName = (operationId: string) => `FC-Idem-${operationId}`;
export const CACHE_RESPOND_CONDITION = 'cache.key != null';
export const IDEM_RESPOND_CONDITION = 'idem.key != null';
/** RouteRule without target: a cache hit or an idempotent replay never reaches the backend. */
export function shortCircuitCondition(c: Pick<PatternInput, 'patterns' | 'resources'>): string | null {
  const parts = [...(cacheOps(c).length ? ['(cache.result.hit = "true")'] : []), ...(idempotencyOps(c).length ? ['(idem.result.replay = "true")'] : [])];
  return parts.length ? parts.join(' or ') : null;
}

/** FlowCallout parameters per generated pattern step. */
export function patternCalloutParams(c: PatternInput, policy: string): { sharedFlow: string; params: [string, string][] } | null {
  if (policy === TARGET_AUTH_STEP) return { sharedFlow: TARGET_AUTH_FLOW, params: [['targetauth.input.key', c.proxyName]] };
  if (policy === CACHE_RESPOND_STEP) return { sharedFlow: CACHE_FLOW, params: [['cache.input.phase', 'respond']] };
  if (policy === IDEM_RESPOND_STEP) return { sharedFlow: IDEMPOTENCY_FLOW, params: [['idem.input.phase', 'respond']] };
  const cache = cacheOps(c).find((o) => cacheLookupName(o.operationId) === policy);
  if (cache) return { sharedFlow: CACHE_FLOW, params: [['cache.input.phase', 'lookup'], ['cache.input.operation', cache.operationId], ['cache.input.ttl', String(cache.ttlSec)]] };
  const idem = idempotencyOps(c).find((o) => idemCheckName(o) === policy);
  if (idem) {
    const i = c.patterns!.idempotency!;
    return { sharedFlow: IDEMPOTENCY_FLOW, params: [['idem.input.phase', 'check'], ['idem.input.operation', idem], ['idem.input.ttl', String(i.ttlSec)], ['idem.input.required', String(!!i.required)]] };
  }
  return null;
}

/** Steps at the END of an operation's request flow (after authorization and traffic). */
export function operationPatternSteps(c: Pick<PatternInput, 'patterns' | 'resources'>, operationId: string): string[] {
  return [
    ...(cacheOps(c).some((o) => o.operationId === operationId) ? [cacheLookupName(operationId)] : []),
    ...(idempotencyOps(c).includes(operationId) ? [idemCheckName(operationId)] : []),
  ];
}

// ---------------------------------------------------------------- target-auth KVM file
export const targetAuthKvmPath = (folder: string, proxyName: string) => `kvms/${folder}/framework/${proxyName}/${TARGET_AUTH_KVM}.json`;
const PLACEHOLDER = 'CHANGE-ME';

/** The API's target-auth KVM entries: configuration as a value, every credential only as a Secret Manager reference. */
export function targetAuthKvmFile(c: PatternInput, folder: string, placeholder = false): GeneratedFile | null {
  const ta = c.patterns?.targetAuth;
  if (!ta) return null;
  const cfg = { mode: KVM_MODE[ta.mode], ...(ta.mode === 'OAUTH2_CC' ? { tokenUrl: placeholder ? `https://${PLACEHOLDER}-${folder}-token-url` : ta.tokenUrl, scope: ta.scope ?? '' } : {}), ...(ta.mode === 'API_KEY' ? { header: ta.header || 'x-api-key' } : {}) };
  const entries = [
    { name: c.proxyName, value: JSON.stringify(cfg) },
    ...NEEDED_CREDENTIALS[ta.mode].map((k) => {
      const ref = placeholder ? `projects/${PLACEHOLDER}/secrets/${PLACEHOLDER}-${folder}-${c.proxyName}-${k}/versions/latest` : ta.credentials.find((x) => x.key === k)?.secretRef;
      if (!ref) throw new Error(`Backend authentication ${k} has no Secret Manager reference`);
      return { name: `${c.proxyName}.${k}`, valueFrom: { secretManager: ref } };
    }),
  ];
  return {
    path: targetAuthKvmPath(folder, c.proxyName),
    ...(placeholder ? { ifMissing: true } : {}),
    content: JSON.stringify({ name: TARGET_AUTH_KVM, encrypted: true, entries }, null, 2) + '\n',
  };
}

// ---------------------------------------------------------------- usage index
/** Catalogue patterns a development request uses (F6 patterns + the platform ones chosen through other frameworks). */
export function patternsUsed(c: any): string[] {
  if (!c || typeof c !== 'object') return [];
  const used = new Set<string>(patternSharedFlows({ patterns: c.patterns, resources: Array.isArray(c.resources) ? c.resources : [] }));
  if (c.frameworks?.traffic) used.add('sf-traffic-policy-v1').add('sf-error-handler-v1');
  if (c.sqlInjection?.mode && c.sqlInjection.mode !== 'OFF') used.add('sf-sqli-protection-v1');
  if (Array.isArray(c.resources) && c.target) used.add('sf-target-response-v1');
  if (c.security?.profile) used.add('sf-security-baseline-v1').add('sf-authz-claim-match-v1');
  else if (c.security?.mtlsRequired && c.security?.certBinding) used.add('sf-mtls-cert-binding-v1');
  for (const k of ['preFlow', 'postFlow', 'targetPreFlow', 'targetPostFlow']) for (const sf of c.sharedFlows?.[k] ?? []) if (patternByName(sf)) used.add(sf);
  if (used.size) used.add('sf-error-handler-v1');
  used.add('sf-logging-v1');
  return [...used].sort();
}
/** Whether a request uses at least one selectable F6 pattern (reuse KPI). */
export const usesF6Pattern = (c: any) => patternsUsed(c).some((n) => BUILT_PATTERNS.includes(n));
