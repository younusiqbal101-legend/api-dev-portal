/**
 * Single source of truth for the ORDER of policies executed by a generated proxy.
 * Used by both the proxy generator (XML) and the Confluence "Mediation" page so that
 * documentation and implementation never drift.
 */
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { DEFAULT_CORS_HEADERS, DEFAULT_CORS_METHODS } from '../devrequests/devRequest.schema';
import type { ConsumerType } from '../../types/domain';
import { FRAMEWORKS, TRAFFIC_SHARED_FLOW } from './frameworks';
import { FLOW_HOOKS, POST_PROXY_HOOK_FLOW } from '../observability/observability.standard';

export interface PlannedStep {
  policy: string; // policy name in the bundle (or FC-<sharedflow>)
  type: string; // Apigee policy type
  purpose: string;
  condition?: string;
}

export interface FlowPlan {
  proxyPreFlowRequest: PlannedStep[];
  /** steps at the start of EVERY conditional (operation) flow – F5 operation marker, F4 traffic framework */
  operationFlowRequest: PlannedStep[];
  /** F5: platform shared flows run by the environment flow hooks (not part of the bundle; documentation only) */
  platformPreProxy: PlannedStep[];
  platformPostProxy: PlannedStep[];
  /** steps of the ProxyEndpoint DefaultFaultRule that the plan owns (F5 fault-path logging) */
  faultPath: PlannedStep[];
  proxyPreFlowResponse: PlannedStep[];
  proxyPostFlowResponse: PlannedStep[];
  targetPreFlowRequest: PlannedStep[];
  targetPostFlowResponse: PlannedStep[];
}

export const fc = (sf: string) => `FC-${sf}`;

/** F5: AssignMessage at the start of each operation flow: obs.input.operation / obs.input.pathTemplate for logs and analytics. */
export const opMarkerName = (operationId: string) => `AM-Op-${operationId}`;
/** F5: the generated DefaultFaultRule logs failed calls (flow hooks do not run on the fault path); obs.logged prevents double logging. */
export const OBS_FAULT_STEP = fc(POST_PROXY_HOOK_FLOW);
export const OBS_FAULT_CONDITION = 'obs.logged != "true"';
/**
 * F5 shared flows that run from the flow hooks in every proxy. Selecting them by hand in the development form would only
 * duplicate the hook (sf-logging-v1 was the documented PostFlow choice before F5), so the plan drops them.
 */
export const HOOK_PROVIDED_FLOWS = ['sf-logging-v1', 'sf-trace-context-v1', 'sf-analytics-dimensions-v1', ...Object.values(FLOW_HOOKS)];
const notHookProvided = (sf: string) => !HOOK_PROVIDED_FLOWS.includes(sf);

/** Condition of the step that answers CORS preflight requests (exempt from the generator's preflight guard). */
export const PREFLIGHT_ONLY = 'request.verb = "OPTIONS"';

/** Minimal config used at design time (before a developer has filled in details). */
export function defaultConfigForDesign(consumerType: ConsumerType): Pick<DevRequestConfig, 'security' | 'traffic' | 'cors' | 'ipAllowlist' | 'threatProtection' | 'sharedFlows' | 'target' | 'consumerType'> {
  const external = consumerType === 'EXTERNAL' || consumerType === 'PARTNER';
  return {
    consumerType,
    security: {
      authType: external ? 'OAUTH2_CC' : consumerType === 'BROWSER_APP' ? 'OAUTH2_AUTHCODE_JWT' : 'API_KEY',
      mtlsRequired: external,
      scopes: [],
      certBinding: external,
    },
    traffic: { spikeArrest: '30ps', quota: { limit: 1000, interval: 1, timeUnit: 'minute' } },
    cors: { enabled: consumerType === 'BROWSER_APP', allowOrigins: [], allowMethods: [...DEFAULT_CORS_METHODS], allowHeaders: [...DEFAULT_CORS_HEADERS], maxAgeSec: 3600 },
    ipAllowlist: { enabled: false, cidrs: [] },
    threatProtection: { json: true, maxPayloadKb: 512, oasValidation: true },
    sharedFlows: { preFlow: [], postFlow: [], targetPreFlow: [], targetPostFlow: [], newSharedFlows: [] },
    target: { serverName: 'tbd', isNew: true, host: 'tbd', port: 443, sslEnabled: true, basePath: '/', connectTimeoutMs: 5000, ioTimeoutMs: 30000, backendAuth: 'NONE' },
  };
}

