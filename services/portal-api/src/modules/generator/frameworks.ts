/**
 * Frameworks = platform shared flows a developer can choose INSTEAD of the generated policy for
 * quota, spike arrest, authentication and CORS. The proxy then only contains a FlowCallout; the
 * shared flow reads this API's settings from a KVM that the portal writes (one file per KVM per API):
 *   kvms/<env>/framework/<proxyName>/<KVM>.json   -> applied by the existing KVM pipeline (upsert, never deletes keys)
 * The shared flows themselves are owned by the platform team and must already be deployed in the environment.
 */
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import type { GeneratedFile } from './xml';

export type FrameworkKey = 'spikeArrest' | 'auth' | 'quota' | 'cors';

export const FRAMEWORKS: Record<FrameworkKey, { sharedFlow: string; kvm: string; replaces: string }> = {
  spikeArrest: { sharedFlow: 'SF-FW-Spike-Arrest', kvm: 'KVM-Spike-Arrest-Config', replaces: 'SA-SpikeArrest' },
  auth: { sharedFlow: 'SF-AUTH', kvm: 'AuthorizationProxyConfig', replaces: 'VA-VerifyAPIKey / OA-VerifyAccessToken' },
  quota: { sharedFlow: 'SF-FW-Quota', kvm: 'KVM-Quota-Config', replaces: 'Q-Quota' },
  cors: { sharedFlow: 'SF-CORS', kvm: 'governance-cors', replaces: 'CORS-Add' },
};

type FrameworkInput = Pick<DevRequestConfig, 'proxyName' | 'frameworks' | 'security' | 'traffic' | 'cors' | 'resources' | 'consumers'>;

/** Frameworks switched on for this request (CORS only counts when CORS itself is enabled). */
export function selectedFrameworks(c: Pick<DevRequestConfig, 'frameworks' | 'cors'>): FrameworkKey[] {
  const f = c.frameworks;
  if (!f) return [];
  return (Object.keys(FRAMEWORKS) as FrameworkKey[]).filter((k) => f[k] && (k !== 'cors' || c.cors.enabled));
}

/** The key SF-AUTH compares with the mechanism it detects from the request headers. */
const AUTH_MECHANISM: Partial<Record<DevRequestConfig['security']['authType'], string>> = { API_KEY: 'VerifyAPI', OAUTH2_CC: 'OAuth' };

/** SF-AUTH matches `proxy.pathsuffix` by prefix, so a templated path is cut at its first parameter. */
export function authUrlPrefix(path: string): string {
  const i = path.indexOf('{');
  return i === -1 ? path : path.slice(0, i);
}

function entriesFor(k: FrameworkKey, c: FrameworkInput): { name: string; value: string }[] {
  const s = (o: unknown) => JSON.stringify(o);
  switch (k) {
    case 'spikeArrest':
      return [{ name: c.proxyName, value: s({ spike: { rate: c.traffic.spikeArrest } }) }];
    case 'quota': {
      const q = c.traffic.quota;
      return [{ name: c.proxyName, value: s({ quota: { allow: q.limit, interval: q.interval, timeunit: q.timeUnit } }) }];
    }
    case 'auth': {
      const mech = AUTH_MECHANISM[c.security.authType];
      if (!mech) throw new Error(`The authentication framework does not support ${c.security.authType}`);
      const seen = new Set<string>();
      const rules = c.resources
        .filter((r) => r.enabled)
        .map((r) => ({ method: r.verb.toUpperCase(), url: authUrlPrefix(r.path), securityMechanism: mech }))
        .filter((r) => (seen.has(r.method + r.url) ? false : (seen.add(r.method + r.url), true)));
      return [{ name: c.proxyName, value: s(rules) }];
    }
    case 'cors': {
      // SF-CORS reads comma-separated strings; preflight uses <proxy>, real calls use <proxy>_<appName>
      const value = s({
        allowedOrigins: c.cors.allowOrigins.join(','),
        allowedMethods: c.cors.allowMethods.join(','),
        allowedHeaders: c.cors.allowHeaders.join(','),
        allowCredentials: 'false',
        maxAgeSeconds: String(c.cors.maxAgeSec),
      });
      return [c.proxyName, ...c.consumers.map((x) => `${c.proxyName}_${x.appName}`)].map((name) => ({ name, value }));
    }
  }
}

export interface FrameworkKvm {
  kvm: string;
  path: string;
}

export const frameworkKvmPath = (env: string, proxyName: string, kvm: string) => `kvms/${env}/framework/${proxyName}/${kvm}.json`;

/** KVM files (and the pipeline that applies each) for the frameworks this request uses. */
export function frameworkKvms(c: Pick<DevRequestConfig, 'proxyName' | 'frameworks' | 'cors'>, env: string): FrameworkKvm[] {
  return selectedFrameworks(c).map((k) => ({ kvm: FRAMEWORKS[k].kvm, path: frameworkKvmPath(env, c.proxyName, FRAMEWORKS[k].kvm) }));
}

export function generateFrameworkKvms(c: FrameworkInput, env: string): GeneratedFile[] {
  return selectedFrameworks(c).map((k) => ({
    path: frameworkKvmPath(env, c.proxyName, FRAMEWORKS[k].kvm),
    // Apigee X always encrypts KVMs; entries are configuration only, never secrets
    content: JSON.stringify({ name: FRAMEWORKS[k].kvm, encrypted: true, entries: entriesFor(k, c) }, null, 2) + '\n',
  }));
}

/** Header the consumer sends the API key in: SF-AUTH reads `apikey`, the portal policy reads `x-api-key`. */
export const apiKeyHeader = (c: Pick<DevRequestConfig, 'frameworks'>) => (c.frameworks?.auth ? 'apikey' : 'x-api-key');

/** Shared flows the generated proxy will call because of the chosen frameworks. */
export const frameworkSharedFlows = (c: Pick<DevRequestConfig, 'frameworks' | 'cors'>) => selectedFrameworks(c).map((k) => FRAMEWORKS[k].sharedFlow);
