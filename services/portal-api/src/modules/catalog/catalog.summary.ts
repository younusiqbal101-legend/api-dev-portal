/**
 * What a consumer needs to know about an API before requesting access (role guide RG10 step 1): how to authenticate,
 * the traffic limits and whom to contact. Pure functions – unit tested. Only public facts are returned: nothing from the
 * development configuration except the traffic limits.
 */

export interface AuthInfo {
  scheme: string;
  description: string;
  scopes: string[];
}

export function describeAuthentication(spec: any): AuthInfo[] {
  const out: AuthInfo[] = [];
  const schemes = spec?.components?.securitySchemes ?? {};
  for (const [name, s] of Object.entries<any>(schemes)) {
    if (!s || typeof s !== 'object') continue;
    if (s.type === 'oauth2') {
      for (const [flow, f] of Object.entries<any>(s.flows ?? {})) {
        const label =
          flow === 'clientCredentials' ? 'OAuth 2.0 client credentials'
          : flow === 'authorizationCode' ? 'OAuth 2.0 authorization code with PKCE'
          : `OAuth 2.0 ${flow}`;
        const url = f?.tokenUrl ?? f?.authorizationUrl;
        out.push({ scheme: name, description: url ? `${label} – token URL ${url}` : label, scopes: Object.keys(f?.scopes ?? {}) });
      }
    } else if (s.type === 'openIdConnect') {
      out.push({ scheme: name, description: `OpenID Connect${s.openIdConnectUrl ? ` – ${s.openIdConnectUrl}` : ''}`, scopes: [] });
    } else if (s.type === 'http') {
      out.push({ scheme: name, description: `${s.scheme === 'bearer' ? 'Bearer token' : `HTTP ${s.scheme}`}${s.bearerFormat ? ` (${s.bearerFormat})` : ''}`, scopes: [] });
    } else if (s.type === 'apiKey') {
      out.push({ scheme: name, description: `API key in the ${s.in} "${s.name}"`, scopes: [] });
    } else if (s.type === 'mutualTLS') {
      out.push({ scheme: name, description: 'Mutual TLS (client certificate)', scopes: [] });
    }
  }
  if (spec?.['x-mtls-required'] === true && !out.some((a) => a.description.startsWith('Mutual TLS')))
    out.push({ scheme: 'mtls', description: 'Mutual TLS – every call needs the client certificate registered in your access request', scopes: [] });
  return out;
}

const UNIT: Record<string, string> = { ps: 'second', pm: 'minute' };

const per = (limit: number, interval: number, timeUnit: string) => `${limit} requests per ${interval === 1 ? timeUnit : `${interval} ${timeUnit}s`}`;

export interface QuotaInfo {
  spikeArrest?: string;
  quota?: string;
  overrides: { operation: string; quota: string }[];
}

/** Traffic limits from the development configuration of the deployed API; null when it is not deployed yet. */
export function describeQuotas(config: any): QuotaInfo | null {
  const t = config?.traffic;
  if (!t) return null;
  const m = typeof t.spikeArrest === 'string' ? /^(\d+)(ps|pm)$/.exec(t.spikeArrest) : null;
  return {
    spikeArrest: m ? `at most ${m[1]} requests per ${UNIT[m[2]]} (spike arrest)` : undefined,
    quota: t.quota?.limit ? `${per(t.quota.limit, t.quota.interval ?? 1, t.quota.timeUnit)} per app` : undefined,
    overrides: (config.resources ?? [])
      .filter((r: any) => r.enabled !== false && r.quotaOverride?.limit)
      .map((r: any) => ({ operation: `${String(r.verb).toUpperCase()} ${r.path}`, quota: per(r.quotaOverride.limit, r.quotaOverride.interval ?? 1, r.quotaOverride.timeUnit) })),
  };
}

export function describeContact(spec: any, productOwner: string | null) {
  const c = spec?.info?.contact ?? {};
  return {
    name: c.name ?? null,
    email: c.email ?? null,
    url: c.url ?? null,
    ownerTeam: spec?.info?.['x-api-metadata']?.ownerTeam ?? null,
    productOwner,
  };
}
