/**
 * F5 files committed to the APIM repo and applied by the observability pipeline (Jenkins apigee-observability-platform,
 * ci/scripts/apigee-deploy.sh kind "observability"):
 *
 *   observability/datacollectors.json                       org data collectors (DataCapture dimensions)
 *   observability/logging/metrics.json                      log-based metrics from the structured log
 *   observability/monitoring/alerts/platform.json           environment alerts (AUTH failures, TRAFFIC 429s)
 *   observability/monitoring/proxies/<proxy>/dashboard.json golden-signal dashboard of one proxy (all environments)
 *   observability/monitoring/proxies/<proxy>/alerts.json    alert policies of one proxy (per environment)
 *   observability/environments/<env|prod>.json              environment settings: flow hooks, trace sampling, IP salt
 *                                                           secret reference, payload logging, monitoring project,
 *                                                           thresholds, channels
 *
 * Shared files contain placeholders (${ORG}, ${ENV}, ${PROJECT}, thresholds, channels) that the pipeline fills from the
 * environment file, so one dashboard / alert template serves every environment.
 */
import type { GeneratedFile } from '../generator/xml';
import {
  APIGEE_METRICS as M, DATA_COLLECTORS, dashboardTitle, ERROR_METRIC, ERROR_METRIC_RESOURCE, ERROR_METRIC_TYPE, FLOW_HOOKS, hookContinueOnError, LOG_ID, LOG_SCHEMA_VERSION,
  PAYLOAD_MAX_BYTES, PH,
} from './observability.standard';

export interface ObservabilitySettings {
  environment: string;
  /** ATTACH = attach the F5 hook shared flows; DETACH = remove them (rollback); LEAVE = do not touch the flow hooks */
  flowHookMode: 'ATTACH' | 'DETACH' | 'LEAVE';
  /** Apigee distributed trace to Cloud Trace: null = leave unchanged, 0 = off, 0 < rate ≤ 1 = probability */
  traceSamplingRate: number | null;
  /** Secret Manager reference projects/<p>/secrets/<s>/versions/<v> of the client IP hash salt (never the value) */
  ipSaltSecret: string | null;
  /** GCP project for dashboards, alerts and log metrics (default: the Apigee org) */
  monitoringProject: string | null;
  notificationChannels: string[];
  errorRatePct: number;
  latencyP95Ms: number;
  authFailuresPerMin: number;
  traffic429PerMin: number;
  /** Target / callout entries with masked, capped payloads (SECURITY / DATA only). Default: on in non-production, off in production */
  payloadLogging: boolean;
  /** Cap per logged body in characters, after masking (PAYLOAD_MAX_BYTES bounds) */
  payloadMaxBytes: number;
  version: number;
}

export const DEFAULT_SETTINGS = (environment: string, production = false): ObservabilitySettings => ({
  environment,
  flowHookMode: 'ATTACH',
  traceSamplingRate: null,
  ipSaltSecret: null,
  monitoringProject: null,
  notificationChannels: [],
  errorRatePct: 5,
  latencyP95Ms: 3000,
  authFailuresPerMin: 60,
  traffic429PerMin: 120,
  payloadLogging: !production,
  payloadMaxBytes: PAYLOAD_MAX_BYTES.default,
  version: 0,
});

export const OBS_DIR = 'observability';
export const envFilePath = (folder: string) => `${OBS_DIR}/environments/${folder}.json`;
export const dashboardPath = (proxy: string) => `${OBS_DIR}/monitoring/proxies/${proxy}/dashboard.json`;
export const proxyAlertsPath = (proxy: string) => `${OBS_DIR}/monitoring/proxies/${proxy}/alerts.json`;

const json = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

