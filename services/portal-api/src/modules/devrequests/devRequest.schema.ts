import { isIPv4 } from 'node:net';
import { z } from 'zod';
import { propertySetProblems } from '../config/config.files';
import { CLAIM_RE, PROFILE_NAMES, PROFILE_STRUCTURE, proxyProblems, type ProxySecurity } from '../security/security.standard';
import { CREDENTIAL_KEYS, IDEM_TTL, patternProblems, TARGET_AUTH_MODES } from '../patterns/patterns.standard';
import { SqlInjectionConfig } from '../sqli/sqli.schema';
import { requestProblems as sqliProblems } from '../sqli/sqli.standard';
import { TargetResponseConfig } from '../targetresponse/targetresponse.schema';
import { responseProblems } from '../targetresponse/targetresponse.standard';

/** CORS values used when the developer does not choose others (apigeelint rejects empty elements) */
export const DEFAULT_CORS_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
export const DEFAULT_CORS_HEADERS = ['authorization', 'content-type', 'x-correlation-id'];

const ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;
const isIpv4Cidr = (v: string) => {
  const [ip, mask, ...rest] = v.split('/');
  return rest.length === 0 && isIPv4(ip) && (mask === undefined || (/^\d{1,2}$/.test(mask) && Number(mask) <= 32));
};

const NAME = /^[a-z][a-z0-9-]{2,62}$/;
const name = (what: string) => z.string().regex(NAME, `${what} must be lowercase kebab-case, 3-63 chars`);

const TIME_UNIT = z.enum(['minute', 'hour', 'day', 'month']);
/** F4: a quota (count per interval) and / or a spike arrest rate – the shape of the traffic framework's limits */
export const QuotaConfig = z.object({ limit: z.number().int().positive(), interval: z.number().int().positive().default(1), timeUnit: TIME_UNIT });
export const SPIKE_RATE = /^[1-9]\d{0,6}(ps|pm)$/;
export const LimitConfig = z.object({ quota: QuotaConfig.optional(), spike: z.string().regex(SPIKE_RATE, 'e.g. 50ps or 600pm').optional() });
/** F4: default (every consumer) and ceiling (highest value a consumer override may get) of one level */
export const LevelLimitsConfig = z.object({ default: LimitConfig.optional(), ceiling: LimitConfig.optional() });

/** Target path: where the resource is served on its backend; Apigee appends the resource path (proxy.pathsuffix). */
const TARGET_PATH = /^\/[A-Za-z0-9._~\-\/]*$/;

/**
 * Target endpoint of one resource: the backend (target server) and the path on it. Every enabled resource gets a
 * dedicated TargetEndpoint in the proxy and a RouteRule (path + verb) to it. Without it the resource uses the default
 * target (server and base path of "target").
 */
export const ResourceTargetConfig = z.object({
  serverName: name('Target server name'),
  path: z.string().regex(TARGET_PATH, 'Target path such as /crm/api (no query, no spaces)').default('/'),
  connectTimeoutMs: z.number().int().min(100).max(120000).optional(),
  ioTimeoutMs: z.number().int().min(100).max(600000).optional(),
  /** own response rules; without them those of its target server apply */
  response: TargetResponseConfig.optional(),
});

export const ResourceConfig = z.object({
  path: z.string(),
  verb: z.string(),
  operationId: z.string(),
  enabled: z.boolean().default(true),
  /** optional per-resource quota override (e.g. expensive search operations) – Policy mode only (no traffic framework) */
  quotaOverride: z.object({ limit: z.number().int().positive(), interval: z.number().int().positive(), timeUnit: TIME_UNIT }).optional(),
  /** dedicated target endpoint of this resource (backend server + path) */
  target: ResourceTargetConfig.optional(),
  /** F4 traffic framework: resource default / ceiling per consumer (counter <client_id>:<proxy>:<operationId>) */
  limits: LevelLimitsConfig.optional(),
  mediationNotes: z.string().max(2000).optional(),
  /**
   * F2: object-level authorization (OWASP API1): the token claim must equal the path parameter, checked by
   * sf-authz-claim-match-v1 in the operation flow. Needs a JWT / OAuth security profile.
   */
  claimMatch: z.object({ claim: z.string().regex(CLAIM_RE, 'Claim name'), param: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/, 'Path parameter name') }).optional(),
});

