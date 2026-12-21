/**
 * F5 Observability & Logging – the platform standard in one place:
 *   - the shared flows and the flow hooks they are attached to
 *   - the log schema (apim-log v1) written by sf-logging-v1 (allow list: nothing else is ever logged)
 *   - the custom analytics dimensions captured by sf-analytics-dimensions-v1 (DataCapture → data collectors)
 *   - the Cloud Monitoring / Logging names used by the generated dashboards and alerts
 * Tests keep this file in step with the shared flows in templates/apim-repo (obs-build-log.js, DC-ObsDimensions.xml,
 * obs-collect.js latency buckets).
 */

export const LOG_SCHEMA_VERSION = 1;
/** Cloud Logging log id written by ML-CloudLogging (projects/<org>/logs/<LOG_ID>; in Apigee X the org is the GCP project). */
export const LOG_ID = 'apigee-api-transactions';
/** KVM (environment, encrypted) holding the salt of the client IP hash; written by the observability pipeline. */
export const OBS_CONFIG_KVM = 'observability-config';
export const IP_SALT_KEY = 'ipHashSalt';

/** Shared flows of the framework, in deploy order (a shared flow is deployed after the ones it calls). */
export const OBS_SHARED_FLOWS = ['sf-trace-context-v1', 'sf-analytics-dimensions-v1', 'sf-logging-v1', 'sf-hook-preproxy-v1', 'sf-hook-postproxy-v1'] as const;
export const PRE_PROXY_HOOK_FLOW = 'sf-hook-preproxy-v1';
export const POST_PROXY_HOOK_FLOW = 'sf-hook-postproxy-v1';
/** Shared flows a generated proxy calls directly (fault path) – must be deployed before the proxy. */
export const PROXY_FAULT_PATH_FLOWS = ['sf-analytics-dimensions-v1', 'sf-logging-v1', POST_PROXY_HOOK_FLOW];

export type FlowHookName = 'PreProxyFlowHook' | 'PostProxyFlowHook';
export const FLOW_HOOKS: Record<FlowHookName, string> = {
  PreProxyFlowHook: PRE_PROXY_HOOK_FLOW,
  PostProxyFlowHook: POST_PROXY_HOOK_FLOW,
};

export interface LogField {
  name: string;
  type: 'string' | 'integer' | 'boolean' | 'string|null' | 'integer|null';
  source: string;
  description: string;
  /** F3 data class of the field itself */
  classification: 'Public' | 'Internal' | 'Confidential';
}

