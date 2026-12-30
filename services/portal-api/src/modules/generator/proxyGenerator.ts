/**
 * Generates the complete Apigee X proxy bundle (apiproxy/...) for a development request.
 * Output layout inside the APIM repository:  proxies/<proxyName>/apiproxy/**
 */
import YAML from 'yaml';
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import {
  authzCalloutName, buildFlowPlan, OBS_FAULT_CONDITION, OBS_FAULT_STEP, TARGET_FAULT_CONDITION, TARGET_FAULT_STEP, opMarkerName, PlannedStep, PREFLIGHT_ONLY, SEC_GUARD_STEP, SEC_RAISE_STEP, TRAFFIC_HEADERS_CONDITION, TRAFFIC_RETRY_CONDITION,
} from './flowPlan';
import { operationScopes, PROFILE_STRUCTURE } from '../security/security.standard';
import { POST_PROXY_HOOK_FLOW, TARGET_LOG_FLOW } from '../observability/observability.standard';
import { trafficCalloutName, usesTraffic } from './frameworks';
import { operationPatternSteps, patternCalloutParams, shortCircuitCondition } from '../patterns/patterns.standard';
import { policies } from './policies';
import { esc, escText, GeneratedFile, step, steps, toMatchPath, XML_HEADER } from './xml';
import { DEFAULT_TARGET_ENDPOINT, resourceTargets, routeOrder, type ResourceTarget } from './targets';
import type { TargetServerConfig } from '../devrequests/devRequest.schema';
import { SQLI_STEP } from '../sqli/sqli.standard';
import { targetResponseStep } from '../targetresponse/targetresponse.standard';

export const OAS_FILE = 'spec.yaml';

function quotaIdentifier(c: DevRequestConfig) {
  // F2: the baseline sets client_id for API key / OAuth and secbase.clientId for every mechanism
  if (c.security.profile && !['API_KEY', 'OAUTH2_CC'].includes(c.security.authType)) return 'secbase.clientId';
  switch (c.security.authType) {
    case 'API_KEY':
    case 'OAUTH2_CC':
      return 'client_id';
    default:
      return 'jwt.VJ-VerifyJWT.claim.azp';
  }
}

/** F2: what an operation needs from sf-authz-claim-match-v1 (null = no callout). */
export function operationAuthz(c: DevRequestConfig, spec: unknown, r: DevRequestConfig['resources'][number]) {
  if (!c.security.profile) return null;
  const scopes = PROFILE_STRUCTURE[c.security.profile].scopes ? operationScopes(spec, r.path, r.verb) : [];
  if (!scopes.length && !r.claimMatch) return null;
  return { scopes, ...(r.claimMatch ? { claim: r.claimMatch.claim, pathTemplate: r.path, param: r.claimMatch.param } : {}) };
}