export const ConsumerConfig = z.object({
  kind: z.enum(['DEVELOPER', 'APP_GROUP']).describe('Developer App vs AppGroup (company) App in Apigee X'),
  consumerName: z.string().min(2),
  developerEmail: z.string().email().optional(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  appGroupName: name('AppGroup name').optional(),
  appName: name('App name'),
  callbackUrl: z.string().url().optional(),
  certFingerprint: z.string().regex(/^[A-Fa-f0-9:]{64,95}$/, 'SHA-256 fingerprint').optional(),
  attributes: z.record(z.string()).default({}),
});

/** A backend the proxy calls: one Apigee TargetServer per environment (targetservers/<env>/<name>.json). */
const targetServerFields = {
  serverName: name('Target server name'),
  isNew: z.boolean().default(true),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(443),
  sslEnabled: z.boolean().default(true),
  mtls: z.object({ keystore: z.string(), keyAlias: z.string(), truststore: z.string() }).optional(),
};
export const TargetServerConfig = z.object({
  ...targetServerFields,
  /** how this backend reports success and errors; without it the default target's rules apply */
  response: TargetResponseConfig.optional(),
});
export type TargetServerConfig = z.infer<typeof TargetServerConfig>;

export const KvmConfig = z.object({
  name: name('KVM name'),
  isNew: z.boolean().default(true),
  encrypted: z.boolean().default(true),
  entries: z
    .array(
      z.object({
        key: z.string().min(1),
        value: z.string().default(''), // blanked for secret entries once moved to Secret Manager
        secret: z.boolean().default(false),
        secretRef: z.string().optional(), // Secret Manager version resource name
      }),
    )
    .default([]),
});

/**
 * F7: environment property set – non-secret settings the proxy reads as propertyset.<name>.<key>. The values here are
 * for the dev environment; the other environments get CHANGE-ME placeholders, filled in Configuration → API configuration.
 */
export const PropertySetConfig = z.object({
  name: z.string().min(2).max(63),
  entries: z.array(z.object({ key: z.string().min(1).max(100), value: z.string().max(1000).default('') })).max(200).default([]),
});

export const DevRequestConfig = z
  .object({
    proxyName: name('Proxy name'),
    basePath: z.string().regex(/^\/[a-z0-9\-/]+\/v\d+$/, 'basePath must look like /domain-resource/v1'),
    description: z.string().max(500).optional(),
    consumerType: z.enum(['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP']),
    resources: z.array(ResourceConfig).min(1),

    security: z.object({
      authType: z.enum(['OAUTH2_CC', 'API_KEY', 'JWT', 'OAUTH2_AUTHCODE_JWT', 'GOOGLE_ID_TOKEN']),
      /**
       * F2: the security profile. The proxy then contains no authentication of its own: sf-security-baseline-v1 applies
       * the profile from the Pre-proxy flow hook and the proxy refuses calls the baseline did not authenticate.
       */
      profile: z.enum(PROFILE_NAMES).optional(),
      /** F2: audience (aud) of this API – JWT profiles and system-gcp */
      audience: z.string().min(3).max(300).optional(),
      /** F2 system-gcp: service accounts allowed to call */
      serviceAccounts: z.array(z.string()).max(50).default([]),
      mtlsRequired: z.boolean().default(false),
      scopes: z.array(z.string()).default([]),
      jwt: z.object({ issuer: z.string().url(), audience: z.string(), jwksUri: z.string().url() }).optional(),
      certBinding: z.boolean().default(true).describe('bind OAuth client to the mTLS client certificate fingerprint'),
    }),

    traffic: z.object({
      spikeArrest: z.string().regex(/^\d+(ps|pm)$/, 'e.g. 30ps or 600pm').default('30ps'),
      quota: z.object({ limit: z.number().int().positive(), interval: z.number().int().positive().default(1), timeUnit: z.enum(['minute', 'hour', 'day', 'month']) }),
      /** F4: tier of the API product (Traffic & consumption → Tiers); the form copies its quota into "quota" */
      tier: z.string().regex(/^[A-Z][A-Z0-9_]{1,29}$/).optional(),
      /** F4: product-level spike arrest default per consumer (product attribute traffic.spike, usually the tier's) */
      productSpike: z.string().regex(SPIKE_RATE, 'e.g. 50ps or 600pm').optional(),
      /** F4: proxy default and ceiling per consumer (counter <client_id>:<proxy>) – start of the proxy limits (X.<proxy>) */
      proxyLimits: LevelLimitsConfig.optional(),
    }),

    cors: z.object({
      enabled: z.boolean().default(false),
      allowOrigins: z.array(z.string()).default([]),
      allowMethods: z.array(z.string()).default(DEFAULT_CORS_METHODS),
      allowHeaders: z.array(z.string()).default(DEFAULT_CORS_HEADERS),
      maxAgeSec: z.number().int().default(3600),
    }),

    /** use the platform shared flow (framework) instead of the generated policy; settings go to the framework's KVM */
    frameworks: z
      .object({
        spikeArrest: z.boolean().default(false),
        auth: z.boolean().default(false),
        quota: z.boolean().default(false),
        cors: z.boolean().default(false),
        /** F4: sf-traffic-policy-v1 enforces product / proxy / resource limits per consumer (traffic-limits KVM) */
        traffic: z.boolean().default(false),
      })
      .default({}),

    ipAllowlist: z.object({ enabled: z.boolean().default(false), cidrs: z.array(z.string()).default([]) }),

    threatProtection: z.object({
      json: z.boolean().default(true),
      maxPayloadKb: z.number().int().positive().default(512),
      oasValidation: z.boolean().default(true),
    }),

    /** SQL injection protection (sf-sqli-protection-v1): off, the general settings, or this proxy's own locations and names */
    sqlInjection: SqlInjectionConfig,

    /**
     * Default target: the API's main backend, its default TargetEndpoint (fallback route) and the backend authentication
     * every TargetEndpoint of the proxy uses. Resources point at it or at one of "targetServers".
     */
    target: z.object({
      ...targetServerFields,
      basePath: z.string().default('/'),
      connectTimeoutMs: z.number().int().default(5000),
      ioTimeoutMs: z.number().int().default(30000),
      backendAuth: z.enum(['NONE', 'GOOGLE_ID_TOKEN', 'GOOGLE_ACCESS_TOKEN', 'BASIC_FROM_KVM', 'API_KEY_FROM_KVM']).default('NONE'),
      backendAuthKvm: z.string().optional(),
      /** how the backend reports success and errors (sf-target-response-v1 checks every answer) */
      response: TargetResponseConfig.default({}),
    }),

    /** further backends of this API – resources choose theirs in resources[].target.serverName */
    targetServers: z.array(TargetServerConfig).max(20).default([]),

    kvms: z.array(KvmConfig).default([]),

    /** F7: environment property sets (non-secret settings) */
    propertySets: z.array(PropertySetConfig).default([]),

    sharedFlows: z.object({
      preFlow: z.array(z.string()).default([]),
      postFlow: z.array(z.string()).default([]),
      targetPreFlow: z.array(z.string()).default([]),
      targetPostFlow: z.array(z.string()).default([]),
      /** new shared flows requested -> scaffolded in the repo with their own pipeline */
      newSharedFlows: z.array(z.object({ name: name('Shared flow name'), description: z.string().optional() })).default([]),
    }),

    /**
     * F6: catalogue patterns the generator inserts as FlowCallouts with parameters. Credentials of the backend
     * authentication are moved to Secret Manager on submit (like secret KVM entries); only references are kept.
     */
    patterns: z
      .object({
        targetAuth: z
          .object({
            mode: z.enum(TARGET_AUTH_MODES),
            tokenUrl: z.string().max(500).optional(),
            scope: z.string().max(500).optional(),
            header: z.string().max(64).optional(),
            credentials: z.array(z.object({ key: z.enum(CREDENTIAL_KEYS), value: z.string().max(4000).default(''), secretRef: z.string().max(300).optional() })).max(5).default([]),
          })
          .optional(),
        cache: z.object({ operations: z.array(z.object({ operationId: z.string(), ttlSec: z.number().int() })).max(100).default([]) }).optional(),
        idempotency: z
          .object({ operations: z.array(z.string()).max(100).default([]), ttlSec: z.number().int().default(IDEM_TTL.default), required: z.boolean().default(false) })
          .optional(),
      })
      .default({}),

    consumers: z.array(ConsumerConfig).min(1, 'At least one consumer is required'),

    product: z.object({
      name: name('Product name'),
      displayName: z.string().min(3),
      approvalType: z.enum(['auto', 'manual']).default('manual'),
      environments: z.array(z.string()).default(['dev']),
    }),
  })
  .superRefine((c, ctx) => {
    // ---- Security governance enforced at development time (docs/06-security-guidelines.md §2) ----
    if (['EXTERNAL', 'PARTNER'].includes(c.consumerType)) {
      if (!c.security.mtlsRequired) ctx.addIssue({ code: 'custom', path: ['security', 'mtlsRequired'], message: 'External/partner consumers require mTLS' });
      if (c.security.authType !== 'OAUTH2_CC') ctx.addIssue({ code: 'custom', path: ['security', 'authType'], message: 'External/partner consumers require OAuth 2.0 client credentials' });
      for (const [i, cons] of c.consumers.entries())
        if (c.security.certBinding && !cons.certFingerprint)
          ctx.addIssue({ code: 'custom', path: ['consumers', i, 'certFingerprint'], message: 'Client certificate fingerprint is required for certificate-bound tokens' });
    }
    if (c.consumerType === 'BROWSER_APP') {
      if (c.security.authType !== 'OAUTH2_AUTHCODE_JWT') ctx.addIssue({ code: 'custom', path: ['security', 'authType'], message: 'Browser/app consumers must use OAuth2 authorization code + PKCE (JWT validated at the proxy)' });
      if (!c.cors.enabled || c.cors.allowOrigins.length === 0) ctx.addIssue({ code: 'custom', path: ['cors'], message: 'Browser consumers require CORS with explicit allowed origins' });
      if (c.cors.allowOrigins.includes('*')) ctx.addIssue({ code: 'custom', path: ['cors', 'allowOrigins'], message: 'Wildcard origin is not allowed' });
    }
    // ---- F2 security profile: structure fixed by the profile; without a profile the proxy authenticates itself ----
    const profile = c.security.profile;
    if (profile) {
      const s = PROFILE_STRUCTURE[profile];
      if (c.security.authType !== s.authType)
        ctx.addIssue({ code: 'custom', path: ['security', 'authType'], message: `${profile} uses ${s.authType}` });
      for (const p of proxyProblems(proxySecurityOf(c as DevRequestConfig)!))
        ctx.addIssue({ code: 'custom', path: p.path.split('.'), message: p.message });
    } else {
      if (c.security.authType === 'GOOGLE_ID_TOKEN') ctx.addIssue({ code: 'custom', path: ['security', 'profile'], message: 'Google ID tokens are verified by the system-gcp security profile only' });
      if (c.resources.some((r) => r.claimMatch)) ctx.addIssue({ code: 'custom', path: ['resources'], message: 'Object-level checks (claim match) need a security profile' });
      if (c.security.serviceAccounts.length) ctx.addIssue({ code: 'custom', path: ['security', 'serviceAccounts'], message: 'Service accounts are used by the system-gcp security profile only' });
    }
    if (!profile && ['JWT', 'OAUTH2_AUTHCODE_JWT'].includes(c.security.authType) && !c.security.jwt)
      ctx.addIssue({ code: 'custom', path: ['security', 'jwt'], message: 'issuer, audience and jwksUri are required for JWT validation' });
    if (!c.target.sslEnabled && c.target.port === 443) ctx.addIssue({ code: 'custom', path: ['target', 'sslEnabled'], message: 'Port 443 implies TLS' });
    if (!c.target.sslEnabled) ctx.addIssue({ code: 'custom', path: ['target', 'sslEnabled'], message: 'Southbound TLS is mandatory' });
    if (['BASIC_FROM_KVM', 'API_KEY_FROM_KVM'].includes(c.target.backendAuth) && !c.target.backendAuthKvm)
      ctx.addIssue({ code: 'custom', path: ['target', 'backendAuthKvm'], message: 'KVM name holding backend credentials is required' });
    // ---- target endpoint per resource: every server once, southbound TLS, each resource on a declared server ----
    const servers = new Set([c.target.serverName]);
    for (const [i, t] of c.targetServers.entries()) {
      if (servers.has(t.serverName)) ctx.addIssue({ code: 'custom', path: ['targetServers', i, 'serverName'], message: `Target server "${t.serverName}" appears twice` });
      servers.add(t.serverName);
      if (!t.sslEnabled) ctx.addIssue({ code: 'custom', path: ['targetServers', i, 'sslEnabled'], message: 'Southbound TLS is mandatory' });
    }
    for (const [i, r] of c.resources.entries())
      if (r.target && !servers.has(r.target.serverName))
        ctx.addIssue({ code: 'custom', path: ['resources', i, 'target', 'serverName'], message: `${r.operationId}: target server "${r.target.serverName}" is not declared (default target or additional target servers)` });
    const used = new Set(c.resources.filter((r) => r.enabled).map((r) => r.target?.serverName ?? c.target.serverName));
    for (const [i, t] of c.targetServers.entries())
      if (!used.has(t.serverName)) ctx.addIssue({ code: 'custom', path: ['targetServers', i], message: `Target server "${t.serverName}" is not used by any resource – remove it or choose it for a resource` });
    // ---- backend response rules (default target, additional servers, resources) ----
    const rules = [
      { path: ['target', 'response'], r: c.target.response },
      ...c.targetServers.map((t, i) => ({ path: ['targetServers', i, 'response'], r: t.response })),
      ...c.resources.map((x, i) => ({ path: ['resources', i, 'target', 'response'], r: x.enabled ? x.target?.response : undefined })),
    ];
    for (const { path, r } of rules) if (r) for (const p of responseProblems(r)) ctx.addIssue({ code: 'custom', path: [...path, ...p.path.split('.')], message: p.message });
    if (c.cors.enabled) {
      for (const f of ['allowOrigins', 'allowMethods', 'allowHeaders'] as const)
        if (c.cors[f].length === 0) ctx.addIssue({ code: 'custom', path: ['cors', f], message: 'Provide at least one value when CORS is enabled' });
      for (const o of c.cors.allowOrigins)
        if (!ORIGIN.test(o)) ctx.addIssue({ code: 'custom', path: ['cors', 'allowOrigins'], message: `"${o}" is not a valid origin, use e.g. https://app.example.com` });
    }
    if (c.ipAllowlist.enabled)
      for (const cidr of c.ipAllowlist.cidrs)
        if (!isIpv4Cidr(cidr)) ctx.addIssue({ code: 'custom', path: ['ipAllowlist', 'cidrs'], message: `"${cidr}" is not a valid IPv4 address or CIDR range` });
    if (c.ipAllowlist.enabled && c.ipAllowlist.cidrs.length === 0) ctx.addIssue({ code: 'custom', path: ['ipAllowlist', 'cidrs'], message: 'Provide at least one CIDR' });
    for (const [i, cons] of c.consumers.entries()) {
      if (cons.kind === 'DEVELOPER' && !cons.developerEmail) ctx.addIssue({ code: 'custom', path: ['consumers', i, 'developerEmail'], message: 'Developer email is required' });
      if (cons.kind === 'APP_GROUP' && !cons.appGroupName) ctx.addIssue({ code: 'custom', path: ['consumers', i, 'appGroupName'], message: 'AppGroup name is required' });
    }
    // ---- Frameworks (platform shared flows) must give at least the protection of the policy they replace ----
    if (c.frameworks.auth) {
      const fail = (message: string) => ctx.addIssue({ code: 'custom', path: ['frameworks', 'auth'], message });
      if (!['API_KEY', 'OAUTH2_CC'].includes(c.security.authType)) fail('The authentication framework (SF-AUTH) supports API key and OAuth client credentials only');
      if (['EXTERNAL', 'PARTNER'].includes(c.consumerType)) fail('External/partner APIs must use the portal authentication policy (mTLS certificate binding)');
      if (c.security.mtlsRequired) fail('mTLS APIs must use the portal authentication policy (certificate binding)');
      if (c.security.authType === 'OAUTH2_CC' && c.security.scopes.length) fail('SF-AUTH does not check OAuth scopes; use the portal policy or remove the scopes');
    }
    if (c.frameworks.cors) {
      if (!c.cors.enabled) ctx.addIssue({ code: 'custom', path: ['frameworks', 'cors'], message: 'Enable CORS to use the CORS framework' });
      // SF-CORS looks up the calling app via developer.app.name, set by API key and OAuth checks (policy or SF-AUTH)
      if (!['API_KEY', 'OAUTH2_CC'].includes(c.security.authType))
        ctx.addIssue({ code: 'custom', path: ['frameworks', 'cors'], message: 'The CORS framework (SF-CORS) needs API key or OAuth client credentials authentication' });
    }
    if (c.frameworks.traffic) {
      const fail = (message: string) => ctx.addIssue({ code: 'custom', path: ['frameworks', 'traffic'], message });
      // counters are per consumer credential: client_id and apiproduct.name are set by API key and OAuth checks
      if (!['API_KEY', 'OAUTH2_CC'].includes(c.security.authType)) fail('The traffic framework (sf-traffic-policy-v1) needs API key or OAuth client credentials authentication');
      if (c.frameworks.quota) fail('Use either the traffic framework or the quota framework (SF-FW-Quota), not both');
      if (c.frameworks.spikeArrest) fail('The traffic framework includes backend protection; switch off the spike arrest framework (SF-FW-Spike-Arrest)');
    }
    // ---- SQL injection protection ----
    for (const p of sqliProblems(c)) ctx.addIssue({ code: 'custom', path: p.path.split('.'), message: p.message });
    // ---- F6 patterns ----
    for (const p of patternProblems(c)) ctx.addIssue({ code: 'custom', path: p.path.split('.'), message: p.message });
    for (const [i, k] of c.kvms.entries())
      for (const e of k.entries) {
        if (e.secret && !k.encrypted) ctx.addIssue({ code: 'custom', path: ['kvms', i], message: 'Secret entries require an encrypted KVM' });
        if (e.secret && !e.value && !e.secretRef) ctx.addIssue({ code: 'custom', path: ['kvms', i, 'entries'], message: `Secret entry "${e.key}" needs a value` });
      }
    // F7: property sets hold non-secret settings only; names unique
    const psNames = new Set<string>();
    for (const [i, p] of c.propertySets.entries()) {
      for (const message of propertySetProblems(p)) ctx.addIssue({ code: 'custom', path: ['propertySets', i], message });
      if (psNames.has(p.name)) ctx.addIssue({ code: 'custom', path: ['propertySets', i, 'name'], message: `Property set "${p.name}" appears twice` });
      psNames.add(p.name);
    }
  });

export type DevRequestConfig = z.infer<typeof DevRequestConfig>;

/** F2: what a proxy declares for its security profile (null = no profile, the proxy authenticates itself). */
export function proxySecurityOf(c: DevRequestConfig): ProxySecurity | null {
  if (!c.security.profile) return null;
  return {
    proxyName: c.proxyName,
    consumerType: c.consumerType,
    profile: c.security.profile,
    audience: c.security.audience,
    serviceAccounts: c.security.serviceAccounts ?? [],
    scopes: c.security.scopes ?? [],
    mtlsRequired: c.security.mtlsRequired,
    certBinding: c.security.certBinding,
    corsEnabled: c.cors.enabled,
    corsOrigins: c.cors.allowOrigins,
    frameworkAuth: c.frameworks.auth,
    threat: { json: c.threatProtection.json, maxPayloadKb: c.threatProtection.maxPayloadKb },
    claimMatches: c.resources.filter((r) => r.enabled && r.claimMatch).map((r) => ({ operationId: r.operationId, path: r.path, ...r.claimMatch! })),
  };
}

/**
 * Cleans form input before validation: empty strings -> undefined, drops half-filled optional groups
 * (quota override without limit, southbound mTLS without keystore, JWT block for non-JWT auth).
 */
export function normalizeConfig(raw: any): any {
  const strip = (v: any): any => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== null && x !== undefined).map(([k, x]) => [k, strip(x)]));
    return v;
  };
  const c = strip(raw ?? {});
  for (const r of c.resources ?? []) if (r.quotaOverride && !r.quotaOverride.limit) delete r.quotaOverride;
  if (c.target?.mtls && !c.target.mtls.keystore) delete c.target.mtls;
  for (const t of c.targetServers ?? []) if (t?.mtls && !t.mtls.keystore) delete t.mtls;
  // a resource target without a server uses the default target
  for (const r of c.resources ?? []) if (r.target && !r.target.serverName) delete r.target;
  // F4: a quota without a limit and an empty limit level are dropped (the form keeps interval / unit defaults)
  const limits = (l: any) => {
    if (!l || typeof l !== 'object') return undefined;
    for (const k of ['default', 'ceiling']) {
      if (l[k]?.quota && !l[k].quota.limit) delete l[k].quota;
      if (l[k] && !l[k].quota && !l[k].spike) delete l[k];
    }
    return l.default || l.ceiling ? l : undefined;
  };
  for (const r of c.resources ?? []) if ('limits' in r && !(r.limits = limits(r.limits))) delete r.limits;
  if (c.traffic && 'proxyLimits' in c.traffic && !(c.traffic.proxyLimits = limits(c.traffic.proxyLimits))) delete c.traffic.proxyLimits;
  // F2: with a profile the issuer / JWKS come from the profile (per environment); the proxy names only its audience
  if (c.security && (!['JWT', 'OAUTH2_AUTHCODE_JWT'].includes(c.security.authType) || c.security.profile)) delete c.security.jwt;
  for (const r of c.resources ?? []) if (r.claimMatch && (!r.claimMatch.claim || !r.claimMatch.param)) delete r.claimMatch;
  // F6: backend authentication pattern without a mode = switched off – Target & KVM → Backend authentication applies
  if (c.patterns?.targetAuth && !c.patterns.targetAuth.mode) delete c.patterns.targetAuth;
  return c;
}
export type ConsumerConfig = z.infer<typeof ConsumerConfig>;