/** apim-log v1. Order = order in the JSON entry. Changing it is an ARCH decision (DATA / SEC consulted) and a new version. */
export const LOG_SCHEMA: LogField[] = [
  { name: 'schemaVersion', type: 'integer', source: 'constant 1', description: 'Version of this log schema', classification: 'Public' },
  { name: 'logType', type: 'string', source: 'constant apim.transaction', description: 'Kind of entry', classification: 'Public' },
  { name: 'timestamp', type: 'string', source: 'system.timestamp', description: 'Time the entry was written (ISO 8601, UTC)', classification: 'Internal' },
  { name: 'correlationId', type: 'string', source: 'sf-trace-context-v1', description: 'X-Correlation-ID (reused from the consumer when valid, otherwise generated); returned to the consumer and sent to the backend', classification: 'Internal' },
  { name: 'traceId', type: 'string|null', source: 'sf-trace-context-v1', description: 'W3C trace id (traceparent) shared with the backend', classification: 'Internal' },
  { name: 'messageId', type: 'string|null', source: 'messageid', description: 'Apigee message id (matches Apigee debug sessions)', classification: 'Internal' },
  { name: 'apiName', type: 'string', source: 'apiproxy.name', description: 'Proxy name', classification: 'Internal' },
  { name: 'proxyRevision', type: 'string', source: 'apiproxy.revision', description: 'Deployed proxy revision', classification: 'Internal' },
  { name: 'env', type: 'string', source: 'environment.name', description: 'Apigee environment', classification: 'Internal' },
  { name: 'operation', type: 'string|null', source: 'AM-Op-<operationId> (generated) / traffic.input.operation', description: 'OpenAPI operationId of the call; null when the call failed before the operation flow', classification: 'Internal' },
  { name: 'pathTemplate', type: 'string|null', source: 'AM-Op-<operationId> (generated)', description: 'Path template, e.g. /orders/{orderId}. The raw path is never logged (it can contain personal data)', classification: 'Internal' },
  { name: 'verb', type: 'string', source: 'request.verb', description: 'HTTP method', classification: 'Internal' },
  { name: 'status', type: 'integer|null', source: 'message.status.code', description: 'HTTP status returned to the consumer', classification: 'Internal' },
  { name: 'app', type: 'string|null', source: 'developer.app.name', description: 'Consumer app (the API key / client id itself is never logged)', classification: 'Internal' },
  { name: 'product', type: 'string|null', source: 'apiproduct.name', description: 'API product the call was authorised for', classification: 'Internal' },
  { name: 'tier', type: 'string|null', source: 'apiproduct.tier (F4 product attribute)', description: 'Product tier', classification: 'Internal' },
  { name: 'tenant', type: 'string|null', source: 'app attribute tenant (set by the portal)', description: 'Consumer organisation', classification: 'Internal' },
  { name: 'errorCode', type: 'string|null', source: 'errfw.result.code / fault.name / HTTP status', description: 'Error code returned (error framework code when it ran)', classification: 'Internal' },
  { name: 'errorSystem', type: 'string|null', source: 'errfw.result.system', description: 'Error system (e.g. AUTH, TRAFFIC, PAYMENTS); GATEWAY / BACKEND for errors outside the error framework', classification: 'Internal' },
  { name: 'errorSource', type: 'string|null', source: 'errfw.result.source', description: 'CATALOG | SYSTEM_DEFAULT | GLOBAL_DEFAULT | BUILT_IN | NOT_CATALOGUED', classification: 'Internal' },
  { name: 'trafficLevel', type: 'string|null', source: 'traffic.result.level (F4)', description: 'Limit level that rejected the call (product, proxy, resource, backend)', classification: 'Internal' },
  { name: 'limitSource', type: 'string|null', source: 'traffic.result.source (F4)', description: 'Where that limit came from (override, default, tier …)', classification: 'Internal' },
  { name: 'latencyTotalMs', type: 'integer|null', source: 'system.timestamp − client.received.start.timestamp', description: 'Time in Apigee until the entry was written (does not include sending the response)', classification: 'Internal' },
  { name: 'latencyTargetMs', type: 'integer|null', source: 'target.received.end − target.sent.start', description: 'Backend time; null when the backend was not called', classification: 'Internal' },
  { name: 'latencyBucket', type: 'string', source: 'latencyTargetMs', description: 'none | lt100ms | 100-499ms | 500-999ms | 1-3s | gt3s', classification: 'Internal' },
  { name: 'backendCalled', type: 'boolean', source: 'target.sent.start.timestamp', description: 'Whether the call reached the backend', classification: 'Internal' },
  { name: 'clientIpHash', type: 'string|null', source: 'X-Forwarded-For (first) / proxy.client.ip + salt', description: 'Salted SHA-256 of the client IP (32 hex); null without a salt. The raw IP is never logged', classification: 'Confidential' },
  { name: 'dataClass', type: 'string|null', source: 'KVM data-governance A.<proxy> (F3)', description: 'Data class of the API (PUBLIC | INTERNAL | CONFIDENTIAL | RESTRICTED); Cloud Logging routes the entry to the log retention of the class. null until the API is registered by a data governance deployment', classification: 'Internal' },
];

/** Never logged, whatever a proxy does (documented in the log standard and enforced by the allow list). */
export const NEVER_LOGGED = [
  'Request and response payloads',
  'Query strings and raw paths (use pathTemplate)',
  'Headers other than the correlation id and trace id (no Authorization, cookies, API keys)',
  'API keys / client ids (an API key IS the client id) and tokens',
  'Raw client IP addresses (salted hash only)',
];

export interface DataCollector {
  name: string;
  type: 'STRING' | 'INTEGER' | 'FLOAT' | 'BOOLEAN' | 'DATETIME';
  variable: string;
  description: string;
}

/** Custom analytics dimensions (data collectors, org level). Keep in step with DC-ObsDimensions.xml (tested). */
export const DATA_COLLECTORS: DataCollector[] = [
  { name: 'dc_apim_tenant', type: 'STRING', variable: 'obs.result.tenant', description: 'F5: consumer organisation (app attribute tenant)' },
  { name: 'dc_apim_tier', type: 'STRING', variable: 'obs.result.tier', description: 'F5: product tier (F4)' },
  { name: 'dc_apim_consumer', type: 'STRING', variable: 'obs.result.app', description: 'F5: consumer app name' },
  { name: 'dc_apim_operation', type: 'STRING', variable: 'obs.result.operation', description: 'F5: OpenAPI operationId' },
  { name: 'dc_apim_error_code', type: 'STRING', variable: 'obs.result.errorCode', description: 'F5: error code returned (error framework)' },
  { name: 'dc_apim_error_system', type: 'STRING', variable: 'obs.result.errorSystem', description: 'F5: error system (error framework)' },
  { name: 'dc_apim_error_source', type: 'STRING', variable: 'obs.result.errorSource', description: 'F5: CATALOG | SYSTEM_DEFAULT | GLOBAL_DEFAULT | BUILT_IN | NOT_CATALOGUED' },
  { name: 'dc_apim_latency_bucket', type: 'STRING', variable: 'obs.result.latencyBucket', description: 'F5: backend latency bucket' },
  { name: 'dc_apim_traffic_level', type: 'STRING', variable: 'obs.result.trafficLevel', description: 'F5/F4: limit level that rejected the call' },
  { name: 'dc_apim_limit_source', type: 'STRING', variable: 'obs.result.limitSource', description: 'F5/F4: source of that limit' },
];

