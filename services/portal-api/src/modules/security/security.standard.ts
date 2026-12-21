/**
 * F2 API Security Profiles – the standard.
 *
 *   profiles      a small set of approved security profiles; a proxy picks one instead of building its own security.
 *                 The STRUCTURE of a profile (mechanism, consumer types, mTLS, CORS rule) is fixed here; Security owns its
 *                 PARAMETERS in the portal (JWT issuer / JWKS per environment, algorithms, threat-protection ceilings, status).
 *   runtime       sf-security-baseline-v1 runs in the Pre-proxy flow hook (inside sf-hook-preproxy-v1) for every proxy. It
 *                 reads the proxy's entry from the environment KVM "security-profiles" and applies threat protection and
 *                 the profile's authentication. A proxy generated with a profile contains no authentication of its own:
 *                 its guard (FC-SecurityGuard) refuses the call unless the baseline applied exactly its profile.
 *   operations    required scopes per operation (from the OpenAPI security of the operation) and an optional token
 *                 claim ↔ path parameter check (BOLA) run in sf-authz-claim-match-v1, generated per operation flow.
 *   KVM entries   SETTINGS                       {requireProfile, unregisteredThreat}
 *                 P.<proxy>                       the resolved profile of the proxy for this environment, or an exception
 *   errors        system AUTH of the error framework (AUTH.MISSING_CREDENTIALS …)
 * Single sources: this file for the portal and the generator; sf-security-baseline-v1/resources/jsc/*.js for the runtime
 * (tested together: tests/security.test.ts).
 */
import type { ConsumerType, Role } from '../../types/domain';

export const SECURITY_SCHEMA = 'apim-security v1';
export const SECURITY_KVM = 'security-profiles';
export const SETTINGS_KEY = 'SETTINGS';
export const proxyKey = (proxy: string) => `P.${proxy}`;
export const BASELINE_FLOW = 'sf-security-baseline-v1';
export const AUTHZ_FLOW = 'sf-authz-claim-match-v1';
export const ERROR_SYSTEM = 'AUTH';
export const SEC_ARTIFACT = 'platform';
/** environment file the security pipeline applies (CONFIG_FOLDER = environment name, "prod" for production) */
export const envFilePath = (folder: string) => `security/environments/${folder}.json`;
/** approved exceptions, read by the quality gate in every pipeline (ci/scripts/quality-gates.js) */
export const EXCEPTIONS_FILE = 'security/exceptions.json';

