/**
 * F2 API Security Profiles in the portal:
 *   - the standard (profiles, OWASP API Top 10 matrix, AUTH errors, runtime contract) for every staff role
 *   - profile parameters (SECURITY): JWT algorithms, IdP issuer / JWKS per environment, threat ceilings, status + history
 *   - settings per environment (SECURITY): require a profile, threat protection for proxies without a profile
 *   - exceptions (DEVELOPER / ARCHITECT / OPS request, SECURITY decides; always with an end date, max 180 days)
 *   - security deployments: commit security/environments/<env>.json (+ security/exceptions.json) and run Jenkins
 *     apigee-security-platform (non-production) or prepare release-prod/apigee-security-platform (production)
 *   - registration of one proxy by its development request (security/registrations/<env>/<proxy>.json)
 *   - coverage: every proxy, its profile and where it is registered; KPIs; what is live in an environment
 */
import { config, isMock } from '../../config';
import { query, queryOne } from '../../db/pool';
import { BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { logger } from '../../common/logger';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { jobName, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { DevRequestConfig, proxySecurityOf } from '../devrequests/devRequest.schema';
import { ApprovedException, environmentFile, exceptionsFile, ProfileState, registrationFile, toFile } from './security.files';
import {
  AUTH_ERRORS, AUTHZ_FLOW, BASELINE_FLOW, DEFAULT_PROFILE_FOR, DEFAULT_SETTINGS, envFilePath, EnvironmentSettings, ERROR_SYSTEM, EXCEPTION_REQUESTERS, EXCEPTION_RULES,
  EXCEPTIONS_FILE, ExceptionRule, isProfileName, MAX_EXCEPTION_DAYS, missingIdp, OWASP_TOP10, PROFILE_NAMES, PROFILE_STRUCTURE, ProfileName, ProfileParams, paramsProblems,
  proxyKey, ProxySecurity, SEC_ARTIFACT, SEC_DEPLOYERS, SEC_OWNERS, SECURITY_KVM, SECURITY_SCHEMA, SETTINGS_KEY,
} from './security.standard';
import type { ExceptionInput, ProfileUpdateInput, SettingsInput } from './security.schema';

/** apigee-security-platform (+ release-prod / release-nonprod). SEC_FILE: the file to apply (default: the environment file). */
export const SEC_JOB = jobName('security', SEC_ARTIFACT);
export const securityJobParams = (branch: string, env: string, file = '') => ({ BRANCH: branch, APIGEE_ENV: env, APIGEE_ORG: config.apigee.org, ARTIFACT_NAME: SEC_ARTIFACT, SEC_FILE: file });
/** shared flows the baseline needs in every environment (deploy order: error handler, cert binding, baseline, authz, hook) */
export const SEC_SHARED_FLOWS = ['sf-error-handler-v1', 'sf-mtls-cert-binding-v1', BASELINE_FLOW, AUTHZ_FLOW, 'sf-hook-preproxy-v1'];

export const isProdFolder = (env: string) => env === config.apigee.prodConfigFolder;
export const secEnvironments = () => [...config.apigee.nonProdEnvs, config.apigee.prodConfigFolder];
const errText = (e: any) => (e?.response?.status ? `HTTP ${e.response.status}${e.response.status === 403 ? ' (no permission)' : ''}` : e?.message ?? String(e));
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function assertEnv(env: string) {
  if (!secEnvironments().includes(env)) throw BadRequest(`Unknown environment "${env}". Allowed: ${secEnvironments().join(', ')}`);
}

// ---------------------------------------------------------------- rows
interface ProfileRow {
  name: ProfileName;
  status: 'ACTIVE' | 'DEPRECATED' | 'RETIRED';
  params: ProfileParams;
  notes: string | null;
  version: number;
  updated_by_name?: string | null;
  updated_at: string;
}
interface SettingsRow {
  environment: string;
  require_profile: boolean;
  unregistered_threat: boolean;
  unregistered_max_payload_kb: number;
  version: number;
  updated_by_name?: string | null;
  updated_at?: string;
}
export interface ExceptionRow {
  id: string;
  proxy_name: string;
  rule: ExceptionRule;
  environments: string[];
  justification: string;
  compensating_controls: string;
  apim_task: string;
  valid_to: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REVOKED' | 'EXPIRED';
  decision_comment: string | null;
  decided_by: string | null;
  decided_at: string | null;
  requested_by: string | null;
  created_at: string;
  requested_by_name?: string | null;
  decided_by_name?: string | null;
}
export interface SecurityDeploymentRow {
  id: string;
  environment: string;
  scope: string;
  file_path: string;
  content: any;
  proxies: string[];
  skipped: { proxy: string; reason: string }[];
  dev_request_id: string | null;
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

const toSettings = (r: SettingsRow): EnvironmentSettings & { updatedBy?: string | null; updatedAt?: string } => ({
  environment: r.environment,
  requireProfile: r.require_profile,
  unregisteredThreat: r.unregistered_threat,
  unregisteredMaxPayloadKb: r.unregistered_max_payload_kb,
  version: r.version,
  updatedBy: r.updated_by_name ?? null,
  updatedAt: r.updated_at,
});
/** pg returns DATE as a JS Date in local time: always hand out YYYY-MM-DD */
const dateText = (v: any) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10));
const toException = (r: ExceptionRow): ExceptionRow => ({ ...r, valid_to: dateText(r.valid_to) });
const approved = (r: ExceptionRow): ApprovedException => ({ id: r.id, proxyName: r.proxy_name, rule: r.rule, environments: r.environments, validTo: dateText(r.valid_to), apimTask: r.apim_task });

const DEP_SELECT = `SELECT d.*, u.name AS requested_by_name FROM security_deployments d LEFT JOIN users u ON u.id = d.requested_by`;
const EXC_SELECT = `SELECT e.*, r.name AS requested_by_name, x.name AS decided_by_name FROM security_exceptions e
                    LEFT JOIN users r ON r.id = e.requested_by LEFT JOIN users x ON x.id = e.decided_by`;

// ---------------------------------------------------------------- data the files are built from
/** Proxies with a security profile: the latest approved development request of each proxy. */
export async function registeredProxies(): Promise<(ProxySecurity & { devRequestId: string })[]> {
  const rows = await query<{ id: string; config: DevRequestConfig }>(
    `SELECT DISTINCT ON (config->>'proxyName') id, config FROM dev_requests
     WHERE config ? 'proxyName' AND status IN ('APPROVED','PROVISIONING','DEPLOYED_DEV','FAILED')
     ORDER BY config->>'proxyName', updated_at DESC`,
  );
  const out: (ProxySecurity & { devRequestId: string })[] = [];
  for (const r of rows) {
    try {
      const x = proxySecurityOf(r.config);
      if (x) out.push({ ...x, devRequestId: r.id });
    } catch (e) {
      logger.warn({ e, devRequest: r.id }, 'security: development request config not readable');
    }
  }
  return out;
}

async function profileStates(): Promise<Partial<Record<ProfileName, ProfileState & { status: ProfileRow['status'] }>>> {
  const rows = await query<ProfileRow>('SELECT * FROM security_profiles');
  return Object.fromEntries(rows.map((r) => [r.name, { params: r.params, version: r.version, status: r.status }]));
}

const approvedExceptions = async () =>
  (await query<ExceptionRow>(`SELECT * FROM security_exceptions WHERE status='APPROVED' AND valid_to >= CURRENT_DATE`)).map(approved);

/** Proxies live per environment (portal provisioning + F8 release records). */
async function liveProxies(): Promise<Record<string, string[]>> {
  const rows = await query<{ proxy_name: string; environment: string }>(
    `SELECT proxy_name, environment FROM api_deployments UNION SELECT proxy_name, environment FROM release_deployments WHERE status='LIVE'`,
  );
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.proxy_name] ??= []).push(r.environment);
  for (const k of Object.keys(out)) out[k] = [...new Set(out[k])].sort();
  return out;
}