/** Backend latency buckets – same thresholds as bucket() in obs-collect.js (tested). */
export const LATENCY_BUCKETS: { label: string; maxMs: number | null }[] = [
  { label: 'lt100ms', maxMs: 100 },
  { label: '100-499ms', maxMs: 500 },
  { label: '500-999ms', maxMs: 1000 },
  { label: '1-3s', maxMs: 3000 },
  { label: 'gt3s', maxMs: null },
];
export function latencyBucket(ms: number | null): string {
  if (ms === null) return 'none';
  return LATENCY_BUCKETS.find((b) => b.maxMs === null || ms < b.maxMs)!.label;
}

/**
 * Apigee X system metrics in Cloud Monitoring used by the generated dashboards and alerts.
 * Verify the names in Metrics Explorer of the Apigee project during the first pilot (Guide 13, section 9).
 */
export const APIGEE_METRICS = {
  proxyResource: 'apigee.googleapis.com/ProxyV2',
  targetResource: 'apigee.googleapis.com/TargetV2',
  proxyRequests: 'apigee.googleapis.com/proxyv2/request_count',
  proxyResponses: 'apigee.googleapis.com/proxyv2/response_count',
  proxyLatency: 'apigee.googleapis.com/proxyv2/latencies_percentile',
  targetResponses: 'apigee.googleapis.com/targetv2/response_count',
  targetLatency: 'apigee.googleapis.com/targetv2/latencies_percentile',
};

/** Log-based metric (created by the pipeline) counting failed calls by error code from the structured log. */
export const ERROR_METRIC = 'apim_error_calls';
export const ERROR_METRIC_TYPE = `logging.googleapis.com/user/${ERROR_METRIC}`;
/** Monitored resource of the log-based metric: ML-CloudLogging writes with <ResourceType>global</ResourceType>.
 *  Cloud Monitoring rejects alert filters without a resource.type restriction (HTTP 400). */
export const ERROR_METRIC_RESOURCE = 'global';

/** Placeholders the pipeline fills from observability/environments/<env>.json (see ci/scripts/apigee-deploy.sh). */
export const PH = {
  org: '${ORG}',
  env: '${ENV}',
  project: '${PROJECT}',
  errorRateRatio: '${ERROR_RATE_RATIO}',
  latencyP95Ms: '${LATENCY_P95_MS}',
  authFailuresPerSec: '${AUTH_FAILURES_PER_SEC}',
  traffic429PerSec: '${TRAFFIC_429_PER_SEC}',
  channels: '${NOTIFICATION_CHANNELS}',
} as const;

// ---------------------------------------------------------------- links
const enc = encodeURIComponent;

/** Logs Explorer query for one call or for one API. */
export function logsQuery(opts: { org: string; correlationId?: string; apiName?: string; env?: string; errorsOnly?: boolean }) {
  const lines = [`logName="projects/${opts.org}/logs/${LOG_ID}"`];
  if (opts.correlationId) lines.push(`jsonPayload.correlationId="${opts.correlationId}"`);
  if (opts.apiName) lines.push(`labels.apiName="${opts.apiName}"`);
  if (opts.env) lines.push(`labels.env="${opts.env}"`);
  if (opts.errorsOnly) lines.push('jsonPayload.status>=400');
  return lines.join('\n');
}

export const logsExplorerUrl = (project: string, q: string) => `https://console.cloud.google.com/logs/query;query=${enc(q)};duration=P7D?project=${enc(project)}`;
export const traceUrl = (project: string, traceId: string) => `https://console.cloud.google.com/traces/list?project=${enc(project)}&tid=${enc(traceId)}`;
/** Cloud Monitoring dashboard list (the API's dashboard is titled dashboardTitle(apiName)). */
export const dashboardsUrl = (project: string) => `https://console.cloud.google.com/monitoring/dashboards?project=${enc(project)}`;
export const dashboardTitle = (apiName: string) => `APIM – ${apiName}`;

/** Correlation id format accepted by sf-trace-context-v1 (anything else is replaced at the gateway). */
export const CORRELATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const TRACE_ID_RE = /^[0-9a-f]{32}$/;
