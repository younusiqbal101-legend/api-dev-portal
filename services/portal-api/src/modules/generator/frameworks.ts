/**
 * Frameworks = platform shared flows a developer can choose INSTEAD of the generated policy for
 * quota, spike arrest, authentication and CORS. The proxy then only contains a FlowCallout; the
 * shared flow reads this API's settings from a KVM that the portal writes (one file per KVM per API):
 *   kvms/<env>/framework/<proxyName>/<KVM>.json   -> applied by the existing KVM pipeline (upsert, never deletes keys)
 * The shared flows themselves are owned by the platform team and must already be deployed in the environment.
 */
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import type { GeneratedFile } from './xml';
import { PROXY_FAULT_PATH_FLOWS } from '../observability/observability.standard';
import { patternSharedFlows, TARGET_AUTH_KVM, targetAuthKvmFile, targetAuthKvmPath } from '../patterns/patterns.standard';
import { TARGET_RESPONSE_FLOW, TARGET_RESPONSE_KVM, targetResponseKvmFile, targetResponseKvmPath } from '../targetresponse/targetresponse.standard';
import { targetResponseRules } from './targets';
import { proxyKvmFile, proxyKvmPath, SQLI_FLOW, SQLI_KVM, usesSqli } from '../sqli/sqli.standard';

export type FrameworkKey = 'spikeArrest' | 'auth' | 'quota' | 'cors';

export const FRAMEWORKS: Record<FrameworkKey, { sharedFlow: string; kvm: string; replaces: string }> = {
  spikeArrest: { sharedFlow: 'SF-FW-Spike-Arrest', kvm: 'FW-Spike-Arrest-Configs', replaces: 'SA-SpikeArrest' },
  auth: { sharedFlow: 'SF-AUTH', kvm: 'AuthorizationProxyConfig', replaces: 'VA-VerifyAPIKey / OA-VerifyAccessToken' },
  quota: { sharedFlow: 'SF-FW-Quota', kvm: 'FW-Quota-Configs', replaces: 'Q-Quota' },
  cors: { sharedFlow: 'SF-CORS', kvm: 'FW-Cors-Configs', replaces: 'CORS-Add' },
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

/** SF-CORS reads comma-separated strings. */
const corsValue = (c: Pick<DevRequestConfig, 'cors'>) =>
  JSON.stringify({
    allowedOrigins: c.cors.allowOrigins.join(','),
    allowedMethods: c.cors.allowMethods.join(','),
    allowedHeaders: c.cors.allowHeaders.join(','),
    allowCredentials: 'false',
    maxAgeSeconds: String(c.cors.maxAgeSec),
  });
const corsAppKey = (proxyName: string, appName: string) => `${proxyName}_${appName}`;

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
      // preflight uses <proxy>, real calls use <proxy>_<appName>
      const value = corsValue(c);
      return [c.proxyName, ...c.consumers.map((x) => corsAppKey(c.proxyName, x.appName))].map((name) => ({ name, value }));
    }
  }
}

export interface FrameworkKvm {
  kvm: string;
  path: string;
  /** the other environments have their own file: it needs the manual release-prod / release-nonprod jobs */
  release?: boolean;
}

export const frameworkKvmPath = (env: string, proxyName: string, kvm: string) => `kvms/${env}/framework/${proxyName}/${kvm}.json`;

/** KVM files (and the pipeline that applies each) for the frameworks and F6 patterns this request uses. */
export function frameworkKvms(c: Pick<DevRequestConfig, 'proxyName' | 'frameworks' | 'cors'> & Partial<Pick<DevRequestConfig, 'patterns' | 'sqlInjection'>>, env: string): FrameworkKvm[] {
  return [
    ...selectedFrameworks(c).map((k) => ({ kvm: FRAMEWORKS[k].kvm, path: frameworkKvmPath(env, c.proxyName, FRAMEWORKS[k].kvm) })),
    // F6: backend authentication of sf-target-auth-v1 (configuration + Secret Manager references)
    ...(c.patterns?.targetAuth ? [{ kvm: TARGET_AUTH_KVM, path: targetAuthKvmPath(env, c.proxyName), release: true }] : []),
    // SQL injection protection: this proxy's entry P.<proxy>
    ...(usesSqli(c) ? [{ kvm: SQLI_KVM, path: proxyKvmPath(env, c.proxyName) }] : []),
    // target response handling: every proxy (rules per TargetEndpoint)
    { kvm: TARGET_RESPONSE_KVM, path: targetResponseKvmPath(env, c.proxyName), release: true },
  ];
}