// ---------------------------------------------------------------- environment & platform files
export function environmentFile(s: ObservabilitySettings, meta: { generatedBy: string; deploymentId?: string }) {
  return {
    path: envFilePath(s.environment),
    content: json({
      environment: s.environment,
      version: s.version,
      generatedBy: meta.generatedBy,
      ...(meta.deploymentId ? { deploymentId: meta.deploymentId } : {}),
      flowHooks: {
        mode: s.flowHookMode,
        // F2: the Pre-proxy hook also runs sf-security-baseline-v1, so an authentication failure must stop the call
        // (the F5 steps inside the wrapper are continueOnError themselves); the Post-proxy, Pre-target and Post-target
        // hooks never stop a call
        hooks: Object.fromEntries(Object.entries(FLOW_HOOKS).map(([hook, sharedFlow]) => [hook, { sharedFlow, continueOnError: hookContinueOnError(hook) }])),
      },
      // target / service callout logging: written to KVM observability-config / payloadLogging (read by obs-payload.js)
      // (null = settings frozen before payload logging existed: the pipeline leaves the KVM entry unchanged)
      payloadLogging: typeof s.payloadLogging === 'boolean' ? { enabled: s.payloadLogging, maxBytes: s.payloadMaxBytes ?? PAYLOAD_MAX_BYTES.default } : null,
      trace: s.traceSamplingRate === null ? null : { exporter: 'CLOUD_TRACE', samplingRate: s.traceSamplingRate },
      ipHashSalt: s.ipSaltSecret ? { secretManager: s.ipSaltSecret } : null,
      monitoringProject: s.monitoringProject,
      notificationChannels: s.notificationChannels,
      thresholds: {
        errorRatePct: s.errorRatePct,
        latencyP95Ms: s.latencyP95Ms,
        authFailuresPerMin: s.authFailuresPerMin,
        traffic429PerMin: s.traffic429PerMin,
      },
    }),
  };
}

export const dataCollectorsFile = (): GeneratedFile => ({
  path: `${OBS_DIR}/datacollectors.json`,
  content: json({ dataCollectors: DATA_COLLECTORS.map((d) => ({ name: d.name, type: d.type, description: d.description })) }),
});

const logFilter = `logName="projects/${PH.org}/logs/${LOG_ID}"`;

export const logMetricsFile = (): GeneratedFile => ({
  path: `${OBS_DIR}/logging/metrics.json`,
  content: json({
    metrics: [
      {
        name: ERROR_METRIC,
        description: `F5: failed API calls (status >= 400) from the structured log (apim-log v${LOG_SCHEMA_VERSION}), by API, environment and error code`,
        // transaction entries only: target / callout entries (same log) carry a status too
        filter: `${logFilter} AND jsonPayload.logType="apim.transaction" AND jsonPayload.status>=400`,
        metricDescriptor: {
          metricKind: 'DELTA',
          valueType: 'INT64',
          unit: '1',
          labels: [
            { key: 'apiName', valueType: 'STRING' },
            { key: 'env', valueType: 'STRING' },
            { key: 'errorCode', valueType: 'STRING' },
            { key: 'errorSystem', valueType: 'STRING' },
            { key: 'errorSource', valueType: 'STRING' },
            { key: 'status', valueType: 'STRING' },
          ],
        },
        labelExtractors: {
          apiName: 'EXTRACT(jsonPayload.apiName)',
          env: 'EXTRACT(jsonPayload.env)',
          errorCode: 'EXTRACT(jsonPayload.errorCode)',
          errorSystem: 'EXTRACT(jsonPayload.errorSystem)',
          errorSource: 'EXTRACT(jsonPayload.errorSource)',
          status: 'EXTRACT(jsonPayload.status)',
        },
      },
    ],
  }),
});

const docs = (portalUrl: string, text: string) => ({
  mimeType: 'text/markdown',
  content: `${text}\n\nFind a call by correlation id and the runbooks of the error codes in the API Developer Portal: ${portalUrl}/observability (Find a call) and ${portalUrl}/errors.`,
});

function rateCondition(displayName: string, filter: string, threshold: string) {
  return {
    displayName,
    conditionThreshold: {
      filter,
      aggregations: [{ alignmentPeriod: '60s', perSeriesAligner: 'ALIGN_RATE', crossSeriesReducer: 'REDUCE_SUM', groupByFields: ['metric.label.env'] }],
      comparison: 'COMPARISON_GT',
      thresholdValue: threshold,
      duration: '300s',
      trigger: { count: 1 },
    },
  };
}