export const securityService = {
  /** The standard and the runtime contract (read-only, every staff role). */
  standard() {
    return {
      schema: SECURITY_SCHEMA,
      kvm: SECURITY_KVM,
      kvmKeys: { settings: SETTINGS_KEY, proxy: proxyKey('<proxy>') },
      sharedFlows: { baseline: BASELINE_FLOW, authz: AUTHZ_FLOW, all: SEC_SHARED_FLOWS },
      profiles: PROFILE_NAMES.map((n) => PROFILE_STRUCTURE[n]),
      defaultProfileFor: DEFAULT_PROFILE_FOR,
      errors: { system: ERROR_SYSTEM, codes: AUTH_ERRORS },
      owasp: OWASP_TOP10,
      exceptionRules: EXCEPTION_RULES,
      maxExceptionDays: MAX_EXCEPTION_DAYS,
      files: { environment: envFilePath('<env>'), registration: 'security/registrations/<env>/<proxy>.json', exceptions: EXCEPTIONS_FILE },
      roles: { owners: SEC_OWNERS, deployers: SEC_DEPLOYERS, exceptionRequesters: EXCEPTION_REQUESTERS },
      environments: { nonProduction: config.apigee.nonProdEnvs, production: config.apigee.prodConfigFolder, dev: config.apigee.devEnv },
      jobs: { portal: SEC_JOB, production: releaseJobName('security', SEC_ARTIFACT, 'prod'), anyBranch: releaseJobName('security', SEC_ARTIFACT, 'branch') },
    };
  },

  // ---------------------------------------------------------------- profiles
  async listProfiles() {
    const rows = await query<ProfileRow>(`SELECT p.*, u.name AS updated_by_name FROM security_profiles p LEFT JOIN users u ON u.id = p.updated_by`);
    const proxies = await registeredProxies();
    const byName = new Map(rows.map((r) => [r.name, r]));
    return PROFILE_NAMES.filter((n) => byName.has(n)).map((n) => {
      const r = byName.get(n)!;
      return {
        ...PROFILE_STRUCTURE[n],
        status: r.status,
        params: r.params,
        notes: r.notes,
        version: r.version,
        updatedBy: r.updated_by_name ?? null,
        updatedAt: r.updated_at,
        missingIdp: missingIdp(n, r.params, secEnvironments()),
        proxies: proxies.filter((p) => p.profile === n).map((p) => p.proxyName).sort(),
      };
    });
  },

  async getProfile(name: string) {
    if (!isProfileName(name)) throw NotFound('Security profile');
    const p = (await this.listProfiles()).find((x) => x.name === name);
    if (!p) throw NotFound('Security profile');
    const history = await query(
      `SELECT h.version, h.status, h.params, h.changed, h.comment, h.created_at, u.name AS actor_name
       FROM security_profile_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.profile=$1 ORDER BY h.version DESC LIMIT 50`,
      [name],
    );
    return { ...p, history };
  },

  async updateProfile(name: string, input: ProfileUpdateInput, user: AuthUser) {
    if (!isProfileName(name)) throw NotFound('Security profile');
    const current = await queryOne<ProfileRow>('SELECT * FROM security_profiles WHERE name=$1', [name]);
    if (!current) throw NotFound('Security profile');
    if (current.version !== input.version) throw Conflict(`${name} was changed by someone else (version ${current.version}). Reload and try again.`);
    const problems = paramsProblems(name, input.params, secEnvironments());
    if (problems.length) throw BadRequest(`Profile parameters: ${problems.join('; ')}`);
    const users = (await registeredProxies()).filter((p) => p.profile === name).map((p) => p.proxyName);
    if (input.status === 'RETIRED' && users.length)
      throw InvalidState(`${name} is still used by ${users.join(', ')}. Move them to another profile (new development request) before retiring it.`);
    // an IdP that is in use may not be removed from an environment (those proxies would stop working there)
    if (users.length && PROFILE_STRUCTURE[name].idpParams) {
      const lost = secEnvironments().filter((e) => current.params.jwt.issuer[e] && current.params.jwt.jwksUri[e] && (!input.params.jwt.issuer[e] || !input.params.jwt.jwksUri[e]));
      if (lost.length) throw InvalidState(`The issuer / JWKS of ${lost.join(', ')} is used by ${users.length} proxy(ies) and cannot be removed`);
    }
    const changed: string[] = [];
    if (current.status !== input.status) changed.push('status');
    if (JSON.stringify(current.params.jwt) !== JSON.stringify(input.params.jwt)) changed.push('jwt');
    if (JSON.stringify(current.params.threat) !== JSON.stringify(input.params.threat)) changed.push('threat');
    if ((current.notes ?? null) !== (input.notes ?? null)) changed.push('notes');
    if (!changed.length) return this.getProfile(name);
    const r = await queryOne<{ version: number }>(
      `UPDATE security_profiles SET status=$2, params=$3, notes=$4, version=version+1, updated_by=$5, updated_at=now()
       WHERE name=$1 AND version=$6 RETURNING version`,
      [name, input.status, input.params, input.notes ?? null, user.id, input.version],
    );
    if (!r) throw Conflict(`${name} was changed by someone else. Reload and try again.`);
    await query(`INSERT INTO security_profile_history(profile, version, status, params, changed, comment, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
      name, r.version, input.status, input.params, changed, input.comment, user.id,
    ]);
    await audit(user.id, 'SECURITY_PROFILE_UPDATED', 'security_profile', name, { version: r.version, changed });
    return this.getProfile(name);
  },

  /** Issues for a development request that picks this profile (validation before submit). */
  async profileIssues(profile: ProfileName, env = config.apigee.devEnv): Promise<{ path: string; message: string }[]> {
    const out: { path: string; message: string }[] = [];
    const p = await queryOne<ProfileRow>('SELECT * FROM security_profiles WHERE name=$1', [profile]);
    if (!p) return [{ path: 'security.profile', message: `Security profile ${profile} does not exist` }];
    if (p.status !== 'ACTIVE') out.push({ path: 'security.profile', message: `${profile} is ${p.status.toLowerCase()}: new APIs cannot use it` });
    if (missingIdp(profile, p.params, [env]).length) out.push({ path: 'security.profile', message: `${profile} has no IdP issuer / JWKS for ${env} yet (Security → Profiles)` });
    const ready = await queryOne(`SELECT id FROM security_deployments WHERE environment=$1 AND scope='all' AND status='SUCCEEDED' LIMIT 1`, [env]);
    if (!ready) out.push({ path: 'security.profile', message: `The security baseline is not deployed to ${env} yet (Security → Deployments). Ask Security / OPS, or build the proxy without a profile.` });
    return out;
  },

  /** Profiles a developer can choose for a consumer type (development form). */
  async options(consumerType?: string) {
    const env = config.apigee.devEnv;
    const rows = await this.listProfiles();
    const ready = !!(await queryOne(`SELECT id FROM security_deployments WHERE environment=$1 AND scope='all' AND status='SUCCEEDED' LIMIT 1`, [env]));
    return {
      baselineReady: ready,
      environment: env,
      defaultProfile: consumerType && consumerType in DEFAULT_PROFILE_FOR ? DEFAULT_PROFILE_FOR[consumerType as keyof typeof DEFAULT_PROFILE_FOR] : null,
      profiles: rows
        .filter((p) => !consumerType || p.consumerTypes.includes(consumerType as any))
        .map((p) => ({
          name: p.name, title: p.title, authType: p.authType, mtls: p.mtls, certBinding: p.certBinding, cors: p.cors, scopes: p.scopes, audience: p.audience,
          serviceAccounts: p.serviceAccounts, mechanisms: p.mechanisms, status: p.status, maxPayloadKb: p.params.threat.maxPayloadKb,
          available: ready && p.status === 'ACTIVE' && missingIdp(p.name, p.params, [env]).length === 0,
        })),
    };
  },

  // ---------------------------------------------------------------- settings
  async getSettings(env: string) {
    assertEnv(env);
    const r = await queryOne<SettingsRow>(`SELECT s.*, u.name AS updated_by_name FROM security_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.environment=$1`, [env]);
    return r ? { ...toSettings(r), saved: true } : { ...DEFAULT_SETTINGS(env), saved: false };
  },

  listSettings() {
    return Promise.all(secEnvironments().map((e) => this.getSettings(e)));
  },

  async updateSettings(env: string, input: SettingsInput, user: AuthUser) {
    assertEnv(env);
    const current = await this.getSettings(env);
    if (current.version !== input.version) throw Conflict(`The security settings of ${env} were changed by someone else (version ${current.version}). Reload and try again.`);
    await query(
      `INSERT INTO security_settings(environment, require_profile, unregistered_threat, unregistered_max_payload_kb, updated_by, version)
       VALUES ($1,$2,$3,$4,$5,1)
       ON CONFLICT (environment) DO UPDATE SET require_profile=EXCLUDED.require_profile, unregistered_threat=EXCLUDED.unregistered_threat,
         unregistered_max_payload_kb=EXCLUDED.unregistered_max_payload_kb, updated_by=EXCLUDED.updated_by, updated_at=now(),
         version=security_settings.version + 1`,
      [env, input.requireProfile, input.unregisteredThreat, input.unregisteredMaxPayloadKb, user.id],
    );
    const after = await this.getSettings(env);
    await audit(user.id, 'SECURITY_SETTINGS_UPDATED', 'security_settings', env, { version: after.version, requireProfile: after.requireProfile, unregisteredThreat: after.unregisteredThreat });
    // turning on requireProfile blocks every legacy proxy without an exception: say which ones
    const warnings = after.requireProfile ? (await this.coverage()).proxies.filter((p) => p.environments.includes(env) && !p.profile && !p.exceptions.some((e) => e.environments.includes(env))).map((p) => `${p.proxyName} has no profile and no exception: it will get 403 AUTH.PROFILE_MISSING in ${env}`) : [];
    return { ...after, warnings };
  },

  // ---------------------------------------------------------------- exceptions
  async listExceptions(filter: { status?: string; proxy?: string } = {}) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.status) where.push(`e.status = $${args.push(filter.status)}`);
    if (filter.proxy) where.push(`e.proxy_name = $${args.push(filter.proxy)}`);
    const rows = await query<ExceptionRow>(`${EXC_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.created_at DESC LIMIT 200`, args);
    return rows.map(toException);
  },

  async getException(id: string) {
    const r = await queryOne<ExceptionRow>(`${EXC_SELECT} WHERE e.id=$1`, [id]);
    if (!r) throw NotFound('Security exception');
    return toException(r);
  },

  async requestException(input: ExceptionInput, user: AuthUser) {
    for (const e of input.environments) assertEnv(e);
    const t = today();
    if (input.validTo <= t) throw BadRequest('The end date must be in the future');
    if (input.validTo > addDays(t, MAX_EXCEPTION_DAYS)) throw BadRequest(`An exception lasts at most ${MAX_EXCEPTION_DAYS} days (until ${addDays(t, MAX_EXCEPTION_DAYS)}); request a new one before it ends`);
    const open = await queryOne(`SELECT id FROM security_exceptions WHERE proxy_name=$1 AND rule=$2 AND status IN ('REQUESTED','APPROVED') AND valid_to >= CURRENT_DATE`, [input.proxyName, input.rule]);
    if (open) throw InvalidState(`${input.proxyName} already has an open or approved ${input.rule} exception`);
    const r = await queryOne<{ id: string }>(
      `INSERT INTO security_exceptions(proxy_name, rule, environments, justification, compensating_controls, apim_task, valid_to, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [input.proxyName, input.rule, [...new Set(input.environments)], input.justification, input.compensatingControls, input.apimTask, input.validTo, user.id],
    );
    await audit(user.id, 'SECURITY_EXCEPTION_REQUESTED', 'security_exception', r!.id, { proxy: input.proxyName, rule: input.rule, validTo: input.validTo });
    await notifyRole('SECURITY', `Security exception requested: ${input.proxyName}`, `${user.name} asks for a ${input.rule} exception until ${input.validTo}.`, `/security/exceptions`);
    return this.getException(r!.id);
  },

  async decideException(id: string, input: { decision: 'APPROVED' | 'REJECTED'; comment: string; validTo?: string }, user: AuthUser) {
    const e = await this.getException(id);
    if (e.status !== 'REQUESTED') throw InvalidState(`Exception is ${e.status}`);
    if (e.requested_by === user.id) throw Forbidden('Segregation of duties: you cannot decide your own exception request');
    let validTo = e.valid_to;
    if (input.decision === 'APPROVED' && input.validTo) {
      if (input.validTo > e.valid_to) throw BadRequest('Security may shorten an exception, not extend it (request a new one)');
      if (input.validTo <= today()) throw BadRequest('The end date must be in the future');
      validTo = input.validTo;
    }
    if (input.decision === 'APPROVED' && validTo <= today()) throw InvalidState('The requested end date has passed; ask for a new request');
    await query(`UPDATE security_exceptions SET status=$2, decision_comment=$3, decided_by=$4, decided_at=now(), valid_to=$5, updated_at=now() WHERE id=$1`, [
      id, input.decision, input.comment, user.id, validTo,
    ]);
    await audit(user.id, `SECURITY_EXCEPTION_${input.decision}`, 'security_exception', id, { proxy: e.proxy_name, rule: e.rule, validTo });
    if (e.requested_by)
      await notify(
        e.requested_by,
        `Security exception ${input.decision.toLowerCase()}: ${e.proxy_name}`,
        input.decision === 'APPROVED'
          ? `Valid until ${validTo}. It takes effect with the next security deployment of ${e.environments.join(', ')} (Security → Deployments) and the next pipeline run.`
          : input.comment,
        '/security/exceptions',
      );
    return this.getException(id);
  },

  async revokeException(id: string, comment: string, user: AuthUser) {
    const e = await this.getException(id);
    if (!['APPROVED', 'REQUESTED'].includes(e.status)) throw InvalidState(`Exception is ${e.status}`);
    await query(`UPDATE security_exceptions SET status='REVOKED', decision_comment=$2, decided_by=$3, decided_at=now(), updated_at=now() WHERE id=$1`, [id, comment, user.id]);
    await audit(user.id, 'SECURITY_EXCEPTION_REVOKED', 'security_exception', id, { proxy: e.proxy_name, rule: e.rule });
    if (e.requested_by) await notify(e.requested_by, `Security exception revoked: ${e.proxy_name}`, `${comment} – deploy security to ${e.environments.join(', ')} to apply it.`, '/security/exceptions');
    return this.getException(id);
  },

  /** Scheduler: approved exceptions past their end date become EXPIRED; requesters are told 14 days ahead. */
  async expireExceptions() {
    const expired = await query<ExceptionRow>(`UPDATE security_exceptions SET status='EXPIRED', updated_at=now() WHERE status='APPROVED' AND valid_to < CURRENT_DATE RETURNING *`);
    for (const e of expired) {
      await audit(null, 'SECURITY_EXCEPTION_EXPIRED', 'security_exception', e.id, { proxy: e.proxy_name, rule: e.rule });
      if (e.requested_by) await notify(e.requested_by, `Security exception expired: ${e.proxy_name}`, 'The proxy must now meet the standard (the baseline already ignores the expired KVM entry). Redeploy security to clean up.', '/security/exceptions');
    }
    return { expired: expired.length };
  },

  // ---------------------------------------------------------------- coverage
  async coverage() {
    const [proxies, live, exceptions, profiles] = await Promise.all([registeredProxies(), liveProxies(), this.listExceptions(), profileStates()]);
    const byProxy = new Map(proxies.map((p) => [p.proxyName, p]));
    const names = [...new Set([...Object.keys(live), ...proxies.map((p) => p.proxyName)])].sort();
    const lastAll = await query<SecurityDeploymentRow>(
      `SELECT DISTINCT ON (environment) * FROM security_deployments WHERE scope='all' AND status IN ('SUCCEEDED','AWAITING_MANUAL') ORDER BY environment, created_at DESC`,
    );
    const regs = await query<{ environment: string; proxies: string[] }>(`SELECT environment, proxies FROM security_deployments WHERE scope LIKE 'proxy:%' AND status='SUCCEEDED'`);
    const registeredIn = (proxy: string) =>
      [...new Set([...lastAll.filter((d) => d.proxies.includes(proxy)).map((d) => d.environment), ...regs.filter((r) => r.proxies.includes(proxy)).map((r) => r.environment)])].sort();
    const active = exceptions.filter((e) => e.status === 'APPROVED' && e.valid_to >= today());
    const rows = names.map((n) => {
      const p = byProxy.get(n);
      return {
        proxyName: n,
        profile: p?.profile ?? null,
        profileVersion: p ? profiles[p.profile]?.version ?? null : null,
        consumerType: p?.consumerType ?? null,
        environments: live[n] ?? [],
        registeredIn: p ? registeredIn(n) : [],
        exceptions: active.filter((e) => e.proxy_name === n).map((e) => ({ id: e.id, rule: e.rule, environments: e.environments, validTo: e.valid_to })),
        devRequestId: p?.devRequestId ?? null,
      };
    });
    const certs = await query<{ app_name: string; environment: string; cert_not_after: string }>(
      `SELECT c.app_name, c.environment, COALESCE(r.cert_not_after, o.cert_not_after) AS cert_not_after
       FROM consumer_credentials c
       LEFT JOIN onboarding_requests o ON c.source='ONBOARDING' AND o.id = c.source_id
       LEFT JOIN LATERAL (SELECT cert_not_after FROM consumer_change_requests x WHERE x.kind='CERT_RENEWAL' AND x.status='COMPLETED'
                          AND x.app_name=c.app_name AND x.environment=c.environment ORDER BY x.updated_at DESC LIMIT 1) r ON true
       WHERE c.status='ACTIVE' AND COALESCE(r.cert_not_after, o.cert_not_after) IS NOT NULL
         AND COALESCE(r.cert_not_after, o.cert_not_after) < now() + interval '30 days'
       ORDER BY 3`,
    ).catch(() => []);
    const withProfile = rows.filter((r) => r.profile).length;
    return {
      kpis: {
        proxies: rows.length,
        withProfile,
        legacy: rows.length - withProfile,
        enforcedPct: rows.length ? Math.round((withProfile / rows.length) * 1000) / 10 : 0,
        openExceptionRequests: exceptions.filter((e) => e.status === 'REQUESTED').length,
        activeExceptions: active.length,
        exceptionsEndingIn14Days: active.filter((e) => e.valid_to <= addDays(today(), 14)).length,
        certificatesExpiringIn30Days: certs.length,
      },
      proxies: rows,
      certificates: certs,
      deployments: lastAll.map((d) => ({ environment: d.environment, id: d.id, status: d.status, createdAt: d.created_at, proxies: d.proxies.length, skipped: d.skipped })),
    };
  },

  /** What is live in a non-production environment: shared flows, Pre-proxy hook, KVM entries vs. what the portal would deploy. */
  async status(env: string) {
    assertEnv(env);
    const settings = await this.getSettings(env);
    if (isProdFolder(env))
      return { environment: env, production: true, settings, note: `Production is applied by ${releaseJobName('security', SEC_ARTIFACT, 'prod')}; its build log lists every KVM entry it wrote.` };
    const expected = await this.buildEnvironment(env, 'status');
    const sharedFlows = await Promise.all(
      SEC_SHARED_FLOWS.map((name) =>
        apigeeClient.deployedRevisions('sharedflow', name, env).then(
          (revisions) => ({ name, revisions, error: null as string | null }),
          (e) => ({ name, revisions: null as string[] | null, error: errText(e) }),
        ),
      ),
    );
    const hooks = await apigeeClient.flowHooks(env).then((h) => ({ value: h, error: null as string | null }), (e) => ({ value: null, error: errText(e) }));
    const kvm = await apigeeClient.listKvmEntries(env, SECURITY_KVM).then((v) => ({ value: v, error: null as string | null }), (e) => ({ value: null, error: errText(e) }));
    const pre = hooks.value?.PreProxyFlowHook;
    const diff = kvm.value ? kvmDiff(expected.content.entries, kvm.value) : null;
    const notDeployed = sharedFlows.filter((s) => s.revisions && s.revisions.length === 0).map((s) => s.name);
    const last = await queryOne<SecurityDeploymentRow>(`${DEP_SELECT} WHERE d.environment=$1 AND d.scope='all' ORDER BY d.created_at DESC LIMIT 1`, [env]);
    const checks = [
      { key: 'sharedFlows', ok: sharedFlows.some((s) => s.revisions === null) ? null : notDeployed.length === 0, text: notDeployed.length ? `Not deployed: ${notDeployed.join(', ')}` : 'Baseline, authorization, cert binding, error handler and Pre-proxy hook wrapper deployed' },
      {
        key: 'preProxyHook',
        ok: hooks.error ? null : !!pre && pre.sharedFlow === 'sf-hook-preproxy-v1' && pre.continueOnError === false,
        text: hooks.error ?? (!pre ? 'Pre-proxy flow hook is empty' : pre.sharedFlow !== 'sf-hook-preproxy-v1' ? `Pre-proxy flow hook is ${pre.sharedFlow}` : pre.continueOnError ? 'Pre-proxy flow hook has continueOnError=true: rerun the F5 observability deployment of this environment' : 'Pre-proxy flow hook: sf-hook-preproxy-v1, continueOnError=false'),
      },
      { key: 'kvm', ok: diff === null ? null : diff.missing.length + diff.stale.length + diff.extra.length === 0, text: kvm.error ?? (diff && diff.missing.length + diff.stale.length + diff.extra.length ? `KVM ${SECURITY_KVM} differs from the portal: ${diff.missing.length} missing, ${diff.stale.length} outdated, ${diff.extra.length} extra – deploy security` : `KVM ${SECURITY_KVM} matches the portal`) },
    ];
    return {
      environment: env,
      production: false,
      mocked: isMock('apigee'),
      settings,
      sharedFlows,
      preProxyHook: pre ?? null,
      kvm: { diff, error: kvm.error },
      expected: { registered: expected.registered, excepted: expected.excepted, skipped: expected.skipped },
      checks,
      lastDeployment: last,
    };
  },

  // ---------------------------------------------------------------- files and deployments
  /** The environment file the portal would deploy now. */
  async buildEnvironment(env: string, generatedBy: string, deploymentId?: string) {
    const [settings, profiles, proxies, exceptions] = await Promise.all([this.getSettings(env), profileStates(), registeredProxies(), approvedExceptions()]);
    const { saved: _s, updatedBy: _u, updatedAt: _a, ...s } = settings as any;
    return environmentFile({ folder: env, settings: s, profiles, proxies, exceptions, meta: { generatedBy, deploymentId, portalUrl: config.portalBaseUrl } });
  },

  async exceptionsFile() {
    return exceptionsFile(await approvedExceptions());
  },

  async preview(env: string) {
    assertEnv(env);
    const f = await this.buildEnvironment(env, 'preview');
    return {
      environment: env,
      production: isProdFolder(env),
      job: isProdFolder(env) ? releaseJobName('security', SEC_ARTIFACT, 'prod') : SEC_JOB,
      files: [f.path, EXCEPTIONS_FILE],
      registered: f.registered,
      excepted: f.excepted,
      skipped: f.skipped,
      content: f.content,
    };
  },

  async createDeployment(input: { environment: string; comment?: string }, user: AuthUser) {
    assertEnv(input.environment);
    const settings = await this.getSettings(input.environment);
    if (!settings.saved) throw InvalidState(`Save the security settings of ${input.environment} first (Security → Profiles → Environments).`);
    const running = await queryOne(`SELECT id FROM security_deployments WHERE environment=$1 AND status IN ('PENDING','RUNNING')`, [input.environment]);
    if (running) throw InvalidState(`A security deployment to ${input.environment} is already running`);
    const id = (await queryOne<{ id: string }>('SELECT gen_random_uuid() AS id'))!.id;
    const f = await this.buildEnvironment(input.environment, `API Developer Portal (${user.email})`, id);
    await query(
      `INSERT INTO security_deployments(id, environment, scope, file_path, content, proxies, skipped, comment, requested_by) VALUES ($1,$2,'all',$3,$4,$5,$6,$7,$8)`,
      [id, input.environment, f.path, f.content, f.registered, JSON.stringify(f.skipped), input.comment ?? null, user.id],
    );
    const runId = await createRun('SECURITY_DEPLOYMENT', id, { environment: input.environment });
    startRun(runId);
    await audit(user.id, 'SECURITY_DEPLOYMENT_REQUESTED', 'security_deployment', id, { environment: input.environment, proxies: f.registered.length, skipped: f.skipped.length, settingsVersion: settings.version });
    return this.getDeployment(id);
  },

  list: (env?: string) => query<SecurityDeploymentRow>(`${DEP_SELECT} ${env ? 'WHERE d.environment=$1' : ''} ORDER BY d.created_at DESC LIMIT 50`, env ? [env] : []),

  async getDeployment(id: string) {
    const d = await queryOne<SecurityDeploymentRow>(`${DEP_SELECT} WHERE d.id=$1`, [id]);
    if (!d) throw NotFound('Security deployment');
    const run: any = d.scope === 'all' ? await latestRunFor(id) : null;
    return { ...d, run, runId: (run?.id as string | undefined) ?? null };
  },

  async retry(id: string, user: AuthUser) {
    const d = await this.getDeployment(id);
    if (d.status !== 'FAILED') throw InvalidState('Only failed deployments can be retried');
    if (!d.runId) throw InvalidState('No run to retry (a registration is retried with its development request)');
    await query(`UPDATE security_deployments SET status='RUNNING', error=NULL WHERE id=$1`, [id]);
    startRun(d.runId);
    await audit(user.id, 'SECURITY_DEPLOYMENT_RETRIED', 'security_deployment', id);
    return this.getDeployment(id);
  },

  /** Read-back used by the workflows: every entry of the file must be live with the same version. */
  async verify(env: string, content: { entries: { key: string; value: any }[]; prune: boolean }) {
    if (isProdFolder(env)) return { verified: false, reason: 'production' };
    if (isMock('apigee')) return { verified: false, reason: 'Apigee is mocked' };
    const live = await apigeeClient.listKvmEntries(env, SECURITY_KVM);
    if (!live) throw new Error(`KVM ${SECURITY_KVM} not found in ${env}`);
    const d = kvmDiff(content.entries, live);
    const problems = [...d.missing.map((k) => `${k} missing`), ...d.stale.map((k) => `${k} has another version`), ...(content.prune ? d.extra.map((k) => `${k} should have been deleted`) : [])];
    if (problems.length) throw new Error(`KVM ${SECURITY_KVM} in ${env} is not as deployed: ${problems.slice(0, 10).join('; ')}`);
    return { verified: true, entries: content.entries.length, keys: content.entries.map((e) => e.key) };
  },

  // ---------------------------------------------------------------- development request
  /** Registration file of a proxy for the dev environment (development request GIT_COMMIT step); null = no profile. */
  async registrationFor(cfg: DevRequestConfig) {
    const x = proxySecurityOf(cfg);
    if (!x) return null;
    const f = registrationFile(config.apigee.devEnv, x, await profileStates(), { generatedBy: 'API Developer Portal (development request)' });
    return { ...f, file: toFile(f.path, f.content) };
  },

  /** Records a registration run of the development request (status page + coverage). */
  async recordRegistration(input: { devRequestId: string; proxyName: string; path: string; content: any; branch: string; commitSha?: string | null; buildUrl: string | null; status: 'SUCCEEDED' | 'FAILED'; readback?: any; error?: string | null; userId: string | null }) {
    await query(
      `INSERT INTO security_deployments(environment, scope, file_path, content, proxies, dev_request_id, status, branch, commit_sha, job_name, build_url, readback, error, requested_by, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())`,
      [config.apigee.devEnv, `proxy:${input.proxyName}`, input.path, input.content, [input.proxyName], input.devRequestId, input.status, input.branch, input.commitSha ?? null, SEC_JOB, input.buildUrl, input.readback ?? null, input.error ?? null, input.userId],
    );
  },
};

/** JSON with sorted object keys (the pipeline may store the same value with another key order). */
export const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(',')}}` : JSON.stringify(v ?? null);

/** Live KVM entries vs. the file: missing keys, keys with another version (or exception end), P.* keys not in the file. */
export function kvmDiff(expected: { key: string; value: any }[], live: { name: string; value: string }[]) {
  const liveMap = new Map(live.map((e) => [e.name, e.value]));
  const want = new Set(expected.map((e) => e.key));
  const missing: string[] = [];
  const stale: string[] = [];
  for (const e of expected) {
    const raw = liveMap.get(e.key);
    if (raw === undefined) {
      missing.push(e.key);
      continue;
    }
    let v: any = null;
    try {
      v = JSON.parse(raw);
    } catch {
      /* not JSON: stale */
    }
    if (canonical(v) !== canonical(e.value)) stale.push(e.key);
  }
  const extra = live.map((e) => e.name).filter((k) => k.startsWith('P.') && !want.has(k));
  return { missing, stale, extra };
}

/** For the routes: only the requester's own roles may request; SECURITY decides. */
export const canRequestException = (user: AuthUser) => hasRole(user, ...EXCEPTION_REQUESTERS, ...SEC_OWNERS);