type PlanInput = Pick<DevRequestConfig, 'security' | 'cors' | 'ipAllowlist' | 'threatProtection' | 'sharedFlows' | 'target'> & Partial<Pick<DevRequestConfig, 'frameworks'>>;

export function buildFlowPlan(c: PlanInput): FlowPlan {
  const fw = c.frameworks ?? { spikeArrest: false, auth: false, quota: false, cors: false, traffic: false };
  const traffic = !!fw.traffic;
  const corsFw = c.cors.enabled && fw.cors;
  const framework = (k: keyof typeof FRAMEWORKS, purpose: string, condition?: string): PlannedStep => ({
    policy: fc(FRAMEWORKS[k].sharedFlow),
    type: 'FlowCallout',
    purpose: `Framework ${FRAMEWORKS[k].sharedFlow}: ${purpose} (settings in KVM ${FRAMEWORKS[k].kvm})`,
    ...(condition ? { condition } : {}),
  });
  const req: PlannedStep[] = [];
  req.push({ policy: 'AM-CorrelationId', type: 'AssignMessage', purpose: 'Ensure X-Correlation-ID (reuse inbound value or generate from messageid)' });
  if (corsFw) req.push(framework('cors', 'answer CORS preflight requests', PREFLIGHT_ONLY));
  else if (c.cors.enabled) req.push({ policy: 'CORS-Add', type: 'CORS', purpose: 'Handle CORS preflight & add CORS headers for allowed origins' });
  if (c.ipAllowlist.enabled) req.push({ policy: 'AC-IP-Allowlist', type: 'AccessControl', purpose: 'Allow only whitelisted client IP ranges' });
  if (c.security.mtlsRequired)
    req.push({ policy: 'RF-mTLS-Required', type: 'RaiseFault', purpose: 'Reject requests where the load balancer did not verify a client certificate', condition: 'request.header.X-Client-Cert-Present != "true"' });
  // F4: backend protection and every consumer limit run in sf-traffic-policy-v1 (operation flows), not in the PreFlow
  if (!traffic) req.push(fw.spikeArrest ? framework('spikeArrest', 'protect backend from traffic spikes') : { policy: 'SA-SpikeArrest', type: 'SpikeArrest', purpose: 'Protect backend from traffic spikes' });

  if (fw.auth) req.push(framework('auth', `verify the ${c.security.authType === 'API_KEY' ? 'API key (apikey header)' : 'OAuth access token'} and the allowed method/path`));
  else switch (c.security.authType) {
    case 'OAUTH2_CC':
      req.push({ policy: 'OA-VerifyAccessToken', type: 'OAuthV2', purpose: 'Validate OAuth 2.0 access token (client credentials) and scopes' });
      if (c.security.mtlsRequired && c.security.certBinding)
        req.push({ policy: fc('sf-mtls-cert-binding-v1'), type: 'FlowCallout', purpose: 'Verify client certificate fingerprint matches the certificate registered on the app' });
      break;
    case 'API_KEY':
      req.push({ policy: 'VA-VerifyAPIKey', type: 'VerifyAPIKey', purpose: 'Validate API key passed in x-api-key header' });
      break;
    case 'JWT':
    case 'OAUTH2_AUTHCODE_JWT':
      req.push({ policy: 'VJ-VerifyJWT', type: 'VerifyJWT', purpose: 'Validate IdP-issued JWT (issuer, audience, signature via JWKS, expiry)' });
      break;
  }
  // SF-CORS builds its KVM key from developer.app.name (set by the API key / OAuth check), so it runs after authentication
  if (corsFw) req.push(framework('cors', 'add CORS headers for the calling app'));
  if (!traffic) req.push(fw.quota ? framework('quota', 'enforce the API quota') : { policy: 'Q-Quota', type: 'Quota', purpose: 'Enforce per-app quota from product / proxy configuration' });
  req.push({
    policy: 'RF-PayloadTooLarge',
    type: 'RaiseFault',
    purpose: `Reject payloads larger than ${c.threatProtection.maxPayloadKb} KB`,
    condition: `request.header.Content-Length > ${c.threatProtection.maxPayloadKb * 1024}`,
  });
  if (c.threatProtection.json)
    req.push({ policy: 'JTP-JSONThreatProtection', type: 'JSONThreatProtection', purpose: 'Limit JSON depth, sizes and counts', condition: 'request.header.Content-Type ~~ "application/json.*"' });
  if (c.threatProtection.oasValidation) req.push({ policy: 'OAS-ValidateRequest', type: 'OASValidation', purpose: 'Validate request against the approved OpenAPI spec' });
  for (const sf of c.sharedFlows.preFlow.filter(notHookProvided)) req.push({ policy: fc(sf), type: 'FlowCallout', purpose: `Shared flow ${sf}` });
  req.push({ policy: 'AM-RemoveAuthHeaders', type: 'AssignMessage', purpose: 'Strip consumer credentials before forwarding to the backend' });

  const targetReq: PlannedStep[] = [];
  for (const sf of c.sharedFlows.targetPreFlow) targetReq.push({ policy: fc(sf), type: 'FlowCallout', purpose: `Shared flow ${sf}` });
  if (c.target.backendAuth === 'BASIC_FROM_KVM' || c.target.backendAuth === 'API_KEY_FROM_KVM') {
    targetReq.push({ policy: 'KVM-GetBackendCreds', type: 'KeyValueMapOperations', purpose: `Read backend credentials from KVM ${c.target.backendAuthKvm}` });
    if (c.target.backendAuth === 'BASIC_FROM_KVM')
      targetReq.push({ policy: 'BA-SetBackendAuth', type: 'BasicAuthentication', purpose: 'Set backend HTTP Basic Authorization header' });
    else targetReq.push({ policy: 'AM-SetBackendAuth', type: 'AssignMessage', purpose: 'Set backend x-api-key header' });
  }
  if (c.target.backendAuth === 'GOOGLE_ID_TOKEN' || c.target.backendAuth === 'GOOGLE_ACCESS_TOKEN')
    targetReq.push({ policy: '(TargetEndpoint <Authentication>)', type: 'GoogleAuth', purpose: 'Apigee X injects a Google-signed token using the proxy service account' });

  const targetResp: PlannedStep[] = [];
  for (const sf of c.sharedFlows.targetPostFlow) targetResp.push({ policy: fc(sf), type: 'FlowCallout', purpose: `Shared flow ${sf}` });

  const postResp: PlannedStep[] = [{ policy: 'AM-SecurityHeaders', type: 'AssignMessage', purpose: 'Add standard security response headers, remove server headers' }];
  if (traffic)
    postResp.push({ policy: 'AM-TrafficRateLimitHeaders', type: 'AssignMessage', purpose: 'X-RateLimit-Limit / -Remaining / -Reset from the most restrictive quota (F4)', condition: TRAFFIC_HEADERS_CONDITION });
  const opReq: PlannedStep[] = [
    { policy: opMarkerName('<operationId>'), type: 'AssignMessage', purpose: 'F5: mark the operation (obs.input.operation, obs.input.pathTemplate) for the structured log and analytics' },
  ];
  if (traffic)
    opReq.push({
        policy: 'FC-Traffic-<operationId>',
        type: 'FlowCallout',
        purpose: `Framework ${TRAFFIC_SHARED_FLOW}: backend protection, then the consumer's product / proxy / resource spike arrest and quota (settings in KVM traffic-limits; 429 / 403 via the error framework)`,
      });
  for (const sf of c.sharedFlows.postFlow.filter(notHookProvided)) postResp.push({ policy: fc(sf), type: 'FlowCallout', purpose: `Shared flow ${sf}` });

  return {
    proxyPreFlowRequest: req,
    operationFlowRequest: opReq,
    proxyPreFlowResponse: [],
    proxyPostFlowResponse: postResp,
    targetPreFlowRequest: targetReq,
    targetPostFlowResponse: targetResp,
    platformPreProxy: [
      { policy: FLOW_HOOKS.PreProxyFlowHook, type: 'Flow hook (PreProxyFlowHook)', purpose: 'F5 platform: sf-trace-context-v1 accepts or creates traceparent and X-Correlation-ID and sends both to the backend' },
    ],
    platformPostProxy: [
      { policy: FLOW_HOOKS.PostProxyFlowHook, type: 'Flow hook (PostProxyFlowHook)', purpose: 'F5 platform: X-Correlation-ID response header, analytics dimensions (sf-analytics-dimensions-v1), one structured log entry (sf-logging-v1)' },
    ],
    faultPath: [
      { policy: OBS_FAULT_STEP, type: 'FlowCallout', purpose: 'F5: log and capture failed calls too (flow hooks do not run on the fault path)', condition: OBS_FAULT_CONDITION },
    ],
  };
}

/** The rate-limit headers are added only when sf-traffic-policy-v1 enforced a quota for this call. */
export const TRAFFIC_HEADERS_CONDITION = 'traffic.headers.limit != null';
export const TRAFFIC_RETRY_CONDITION = 'traffic.headers.retryAfter != null';