// ---------------------------------------------------------------- roles
export const SEC_STAFF: Role[] = ['SECURITY', 'ARCHITECT', 'OPS', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER'];
/** Security owns the profiles, the environment settings and decides exceptions */
export const SEC_OWNERS: Role[] = ['SECURITY'];
/** deploy the baseline configuration to an environment */
export const SEC_DEPLOYERS: Role[] = ['SECURITY', 'OPS', 'ARCHITECT'];
/** request an exception */
export const EXCEPTION_REQUESTERS: Role[] = ['DEVELOPER', 'ARCHITECT', 'OPS'];

// ---------------------------------------------------------------- profiles
export const PROFILE_NAMES = ['internal-apikey', 'internal-jwt', 'partner-mtls-oauth', 'public-pkce', 'system-gcp'] as const;
export type ProfileName = (typeof PROFILE_NAMES)[number];
export type Mechanism = 'API_KEY' | 'OAUTH2_CC' | 'JWT' | 'GOOGLE_ID_TOKEN';
/** the development form's authType for each profile (kept for products, onboarding and the traffic framework) */
export type AuthType = 'API_KEY' | 'OAUTH2_CC' | 'JWT' | 'OAUTH2_AUTHCODE_JWT' | 'GOOGLE_ID_TOKEN';
export const JWT_ALGORITHMS = ['RS256', 'ES256'] as const;
export type JwtAlgorithm = (typeof JWT_ALGORITHMS)[number];

export const GOOGLE_ISSUER = 'https://accounts.google.com';
export const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';

/** Fixed structure of a profile. */
export interface ProfileStructure {
  name: ProfileName;
  title: string;
  consumer: string;
  consumerTypes: ConsumerType[];
  mechanism: Mechanism;
  authType: AuthType;
  /** mTLS at the load balancer (X-Client-Cert-Present) and certificate binding of the OAuth client */
  mtls: boolean;
  certBinding: boolean;
  /** CORS in the proxy: browser profiles require an explicit allow list, server profiles forbid CORS */
  cors: 'required' | 'forbidden' | 'optional';
  /** the mechanism carries scopes (OAuth / JWT): scopes per operation are enforced */
  scopes: boolean;
  /** issuer and JWKS come from the profile's parameters per environment (internal IdP); Google is fixed */
  idpParams: boolean;
  /** the proxy names its audience (JWT / Google ID token) */
  audience: 'required' | 'optional' | 'none';
  /** system-gcp: the proxy lists the service accounts allowed to call it */
  serviceAccounts: boolean;
  mechanisms: string;
}

export const PROFILE_STRUCTURE: Record<ProfileName, ProfileStructure> = {
  'internal-apikey': {
    name: 'internal-apikey', title: 'Internal – API key', consumer: 'Internal systems, low risk', consumerTypes: ['INTERNAL'],
    mechanism: 'API_KEY', authType: 'API_KEY', mtls: false, certBinding: false, cors: 'optional', scopes: false, idpParams: false, audience: 'none', serviceAccounts: false,
    mechanisms: 'VerifyAPIKey (x-api-key header); IP allow list optional',
  },
  'internal-jwt': {
    name: 'internal-jwt', title: 'Internal – corporate IdP JWT', consumer: 'Internal systems with the corporate IdP', consumerTypes: ['INTERNAL'],
    mechanism: 'JWT', authType: 'JWT', mtls: false, certBinding: false, cors: 'optional', scopes: true, idpParams: true, audience: 'required', serviceAccounts: false,
    mechanisms: 'VerifyJWT: JWKS (cached), iss / aud / exp / nbf, RS256 or ES256 only',
  },
  'partner-mtls-oauth': {
    name: 'partner-mtls-oauth', title: 'Partner – mTLS + OAuth client credentials', consumer: 'Partners / external B2B', consumerTypes: ['PARTNER', 'EXTERNAL'],
    mechanism: 'OAUTH2_CC', authType: 'OAUTH2_CC', mtls: true, certBinding: true, cors: 'forbidden', scopes: true, idpParams: false, audience: 'none', serviceAccounts: false,
    mechanisms: 'mTLS at the load balancer + OAuth 2.0 client credentials + certificate binding (sf-mtls-cert-binding-v1)',
  },
  'public-pkce': {
    name: 'public-pkce', title: 'Public – browser / mobile (PKCE)', consumer: 'Browser and mobile apps', consumerTypes: ['BROWSER_APP'],
    mechanism: 'JWT', authType: 'OAUTH2_AUTHCODE_JWT', mtls: false, certBinding: false, cors: 'required', scopes: true, idpParams: true, audience: 'required', serviceAccounts: false,
    mechanisms: 'OAuth 2.0 authorization code + PKCE at the IdP → JWT verified at the gateway; strict CORS allow list',
  },
  'system-gcp': {
    name: 'system-gcp', title: 'System – Google Cloud workload', consumer: 'GCP workloads (service accounts)', consumerTypes: ['INTERNAL'],
    mechanism: 'GOOGLE_ID_TOKEN', authType: 'GOOGLE_ID_TOKEN', mtls: false, certBinding: false, cors: 'forbidden', scopes: false, idpParams: false, audience: 'required', serviceAccounts: true,
    mechanisms: 'Google ID token (RS256, issuer accounts.google.com, audience of the API) + allowed service accounts',
  },
};

/** Parameters of a profile, owned by Security (stored in security_profiles.params). */
export interface ProfileParams {
  jwt: {
    algorithms: JwtAlgorithm[];
    /** per environment (portal environment name, "prod" for production) */
    issuer: Record<string, string>;
    jwksUri: Record<string, string>;
  };
  threat: {
    /** ceiling of the request payload; a proxy may only set a lower limit */
    maxPayloadKb: number;
    json: boolean;
    xml: boolean;
    /** injection patterns in path and query string */
    regex: boolean;
  };
}

export const DEFAULT_PARAMS = (name: ProfileName): ProfileParams => ({
  jwt: { algorithms: ['RS256'], issuer: {}, jwksUri: {} },
  threat: { maxPayloadKb: name === 'public-pkce' ? 256 : 1024, json: true, xml: true, regex: true },
});

/** Pre-selected profile per consumer type (the developer may choose another allowed one). */
export const DEFAULT_PROFILE_FOR: Record<ConsumerType, ProfileName> = {
  INTERNAL: 'internal-apikey',
  PARTNER: 'partner-mtls-oauth',
  EXTERNAL: 'partner-mtls-oauth',
  BROWSER_APP: 'public-pkce',
};
export const profilesFor = (ct: ConsumerType) => PROFILE_NAMES.filter((p) => PROFILE_STRUCTURE[p].consumerTypes.includes(ct));
export const isProfileName = (v: unknown): v is ProfileName => typeof v === 'string' && (PROFILE_NAMES as readonly string[]).includes(v);

/** Problems with a profile's parameters (Security edits them). */
export function paramsProblems(name: ProfileName, p: ProfileParams, environments: string[]): string[] {
  const out: string[] = [];
  const s = PROFILE_STRUCTURE[name];
  if (!p.jwt.algorithms.length) out.push('at least one JWT algorithm');
  if (p.jwt.algorithms.some((a) => !(JWT_ALGORITHMS as readonly string[]).includes(a))) out.push(`JWT algorithms: only ${JWT_ALGORITHMS.join(', ')}`);
  if (p.threat.maxPayloadKb < 1 || p.threat.maxPayloadKb > 10240) out.push('payload ceiling 1–10240 KB');
  for (const k of ['issuer', 'jwksUri'] as const)
    for (const [env, url] of Object.entries(p.jwt[k])) {
      if (!environments.includes(env)) out.push(`${k}: unknown environment ${env}`);
      if (url && !/^https:\/\/[^\s/$.?#][^\s]*$/i.test(url)) out.push(`${k} of ${env} must be an https URL`);
    }
  if (!s.idpParams && (Object.keys(p.jwt.issuer).length || Object.keys(p.jwt.jwksUri).length)) out.push(`${name} does not use an IdP issuer / JWKS`);
  return out;
}

/** The environments where an IdP profile is not usable yet (issuer or JWKS missing). */
export const missingIdp = (name: ProfileName, p: ProfileParams, environments: string[]) =>
  PROFILE_STRUCTURE[name].idpParams ? environments.filter((e) => !p.jwt.issuer[e] || !p.jwt.jwksUri[e]) : [];

// ---------------------------------------------------------------- what a proxy declares (development request)
export interface ProxySecurity {
  proxyName: string;
  consumerType: ConsumerType;
  profile: ProfileName;
  /** JWT / Google ID token audience of this API */
  audience?: string;
  /** system-gcp: service accounts allowed to call */
  serviceAccounts?: string[];
  /** API-wide scopes (every operation) */
  scopes: string[];
  mtlsRequired: boolean;
  certBinding: boolean;
  corsEnabled: boolean;
  corsOrigins: string[];
  frameworkAuth: boolean;
  threat: { json: boolean; maxPayloadKb: number };
  claimMatches: { operationId: string; path: string; claim: string; param: string }[];
}

const SA_RE = /^[a-z][a-z0-9-]{4,61}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$|^[0-9]+-compute@developer\.gserviceaccount\.com$/;
export const CLAIM_RE = /^[A-Za-z_][A-Za-z0-9_.:-]{0,63}$/;

/** Rules a proxy must meet for its profile (development form, provisioning). Static: no database needed. */
export function proxyProblems(x: ProxySecurity): { path: string; message: string }[] {
  const s = PROFILE_STRUCTURE[x.profile];
  const out: { path: string; message: string }[] = [];
  const add = (path: string, message: string) => out.push({ path, message });
  if (!s.consumerTypes.includes(x.consumerType)) add('security.profile', `${x.profile} is for ${s.consumerTypes.join(' / ')} consumers (this API: ${x.consumerType}); use ${profilesFor(x.consumerType).join(' or ') || 'another profile'}`);
  if (x.frameworkAuth) add('frameworks.auth', 'With a security profile the baseline authenticates; switch the authentication framework (SF-AUTH) off');
  if (s.mtls && !x.mtlsRequired) add('security.mtlsRequired', `${x.profile} requires mTLS`);
  if (!s.mtls && x.mtlsRequired) add('security.mtlsRequired', `${x.profile} does not use mTLS – choose partner-mtls-oauth`);
  if (s.certBinding && !x.certBinding) add('security.certBinding', `${x.profile} requires certificate binding`);
  if (s.cors === 'required' && (!x.corsEnabled || !x.corsOrigins.length)) add('cors.allowOrigins', `${x.profile} requires CORS with an explicit list of allowed origins`);
  if (s.cors === 'forbidden' && x.corsEnabled) add('cors.enabled', `${x.profile} is for server-to-server calls: CORS is not allowed`);
  if (x.corsOrigins.some((o) => o.includes('*'))) add('cors.allowOrigins', 'Wildcard origins are not allowed');
  if (s.audience === 'required' && !x.audience) add('security.audience', `${x.profile} needs the audience (aud) of this API`);
  if (s.audience === 'none' && x.audience) add('security.audience', `${x.profile} does not use an audience`);
  if (s.serviceAccounts) {
    if (!x.serviceAccounts?.length) add('security.serviceAccounts', 'List the service accounts allowed to call this API');
    for (const sa of x.serviceAccounts ?? []) if (!SA_RE.test(sa)) add('security.serviceAccounts', `${sa} is not a service account e-mail`);
  } else if (x.serviceAccounts?.length) add('security.serviceAccounts', `${x.profile} does not use service accounts`);
  if (!s.scopes && x.scopes.length) add('security.scopes', `${x.profile} carries no scopes (${s.mechanism})`);
  for (const c of x.claimMatches) {
    if (!s.scopes) add(`resources.${c.operationId}.claimMatch`, `${x.profile} carries no token claims: an object-level check needs a JWT or OAuth profile`);
    if (!CLAIM_RE.test(c.claim)) add(`resources.${c.operationId}.claimMatch`, `invalid claim name ${c.claim}`);
    if (!c.path.includes(`{${c.param}}`)) add(`resources.${c.operationId}.claimMatch`, `{${c.param}} is not a parameter of ${c.path}`);
  }
  return out;
}

// ---------------------------------------------------------------- scopes from the OpenAPI document
const SCOPED_TYPES = ['oauth2', 'openIdConnect'];

/**
 * Scopes an operation requires: the scopes of the first security requirement of the operation (or of the document)
 * that names an OAuth 2.0 / OpenID Connect scheme. All of them are required (AND).
 */
export function operationScopes(spec: any, path: string, verb: string): string[] {
  const schemes = spec?.components?.securitySchemes ?? {};
  const op = spec?.paths?.[path]?.[verb.toLowerCase()];
  const reqs: any[] = Array.isArray(op?.security) ? op.security : Array.isArray(spec?.security) ? spec.security : [];
  for (const r of reqs) {
    if (!r || typeof r !== 'object') continue;
    const scoped = Object.entries<any>(r).filter(([name]) => SCOPED_TYPES.includes(schemes[name]?.type));
    if (scoped.length) return [...new Set(scoped.flatMap(([, v]) => (Array.isArray(v) ? v.map(String) : [])))].filter((s) => /^[\x21\x23-\x5B\x5D-\x7E]+$/.test(s));
  }
  return [];
}

// ---------------------------------------------------------------- KVM entries
export interface EnvironmentSettings {
  environment: string;
  /** reject calls to proxies without a profile (and without a valid exception): AUTH.PROFILE_MISSING */
  requireProfile: boolean;
  /** apply the baseline threat protection to proxies without a profile */
  unregisteredThreat: boolean;
  /** payload ceiling for proxies without a profile when unregisteredThreat is on */
  unregisteredMaxPayloadKb: number;
  version: number;
}
export const DEFAULT_SETTINGS = (environment: string): EnvironmentSettings => ({ environment, requireProfile: false, unregisteredThreat: false, unregisteredMaxPayloadKb: 10240, version: 0 });

export interface ProxyEntry {
  schema: string;
  profile: ProfileName;
  version: number;
  mechanism: Mechanism;
  mtls: boolean;
  certBinding: boolean;
  cors: boolean;
  scopes: string[];
  jwt?: { issuer: string; jwksUri: string; audience: string; algorithms: JwtAlgorithm[] };
  google?: { audience: string; serviceAccounts: string[] };
  threat: { json: boolean; xml: boolean; regex: boolean; maxPayloadBytes: number };
}
export interface ExceptionEntry {
  schema: string;
  exception: true;
  rule: string;
  validTo: string;
}

/** The KVM value of a proxy in one environment. Throws when the environment cannot serve the profile (IdP missing). */
export function proxyEntry(x: ProxySecurity, params: ProfileParams, version: number, env: string): ProxyEntry {
  const s = PROFILE_STRUCTURE[x.profile];
  const entry: ProxyEntry = {
    schema: SECURITY_SCHEMA,
    profile: x.profile,
    version,
    mechanism: s.mechanism,
    mtls: s.mtls,
    certBinding: s.certBinding,
    cors: x.corsEnabled,
    scopes: s.scopes ? [...x.scopes] : [],
    threat: {
      json: x.threat.json && params.threat.json,
      xml: params.threat.xml,
      regex: params.threat.regex,
      maxPayloadBytes: Math.min(x.threat.maxPayloadKb, params.threat.maxPayloadKb) * 1024,
    },
  };
  if (s.mechanism === 'JWT') {
    const issuer = params.jwt.issuer[env];
    const jwksUri = params.jwt.jwksUri[env];
    if (!issuer || !jwksUri) throw new Error(`${x.profile}: no IdP issuer / JWKS for ${env} (Security → Profiles)`);
    entry.jwt = { issuer, jwksUri, audience: x.audience ?? '', algorithms: [...params.jwt.algorithms] };
  }
  if (s.mechanism === 'GOOGLE_ID_TOKEN') entry.google = { audience: x.audience ?? '', serviceAccounts: [...(x.serviceAccounts ?? [])] };
  return entry;
}

export const exceptionEntry = (rule: string, validTo: string): ExceptionEntry => ({ schema: SECURITY_SCHEMA, exception: true, rule, validTo });
export const settingsEntry = (s: EnvironmentSettings) => ({
  schema: SECURITY_SCHEMA,
  requireProfile: s.requireProfile,
  unregisteredThreat: s.unregisteredThreat,
  maxPayloadBytes: s.unregisteredMaxPayloadKb * 1024,
  version: s.version,
});

// ---------------------------------------------------------------- exceptions
export const EXCEPTION_RULES = {
  NO_PROFILE: 'The proxy has no security profile (it keeps its own authentication, or is a platform proxy)',
  OWN_AUTH: 'The proxy contains its own authentication policy next to the baseline',
  OTHER: 'Another deviation from the security profile standard',
} as const;
export type ExceptionRule = keyof typeof EXCEPTION_RULES;
export const MAX_EXCEPTION_DAYS = 180;

// ---------------------------------------------------------------- errors (system AUTH)
export const AUTH_ERRORS: { code: string; status: number; reason: string; message: string }[] = [
  { code: 'MISSING_CREDENTIALS', status: 401, reason: 'UNAUTHORIZED', message: 'No credentials were sent. Send the API key or the access token the API requires.' },
  { code: 'INVALID_API_KEY', status: 401, reason: 'UNAUTHORIZED', message: 'The API key is not valid.' },
  { code: 'INVALID_TOKEN', status: 401, reason: 'UNAUTHORIZED', message: 'The access token is not valid.' },
  { code: 'TOKEN_EXPIRED', status: 401, reason: 'UNAUTHORIZED', message: 'The access token has expired. Get a new token and try again.' },
  { code: 'CERT_REQUIRED', status: 401, reason: 'UNAUTHORIZED', message: 'A client certificate (mTLS) is required for this API.' },
  { code: 'FORBIDDEN', status: 403, reason: 'FORBIDDEN', message: 'Your application is not allowed to call this API or resource.' },
  { code: 'INSUFFICIENT_SCOPE', status: 403, reason: 'FORBIDDEN', message: 'The access token does not have the scope this operation requires.' },
  { code: 'OBJECT_FORBIDDEN', status: 403, reason: 'FORBIDDEN', message: 'You are not allowed to access this object.' },
  { code: 'PROFILE_MISSING', status: 403, reason: 'FORBIDDEN', message: 'This API has no security profile in this environment. Contact the API team.' },
  { code: 'PAYLOAD_TOO_LARGE', status: 413, reason: 'PAYLOAD_TOO_LARGE', message: 'The request payload is larger than this API allows.' },
  { code: 'THREAT_DETECTED', status: 400, reason: 'BAD_REQUEST', message: 'The request was rejected by the threat protection (structure or content not allowed).' },
  { code: 'BASELINE_NOT_APPLIED', status: 503, reason: 'SERVICE_UNAVAILABLE', message: 'The security baseline is not active for this API in this environment. Contact the API team.' },
];

// ---------------------------------------------------------------- OWASP API Security Top 10 (2023) control matrix
export const OWASP_TOP10: { id: string; risk: string; controls: string[]; owner: string }[] = [
  { id: 'API1', risk: 'Broken object level authorization', controls: ['sf-authz-claim-match-v1: token claim = object id from the path (generated per operation)', 'backend check of object ownership (X-Apim-Subject / X-Apim-Client-Id headers)'], owner: 'DEV, SEC' },
  { id: 'API2', risk: 'Broken authentication', controls: ['security profiles applied by sf-security-baseline-v1 in the Pre-proxy flow hook', 'proxy guard: no call without the baseline', 'mTLS + certificate binding for partners'], owner: 'SEC, ARCH' },
  { id: 'API3', risk: 'Broken object property level authorization', controls: ['OAS request validation (additionalProperties false)', 'F3 response filtering (data governance)'], owner: 'DES, DEV' },
  { id: 'API4', risk: 'Unrestricted resource consumption', controls: ['F4 quotas and spike arrest per consumer', 'payload ceiling and JSON / XML threat protection in the baseline'], owner: 'ARCH, OPS' },
  { id: 'API5', risk: 'Broken function level authorization', controls: ['required scopes per operation from the OpenAPI security (generated)', 'API product operations per consumer'], owner: 'DES, DEV' },
  { id: 'API6', risk: 'Unrestricted access to sensitive business flows', controls: ['F4 resource-level limits for heavy / sensitive operations', 'Advanced API Security abuse detection (Advanced)'], owner: 'PO, SEC' },
  { id: 'API7', risk: 'Server side request forgery', controls: ['target servers per environment only (F7), no URL from the request', 'governance rule: no callback URLs without allow list'], owner: 'ARCH, DEV' },
  { id: 'API8', risk: 'Security misconfiguration', controls: ['flow hook + baseline in every proxy', 'quality gate "security": no own authentication next to the baseline, no proxy without authentication', 'security response headers'], owner: 'SEC, OPS' },
  { id: 'API9', risk: 'Improper inventory management', controls: ['portal catalogue and release record (F8)', 'security coverage page: every deployed proxy and its profile'], owner: 'ARCH' },
  { id: 'API10', risk: 'Unsafe consumption of APIs', controls: ['TLS to backends, backend credentials from Secret Manager (F7)', 'response validation for third-party backends (F9)'], owner: 'DEV, ARCH' },
];