/** Produces the XML for every policy referenced by the plan (+ fault / per-resource policies). */
function policyFiles(c: DevRequestConfig, plan: ReturnType<typeof buildFlowPlan>, spec: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const all: PlannedStep[] = [
    ...plan.proxyPreFlowRequest,
    ...plan.proxyPostFlowResponse,
    ...plan.targetPreFlowRequest,
    ...plan.targetPostFlowResponse,
  ];
  for (const s of all) {
    if (s.type === 'GoogleAuth') continue;
    if (s.policy === SEC_RAISE_STEP) {
      out[s.policy] = policies.securityRaise(s.policy);
      continue;
    }
    if (s.policy === SEC_GUARD_STEP) {
      out[s.policy] = policies.securityGuard(s.policy, c.security.profile!);
      continue;
    }
    if (s.policy === SQLI_STEP) {
      out[s.policy] = policies.sqlInjection(s.policy);
      continue;
    }
    const pattern = s.type === 'FlowCallout' ? patternCalloutParams(c, s.policy) : null;
    if (pattern) {
      out[s.policy] = policies.patternCallout(s.policy, pattern.sharedFlow, pattern.params);
      continue;
    }
    if (s.type === 'FlowCallout') {
      out[s.policy] = policies.flowCallout(s.policy.replace(/^FC-/, ''));
      continue;
    }
    switch (s.policy) {
      case 'AM-CorrelationId': out[s.policy] = policies.correlationId(); break;
      case 'CORS-Add': out[s.policy] = policies.cors(c.cors); break;
      case 'AC-IP-Allowlist': out[s.policy] = policies.ipAllowlist(c.ipAllowlist.cidrs); break;
      case 'RF-mTLS-Required': out[s.policy] = policies.mtlsRequired(); break;
      case 'SA-SpikeArrest': out[s.policy] = policies.spikeArrest(c.traffic.spikeArrest); break;
      case 'OA-VerifyAccessToken': out[s.policy] = policies.verifyAccessToken(c.security.scopes); break;
      case 'VA-VerifyAPIKey': out[s.policy] = policies.verifyApiKey(); break;
      case 'VJ-VerifyJWT': out[s.policy] = policies.verifyJwt(c.security.jwt!); break;
      case 'Q-Quota': out[s.policy] = policies.quota('Q-Quota', c.traffic.quota, quotaIdentifier(c)); break;
      case 'RF-PayloadTooLarge': out[s.policy] = policies.payloadTooLarge(); break;
      case 'JTP-JSONThreatProtection': out[s.policy] = policies.jsonThreatProtection(); break;
      case 'OAS-ValidateRequest': out[s.policy] = policies.oasValidation(OAS_FILE); break;
      case 'AM-RemoveAuthHeaders': out[s.policy] = policies.removeAuthHeaders(); break;
      case 'KVM-GetBackendCreds': out[s.policy] = policies.kvmGetBackendCreds(c.target.backendAuthKvm!, c.target.backendAuth === 'API_KEY_FROM_KVM'); break;
      case 'BA-SetBackendAuth': out[s.policy] = policies.basicAuthBackend(); break;
      case 'AM-SetBackendAuth': out[s.policy] = policies.apiKeyBackend(); break;
      case 'AM-SecurityHeaders': out[s.policy] = policies.securityHeaders(); break;
      case 'AM-TrafficRateLimitHeaders': out[s.policy] = policies.trafficRateLimitHeaders(); break;
      default: throw new Error(`No template for policy ${s.policy}`);
    }
  }
  if (usesTraffic(c)) {
    // F4: one FlowCallout per operation; resource quotas are resource defaults in the traffic-limits KVM instead of Q-<op>
    for (const r of c.resources.filter((x) => x.enabled)) out[trafficCalloutName(r.operationId)] = policies.trafficCallout(trafficCalloutName(r.operationId), r.operationId, c.traffic.spikeArrest);
    out['AM-TrafficRetryAfter'] = policies.trafficRetryAfter();
  } else
    for (const r of c.resources.filter((x) => x.enabled && x.quotaOverride))
      out[`Q-${r.operationId}`] = policies.quota(`Q-${r.operationId}`, r.quotaOverride!, quotaIdentifier(c));
  // F5: operation marker per operation flow + the fault-path call of the post-proxy chain
  for (const r of c.resources.filter((x) => x.enabled)) out[opMarkerName(r.operationId)] = policies.operationMarker(opMarkerName(r.operationId), r.operationId, r.path);
  // F2: authorization per operation (scopes from the OpenAPI document, claim match from the request)
  for (const r of c.resources.filter((x) => x.enabled)) {
    const a = operationAuthz(c, spec, r);
    if (a) out[authzCalloutName(r.operationId)] = policies.authzCallout(authzCalloutName(r.operationId), a);
  }
  // F6: per-operation pattern callouts (cache lookup, idempotency check)
  for (const r of c.resources.filter((x) => x.enabled))
    for (const name of operationPatternSteps(c, r.operationId)) {
      const p = patternCalloutParams(c, name)!;
      out[name] = policies.patternCallout(name, p.sharedFlow, p.params);
    }
  out[OBS_FAULT_STEP] = policies.observabilityFaultCallout(OBS_FAULT_STEP, POST_PROXY_HOOK_FLOW);
  out[TARGET_FAULT_STEP] = policies.observabilityFaultCallout(TARGET_FAULT_STEP, TARGET_LOG_FLOW);
  out['RF-NotFound'] = policies.notFound();
  out['AM-Error-Default'] = policies.errorDefault();
  // the backend's answer: one callout per TargetEndpoint (the fallback endpoint too)
  for (const e of [DEFAULT_TARGET_ENDPOINT, ...resourceTargets(c).map((t) => t.endpoint)])
    out[targetResponseStep(e)] = policies.targetResponse(targetResponseStep(e), c.proxyName, e);
  return out;
}

