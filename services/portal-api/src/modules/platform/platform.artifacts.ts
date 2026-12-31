/**
 * Platform artifacts: the proxy and shared flows every generated proxy relies on. They live in templates/apim-repo,
 * are committed to the APIM repo by `npm run bootstrap:apim` and are deployed once per environment, either by
 * `npm run bootstrap:apim -- --deploy` or from Admin → Integration Health → Platform artifacts.
 */
import { releaseJobName } from '../../integrations/jenkins/jenkins.client';

export interface PlatformArtifact {
  kind: 'proxy' | 'sharedflow';
  name: string;
  /** bundle folder in the APIM repo (ARTIFACT_PATH of the Jenkins job) */
  path: string;
  description: string;
}

export const PLATFORM_ARTIFACTS: PlatformArtifact[] = [
  { kind: 'sharedflow', name: 'sf-mtls-cert-binding-v1', path: 'sharedflows/sf-mtls-cert-binding-v1/sharedflowbundle', description: 'Binds the partner client certificate to the app (mTLS)' },
  { kind: 'sharedflow', name: 'sf-error-handler-v1', path: 'sharedflows/sf-error-handler-v1/sharedflowbundle', description: 'Error framework: standard, localised errors from the error-catalog KVM' },
  // F5 service callout log: called after every ServiceCallout (sf-target-auth-v1's token call too), so it is deployed before them
  { kind: 'sharedflow', name: 'sf-callout-log-v1', path: 'sharedflows/sf-callout-log-v1/sharedflowbundle', description: 'Observability (F5): one log entry per ServiceCallout (apim-callout v1) – redacted headers, masked payloads when switched on' },
  // Configuration management: reads a key of an environment KVM; raises through sf-error-handler-v1, so it is deployed after it
  { kind: 'sharedflow', name: 'sf-config-lookup-v1', path: 'sharedflows/sf-config-lookup-v1/sharedflowbundle', description: 'Configuration management: returns the value of a key of an environment KVM (secrets into private.*)' },
  // calls sf-error-handler-v1, so it is deployed after it
  // F6 mediation patterns: call sf-error-handler-v1 (target auth, idempotency), so they are deployed after it
  { kind: 'sharedflow', name: 'sf-target-auth-v1', path: 'sharedflows/sf-target-auth-v1/sharedflowbundle', description: 'Mediation patterns (F6): backend authentication – OAuth client credentials with token cache, Basic or API key, from the target-auth KVM' },
  { kind: 'sharedflow', name: 'sf-cache-v1', path: 'sharedflows/sf-cache-v1/sharedflowbundle', description: 'Mediation patterns (F6): response cache per consumer for GET operations' },
  { kind: 'sharedflow', name: 'sf-idempotency-v1', path: 'sharedflows/sf-idempotency-v1/sharedflowbundle', description: 'Mediation patterns (F6): Idempotency-Key – replay of the first answer, 422 on a reused key' },
  { kind: 'sharedflow', name: 'sf-traffic-policy-v1', path: 'sharedflows/sf-traffic-policy-v1/sharedflowbundle', description: 'Traffic framework (F4): per-consumer quota and spike arrest at product, proxy and resource level from the traffic-limits KVM' },
  // SQL injection protection: raises through sf-error-handler-v1, so it is deployed after it
  { kind: 'sharedflow', name: 'sf-sqli-protection-v1', path: 'sharedflows/sf-sqli-protection-v1/sharedflowbundle', description: 'SQL injection protection: checks query, path, headers and payload with the patterns of the sqli-protection KVM' },
  // F5 Observability: called by the flow hook wrappers, so they are deployed before them. sf-analytics-dimensions-v1
  // needs the org data collectors (created by the observability pipeline) to exist first.
  { kind: 'sharedflow', name: 'sf-trace-context-v1', path: 'sharedflows/sf-trace-context-v1/sharedflowbundle', description: 'Observability (F5): W3C traceparent + X-Correlation-ID, sent to the backend' },
  { kind: 'sharedflow', name: 'sf-analytics-dimensions-v1', path: 'sharedflows/sf-analytics-dimensions-v1/sharedflowbundle', description: 'Observability (F5): custom analytics dimensions (DataCapture)' },
  { kind: 'sharedflow', name: 'sf-logging-v1', path: 'sharedflows/sf-logging-v1/sharedflowbundle', description: 'Observability (F5): one structured JSON log entry per call to Cloud Logging (log schema apim-log v1)' },
  { kind: 'sharedflow', name: 'sf-target-logging-v1', path: 'sharedflows/sf-target-logging-v1/sharedflowbundle', description: 'Observability (F5): one log entry per backend call (apim-target v1) – endpoint, server, redacted headers, masked payloads when switched on' },
  // Target response handling: calls sf-target-logging-v1 and raises through sf-error-handler-v1, so it is deployed after both
  { kind: 'sharedflow', name: 'sf-target-response-v1', path: 'sharedflows/sf-target-response-v1/sharedflowbundle', description: 'Target response handling: success or error of every backend answer (JSON, XML, SOAP) from the target-responses KVM; errors through the error framework' },
  // F2 Security profiles: the baseline calls sf-error-handler-v1 and sf-mtls-cert-binding-v1 and is called by the Pre-proxy
  // hook wrapper, so it is deployed after those and before sf-hook-preproxy-v1
  { kind: 'sharedflow', name: 'sf-security-baseline-v1', path: 'sharedflows/sf-security-baseline-v1/sharedflowbundle', description: 'Security profiles (F2): threat protection + the authentication of the proxy\'s profile, from the security-profiles KVM' },
  { kind: 'sharedflow', name: 'sf-authz-claim-match-v1', path: 'sharedflows/sf-authz-claim-match-v1/sharedflowbundle', description: 'Security profiles (F2): required scopes per operation and token claim = path parameter (object level)' },
  { kind: 'sharedflow', name: 'sf-hook-preproxy-v1', path: 'sharedflows/sf-hook-preproxy-v1/sharedflowbundle', description: 'Pre-proxy flow hook wrapper (F5 trace context, F2 security baseline)' },
  { kind: 'sharedflow', name: 'sf-hook-postproxy-v1', path: 'sharedflows/sf-hook-postproxy-v1/sharedflowbundle', description: 'Post-proxy flow hook wrapper and fault path (F5 dimensions + logging, target log fallback)' },
  { kind: 'sharedflow', name: 'sf-hook-pretarget-v1', path: 'sharedflows/sf-hook-pretarget-v1/sharedflowbundle', description: 'Pre-target flow hook wrapper (F5: marks the backend call, correlation / trace headers to the backend)' },
  { kind: 'sharedflow', name: 'sf-hook-posttarget-v1', path: 'sharedflows/sf-hook-posttarget-v1/sharedflowbundle', description: 'Post-target flow hook wrapper (F5 target log)' },
  { kind: 'proxy', name: 'oauth-token-v1', path: 'proxies/oauth-token-v1/apiproxy', description: 'OAuth 2.0 token endpoint (/oauth/v1/token)' },
];

