/**
 * Apigee X policy XML templates. Naming convention: <TypePrefix>-<Purpose> (see docs/05-development-guidelines.md §3).
 */
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { esc, XML_HEADER } from './xml';

const wrap = (body: string) => XML_HEADER + body.trim() + '\n';
/** A time format with colons must come from a variable, a template cannot hold it as a literal. */
const errorTimeFormat = (indent: string) =>
  ['<AssignVariable>', '  <Name>apierror.timeFormat</Name>', "  <Value>yyyy-MM-dd'T'HH:mm:ss.SSS'Z'</Value>", '</AssignVariable>'].map((l) => indent + l).join('\n');
/** Standard error object (standards library, schema Error); needs errorTimeFormat() earlier in the same policy. */
const errorPayload = (code: string, message: string, reason: string) =>
  `{"code":"${code}","message":"${message}","reason":"${reason}","APIMsgRefId":"{messageid}","timestamp":"{timeFormatUTCMs(apierror.timeFormat,system.timestamp)}"}`;

export const policies = {
  correlationId: () =>
    wrap(`
<AssignMessage continueOnError="false" enabled="true" name="AM-CorrelationId">
  <AssignVariable>
    <Name>request.header.X-Correlation-ID</Name>
    <Template>{firstnonnull(request.header.X-Correlation-ID,messageid)}</Template>
  </AssignVariable>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
</AssignMessage>`),

  cors: (c: DevRequestConfig['cors']) =>
    wrap(`
<CORS continueOnError="false" enabled="true" name="CORS-Add">
  <AllowOrigins>${esc(c.allowOrigins.join(', '))}</AllowOrigins>
  <AllowMethods>${esc(c.allowMethods.join(', '))}</AllowMethods>
  <AllowHeaders>${esc(c.allowHeaders.join(', '))}</AllowHeaders>
  <ExposeHeaders>x-correlation-id</ExposeHeaders>
  <MaxAge>${c.maxAgeSec}</MaxAge>
  <AllowCredentials>false</AllowCredentials>
  <GeneratePreflightResponse>true</GeneratePreflightResponse>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
</CORS>`),

  ipAllowlist: (cidrs: string[]) => {
    const rules = cidrs
      .map((c) => {
        const [ip, mask = '32'] = c.split('/');
        return `      <MatchRule action="ALLOW"><SourceAddress mask="${esc(mask)}">${esc(ip)}</SourceAddress></MatchRule>`;
      })
      .join('\n');
    return wrap(`
<AccessControl continueOnError="false" enabled="true" name="AC-IP-Allowlist">
  <IPRules noRuleMatchAction="DENY">
${rules}
  </IPRules>
  <ValidateBasedOn>X_FORWARDED_FOR_ALL_IP</ValidateBasedOn>
</AccessControl>`);
  },

  mtlsRequired: () =>
    wrap(`
<RaiseFault continueOnError="false" enabled="true" name="RF-mTLS-Required">
  <FaultResponse>
${errorTimeFormat('    ')}
    <Set>
      <StatusCode>403</StatusCode>
      <ReasonPhrase>Forbidden</ReasonPhrase>
      <Headers><Header name="Content-Type">application/json</Header></Headers>
      <Payload contentType="application/json">${errorPayload('MTLS_REQUIRED', 'A valid client certificate is required', 'FORBIDDEN')}</Payload>
    </Set>
  </FaultResponse>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
</RaiseFault>`),

  spikeArrest: (rate: string) =>
    wrap(`
<SpikeArrest continueOnError="false" enabled="true" name="SA-SpikeArrest">
  <Identifier ref="proxy.client.ip"/>
  <Rate>${esc(rate)}</Rate>
  <UseEffectiveCount>true</UseEffectiveCount>
</SpikeArrest>`),

  verifyAccessToken: (scopes: string[]) =>
    wrap(`
<OAuthV2 continueOnError="false" enabled="true" name="OA-VerifyAccessToken">
  <Operation>VerifyAccessToken</Operation>
${scopes.length ? `  <Scope>${esc(scopes.join(' '))}</Scope>\n` : ''}</OAuthV2>`),

  verifyApiKey: () =>
    wrap(`
<VerifyAPIKey continueOnError="false" enabled="true" name="VA-VerifyAPIKey">
  <APIKey ref="request.header.x-api-key"/>
</VerifyAPIKey>`),

  verifyJwt: (jwt: NonNullable<DevRequestConfig['security']['jwt']>) =>
    wrap(`
<VerifyJWT continueOnError="false" enabled="true" name="VJ-VerifyJWT">
  <Algorithm>RS256</Algorithm>
  <PublicKey>
    <JWKS uri="${esc(jwt.jwksUri)}"/>
  </PublicKey>
  <Issuer>${esc(jwt.issuer)}</Issuer>
  <Audience>${esc(jwt.audience)}</Audience>
  <TimeAllowance>60s</TimeAllowance>
</VerifyJWT>`),

  /** Quota uses API product settings when present, falls back to proxy configuration. */
  quota: (name: string, q: DevRequestConfig['traffic']['quota'], identifierRef: string) =>
    wrap(`
<Quota continueOnError="false" enabled="true" name="${esc(name)}" type="calendar">
  <Allow count="${q.limit}" countRef="apiproduct.developer.quota.limit"/>
  <Interval ref="apiproduct.developer.quota.interval">${q.interval}</Interval>
  <TimeUnit ref="apiproduct.developer.quota.timeunit">${q.timeUnit}</TimeUnit>
  <StartTime>2024-01-01 00:00:00</StartTime>
  <Identifier ref="${esc(identifierRef)}"/>
  <Distributed>true</Distributed>
  <Synchronous>true</Synchronous>
</Quota>`),

  jsonThreatProtection: () =>
    wrap(`
<JSONThreatProtection continueOnError="false" enabled="true" name="JTP-JSONThreatProtection">
  <ArrayElementCount>200</ArrayElementCount>
  <ContainerDepth>10</ContainerDepth>
  <ObjectEntryCount>100</ObjectEntryCount>
  <ObjectEntryNameLength>64</ObjectEntryNameLength>
  <Source>request</Source>
  <StringValueLength>8192</StringValueLength>
</JSONThreatProtection>`),

  payloadTooLarge: () =>
    wrap(`
<RaiseFault continueOnError="false" enabled="true" name="RF-PayloadTooLarge">
  <FaultResponse>
${errorTimeFormat('    ')}
    <Set>
      <StatusCode>413</StatusCode>
      <ReasonPhrase>Payload Too Large</ReasonPhrase>
      <Payload contentType="application/json">${errorPayload('PAYLOAD_TOO_LARGE', 'Request payload exceeds the allowed size', 'PAYLOAD_TOO_LARGE')}</Payload>
    </Set>
  </FaultResponse>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
</RaiseFault>`),

  oasValidation: (specFile: string) =>
    wrap(`
<OASValidation continueOnError="false" enabled="true" name="OAS-ValidateRequest">
  <OASResource>oas://${esc(specFile)}</OASResource>
  <Options>
    <ValidateMessageBody>true</ValidateMessageBody>
    <AllowUnspecifiedParameters>
      <Header>true</Header>
      <Query>false</Query>
      <Cookie>true</Cookie>
    </AllowUnspecifiedParameters>
  </Options>
  <Source>request</Source>
</OASValidation>`),

  removeAuthHeaders: () =>
    wrap(`
<AssignMessage continueOnError="false" enabled="true" name="AM-RemoveAuthHeaders">
  <Remove>
    <Headers>
      <Header name="Authorization"/>
      <Header name="x-api-key"/>
      <Header name="apikey"/>
    </Headers>
    <QueryParams>
      <QueryParam name="apikey"/>
    </QueryParams>
  </Remove>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
  <AssignTo createNew="false" transport="http" type="request"/>
</AssignMessage>`),

  flowCallout: (sharedFlow: string) =>
    wrap(`
<FlowCallout continueOnError="false" enabled="true" name="FC-${esc(sharedFlow)}">
  <SharedFlowBundle>${esc(sharedFlow)}</SharedFlowBundle>
</FlowCallout>`),

  /** F6: a catalogue pattern with its parameters (from the development request). */
  patternCallout: (name: string, sharedFlow: string, params: [string, string][]) =>
    wrap(`
<FlowCallout continueOnError="false" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>${esc(sharedFlow)}</SharedFlowBundle>
  <Parameters>
${params.map(([k, v]) => `    <Parameter name="${esc(k)}">${esc(v)}</Parameter>`).join('\n')}
  </Parameters>
</FlowCallout>`),

  /** F5: marks the operation for the structured log / analytics. <Value> is literal (no template), so {param} stays as written. */
  operationMarker: (name: string, operationId: string, pathTemplate: string) =>
    wrap(`
<AssignMessage continueOnError="true" enabled="true" name="${esc(name)}">
  <AssignVariable>
    <Name>obs.input.operation</Name>
    <Value>${esc(operationId)}</Value>
  </AssignVariable>
  <AssignVariable>
    <Name>obs.input.pathTemplate</Name>
    <Value>${esc(pathTemplate)}</Value>
  </AssignVariable>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
</AssignMessage>`),

  /** F5: post-proxy observability chain on the fault path. continueOnError: logging never changes the error response. */
  observabilityFaultCallout: (name: string, sharedFlow: string) =>
    wrap(`
<FlowCallout continueOnError="true" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>${esc(sharedFlow)}</SharedFlowBundle>
</FlowCallout>`),

  /**
   * F4: calls sf-traffic-policy-v1 for one operation. No limit numbers here – they come from the API product and the
   * traffic-limits KVM; backendSpike is only the fallback when the proxy's KVM entry X.<proxy> is not deployed yet.
   */
  trafficCallout: (name: string, operationId: string, backendSpike: string) =>
    wrap(`
<FlowCallout continueOnError="false" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>sf-traffic-policy-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="traffic.input.operation">${esc(operationId)}</Parameter>
    <Parameter name="traffic.input.backendSpike">${esc(backendSpike)}</Parameter>
  </Parameters>
</FlowCallout>`),

  /** F2: returns the error the security baseline decided (when the flow hook continued after it). */
  securityRaise: (name: string) =>
    wrap(`
<FlowCallout continueOnError="false" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>sf-error-handler-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="errfw.input.system">AUTH</Parameter>
    <Parameter name="errfw.input.code" ref="secbase.result.code"/>
    <Parameter name="errfw.input.httpStatus" ref="secbase.result.status"/>
    <Parameter name="errfw.input.reason" ref="secbase.result.reason"/>
    <Parameter name="errfw.input.message" ref="secbase.result.message"/>
    <Parameter name="errfw.input.override">true</Parameter>
    <Parameter name="errfw.input.raise">true</Parameter>
  </Parameters>
</FlowCallout>`),

  /** F2: the proxy's guard – no call reaches the proxy logic unless the baseline applied this proxy's profile. */
  securityGuard: (name: string, profile: string) =>
    wrap(`
<!-- F2 security profile ${esc(profile)}: this proxy has no authentication policy of its own. sf-security-baseline-v1
     (Pre-proxy flow hook) authenticates; without it (hook, shared flow or KVM entry missing) every call is refused. -->
<FlowCallout continueOnError="false" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>sf-error-handler-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="errfw.input.system">AUTH</Parameter>
    <Parameter name="errfw.input.code">BASELINE_NOT_APPLIED</Parameter>
    <Parameter name="errfw.input.httpStatus">503</Parameter>
    <Parameter name="errfw.input.reason">SERVICE_UNAVAILABLE</Parameter>
    <Parameter name="errfw.input.message">The security baseline is not active for this API in this environment. Contact the API team.</Parameter>
    <Parameter name="errfw.input.override">true</Parameter>
    <Parameter name="errfw.input.raise">true</Parameter>
  </Parameters>
</FlowCallout>`),

  /** Target response handling: the rules come from the KVM entry of the proxy (key) for this TargetEndpoint. */
  targetResponse: (name: string, proxyName: string, endpoint: string) =>
    wrap(`
<FlowCallout continueOnError="false" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>sf-target-response-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="tresp.input.key">${esc(proxyName)}</Parameter>
    <Parameter name="tresp.input.endpoint">${esc(endpoint)}</Parameter>
  </Parameters>
</FlowCallout>`),

  /** F2: authorization of one operation – required scopes (from the OpenAPI document) and claim = path parameter. */
  /** SQL injection protection: no parameters – the shared flow reads this proxy's settings from the sqli-protection KVM. */
  sqlInjection: (name: string) =>
    wrap(`
<FlowCallout continueOnError="false" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>sf-sqli-protection-v1</SharedFlowBundle>
</FlowCallout>`),
  authzCallout: (name: string, a: { scopes: string[]; claim?: string; pathTemplate?: string; param?: string }) =>
    wrap(`
<FlowCallout continueOnError="false" enabled="true" name="${esc(name)}">
  <SharedFlowBundle>sf-authz-claim-match-v1</SharedFlowBundle>
  <Parameters>
${a.scopes.length ? `    <Parameter name="authz.input.scopes">${esc(a.scopes.join(' '))}</Parameter>
` : ''}${
      a.claim
        ? `    <Parameter name="authz.input.claim">${esc(a.claim)}</Parameter>
    <Parameter name="authz.input.pathTemplate">${esc(a.pathTemplate ?? '')}</Parameter>
    <Parameter name="authz.input.param">${esc(a.param ?? '')}</Parameter>
`
        : ''
    }  </Parameters>
</FlowCallout>`),

  /** F4: rate-limit headers from the most restrictive quota enforced by sf-traffic-policy-v1. */
  trafficRateLimitHeaders: () =>
    wrap(`
<AssignMessage continueOnError="false" enabled="true" name="AM-TrafficRateLimitHeaders">
  <Set>
    <Headers>
      <Header name="X-RateLimit-Limit">{traffic.headers.limit}</Header>
      <Header name="X-RateLimit-Remaining">{traffic.headers.remaining}</Header>
      <Header name="X-RateLimit-Reset">{traffic.headers.reset}</Header>
    </Headers>
  </Set>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
  <AssignTo createNew="false" transport="http" type="response"/>
</AssignMessage>`),

  /** F4: Retry-After (seconds) on 429 responses of sf-traffic-policy-v1. */
  trafficRetryAfter: () =>
    wrap(`
<AssignMessage continueOnError="false" enabled="true" name="AM-TrafficRetryAfter">
  <Set>
    <Headers><Header name="Retry-After">{traffic.headers.retryAfter}</Header></Headers>
  </Set>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
  <AssignTo createNew="false" transport="http" type="response"/>
</AssignMessage>`),

  kvmGetBackendCreds: (kvm: string, apiKey: boolean) =>
    wrap(`
<KeyValueMapOperations continueOnError="false" enabled="true" name="KVM-GetBackendCreds" mapIdentifier="${esc(kvm)}">
  <Scope>environment</Scope>
  <ExpiryTimeInSecs>300</ExpiryTimeInSecs>
${
  apiKey
    ? `  <Get assignTo="private.backend.apikey"><Key><Parameter>apiKey</Parameter></Key></Get>`
    : `  <Get assignTo="private.backend.username"><Key><Parameter>username</Parameter></Key></Get>
  <Get assignTo="private.backend.password"><Key><Parameter>password</Parameter></Key></Get>`
}
</KeyValueMapOperations>`),

  basicAuthBackend: () =>
    wrap(`
<BasicAuthentication continueOnError="false" enabled="true" name="BA-SetBackendAuth">
  <Operation>Encode</Operation>
  <IgnoreUnresolvedVariables>false</IgnoreUnresolvedVariables>
  <User ref="private.backend.username"/>
  <Password ref="private.backend.password"/>
  <AssignTo createNew="false">request.header.Authorization</AssignTo>
</BasicAuthentication>`),

  apiKeyBackend: () =>
    wrap(`
<AssignMessage continueOnError="false" enabled="true" name="AM-SetBackendAuth">
  <Set><Headers><Header name="x-api-key">{private.backend.apikey}</Header></Headers></Set>
  <IgnoreUnresolvedVariables>false</IgnoreUnresolvedVariables>
  <AssignTo createNew="false" transport="http" type="request"/>
</AssignMessage>`),

  securityHeaders: () =>
    wrap(`
<AssignMessage continueOnError="false" enabled="true" name="AM-SecurityHeaders">
  <Set>
    <Headers>
      <Header name="Strict-Transport-Security">max-age=31536000; includeSubDomains</Header>
      <Header name="X-Content-Type-Options">nosniff</Header>
      <Header name="Cache-Control">no-store</Header>
      <Header name="X-Correlation-ID">{request.header.X-Correlation-ID}</Header>
    </Headers>
  </Set>
  <Remove>
    <Headers>
      <Header name="Server"/>
      <Header name="X-Powered-By"/>
    </Headers>
  </Remove>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
  <AssignTo createNew="false" transport="http" type="response"/>
</AssignMessage>`),

  notFound: () =>
    wrap(`
<RaiseFault continueOnError="false" enabled="true" name="RF-NotFound">
  <FaultResponse>
${errorTimeFormat('    ')}
    <Set>
      <StatusCode>404</StatusCode>
      <ReasonPhrase>Not Found</ReasonPhrase>
      <Payload contentType="application/json">${errorPayload('RESOURCE_NOT_FOUND', 'No resource matches {request.verb} {proxy.pathsuffix}', 'NOT_FOUND')}</Payload>
    </Set>
  </FaultResponse>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
</RaiseFault>`),

  /**
   * Builds the standard error body for any policy fault while keeping the fault's HTTP status. The variables come first:
   * the policy runs its elements in order, and a template cannot nest functions.
   */
  errorDefault: () =>
    wrap(`
<AssignMessage continueOnError="false" enabled="true" name="AM-Error-Default">
${errorTimeFormat('  ')}
  <AssignVariable>
    <Name>apierror.code</Name>
    <Value>GATEWAY_ERROR</Value>
    <Ref>fault.name</Ref>
  </AssignVariable>
  <AssignVariable>
    <Name>apierror.message</Name>
    <Value>Request could not be processed</Value>
    <Ref>error.message</Ref>
  </AssignVariable>
  <Set>
    <Headers><Header name="X-Correlation-ID">{request.header.X-Correlation-ID}</Header></Headers>
    <Payload contentType="application/json">${errorPayload('{apierror.code}', '{escapeJSON(apierror.message)}', 'GATEWAY_ERROR')}</Payload>
  </Set>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
  <AssignTo createNew="false" transport="http" type="response"/>
</AssignMessage>`),
};
