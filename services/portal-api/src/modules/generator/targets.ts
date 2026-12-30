/**
 * Target endpoint per resource: single source of the proxy's southbound routing.
 *
 *   every enabled resource  -> its own TargetEndpoint (targets/<endpoint>.xml) on its target server + target path
 *                            -> a RouteRule "(proxy.pathsuffix MatchesPath …) and (request.verb = …)" to that endpoint
 *   default target          -> TargetEndpoint "default" (last RouteRule, fallback; defined resources never reach it)
 *
 * Conditional flows and RouteRules use the SAME order (routeOrder), so the RouteRule that matches a request always
 * belongs to the flow that processed it. Used by the proxy generator, the target server files, provisioning, F7
 * references, the README and the Confluence pages.
 */
import type { DevRequestConfig, TargetServerConfig } from '../devrequests/devRequest.schema';
import { proxyRules, responseOf, type TargetResponse } from '../targetresponse/targetresponse.standard';

type Resource = DevRequestConfig['resources'][number];
type TargetInput = Pick<DevRequestConfig, 'target' | 'resources'> & Partial<Pick<DevRequestConfig, 'targetServers'>>;

export const DEFAULT_TARGET_ENDPOINT = 'default';

/** The default target and every additional target server of the request (server fields only). */
export function targetServersOf(c: Pick<DevRequestConfig, 'target'> & Partial<Pick<DevRequestConfig, 'targetServers'>>): TargetServerConfig[] {
  const { serverName, isNew, host, port, sslEnabled, mtls } = c.target;
  return [{ serverName, isNew, host, port, sslEnabled, ...(mtls ? { mtls } : {}) }, ...(c.targetServers ?? [])];
}

/** Servers the proxy calls: the default target (fallback endpoint) and every server an enabled resource uses. */
export function usedTargetServers(c: TargetInput): TargetServerConfig[] {
  const used = new Set([c.target.serverName, ...c.resources.filter((r) => r.enabled).map((r) => r.target?.serverName ?? c.target.serverName)]);
  return targetServersOf(c).filter((t) => used.has(t.serverName));
}

/** Target servers the request creates (isNew) – one targetservers/<env>/<name>.json and one pipeline each. */
export const newTargetServers = (c: TargetInput) => usedTargetServers(c).filter((t) => t.isNew);
/** Target servers the request reuses – they must already exist in the environment. */
export const reusedTargetServers = (c: TargetInput) => usedTargetServers(c).filter((t) => !t.isNew);

/** TargetEndpoint name of a resource: its operationId (Apigee: letters, digits, _ - .). */
export function targetEndpointName(operationId: string): string {
  const n = operationId.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 200) || 'operation';
  return n === DEFAULT_TARGET_ENDPOINT ? `${n}-operation` : n;
}

/**
 * Order of conditional flows and RouteRules: more path segments first, then literal before templated segments
 * (/customers/search before /customers/{id}); otherwise the order of the specification.
 */
export function routeOrder<T extends Pick<Resource, 'path'>>(resources: T[]): T[] {
  const segs = (p: string) => p.split('/').filter(Boolean);
  const literalScore = (p: string) => segs(p).map((s) => (s.includes('{') ? '1' : '0')).join('');
  return resources
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const d = segs(b.r.path).length - segs(a.r.path).length;
      if (d) return d;
      const la = literalScore(a.r.path);
      const lb = literalScore(b.r.path);
      return la < lb ? -1 : la > lb ? 1 : a.i - b.i;
    })
    .map((x) => x.r);
}

export interface ResourceTarget {
  operationId: string;
  verb: string;
  path: string;
  /** TargetEndpoint name in the proxy */
  endpoint: string;
  server: TargetServerConfig;
  /** path on the target server; Apigee appends the resource path (proxy.pathsuffix) */
  targetPath: string;
  connectTimeoutMs: number;
  ioTimeoutMs: number;
  /** how the backend's answer is checked: the resource's own rules, else its server's, else the default target's */
  response: TargetResponse;
  /** true when the resource did not choose its own target (default server and base path) */
  inherited: boolean;
}

/** The dedicated target endpoint of every enabled resource, in routing order. */
export function resourceTargets(c: TargetInput): ResourceTarget[] {
  const servers = new Map(targetServersOf(c).map((t) => [t.serverName, t]));
  const seen = new Set<string>([DEFAULT_TARGET_ENDPOINT]);
  return routeOrder(c.resources.filter((r) => r.enabled)).map((r) => {
    const server = servers.get(r.target?.serverName ?? c.target.serverName);
    if (!server) throw new Error(`${r.operationId}: target server "${r.target?.serverName}" is not declared`);
    let endpoint = targetEndpointName(r.operationId);
    for (let i = 2; seen.has(endpoint); i++) endpoint = `${targetEndpointName(r.operationId)}-${i}`;
    seen.add(endpoint);
    return {
      operationId: r.operationId,
      verb: r.verb.toUpperCase(),
      path: r.path,
      endpoint,
      server,
      targetPath: r.target?.path ?? c.target.basePath,
      connectTimeoutMs: r.target?.connectTimeoutMs ?? c.target.connectTimeoutMs,
      ioTimeoutMs: r.target?.ioTimeoutMs ?? c.target.ioTimeoutMs,
      response: responseOf(c, server, r.target),
      inherited: !r.target,
    };
  });
}

/** The proxy's entry of KVM target-responses: rules of the default endpoint and of every endpoint that differs from it. */
export const targetResponseRules = (c: TargetInput) => proxyRules(responseOf(c), resourceTargets(c));

/** Human-readable backend URL of a resource (documentation only). */
export const backendUrl = (t: Pick<ResourceTarget, 'server' | 'targetPath' | 'path'>) =>
  `${t.server.sslEnabled ? 'https' : 'http'}://${t.server.host}${t.server.port === 443 ? '' : `:${t.server.port}`}${t.targetPath.replace(/\/$/, '')}${t.path}`;