/** Same shape as before for the health checks: names per kind. */
export const PLATFORM = {
  proxies: PLATFORM_ARTIFACTS.filter((a) => a.kind === 'proxy').map((a) => a.name),
  sharedFlows: PLATFORM_ARTIFACTS.filter((a) => a.kind === 'sharedflow').map((a) => a.name),
};

export const platformArtifact = (name: string) => PLATFORM_ARTIFACTS.find((a) => a.name === name);

/** The bundle descriptor (e.g. sharedflowbundle/sf-logging-v1.xml): present in the repo = artifact committed. */
export const descriptorPath = (a: PlatformArtifact) => `${a.path}/${a.name}.xml`;

/** Parameters of the artifact's Jenkins job (ci/Jenkinsfile.proxy / ci/Jenkinsfile.sharedflow). */
export function platformJobParams(a: PlatformArtifact, opts: { branch: string; env: string; org: string; serviceAccount: string }) {
  return { BRANCH: opts.branch, ARTIFACT_NAME: a.name, ARTIFACT_PATH: a.path, APIGEE_ENV: opts.env, APIGEE_ORG: opts.org, PROXY_SERVICE_ACCOUNT: opts.serviceAccount };
}

/**
 * Manual release jobs of an artifact (Guide 09): release-prod deploys the latest default-branch commit to production after
 * approval, release-nonprod deploys any branch to a non-production environment. Created by bootstrap and by platform
 * deployments, never run by the portal. The bundle paths match ci/scripts/apigee-deploy.sh.
 */
export function platformReleaseJobs(a: PlatformArtifact) {
  return { prod: releaseJobName(a.kind, a.name, 'prod'), branch: releaseJobName(a.kind, a.name, 'branch') };
}

/** Validates a deployment request; returns the artifacts in their deploy order (shared flows before the proxy). */
export function selectPlatformArtifacts(names: string[] | undefined): PlatformArtifact[] {
  if (!names?.length) return [...PLATFORM_ARTIFACTS];
  const unknown = names.filter((n) => !platformArtifact(n));
  if (unknown.length) throw new Error(`Unknown platform artifact(s): ${unknown.join(', ')}`);
  return PLATFORM_ARTIFACTS.filter((a) => names.includes(a.name));
}