/** When CORS is on, every PreFlow step after CORS must skip preflight (OPTIONS) requests (except the step answering them). */
function withPreflightGuard(list: PlannedStep[], corsEnabled: boolean): PlannedStep[] {
  if (!corsEnabled) return list;
  const guard = 'request.verb != "OPTIONS"';
  return list.map((s) =>
    ['CORS-Add', 'AM-CorrelationId'].includes(s.policy) || s.condition === PREFLIGHT_ONLY ? s : { ...s, condition: s.condition ? `(${s.condition}) and (${guard})` : guard },
  );
}

function operationSteps(c: DevRequestConfig, operationId: string, quotaOverride: boolean, authz: boolean) {
  const notPreflight = c.cors.enabled ? 'request.verb != "OPTIONS"' : undefined;
  const marker = `        <Step><Name>${esc(opMarkerName(operationId))}</Name></Step>\n`;
  // F2: authorization before any traffic counter is spent
  const az = authz ? `        ${step(authzCalloutName(operationId), notPreflight)}\n` : '';
  // F6: cache lookup / idempotency check last – only authorized calls within their limits are answered from the cache
  const patterns = operationPatternSteps(c, operationId).map((n) => `        ${step(n, notPreflight)}\n`).join('');
  if (usesTraffic(c)) return `${marker}${az}        ${step(trafficCalloutName(operationId), notPreflight)}\n${patterns}`;
  return marker + az + (quotaOverride ? `        <Step><Name>Q-${esc(operationId)}</Name></Step>\n` : '') + patterns;
}

/** The error framework did not produce the response. */
const NOT_ANSWERED = 'errfw.result.source = null';

/**
 * DefaultFaultRule. The generic error body is skipped when the error framework (sf-error-handler-v1) produced the
 * response – backend errors, traffic, SQL injection … With the traffic framework the rate-limit headers are added.
 */
function defaultFaultSteps(c: DevRequestConfig) {
  // F5: last step, so the log sees the final status and the error framework's result
  const obs = `    ${step(OBS_FAULT_STEP, OBS_FAULT_CONDITION)}\n`;
  if (!usesTraffic(c)) return `    ${step('AM-Error-Default', NOT_ANSWERED)}
    <Step><Name>AM-SecurityHeaders</Name></Step>
${obs}`;
  return `    ${step('AM-Error-Default', NOT_ANSWERED)}
    ${step('AM-TrafficRateLimitHeaders', TRAFFIC_HEADERS_CONDITION)}
    ${step('AM-TrafficRetryAfter', TRAFFIC_RETRY_CONDITION)}
    <Step><Name>AM-SecurityHeaders</Name></Step>
${obs}`;
}