export function generateFrameworkKvms(c: FrameworkInput & Pick<DevRequestConfig, 'patterns' | 'target'> & Partial<Pick<DevRequestConfig, 'sqlInjection' | 'threatProtection'>>, env: string): GeneratedFile[] {
  const ta = targetAuthKvmFile(c, env);
  const sqli = proxyKvmFile(c, env);
  return [
    ...selectedFrameworks(c).map((k) => ({
      path: frameworkKvmPath(env, c.proxyName, FRAMEWORKS[k].kvm),
      // Apigee X always encrypts KVMs; entries are configuration only, never secrets
      content: JSON.stringify({ name: FRAMEWORKS[k].kvm, encrypted: true, entries: entriesFor(k, c) }, null, 2) + '\n',
    })),
    ...(ta ? [ta] : []),
    ...(sqli ? [sqli] : []),
    targetResponseKvmFile(env, c.proxyName, targetResponseRules(c)),
  ];
}

/**
 * CORS framework key for an app onboarded AFTER the API was provisioned (catalog onboarding). SF-CORS looks up
 * <proxy>_<appName> on every real call, so without it the new app's calls fail. Separate file per app so it never
 * conflicts with the API's own framework file. Returns null when the API does not use the CORS framework.
 */
export function generateCorsAppKvm(c: Pick<DevRequestConfig, 'proxyName' | 'frameworks' | 'cors'>, env: string, appName: string): GeneratedFile | null {
  if (!selectedFrameworks(c).includes('cors')) return null;
  const kvm = FRAMEWORKS.cors.kvm;
  return {
    path: `kvms/${env}/framework/${c.proxyName}/apps/${appName}/${kvm}.json`,
    content: JSON.stringify({ name: kvm, encrypted: true, entries: [{ name: corsAppKey(c.proxyName, appName), value: corsValue(c) }] }, null, 2) + '\n',
  };
}

/** Header the consumer sends the API key in: SF-AUTH reads `apikey`, the portal policy reads `x-api-key`. */
export const apiKeyHeader = (c: Pick<DevRequestConfig, 'frameworks'>) => (c.frameworks?.auth ? 'apikey' : 'x-api-key');

/** F4 traffic framework: shared flow called in every conditional flow, and the error handler it raises 429 / 403 with. */
export const TRAFFIC_SHARED_FLOW = 'sf-traffic-policy-v1';
export const ERROR_SHARED_FLOW = 'sf-error-handler-v1';
export const usesTraffic = (c: Pick<DevRequestConfig, 'frameworks'>) => !!c.frameworks?.traffic;
/** FlowCallout policy of one operation: passes traffic.input.operation = <operationId> (F4.4 step 1). */
export const trafficCalloutName = (operationId: string) => `FC-Traffic-${operationId}`;

/** Shared flows the generated proxy will call because of the chosen frameworks and F6 patterns. */
export const frameworkSharedFlows = (c: Pick<DevRequestConfig, 'frameworks' | 'cors'> & Partial<Pick<DevRequestConfig, 'patterns' | 'resources' | 'sqlInjection'>>) => [
  ...patternSharedFlows({ patterns: c.patterns, resources: c.resources ?? [] }),
  ...selectedFrameworks(c).map((k) => FRAMEWORKS[k].sharedFlow),
  // every TargetEndpoint checks the backend's answer and raises errors through the error framework
  ERROR_SHARED_FLOW,
  TARGET_RESPONSE_FLOW,
  ...(usesTraffic(c) ? [TRAFFIC_SHARED_FLOW] : []),
  ...(usesSqli(c) ? [SQLI_FLOW] : []),
  // F5: every generated proxy calls the post-proxy chain from its DefaultFaultRule
  ...PROXY_FAULT_PATH_FLOWS,
];