export const platformAlertsFile = (portalUrl: string): GeneratedFile => ({
  path: `${OBS_DIR}/monitoring/alerts/platform.json`,
  content: json({
    alertPolicies: [
      {
        displayName: `APIM [${PH.env}] authentication / authorisation failures`,
        documentation: docs(portalUrl, `F5 / F2: AUTH.* errors in ${PH.env} are above the threshold for 5 minutes. Possible credential stuffing or a broken client. Owner: SECURITY (informed: OPS).`),
        combiner: 'OR',
        conditions: [rateCondition('AUTH errors per second', `metric.type="${ERROR_METRIC_TYPE}" AND resource.type="${ERROR_METRIC_RESOURCE}" AND metric.label.env="${PH.env}" AND metric.label.errorSystem="AUTH"`, PH.authFailuresPerSec)],
        notificationChannels: PH.channels,
        userLabels: { framework: 'f5', scope: 'platform' },
        enabled: true,
      },
      {
        displayName: `APIM [${PH.env}] rate-limit rejections (429)`,
        documentation: docs(portalUrl, `F5 / F4: TRAFFIC.* rejections in ${PH.env} are above the threshold for 5 minutes. Check Consumer Limits for the consumers concerned. Owner: OPS (informed: PO).`),
        combiner: 'OR',
        conditions: [rateCondition('TRAFFIC rejections per second', `metric.type="${ERROR_METRIC_TYPE}" AND resource.type="${ERROR_METRIC_RESOURCE}" AND metric.label.env="${PH.env}" AND metric.label.errorSystem="TRAFFIC"`, PH.traffic429PerSec)],
        notificationChannels: PH.channels,
        userLabels: { framework: 'f5', scope: 'platform' },
        enabled: true,
      },
    ],
  }),
});

// ---------------------------------------------------------------- per proxy
const proxyFilter = (metric: string, resource: string, proxy: string, extra = '') =>
  `metric.type="${metric}" resource.type="${resource}" resource.label."proxy_name"="${proxy}"${extra}`;

function chart(title: string, dataSets: unknown[], x: number, y: number) {
  return { xPos: x, yPos: y, width: 24, height: 16, widget: { title, xyChart: { dataSets, timeshiftDuration: '0s', yAxis: { scale: 'LINEAR' } } } };
}
const series = (filter: string, aligner: string, reducer: string, groupBy: string[], plotType = 'LINE') => ({
  timeSeriesQuery: { timeSeriesFilter: { filter, aggregation: { alignmentPeriod: '60s', perSeriesAligner: aligner, crossSeriesReducer: reducer, groupByFields: groupBy } } },
  plotType,
});

/** Golden signals of one proxy: traffic, errors, latency, backend saturation, error codes. Environment = dashboard filter. */
export function proxyDashboard(proxy: string): GeneratedFile {
  const env = ['resource.label."env"'];
  const tiles = [
    chart('Traffic – requests per second', [series(proxyFilter(M.proxyRequests, M.proxyResource, proxy), 'ALIGN_RATE', 'REDUCE_SUM', env)], 0, 0),
    chart('Errors – responses per second by status', [series(proxyFilter(M.proxyResponses, M.proxyResource, proxy, ' metric.label."response_code"=monitoring.regex.full_match("[45]..")'), 'ALIGN_RATE', 'REDUCE_SUM', [...env, 'metric.label."response_code"'], 'STACKED_BAR')], 24, 0),
    chart('Latency p95 / p99 (ms, total)', ['p95', 'p99'].map((p) => series(proxyFilter(M.proxyLatency, M.proxyResource, proxy, ` metric.label."percentile"="${p}"`), 'ALIGN_MEAN', 'REDUCE_MEAN', [...env, 'metric.label."percentile"'])), 0, 16),
    chart('Backend latency p95 (ms)', [series(proxyFilter(M.targetLatency, M.targetResource, proxy, ' metric.label."percentile"="p95"'), 'ALIGN_MEAN', 'REDUCE_MEAN', env)], 24, 16),
    chart('Saturation – backend 5xx responses per second', [series(proxyFilter(M.targetResponses, M.targetResource, proxy, ' metric.label."response_code"=monitoring.regex.full_match("5..")'), 'ALIGN_RATE', 'REDUCE_SUM', env, 'STACKED_BAR')], 0, 32),
    chart('Error codes (error framework) per second', [series(`metric.type="${ERROR_METRIC_TYPE}" resource.type="${ERROR_METRIC_RESOURCE}" metric.label."apiName"="${proxy}"`, 'ALIGN_RATE', 'REDUCE_SUM', ['metric.label."env"', 'metric.label."errorCode"'], 'STACKED_BAR')], 24, 32),
  ];
  return {
    path: dashboardPath(proxy),
    content: json({
      displayName: dashboardTitle(proxy),
      labels: { apim: '', framework_f5: '' },
      dashboardFilters: [{ filterType: 'RESOURCE_LABEL', labelKey: 'env', templateVariable: 'env' }],
      mosaicLayout: { columns: 48, tiles },
    }),
  };
}