function proxyEndpointXml(c: DevRequestConfig, plan: ReturnType<typeof buildFlowPlan>, spec: unknown) {
  // more specific paths first so /customers/* does not shadow /customers/*/accounts – the RouteRules use the same order
  const flows = routeOrder(c.resources.filter((r) => r.enabled))
    .map(
      (r) => `    <Flow name="${esc(r.operationId)}">
      <Description>${esc(r.verb)} ${esc(r.path)}</Description>
      <Request>
${operationSteps(c, r.operationId, !!r.quotaOverride, !!operationAuthz(c, spec, r))}      </Request>
      <Response/>
      <Condition>${escText(resourceCondition(r))}</Condition>
    </Flow>`,
    )
    .join('\n');

  const pre = withPreflightGuard(plan.proxyPreFlowRequest, c.cors.enabled);
  return `${XML_HEADER}<ProxyEndpoint name="default">
  <Description>${esc(c.description ?? c.proxyName)}</Description>
  <PreFlow name="PreFlow">
    <Request>
${steps(pre)}    </Request>
    <Response/>
  </PreFlow>
  <Flows>
${flows}
    <Flow name="NotFound">
      <Description>Catch-all for undefined resources</Description>
      <Request>
        <Step><Name>RF-NotFound</Name></Step>
      </Request>
      <Response/>
      <Condition>request.verb != "OPTIONS"</Condition>
    </Flow>
  </Flows>
  <PostFlow name="PostFlow">
    <Request/>
    <Response>
${steps(plan.proxyPostFlowResponse)}    </Response>
  </PostFlow>
  <DefaultFaultRule name="default-fault">
${defaultFaultSteps(c)}    <AlwaysEnforce>true</AlwaysEnforce>
  </DefaultFaultRule>
  <HTTPProxyConnection>
    <BasePath>${esc(c.basePath)}</BasePath>
  </HTTPProxyConnection>
${
  c.cors.enabled
    ? `  <RouteRule name="preflight">
    <Condition>request.verb = "OPTIONS" and request.header.Origin != null</Condition>
  </RouteRule>
`
    : ''
}${
  shortCircuitCondition(c)
    ? `  <RouteRule name="pattern-short-circuit">
    <Condition>${esc(shortCircuitCondition(c)!)}</Condition>
  </RouteRule>
`
    : ''
}${resourceTargets(c).map(routeRuleXml).join('')}  <RouteRule name="default">
    <TargetEndpoint>${DEFAULT_TARGET_ENDPOINT}</TargetEndpoint>
  </RouteRule>
</ProxyEndpoint>
`;
}

/** Condition of a resource's conditional flow and of its RouteRule (identical, so both select the same resource). */
export const resourceCondition = (r: { path: string; verb: string }) =>
  `(proxy.pathsuffix MatchesPath "${toMatchPath(r.path)}") and (request.verb = "${r.verb.toUpperCase()}")`;

/** Every resource is routed to its dedicated TargetEndpoint. */
function routeRuleXml(t: ResourceTarget) {
  return `  <RouteRule name="${esc(t.endpoint)}">
    <Condition>${escText(resourceCondition(t))}</Condition>
    <TargetEndpoint>${esc(t.endpoint)}</TargetEndpoint>
  </RouteRule>
`;
}

interface EndpointSpec {
  name: string;
  description: string;
  server: TargetServerConfig;
  path: string;
  connectTimeoutMs: number;
  ioTimeoutMs: number;
}

/**
 * One TargetEndpoint. Every endpoint of the proxy runs the same target flows (backend authentication, F6 target-auth,
 * target shared flows) – only the server, path, timeouts and response rules differ. success.codes lets every answer of the
 * backend reach sf-target-response-v1, which decides (SOAP reports its faults with HTTP 500).
 */
