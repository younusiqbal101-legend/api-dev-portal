/**
 * F5 Observability & Logging in the portal:
 *   - the standard (log schema, never-logged list, dimensions, flow hooks) for every staff role
 *   - settings per environment (OPS, ARCHITECT): flow hook mode, Cloud Trace sampling, IP salt secret reference,
 *     monitoring project, alert thresholds and notification channels; payload logging of the target / service callout
 *     entries (SECURITY, DATA)
 *   - observability deployments: commit the environment's files to the APIM repo and run Jenkins
 *     apigee-observability-platform (non-production), or prepare release-prod/apigee-observability-platform (production)
 *   - "check what is live": flow hooks, data collectors, trace config and the F5 shared flows, read from Apigee
 *   - Find a call: Logs Explorer / Cloud Trace links for a correlation id or trace id; links per API
 */
import { config, isMock } from '../../config';
import { query, queryOne } from '../../db/pool';
import { BadRequest, Conflict, InvalidState, NotFound } from '../../common/errors';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { jobName, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { DEFAULT_SETTINGS, environmentDeploymentFiles, ObservabilitySettings } from './observability.files';
import {
  ALWAYS_REDACTED, CALL_ID_RE, CALLOUT_LOG_FLOW, CALLOUT_LOG_SCHEMA, calloutLogSnippet, DATA_COLLECTORS, dashboardsUrl, dashboardTitle, FLOW_HOOKS,
  LATENCY_BUCKETS, LOG_ID, LOG_LABELS, LOG_SCHEMA, LOG_SCHEMA_VERSION, logsExplorerUrl, logsQuery, NEVER_LOGGED, OBS_SHARED_FLOWS, PAYLOAD_MAX_BYTES, TARGET_LOG_FLOW,
  TARGET_LOG_SCHEMA, TRACE_ID_RE, traceUrl,
} from './observability.standard';
import type { PayloadLoggingInput, SettingsInput } from './observability.schema';

/** The single artifact of the observability pipeline: apigee-observability-platform (+ release-prod / release-nonprod). */
export const OBS_ARTIFACT = 'platform';
export const OBS_JOB = jobName('observability', OBS_ARTIFACT);
/** Job parameters. OBS_SCOPE: all = everything; collectors = data collectors only; proxy:<name> = that proxy's dashboard and alerts. */
export const observabilityJobParams = (branch: string, env: string, scope = 'all') => ({ BRANCH: branch, APIGEE_ENV: env, APIGEE_ORG: config.apigee.org, ARTIFACT_NAME: OBS_ARTIFACT, OBS_SCOPE: scope });

export const isProdFolder = (env: string) => env === config.apigee.prodConfigFolder;
export const obsEnvironments = () => [...config.apigee.nonProdEnvs, config.apigee.prodConfigFolder];
const errText = (e: any) => (e?.response?.status ? `HTTP ${e.response.status}${e.response.status === 403 ? ' (no permission)' : ''}` : e?.message ?? String(e));
const project = (s?: Pick<ObservabilitySettings, 'monitoringProject'> | null) => s?.monitoringProject || config.apigee.org;

interface SettingsRow {
  environment: string;
  flow_hook_mode: ObservabilitySettings['flowHookMode'];
  trace_sampling_rate: string | null;
  ip_salt_secret: string | null;
  monitoring_project: string | null;
  notification_channels: string[];
  error_rate_pct: string;
  latency_p95_ms: number;
  auth_failures_per_min: number;
  traffic_429_per_min: number;
  payload_logging: boolean | null;
  payload_max_bytes: number;
  payload_reason: string | null;
  payload_updated_at: string | null;
  payload_updated_by_name?: string | null;
  version: number;
  updated_by_name?: string | null;
  updated_at?: string;
}

type SettingsView = ObservabilitySettings & {
  updatedBy?: string | null;
  updatedAt?: string;
  payloadReason?: string | null;
  payloadUpdatedBy?: string | null;
  payloadUpdatedAt?: string | null;
};

const toSettings = (r: SettingsRow): SettingsView => ({
  environment: r.environment,
  flowHookMode: r.flow_hook_mode,
  traceSamplingRate: r.trace_sampling_rate === null ? null : Number(r.trace_sampling_rate),
  ipSaltSecret: r.ip_salt_secret,
  monitoringProject: r.monitoring_project,
  notificationChannels: r.notification_channels ?? [],
  errorRatePct: Number(r.error_rate_pct),
  latencyP95Ms: r.latency_p95_ms,
  authFailuresPerMin: r.auth_failures_per_min,
  traffic429PerMin: r.traffic_429_per_min,
  // NULL = the environment default (on in non-production, off in production)
  payloadLogging: r.payload_logging ?? !isProdFolder(r.environment),
  payloadMaxBytes: r.payload_max_bytes ?? PAYLOAD_MAX_BYTES.default,
  version: r.version,
  updatedBy: r.updated_by_name ?? null,
  updatedAt: r.updated_at,
  payloadReason: r.payload_reason ?? null,
  payloadUpdatedBy: r.payload_updated_by_name ?? null,
  payloadUpdatedAt: r.payload_updated_at ?? null,
});

function assertEnv(env: string) {
  if (!obsEnvironments().includes(env)) throw BadRequest(`Unknown environment "${env}". Allowed: ${obsEnvironments().join(', ')}`);
}

export interface ObservabilityDeploymentRow {
  id: string;
  environment: string;
  settings: ObservabilitySettings;
  proxies: string[];
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'AWAITING_MANUAL' | 'FAILED';
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  readback: any;
  error: string | null;
  comment: string | null;
  requested_by: string | null;
  created_at: string;
  finished_at: string | null;
}

/** Proxies the portal provisioned (they get a dashboard and alerts). */
export const knownProxies = async () => (await query<{ proxy_name: string }>('SELECT DISTINCT proxy_name FROM api_deployments ORDER BY proxy_name')).map((r) => r.proxy_name);

export const deploymentFiles = (d: Pick<ObservabilityDeploymentRow, 'settings' | 'proxies' | 'id'>, requestedBy: string) =>
  environmentDeploymentFiles(d.settings, d.proxies, { portalUrl: config.portalBaseUrl, generatedBy: `API Developer Portal (${requestedBy})`, deploymentId: d.id });

const SELECT = `SELECT d.*, u.name AS requested_by_name FROM observability_deployments d LEFT JOIN users u ON u.id = d.requested_by`;

export const observabilityService = {
  /** The log standard and runtime contract (read-only, every staff role). */
  standard() {
    return {
      logSchemaVersion: LOG_SCHEMA_VERSION,
      logName: `projects/${config.apigee.org}/logs/${LOG_ID}`,
      logSchema: LOG_SCHEMA,
      targetLogSchema: TARGET_LOG_SCHEMA,
      calloutLogSchema: CALLOUT_LOG_SCHEMA,
      logLabels: LOG_LABELS,
      targetLogFlow: TARGET_LOG_FLOW,
      calloutLogFlow: CALLOUT_LOG_FLOW,
      calloutSnippet: calloutLogSnippet('SC-GetCustomer', 'customerRequest', 'customerResponse'),
      alwaysRedacted: ALWAYS_REDACTED,
      payloadMaxBytes: PAYLOAD_MAX_BYTES,
      neverLogged: NEVER_LOGGED,
      dataCollectors: DATA_COLLECTORS,
      latencyBuckets: LATENCY_BUCKETS,
      sharedFlows: OBS_SHARED_FLOWS,
      flowHooks: FLOW_HOOKS,
      environments: { nonProduction: config.apigee.nonProdEnvs, production: config.apigee.prodConfigFolder },
      jobs: { portal: OBS_JOB, production: releaseJobName('observability', OBS_ARTIFACT, 'prod'), anyBranch: releaseJobName('observability', OBS_ARTIFACT, 'branch') },
      proxyServiceAccount: config.apigee.proxyServiceAccount || null,
    };
  },

  async getSettings(env: string) {
    assertEnv(env);
    const r = await queryOne<SettingsRow>(
      `SELECT s.*, u.name AS updated_by_name, pu.name AS payload_updated_by_name
         FROM observability_settings s LEFT JOIN users u ON u.id = s.updated_by LEFT JOIN users pu ON pu.id = s.payload_updated_by
        WHERE s.environment=$1`,
      [env],
    );
    return r ? { ...toSettings(r), saved: true } : { ...DEFAULT_SETTINGS(env, isProdFolder(env)), saved: false };
  },

  async listSettings() {
    return Promise.all(obsEnvironments().map((e) => this.getSettings(e)));
  },

  async updateSettings(env: string, input: SettingsInput, user: AuthUser) {
    assertEnv(env);
    if (isProdFolder(env) && input.flowHookMode === 'ATTACH' && input.traceSamplingRate !== null && input.traceSamplingRate > 0.2)
      throw BadRequest('Production trace sampling above 20 % is not allowed (cost and data volume). Use 0.01–0.1.');
    const current = await this.getSettings(env);
    if (current.version !== input.version) throw Conflict(`The settings of ${env} were changed by someone else (version ${current.version}). Reload and try again.`);
    const values = [
      env, input.flowHookMode, input.traceSamplingRate, input.ipSaltSecret, input.monitoringProject, input.notificationChannels,
      input.errorRatePct, input.latencyP95Ms, input.authFailuresPerMin, input.traffic429PerMin, user.id,
    ];
    await query(
      `INSERT INTO observability_settings(environment, flow_hook_mode, trace_sampling_rate, ip_salt_secret, monitoring_project, notification_channels,
                                          error_rate_pct, latency_p95_ms, auth_failures_per_min, traffic_429_per_min, updated_by, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1)
       ON CONFLICT (environment) DO UPDATE SET flow_hook_mode=EXCLUDED.flow_hook_mode, trace_sampling_rate=EXCLUDED.trace_sampling_rate,
         ip_salt_secret=EXCLUDED.ip_salt_secret, monitoring_project=EXCLUDED.monitoring_project, notification_channels=EXCLUDED.notification_channels,
         error_rate_pct=EXCLUDED.error_rate_pct, latency_p95_ms=EXCLUDED.latency_p95_ms, auth_failures_per_min=EXCLUDED.auth_failures_per_min,
         traffic_429_per_min=EXCLUDED.traffic_429_per_min, updated_by=EXCLUDED.updated_by, updated_at=now(),
         version=observability_settings.version + 1`,
      values,
    );
    const after = await this.getSettings(env);
    const changed = (Object.keys(input) as (keyof SettingsInput)[]).filter((k) => k !== 'version' && JSON.stringify((current as any)[k]) !== JSON.stringify((after as any)[k]));
    await audit(user.id, 'OBSERVABILITY_SETTINGS_UPDATED', 'observability_settings', env, { version: after.version, changed });
    return after;
  },

  /**
   * Payload logging of the target / service callout entries (SECURITY, DATA; ADMIN passes every role check). Takes effect
   * with the next observability deployment (KVM observability-config / payloadLogging). Switching it on in production
   * needs a reason (audited). Payloads stay masked, capped and never logged for RESTRICTED APIs whatever is set here.
   */
  async updatePayloadLogging(env: string, input: PayloadLoggingInput, user: AuthUser) {
    assertEnv(env);
    const reason = input.reason?.trim() || null;
    if (isProdFolder(env) && input.enabled && (!reason || reason.length < 10))
      throw BadRequest('Switching payload logging on in production needs a reason (at least 10 characters), e.g. the incident or the agreed pilot.');
    const current = await this.getSettings(env);
    if (current.version !== input.version) throw Conflict(`The settings of ${env} were changed by someone else (version ${current.version}). Reload and try again.`);
    await query(
      `INSERT INTO observability_settings(environment, payload_logging, payload_max_bytes, payload_reason, payload_updated_by, payload_updated_at, updated_by, version)
       VALUES ($1,$2,$3,$4,$5,now(),$5,1)
       ON CONFLICT (environment) DO UPDATE SET payload_logging=EXCLUDED.payload_logging, payload_max_bytes=EXCLUDED.payload_max_bytes,
         payload_reason=EXCLUDED.payload_reason, payload_updated_by=EXCLUDED.payload_updated_by, payload_updated_at=now(),
         version=observability_settings.version + 1`,
      [env, input.enabled, input.maxBytes, reason, user.id],
    );
    const after = await this.getSettings(env);
    await audit(user.id, 'OBSERVABILITY_PAYLOAD_LOGGING_UPDATED', 'observability_settings', env, {
      version: after.version, enabled: input.enabled, maxBytes: input.maxBytes, reason, was: { enabled: current.payloadLogging, maxBytes: current.payloadMaxBytes },
    });
    return after;
  },

  /** What is live in a non-production environment (production is checked in the release-prod job's log). */
  async status(env: string) {
    assertEnv(env);
    const settings = await this.getSettings(env);
    if (isProdFolder(env))
      return { environment: env, production: true, settings, note: `Production is applied by ${releaseJobName('observability', OBS_ARTIFACT, 'prod')}; its build log lists the flow hooks, data collectors and trace configuration it set.` };
    const sharedFlows = await Promise.all(
      OBS_SHARED_FLOWS.map((name) =>
        apigeeClient.deployedRevisions('sharedflow', name, env).then(
          (revisions) => ({ name, revisions, error: null as string | null }),
          (e) => ({ name, revisions: null as string[] | null, error: errText(e) }),
        ),
      ),
    );
    const hooks = await apigeeClient.flowHooks(env).then((h) => ({ value: h, error: null as string | null }), (e) => ({ value: null, error: errText(e) }));
    const collectors = await apigeeClient.dataCollectors().then((c) => ({ value: c, error: null as string | null }), (e) => ({ value: null, error: errText(e) }));
    const trace = await apigeeClient.traceConfig(env).then((t) => ({ value: t, error: null as string | null }), (e) => ({ value: null, error: errText(e) }));

    const expectedHooks = Object.entries(FLOW_HOOKS).map(([hook, sharedFlow]) => {
      const live = hooks.value?.[hook];
      const attached = live ? live.sharedFlow === sharedFlow : null;
      return { hook, expected: settings.flowHookMode === 'DETACH' ? '' : sharedFlow, live: live?.sharedFlow ?? null, continueOnError: live?.continueOnError ?? null, ok: settings.flowHookMode === 'LEAVE' ? null : settings.flowHookMode === 'DETACH' ? (live ? live.sharedFlow !== sharedFlow : null) : attached };
    });
    const missingCollectors = collectors.value ? DATA_COLLECTORS.map((d) => d.name).filter((n) => !collectors.value!.includes(n)) : null;
    const notDeployed = sharedFlows.filter((s) => s.revisions && s.revisions.length === 0).map((s) => s.name);
    const last = await queryOne<ObservabilityDeploymentRow>(`${SELECT} WHERE d.environment=$1 ORDER BY d.created_at DESC LIMIT 1`, [env]);
    const checks = [
      { key: 'serviceAccount', ok: !!config.apigee.proxyServiceAccount, text: config.apigee.proxyServiceAccount ? `Runtime service account ${config.apigee.proxyServiceAccount} (needs roles/logging.logWriter)` : 'APIGEE_PROXY_SERVICE_ACCOUNT is not set: MessageLogging to Cloud Logging cannot write' },
      { key: 'sharedFlows', ok: sharedFlows.some((s) => s.revisions === null) ? null : notDeployed.length === 0, text: notDeployed.length ? `Not deployed: ${notDeployed.join(', ')}` : 'All F5 shared flows deployed' },
      { key: 'dataCollectors', ok: missingCollectors === null ? null : missingCollectors.length === 0, text: missingCollectors?.length ? `Missing data collectors: ${missingCollectors.join(', ')}` : collectors.error ?? 'All data collectors exist' },
      { key: 'flowHooks', ok: expectedHooks.some((h) => h.ok === false) ? false : expectedHooks.every((h) => h.ok === null) ? null : true, text: hooks.error ?? `Flow hook mode ${settings.flowHookMode}` },
    ];
    return {
      environment: env,
      production: false,
      mocked: isMock('apigee'),
      settings,
      sharedFlows,
      flowHooks: { items: expectedHooks, error: hooks.error },
      dataCollectors: { live: collectors.value, missing: missingCollectors, error: collectors.error },
      trace: { live: trace.value, wanted: settings.traceSamplingRate, error: trace.error },
      checks,
      lastDeployment: last,
    };
  },

  /** Links for a correlation id (X-Correlation-ID), the APIMsgRefId of an error body or a W3C trace id. Nothing is read from Cloud Logging by the portal. */
  async find(id: string, env?: string) {
    if (env) assertEnv(env);
    const settings = env ? await this.getSettings(env) : null;
    const proj = project(settings);
    const isTrace = TRACE_ID_RE.test(id.toLowerCase());
    if (!isTrace && !CALL_ID_RE.test(id))
      throw BadRequest('Not a valid correlation id or APIMsgRefId (letters, digits, . _ : -) or trace id (32 hex). The gateway replaces other values, so such ids never reach the logs.');
    const q = isTrace
      ? `logName="projects/${config.apigee.org}/logs/${LOG_ID}"\njsonPayload.traceId="${id.toLowerCase()}"`
      : logsQuery({ org: config.apigee.org, callId: id, env: env && !isProdFolder(env) ? env : undefined });
    return {
      id,
      kind: isTrace ? 'TRACE_ID' : 'CORRELATION_ID',
      logsQuery: q,
      logsUrl: logsExplorerUrl(proj, q),
      // a correlation id that the gateway generated is the trace id, so the trace link is offered for both
      traceUrl: isTrace || TRACE_ID_RE.test(id) ? traceUrl(proj, id.toLowerCase()) : null,
      hint: isTrace
        ? 'Trace ids are shared with the backend (traceparent header): search the backend logs for the same id.'
        : 'The consumer gets the correlation id in the X-Correlation-ID response header and the APIMsgRefId in every error body and the X-APIMsgRefId header. The backend receives the correlation id in X-Correlation-ID.',
    };
  },

  /** Monitoring links of one API (catalogue / API pages). */
  apiLinks(proxyName: string) {
    if (!/^[a-z][a-z0-9-]{2,62}$/.test(proxyName)) throw BadRequest('Invalid proxy name');
    const proj = config.apigee.org;
    return {
      proxyName,
      dashboardTitle: dashboardTitle(proxyName),
      dashboardsUrl: dashboardsUrl(proj),
      logsUrl: logsExplorerUrl(proj, logsQuery({ org: config.apigee.org, apiName: proxyName })),
      errorLogsUrl: logsExplorerUrl(proj, logsQuery({ org: config.apigee.org, apiName: proxyName, errorsOnly: true })),
    };
  },

  // ---------------------------------------------------------------- deployments
  async preview(env: string) {
    assertEnv(env);
    const settings = await this.getSettings(env);
    const proxies = await knownProxies();
    const files = environmentDeploymentFiles(settings, proxies, { portalUrl: config.portalBaseUrl, generatedBy: 'preview' });
    return { environment: env, settings, proxies, files: files.map((f) => f.path), production: isProdFolder(env), job: isProdFolder(env) ? releaseJobName('observability', OBS_ARTIFACT, 'prod') : OBS_JOB };
  },

  async createDeployment(input: { environment: string; comment?: string }, user: AuthUser) {
    assertEnv(input.environment);
    const settings = await this.getSettings(input.environment);
    if (!settings.saved) throw InvalidState(`Save the observability settings of ${input.environment} first (Observability → Settings).`);
    const running = await queryOne(`SELECT id FROM observability_deployments WHERE environment=$1 AND status IN ('PENDING','RUNNING')`, [input.environment]);
    if (running) throw InvalidState(`An observability deployment to ${input.environment} is already running`);
    const { saved: _s, updatedBy: _u, updatedAt: _a, ...frozen } = settings as any;
    const proxies = await knownProxies();
    const d = await queryOne<ObservabilityDeploymentRow>(
      `INSERT INTO observability_deployments(environment, settings, proxies, comment, requested_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [input.environment, frozen, proxies, input.comment ?? null, user.id],
    );
    const runId = await createRun('OBSERVABILITY_DEPLOYMENT', d!.id, { environment: input.environment });
    startRun(runId);
    await audit(user.id, 'OBSERVABILITY_DEPLOYMENT_REQUESTED', 'observability_deployment', d!.id, { environment: input.environment, settingsVersion: settings.version, proxies: proxies.length });
    return this.getDeployment(d!.id);
  },

  list: (env?: string) => query<ObservabilityDeploymentRow>(`${SELECT} ${env ? 'WHERE d.environment=$1' : ''} ORDER BY d.created_at DESC LIMIT 50`, env ? [env] : []),

  async getDeployment(id: string) {
    const d = await queryOne<ObservabilityDeploymentRow>(`${SELECT} WHERE d.id=$1`, [id]);
    if (!d) throw NotFound('Observability deployment');
    const run: any = await latestRunFor(id);
    return { ...d, run, runId: (run?.id as string | undefined) ?? null };
  },

  async retry(id: string, user: AuthUser) {
    const d = await this.getDeployment(id);
    if (d.status !== 'FAILED') throw InvalidState('Only failed deployments can be retried');
    if (!d.runId) throw InvalidState('No run to retry');
    await query(`UPDATE observability_deployments SET status='RUNNING', error=NULL WHERE id=$1`, [id]);
    startRun(d.runId);
    await audit(user.id, 'OBSERVABILITY_DEPLOYMENT_RETRIED', 'observability_deployment', id);
    return this.getDeployment(id);
  },

  /** Read-back used by the workflow: throws when the environment does not match the settings. */
  async verify(env: string, settings: ObservabilitySettings) {
    const s: any = await this.status(env);
    if (s.production) return { verified: false, reason: 'production' };
    if (s.mocked) return { verified: false, reason: 'Apigee is mocked' };
    const problems: string[] = [];
    if (s.dataCollectors.missing?.length) problems.push(`data collectors missing: ${s.dataCollectors.missing.join(', ')}`);
    if (settings.flowHookMode !== 'LEAVE') for (const h of s.flowHooks.items as { hook: string; live: string | null; expected: string; ok: boolean | null }[]) if (h.ok === false) problems.push(`${h.hook} is "${h.live || 'empty'}", expected "${h.expected || 'empty'}"`);
    if (problems.length) throw new Error(`Not live as configured in ${env}: ${problems.join('; ')}`);
    return { verified: true, flowHooks: s.flowHooks.items, dataCollectors: DATA_COLLECTORS.length, trace: s.trace.live };
  },

};