/** Alert policies of one proxy for ONE environment (${ENV}); thresholds come from the environment file. */
export function proxyAlerts(proxy: string, portalUrl: string): GeneratedFile {
  const envSel = ` resource.label."env"="${PH.env}"`;
  return {
    path: proxyAlertsPath(proxy),
    content: json({
      alertPolicies: [
        {
          displayName: `APIM ${proxy} [${PH.env}] error rate (5xx)`,
          documentation: docs(portalUrl, `F5: more than the allowed share of ${proxy} calls in ${PH.env} returned 5xx for 5 minutes. Check the API's dashboard (${dashboardTitle(proxy)}) and the error codes in the logs. Owner: OPS, then the API team (DEV).`),
          combiner: 'OR',
          conditions: [
            {
              displayName: '5xx responses / all responses',
              conditionThreshold: {
                filter: proxyFilter(M.proxyResponses, M.proxyResource, proxy, `${envSel} metric.label."response_code"=monitoring.regex.full_match("5..")`),
                aggregations: [{ alignmentPeriod: '60s', perSeriesAligner: 'ALIGN_RATE', crossSeriesReducer: 'REDUCE_SUM' }],
                denominatorFilter: proxyFilter(M.proxyResponses, M.proxyResource, proxy, envSel),
                denominatorAggregations: [{ alignmentPeriod: '60s', perSeriesAligner: 'ALIGN_RATE', crossSeriesReducer: 'REDUCE_SUM' }],
                comparison: 'COMPARISON_GT',
                thresholdValue: PH.errorRateRatio,
                duration: '300s',
                trigger: { count: 1 },
              },
            },
          ],
          notificationChannels: PH.channels,
          userLabels: { framework: 'f5', scope: 'proxy', proxy },
          enabled: true,
        },
        {
          displayName: `APIM ${proxy} [${PH.env}] latency p95`,
          documentation: docs(portalUrl, `F5: p95 latency of ${proxy} in ${PH.env} is above the threshold for 10 minutes. Compare total and backend latency on the dashboard (${dashboardTitle(proxy)}). Owner: OPS, then DEV.`),
          combiner: 'OR',
          conditions: [
            {
              displayName: 'p95 latency (ms)',
              conditionThreshold: {
                filter: proxyFilter(M.proxyLatency, M.proxyResource, proxy, `${envSel} metric.label."percentile"="p95"`),
                aggregations: [{ alignmentPeriod: '60s', perSeriesAligner: 'ALIGN_MEAN', crossSeriesReducer: 'REDUCE_MAX' }],
                comparison: 'COMPARISON_GT',
                thresholdValue: PH.latencyP95Ms,
                duration: '600s',
                trigger: { count: 1 },
              },
            },
          ],
          notificationChannels: PH.channels,
          userLabels: { framework: 'f5', scope: 'proxy', proxy },
          enabled: true,
        },
      ],
    }),
  };
}

/** Files a development request adds for its proxy (committed with the proxy, applied after the deploy to dev). */
export const proxyMonitoringFiles = (proxy: string, portalUrl: string): GeneratedFile[] => [proxyDashboard(proxy), proxyAlerts(proxy, portalUrl)];

/** Everything an observability deployment commits for one environment (settings + shared files + all known proxies). */
export function environmentDeploymentFiles(s: ObservabilitySettings, proxies: string[], meta: { portalUrl: string; generatedBy: string; deploymentId?: string }): GeneratedFile[] {
  return [
    environmentFile(s, meta),
    dataCollectorsFile(),
    logMetricsFile(),
    platformAlertsFile(meta.portalUrl),
    ...[...new Set(proxies)].sort().flatMap((p) => proxyMonitoringFiles(p, meta.portalUrl)),
  ];
}
