/**
 * Single source of truth for the ORDER of policies executed by a generated proxy.
 * Used by both the proxy generator (XML) and the Confluence "Mediation" page so that
 * documentation and implementation never drift.
 */
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { DEFAULT_CORS_HEADERS, DEFAULT_CORS_METHODS } from '../devrequests/devRequest.schema';
import type { ConsumerType } from '../../types/domain';

export interface PlannedStep {
  policy: string; // policy name in the bundle (or FC-<sharedflow>)
  type: string; // Apigee policy type
  purpose: string;
  condition?: string;
}

export interface FlowPlan {
  proxyPreFlowRequest: PlannedStep[];
  proxyPreFlowResponse: PlannedStep[];
  proxyPostFlowResponse: PlannedStep[];
  targetPreFlowRequest: PlannedStep[];
  targetPostFlowResponse: PlannedStep[];
}

export const fc = (sf: string) => `FC-${sf}`;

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

type PlanInput = Pick<DevRequestConfig, 'security' | 'cors' | 'ipAllowlist' | 'threatProtection' | 'sharedFlows' | 'target'>;

export function buildFlowPlan(c: PlanInput): FlowPlan {
  const req: PlannedStep[] = [];
  req.push({ policy: 'AM-CorrelationId', type: 'AssignMessage', purpose: 'Ensure X-Correlation-ID (reuse inbound value or generate from messageid)' });
  if (c.cors.enabled) req.push({ policy: 'CORS-Add', type: 'CORS', purpose: 'Handle CORS preflight & add CORS headers for allowed origins' });
  if (c.ipAllowlist.enabled) req.push({ policy: 'AC-IP-Allowlist', type: 'AccessControl', purpose: 'Allow only whitelisted client IP ranges' });
  if (c.security.mtlsRequired)
    req.push({ policy: 'RF-mTLS-Required', type: 'RaiseFault', purpose: 'Reject requests where the load balancer did not verify a client certificate', condition: 'request.header.X-Client-Cert-Present != "true"' });
  req.push({ policy: 'SA-SpikeArrest', type: 'SpikeArrest', purpose: 'Protect backend from traffic spikes' });

  switch (c.security.authType) {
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
  req.push({ policy: 'Q-Quota', type: 'Quota', purpose: 'Enforce per-app quota from product / proxy configuration' });
  req.push({
    policy: 'RF-PayloadTooLarge',
    type: 'RaiseFault',
    purpose: `Reject payloads larger than ${c.threatProtection.maxPayloadKb} KB`,
    condition: `request.header.Content-Length > ${c.threatProtection.maxPayloadKb * 1024}`,
  });
  if (c.threatProtection.json)
    req.push({ policy: 'JTP-JSONThreatProtection', type: 'JSONThreatProtection', purpose: 'Limit JSON depth, sizes and counts', condition: 'request.header.Content-Type ~~ "application/json.*"' });
  if (c.threatProtection.oasValidation) req.push({ policy: 'OAS-ValidateRequest', type: 'OASValidation', purpose: 'Validate request against the approved OpenAPI spec' });
  for (const sf of c.sharedFlows.preFlow) req.push({ policy: fc(sf), type: 'FlowCallout', purpose: `Shared flow ${sf}` });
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
  for (const sf of c.sharedFlows.postFlow) postResp.push({ policy: fc(sf), type: 'FlowCallout', purpose: `Shared flow ${sf}` });

  return { proxyPreFlowRequest: req, proxyPreFlowResponse: [], proxyPostFlowResponse: postResp, targetPreFlowRequest: targetReq, targetPostFlowResponse: targetResp };
}