function targetEndpointXml(c: DevRequestConfig, plan: ReturnType<typeof buildFlowPlan>, e: EndpointSpec) {
  const t = { ...e.server, backendAuth: c.target.backendAuth };
  const auth =
    t.backendAuth === 'GOOGLE_ID_TOKEN'
      ? `    <Authentication>\n      <GoogleIDToken><Audience>https://${esc(t.host)}</Audience></GoogleIDToken>\n    </Authentication>\n`
      : t.backendAuth === 'GOOGLE_ACCESS_TOKEN'
        ? `    <Authentication>\n      <GoogleAccessToken><Scopes><Scope>https://www.googleapis.com/auth/cloud-platform</Scope></Scopes></GoogleAccessToken>\n    </Authentication>\n`
        : '';
  return `${XML_HEADER}<TargetEndpoint name="${esc(e.name)}">
  <Description>${esc(e.description)}</Description>
  <PreFlow name="PreFlow">
    <Request>
${steps(plan.targetPreFlowRequest.filter((s) => s.type !== 'GoogleAuth'))}    </Request>
    <Response>
      ${step(targetResponseStep(e.name))}
    </Response>
  </PreFlow>
  <PostFlow name="PostFlow">
    <Request/>
    <Response>
${steps(plan.targetPostFlowResponse)}    </Response>
  </PostFlow>
  <DefaultFaultRule name="default-fault">
    ${step(TARGET_FAULT_STEP, TARGET_FAULT_CONDITION)}
    ${step('AM-Error-Default', NOT_ANSWERED)}
    <AlwaysEnforce>false</AlwaysEnforce>
  </DefaultFaultRule>
  <HTTPTargetConnection>
${auth}    <LoadBalancer>
      <Server name="${esc(t.serverName)}"/>
    </LoadBalancer>
    <Path>${esc(e.path)}</Path>
    <Properties>
      <Property name="connect.timeout.millis">${e.connectTimeoutMs}</Property>
      <Property name="io.timeout.millis">${e.ioTimeoutMs}</Property>
      <Property name="success.codes">1xx,2xx,3xx,4xx,5xx</Property>
    </Properties>
  </HTTPTargetConnection>
</TargetEndpoint>
`;
}

export function generateProxyBundle(c: DevRequestConfig, specJson: unknown): GeneratedFile[] {
  const plan = buildFlowPlan(c);
  const root = `proxies/${c.proxyName}/apiproxy`;
  const files: GeneratedFile[] = [
    {
      path: `${root}/${c.proxyName}.xml`,
      content: `${XML_HEADER}<APIProxy name="${esc(c.proxyName)}">
  <DisplayName>${esc(c.proxyName)}</DisplayName>
  <Description>${esc(c.description ?? '')} [generated by API Developer Portal]</Description>
  <BasePaths>${esc(c.basePath)}</BasePaths>
</APIProxy>
`,
    },
    { path: `${root}/proxies/default.xml`, content: proxyEndpointXml(c, plan, specJson) },
    {
      path: `${root}/targets/${DEFAULT_TARGET_ENDPOINT}.xml`,
      content: targetEndpointXml(c, plan, {
        name: DEFAULT_TARGET_ENDPOINT,
        description: `Default backend ${c.target.serverName} (fallback route)`,
        server: c.target,
        path: c.target.basePath,
        connectTimeoutMs: c.target.connectTimeoutMs,
        ioTimeoutMs: c.target.ioTimeoutMs,
      }),
    },
    // a dedicated TargetEndpoint per resource
    ...resourceTargets(c).map((t) => ({
      path: `${root}/targets/${t.endpoint}.xml`,
      content: targetEndpointXml(c, plan, {
        name: t.endpoint,
        description: `${t.verb} ${t.path} -> backend ${t.server.serverName}`,
        server: t.server,
        path: t.targetPath,
        connectTimeoutMs: t.connectTimeoutMs,
        ioTimeoutMs: t.ioTimeoutMs,
      }),
    })),
  ];
  if (c.threatProtection.oasValidation) files.push({ path: `${root}/resources/oas/${OAS_FILE}`, content: YAML.stringify(specJson) });
  for (const [name, xml] of Object.entries(policyFiles(c, plan, specJson))) files.push({ path: `${root}/policies/${name}.xml`, content: xml });
  return files;
}
