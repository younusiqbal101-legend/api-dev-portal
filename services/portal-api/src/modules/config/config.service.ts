/**
 * F7 Configuration, Environments & Secrets in the portal:
 *   - environment matrix: the environments (from the API's configuration), their stage / region / owner, the secret
 *     rotation policy (SECURITY) and, read from Apigee, environment groups and hostnames
 *   - API configuration: per API and environment, which target servers / KVMs / property sets the API needs, whether
 *     the environment's files are complete (the same check the pipeline runs before a proxy deploy) and an editor that
 *     commits the values (secrets only as Secret Manager references) and applies them (non-production)
 *   - drift check: git (APIM repo) against what is live; findings are reverted, brought into git or accepted
 *   - secrets: the Secret Manager references an environment uses, whether they exist and how old they are
 */
import { config, isMock } from '../../config';
import { query, queryOne } from '../../db/pool';
import { BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { logger } from '../../common/logger';
import { hasRole } from '../../middleware/auth';
import type { AuthUser, Role } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { githubClient } from '../../integrations/github/github.client';
import { jobName, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { secretService } from '../../integrations/secrets/secret.service';
import { DevRequestConfig } from '../devrequests/devRequest.schema';
import { usedTargetServers } from '../generator/targets';
import { FLOW_HOOKS } from '../observability/observability.standard';
import { observabilityService } from '../observability/observability.service';
import {
  compareFlowHooks, compareKvms, comparePropertySets, compareTargetServers, DriftFinding, fingerprint, gitKvms, resolutionsFor, secretAgeDays, secretFindings,
  secretRefs, sortFindings, targetServerFromLive,
} from './config.drift';
import { buildConfigFiles, propertiesText, valuesFromFiles } from './config.files';
import {
  BundleRefs, CONFIG_ARTIFACT, CONFIG_KINDS, ConfigKind, configCheck, configEnvironments, defaultStage, EnvironmentRef, findEnvironment, folderPrefixes, mapRepo, platformKvms,
  PLACEHOLDER, PROPERTY_SET_NAME_RE, repoPath, SECRET_REF_RE, STAGES,
} from './config.standard';
import type { ConfigChangeInput, EnvironmentInput, ResolveInput } from './config.schema';

/** RACI F7: SEC accountable (secrets, rotation), OPS + DEV responsible, ARCH consulted, TEST informed. ADMIN passes every check. */
export const CFG_STAFF: Role[] = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'];
/** environment matrix, drift runs and their resolution */
export const CFG_OPERATORS: Role[] = ['OPS', 'ARCHITECT'];
/** API configuration per environment */
export const CFG_EDITORS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];
/** secret rotation policy and secret findings */
export const CFG_SECRET_OWNERS: Role[] = ['SECURITY'];

export const CONFIG_JOB = jobName('config', CONFIG_ARTIFACT);
export const configJobParams = (branch: string, env: string, scope = 'check', prune = false) => ({
  BRANCH: branch, APIGEE_ENV: env, APIGEE_ORG: config.apigee.org, ARTIFACT_NAME: CONFIG_ARTIFACT, CONFIG_SCOPE: scope, PRUNE_ENTRIES: String(prune),
});
export const scopeOf = (items: { kind: ConfigKind; name: string }[]) => items.map((i) => `${i.kind}:${i.name}`).join(',');

const errText = (e: any) => (e?.response?.status ? `HTTP ${e.response.status}${e.response.status === 403 ? ' (no permission)' : ''}` : e?.message ?? String(e));
const SCHEDULED_EVERY_HOURS = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function env(name: string): EnvironmentRef {
  const e = findEnvironment(name);
  if (!e) throw BadRequest(`Unknown environment "${name}". Allowed: ${configEnvironments().map((x) => x.name).join(', ')}`);
  return e;
}

// ---------------------------------------------------------------- environment settings
interface EnvRow {
  environment: string;
  stage: (typeof STAGES)[number];
  region: string | null;
  owner_team: string | null;
  description: string | null;
  drift_check_enabled: boolean;
  secret_max_age_days: number;
  version: number;
  updated_by_name?: string | null;
  updated_at?: string;
}
const toSettings = (r: EnvRow) => ({
  stage: r.stage,
  region: r.region,
  ownerTeam: r.owner_team,
  description: r.description,
  driftCheckEnabled: r.drift_check_enabled,
  secretMaxAgeDays: r.secret_max_age_days,
  version: r.version,
  updatedBy: r.updated_by_name ?? null,
  updatedAt: r.updated_at ?? null,
  saved: true,
});
const defaultSettings = (name: string) => ({
  stage: defaultStage(name), region: null, ownerTeam: null, description: null, driftCheckEnabled: true, secretMaxAgeDays: 180, version: 0, updatedBy: null, updatedAt: null, saved: false,
});
export type EnvSettings = ReturnType<typeof defaultSettings>;

// ---------------------------------------------------------------- API references
/** What an API needs from each environment, from its latest development request. */
export function apiReferences(c: Pick<DevRequestConfig, 'target' | 'kvms' | 'propertySets'> & Partial<Pick<DevRequestConfig, 'targetServers' | 'resources'>>): BundleRefs {
  const kvms = new Map<string, { name: string; keys: string[]; dynamicKeys: boolean }>();
  for (const k of c.kvms) kvms.set(k.name, { name: k.name, keys: k.entries.map((e) => e.key), dynamicKeys: false });
  if (c.target.backendAuthKvm && ['BASIC_FROM_KVM', 'API_KEY_FROM_KVM'].includes(c.target.backendAuth)) {
    const keys = c.target.backendAuth === 'API_KEY_FROM_KVM' ? ['apiKey'] : ['username', 'password'];
    const k = kvms.get(c.target.backendAuthKvm) ?? { name: c.target.backendAuthKvm, keys: [], dynamicKeys: false };
    k.keys = [...new Set([...k.keys, ...keys])];
    kvms.set(k.name, k);
  }
  return {
    // the default target and every server a resource's target endpoint uses
    targetServers: usedTargetServers({ ...c, resources: c.resources ?? [] }).map((t) => t.serverName),
    kvms: [...kvms.values()],
    propertySets: (c.propertySets ?? []).map((p) => ({ name: p.name, keys: p.entries.map((e) => e.key) })),
  };
}

async function latestApiConfig(proxy: string) {
  const r = await queryOne<{ id: string; config: unknown; status: string }>(
    `SELECT id, config, status FROM dev_requests WHERE config->>'proxyName'=$1 AND config IS NOT NULL ORDER BY updated_at DESC LIMIT 1`,
    [proxy],
  );
  if (!r) throw NotFound(`Development request for ${proxy}`);
  const parsed = DevRequestConfig.safeParse(r.config);
  if (!parsed.success) throw InvalidState(`The development request of ${proxy} is not complete yet`);
  return { devRequestId: r.id, status: r.status, cfg: parsed.data };
}

// ---------------------------------------------------------------- changes
export interface ConfigChangeRow {
  id: string;
  environment: string;
  proxy_name: string | null;
  source: 'EDITOR' | 'DRIFT_REVERT' | 'DRIFT_TO_GIT' | 'KVM_CATALOGUE' | 'SQLI';
  files: { path: string; content: string }[];
  items: { kind: ConfigKind; name: string }[];
  secret_refs: string[];
  prune: boolean;
  apply: boolean;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'AWAITING_MANUAL' | 'FAILED';
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_jobs: string[];
  readback: any;
  error: string | null;
  comment: string | null;
  task_ref: string | null;
  drift_finding_id: string | null;
  requested_by: string | null;
  created_at: string;
  finished_at: string | null;
}
const CHANGE_SELECT = `SELECT c.*, u.name AS requested_by_name FROM config_changes c LEFT JOIN users u ON u.id = c.requested_by`;

export const changeBranch = (c: Pick<ConfigChangeRow, 'source' | 'proxy_name' | 'environment'>) =>
  c.source === 'DRIFT_REVERT'
    ? config.github.baseBranch
    : c.source === 'DRIFT_TO_GIT'
      ? `portal/config-drift-${c.environment}`
      : c.source === 'KVM_CATALOGUE'
        ? `portal/kvm-config-${c.environment}`
        : c.source === 'SQLI'
          ? `portal/sqli-${c.environment}`
          : `portal/config-${c.proxy_name}-${c.environment}`;

async function insertChange(c: Omit<Partial<ConfigChangeRow>, 'id'> & Pick<ConfigChangeRow, 'environment' | 'source' | 'items'>, user: AuthUser | null) {
  const row = await queryOne<ConfigChangeRow>(
    `INSERT INTO config_changes(environment, proxy_name, source, files, items, secret_refs, prune, apply, branch, comment, task_ref, drift_finding_id, requested_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [
      c.environment, c.proxy_name ?? null, c.source, JSON.stringify(c.files ?? []), JSON.stringify(c.items), c.secret_refs ?? [], c.prune ?? false, c.apply ?? true,
      changeBranch({ source: c.source, proxy_name: c.proxy_name ?? null, environment: c.environment }), c.comment ?? null, c.task_ref ?? null, c.drift_finding_id ?? null, user?.id ?? null,
    ],
  );
  const runId = await createRun('CONFIG_CHANGE', row!.id, { environment: c.environment });
  startRun(runId);
  return row!;
}

/**
 * Configuration management framework (modules/kvmconfig): a deployment of approved KVM catalogue entries is an F7
 * change of source KVM_CATALOGUE – the same commit / pipeline / read-back / production steps as the API editor.
 * SQL injection protection (modules/sqli) deploys its patterns and settings the same way (source SQLI).
 */
export async function createCatalogueChange(
  c: { environment: string; files: { path: string; content: string }[]; kvms: string[]; secretRefs: string[]; prune: boolean; comment?: string | null; taskRef?: string | null; source?: 'KVM_CATALOGUE' | 'SQLI' },
  user: AuthUser,
): Promise<ConfigChangeRow> {
  const e = env(c.environment);
  const source = c.source ?? 'KVM_CATALOGUE';
  const running = await queryOne(`SELECT id FROM config_changes WHERE environment=$1 AND source=$2 AND status IN ('PENDING','RUNNING')`, [e.name, source]);
  if (running) throw InvalidState(`A ${source === 'SQLI' ? 'SQL injection protection' : 'KVM configuration'} deployment to ${e.name} is already running – wait for it to finish`);
  const items = c.kvms.map((name) => ({ kind: 'kvm' as ConfigKind, name }));
  const row = await insertChange(
    { environment: e.name, source, files: c.files, items, secret_refs: c.secretRefs, prune: c.prune, apply: true, comment: c.comment ?? null, task_ref: c.taskRef ?? null },
    user,
  );
  await audit(user.id, 'CONFIG_CHANGE_REQUESTED', 'config_change', row.id, { environment: e.name, source, items, secretRefs: c.secretRefs.length, prune: c.prune });
  if (c.secretRefs.length)
    await notifyRole('SECURITY', `Secret references deployed: KVM configuration (${e.name})`, `${user.name} deploys ${c.secretRefs.length} Secret Manager reference(s) to ${c.kvms.join(', ')}: ${c.secretRefs.join(', ')}. Check that the runtime may read them.`, `/config/changes/${row.id}`).catch(() => undefined);
  return row;
}

// ---------------------------------------------------------------- drift
interface DriftRunRow {
  id: string;
  environment: string;
  trigger: 'MANUAL' | 'SCHEDULED';
  git_ref: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  summary: any;
  error: string | null;
  requested_by: string | null;
  created_at: string;
  finished_at: string | null;
}
interface FindingRow extends DriftFinding {
  id: string;
  run_id: string;
  environment: string;
  fingerprint: string;
  status: 'OPEN' | 'RESOLVING' | 'RESOLVED' | 'ACCEPTED';
  resolution: string | null;
  note: string | null;
  change_id: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
}

/** Everything the drift check compares for one environment (live side read from Apigee, git side from the APIM repo). */
async function collectDrift(e: EnvironmentRef, gitRef: string, maxAgeDays: number) {
  const apigeeEnv = e.apigeeEnv!;
  const files = await githubClient.readFiles(gitRef, (p) => folderPrefixes(e.folder).some((x) => p.startsWith(x)));
  if (files === null) return { mocked: true as const, findings: [] as DriftFinding[], compared: {} };
  const pick = (prefix: string) => Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith(prefix)));
  const gitTs = Object.fromEntries(Object.entries(pick(`targetservers/${e.folder}/`)).filter(([p]) => p.endsWith('.json') && !p.slice(`targetservers/${e.folder}/`.length).includes('/')));
  const kvmFiles = pick(`kvms/${e.folder}/`);
  const gitProps = pick(`propertysets/${e.folder}/`);

  const liveTs = await apigeeClient.listTargetServers(apigeeEnv);
  const liveMaps = await apigeeClient.listKvms(apigeeEnv);
  const liveProps = await apigeeClient.listPropertySets(apigeeEnv);
  if (liveTs === null || liveMaps === null || liveProps === null) return { mocked: true as const, findings: [] as DriftFinding[], compared: {} };
  const kvms = gitKvms(kvmFiles);
  const platform = platformKvms();
  const liveEntries: Record<string, { name: string; value: string }[]> = {};
  for (const name of kvms.keys()) if (!platform.includes(name) && liveMaps.includes(name)) liveEntries[name] = (await apigeeClient.listKvmEntries(apigeeEnv, name)) ?? [];

  // flow hooks: expected from the F5 observability settings of the environment (ATTACH / DETACH; LEAVE = not managed)
  let hookFindings: DriftFinding[] = [];
  try {
    const obs = await observabilityService.getSettings(e.name);
    if (obs.saved && obs.flowHookMode !== 'LEAVE') {
      const live = await apigeeClient.flowHooks(apigeeEnv);
      const expected = Object.fromEntries(Object.entries(FLOW_HOOKS).map(([h, sf]) => [h, obs.flowHookMode === 'ATTACH' ? sf : '']));
      if (live) hookFindings = compareFlowHooks(expected, live);
    }
  } catch (err) {
    logger.warn({ err: errText(err), env: e.name }, 'drift check: flow hooks not compared');
  }

  const refs = secretRefs(kvmFiles);
  const meta: Record<string, { exists: boolean; state?: string; createTime?: string } | null> = {};
  for (const r of refs) meta[r.ref] = await secretService.metadata(r.ref).catch((err) => (logger.warn({ ref: r.ref, err: errText(err) }, 'secret metadata not readable'), null));

  const findings = sortFindings([
    ...compareTargetServers(gitTs, liveTs),
    ...compareKvms(kvms, liveMaps, liveEntries, platform),
    ...comparePropertySets(gitProps, liveProps),
    ...hookFindings,
    ...secretFindings(refs, meta, maxAgeDays),
  ]);
  return {
    mocked: false as const,
    findings,
    compared: { targetServers: Object.keys(gitTs).length, kvms: kvms.size, propertySets: Object.keys(gitProps).length, secrets: refs.length, liveTargetServers: Object.keys(liveTs).length, liveKvms: liveMaps.length, liveProperties: Object.keys(liveProps).length },
  };
}

export const configService = {
  standard() {
    return {
      environments: configEnvironments(),
      stages: STAGES,
      kinds: CONFIG_KINDS,
      placeholder: PLACEHOLDER,
      secretRefPattern: SECRET_REF_RE.source,
      propertySetNamePattern: PROPERTY_SET_NAME_RE.source,
      platformKvms: platformKvms(),
      paths: { targetserver: repoPath.targetserver('<env>', '<name>'), kvm: repoPath.kvm('<env>', '<name>'), propertyset: repoPath.propertyset('<env>', '<name>') },
      jobs: { config: CONFIG_JOB, production: releaseJobName('propertyset', '<name>', 'prod').replace('propertyset', '<kind>') },
      baseBranch: config.github.baseBranch,
    };
  },

  // ---------------------------------------------------------------- environments
  async getSettings(name: string): Promise<EnvSettings> {
    env(name);
    const r = await queryOne<EnvRow>(`SELECT s.*, u.name AS updated_by_name FROM environment_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.environment=$1`, [name]);
    return r ? (toSettings(r) as EnvSettings) : defaultSettings(name);
  },

  async environments() {
    const groups = await apigeeClient.envGroups().then((g) => ({ value: g, error: null as string | null }), (e) => ({ value: null, error: errText(e) }));
    const apigeeEnvs = await apigeeClient.listEnvironments().then((v) => v, () => null);
    const lastRuns = await query<DriftRunRow>(`SELECT DISTINCT ON (environment) * FROM config_drift_runs ORDER BY environment, created_at DESC`);
    const open = await query<{ environment: string; severity: string; n: number }>(
      `SELECT f.environment, f.severity, count(*)::int AS n FROM config_drift_findings f
       JOIN (SELECT DISTINCT ON (environment) id FROM config_drift_runs WHERE status='SUCCEEDED' ORDER BY environment, created_at DESC) r ON r.id = f.run_id
       WHERE f.status IN ('OPEN','RESOLVING') GROUP BY f.environment, f.severity`,
    );
    return Promise.all(
      configEnvironments().map(async (e) => ({
        ...e,
        settings: await this.getSettings(e.name),
        existsInApigee: apigeeEnvs === null || !e.apigeeEnv || !e.readable ? null : apigeeEnvs.includes(e.apigeeEnv),
        envGroups: groups.value === null || !e.apigeeEnv ? null : groups.value.filter((g) => g.environments.includes(e.apigeeEnv!)).map((g) => ({ name: g.name, hostnames: g.hostnames })),
        envGroupsError: groups.error,
        lastDrift: lastRuns.find((r) => r.environment === e.name) ?? null,
        openFindings: Object.fromEntries(open.filter((o) => o.environment === e.name).map((o) => [o.severity, o.n])),
      })),
    );
  },

  async updateEnvironment(name: string, input: EnvironmentInput, user: AuthUser) {
    env(name);
    const current = await this.getSettings(name);
    if (current.version !== input.version) throw Conflict(`The settings of ${name} were changed by someone else (version ${current.version}). Reload and try again.`);
    const secretChanged = input.secretMaxAgeDays !== current.secretMaxAgeDays;
    const otherChanged = (['stage', 'region', 'ownerTeam', 'description', 'driftCheckEnabled'] as const).some((k) => JSON.stringify(input[k]) !== JSON.stringify(current[k]));
    if (secretChanged && !hasRole(user, ...CFG_SECRET_OWNERS)) throw Forbidden('Only Security sets the secret rotation policy');
    if (otherChanged && !hasRole(user, ...CFG_OPERATORS)) throw Forbidden('Only OPS or an architect changes the environment matrix');
    if (!secretChanged && !otherChanged) return current;
    await query(
      `INSERT INTO environment_settings(environment, stage, region, owner_team, description, drift_check_enabled, secret_max_age_days, updated_by, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1)
       ON CONFLICT (environment) DO UPDATE SET stage=EXCLUDED.stage, region=EXCLUDED.region, owner_team=EXCLUDED.owner_team, description=EXCLUDED.description,
         drift_check_enabled=EXCLUDED.drift_check_enabled, secret_max_age_days=EXCLUDED.secret_max_age_days, updated_by=EXCLUDED.updated_by, updated_at=now(),
         version=environment_settings.version + 1`,
      [name, input.stage, input.region, input.ownerTeam, input.description, input.driftCheckEnabled, input.secretMaxAgeDays, user.id],
    );
    const after = await this.getSettings(name);
    await audit(user.id, 'ENVIRONMENT_SETTINGS_UPDATED', 'environment_settings', name, {
      version: after.version,
      ...(secretChanged ? { secretMaxAgeDays: { from: current.secretMaxAgeDays, to: after.secretMaxAgeDays } } : {}),
    });
    return after;
  },

  // ---------------------------------------------------------------- API configuration
  async apis() {
    const rows = await query<{ proxy: string; status: string; updated_at: string; config: any }>(
      `SELECT DISTINCT ON (config->>'proxyName') config->>'proxyName' AS proxy, status, updated_at, config
       FROM dev_requests WHERE config IS NOT NULL AND config->>'proxyName' IS NOT NULL ORDER BY config->>'proxyName', updated_at DESC`,
    );
    return rows.map((r) => ({
      proxyName: r.proxy,
      devRequestStatus: r.status,
      updatedAt: r.updated_at,
      targetServer: r.config?.target?.serverName ?? null,
      targetServers: [r.config?.target?.serverName, ...((r.config?.targetServers ?? []) as { serverName: string }[]).map((t) => t.serverName)].filter(Boolean) as string[],
      kvms: ((r.config?.kvms ?? []) as { name: string }[]).map((k) => k.name),
      propertySets: ((r.config?.propertySets ?? []) as { name: string }[]).map((p) => p.name),
    }));
  },

  /** Per environment: completeness (same rules as the pipeline), live presence and the current values in git. */
  async apiConfig(proxy: string) {
    const { cfg, devRequestId, status } = await latestApiConfig(proxy);
    const refs = apiReferences(cfg);
    const envs = configEnvironments();
    const wanted = new Set(
      envs.flatMap((e) => [
        ...refs.targetServers.map((n) => repoPath.targetserver(e.folder, n)),
        ...refs.kvms.map((k) => repoPath.kvm(e.folder, k.name)),
        ...refs.propertySets.map((p) => repoPath.propertyset(e.folder, p.name)),
      ]),
    );
    const files = await githubClient.readFiles(config.github.baseBranch, (p) => wanted.has(p)).catch((e) => {
      throw InvalidState(`Cannot read the APIM repository: ${errText(e)}`);
    });
    const check = configCheck();
    const environments = await Promise.all(
      envs.map(async (e) => {
        let missingLive: { kind: ConfigKind; name: string }[] | null = null;
        let liveError: string | null = null;
        if (e.readable && e.apigeeEnv && !isMock('apigee')) {
          try {
            const [maps, props] = await Promise.all([apigeeClient.listKvms(e.apigeeEnv), apigeeClient.listPropertySets(e.apigeeEnv)]);
            missingLive = [];
            for (const t of refs.targetServers) if (!(await apigeeClient.targetServerExists(e.apigeeEnv, t))) missingLive.push({ kind: 'targetserver', name: t });
            for (const k of refs.kvms) if (maps && !maps.includes(k.name) && !platformKvms().includes(k.name)) missingLive.push({ kind: 'kvm', name: k.name });
            for (const p of refs.propertySets) if (props && props[p.name] === undefined) missingLive.push({ kind: 'propertyset', name: p.name });
          } catch (err) {
            liveError = errText(err);
            missingLive = null;
          }
        }
        const items = files === null ? [] : check.combine(check.checkCompleteness(refs, mapRepo(files), e.folder, platformKvms()), missingLive);
        return {
          ...e,
          checked: files !== null,
          liveChecked: missingLive !== null,
          liveError,
          complete: files === null ? null : items.every((i) => !check.isProblem(i.status)),
          items,
          values: files === null ? null : valuesFromFiles(files, { targetServers: refs.targetServers, kvms: refs.kvms.map((k) => k.name), propertySets: refs.propertySets.map((p) => p.name) }, e.folder),
        };
      }),
    );
    const changes = await query<ConfigChangeRow>(`${CHANGE_SELECT} WHERE c.proxy_name=$1 ORDER BY c.created_at DESC LIMIT 20`, [proxy]);
    return { proxyName: proxy, devRequestId, devRequestStatus: status, references: refs, mocked: files === null, environments, changes };
  },

  async createChange(input: ConfigChangeInput, user: AuthUser) {
    const e = env(input.environment);
    const { cfg } = await latestApiConfig(input.proxyName);
    const refs = apiReferences(cfg);
    // the editor changes the API's own items only (shared items are changed through their own API or a drift action)
    const allowed = {
      targetserver: new Set(refs.targetServers),
      kvm: new Set(refs.kvms.map((k) => k.name)),
      propertyset: new Set(refs.propertySets.map((p) => p.name)),
    };
    const foreign = [
      ...input.targetServers.filter((t) => !allowed.targetserver.has(t.name)).map((t) => `target server ${t.name}`),
      ...input.kvms.filter((k) => !allowed.kvm.has(k.name)).map((k) => `KVM ${k.name}`),
      ...input.propertySets.filter((p) => !allowed.propertyset.has(p.name)).map((p) => `property set ${p.name}`),
    ];
    if (foreign.length) throw BadRequest(`${input.proxyName} does not use ${foreign.join(', ')}`);
    const built = buildConfigFiles(input, e.folder, e.production);
    // the secret must exist before anything is committed (non-production: the pipeline would fail on it anyway)
    const missing: string[] = [];
    for (const ref of built.secretRefs) {
      const m = await secretService.metadata(ref).catch(() => null);
      if (m && !m.exists) missing.push(ref);
    }
    if (missing.length) throw BadRequest(`Secret Manager reference(s) not found: ${missing.join(', ')}. The owning team creates the secret first.`);
    const running = await queryOne(`SELECT id FROM config_changes WHERE environment=$1 AND proxy_name=$2 AND status IN ('PENDING','RUNNING')`, [e.name, input.proxyName]);
    if (running) throw InvalidState(`A configuration change of ${input.proxyName} in ${e.name} is already running`);
    const row = await insertChange(
      { environment: e.name, proxy_name: input.proxyName, source: 'EDITOR', files: built.files.map((f) => ({ path: f.path, content: f.content })), items: built.items, secret_refs: built.secretRefs, apply: true, comment: input.comment ?? null, task_ref: input.taskRef ?? null },
      user,
    );
    await audit(user.id, 'CONFIG_CHANGE_REQUESTED', 'config_change', row.id, { environment: e.name, proxy: input.proxyName, items: built.items, secretRefs: built.secretRefs.length, taskRef: input.taskRef ?? null });
    if (built.secretRefs.length)
      await notifyRole('SECURITY', `Secret references changed: ${input.proxyName} (${e.name})`, `${user.name} committed ${built.secretRefs.length} Secret Manager reference(s): ${built.secretRefs.join(', ')}. Check that the runtime may read them.`, `/config/changes/${row.id}`).catch(() => undefined);
    return this.getChange(row.id);
  },

  listChanges: (filter: { environment?: string; proxy?: string }) => {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.environment) where.push(`c.environment=$${args.push(filter.environment)}`);
    if (filter.proxy) where.push(`c.proxy_name=$${args.push(filter.proxy)}`);
    return query<ConfigChangeRow>(`${CHANGE_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.created_at DESC LIMIT 50`, args);
  },

  async getChange(id: string) {
    if (!UUID_RE.test(id)) throw NotFound('Configuration change');
    const c = await queryOne<ConfigChangeRow>(`${CHANGE_SELECT} WHERE c.id=$1`, [id]);
    if (!c) throw NotFound('Configuration change');
    const run: any = await latestRunFor(id);
    return { ...c, production: !!findEnvironment(c.environment)?.production, run, runId: (run?.id as string | undefined) ?? null };
  },

  async retryChange(id: string, user: AuthUser) {
    const c = await this.getChange(id);
    if (c.status !== 'FAILED') throw InvalidState('Only failed changes can be retried');
    if (!c.runId) throw InvalidState('No run to retry');
    await query(`UPDATE config_changes SET status='RUNNING', error=NULL WHERE id=$1`, [id]);
    startRun(c.runId);
    await audit(user.id, 'CONFIG_CHANGE_RETRIED', 'config_change', id);
    return this.getChange(id);
  },

  /** Read-back after a non-production change: every applied item is live and matches the committed / git files. */
  async verifyChange(c: Pick<ConfigChangeRow, 'environment' | 'items' | 'files' | 'prune'>) {
    const e = env(c.environment);
    if (!e.apigeeEnv || isMock('apigee')) return { verified: false, reason: isMock('apigee') ? 'Apigee is mocked' : 'environment not readable' };
    let files: Record<string, string> = Object.fromEntries(c.files.map((f) => [f.path, f.content]));
    if (!c.files.length) {
      const wanted = new Set(c.items.map((i) => repoPath[i.kind](e.folder, i.name)));
      files = (await githubClient.readFiles(config.github.baseBranch, (p) => wanted.has(p))) ?? {};
    }
    const findings: DriftFinding[] = [];
    for (const i of c.items) {
      const path = repoPath[i.kind](e.folder, i.name);
      if (files[path] === undefined) continue;
      if (i.kind === 'targetserver') {
        const live = await apigeeClient.listTargetServers(e.apigeeEnv);
        findings.push(...compareTargetServers({ [path]: files[path]! }, live?.[i.name] ? { [i.name]: live[i.name] } : {}));
      } else if (i.kind === 'kvm') {
        const maps = (await apigeeClient.listKvms(e.apigeeEnv)) ?? [];
        const entries = maps.includes(i.name) ? { [i.name]: (await apigeeClient.listKvmEntries(e.apigeeEnv, i.name)) ?? [] } : {};
        findings.push(...compareKvms(gitKvms({ [path]: files[path]! }), maps.filter((m) => m === i.name), entries, []).filter((f) => c.prune || f.issue !== 'EXTRA_LIVE'));
      } else {
        const props = (await apigeeClient.listPropertySets(e.apigeeEnv)) ?? {};
        findings.push(...comparePropertySets({ [path]: files[path]! }, props[i.name] === undefined ? {} : { [i.name]: props[i.name]! }));
      }
    }
    if (findings.length) throw new Error(`Not live as committed in ${e.name}: ${findings.map((f) => `${f.kind} ${f.name}: ${f.detail}`).join('; ')}`);
    return { verified: true, items: c.items.map((i) => `${i.kind}:${i.name}`) };
  },

  // ---------------------------------------------------------------- drift
  async startDrift(input: { environment: string; gitRef?: string }, user: AuthUser | null, trigger: 'MANUAL' | 'SCHEDULED' = 'MANUAL') {
    const e = env(input.environment);
    if (!e.readable || !e.apigeeEnv)
      throw InvalidState(
        e.production
          ? 'The portal cannot read production (APIGEE_PROD_ENV not set, or production is in another org). Production is checked by the release-prod pipeline before every proxy release (ci/scripts/config-check.js).'
          : `${e.name} cannot be read`,
      );
    const running = await queryOne(`SELECT id FROM config_drift_runs WHERE environment=$1 AND status='RUNNING' AND created_at > now() - interval '30 minutes'`, [e.name]);
    if (running) throw InvalidState(`A drift check of ${e.name} is already running`);
    const gitRef = input.gitRef || config.github.baseBranch;
    const run = await queryOne<DriftRunRow>(`INSERT INTO config_drift_runs(environment, trigger, git_ref, requested_by) VALUES ($1,$2,$3,$4) RETURNING *`, [e.name, trigger, gitRef, user?.id ?? null]);
    void this.executeDrift(run!.id).catch((err) => logger.error({ err, run: run!.id }, 'drift check failed'));
    if (user) await audit(user.id, 'CONFIG_DRIFT_CHECK_STARTED', 'config_drift_run', run!.id, { environment: e.name, gitRef });
    return run!;
  },

  async executeDrift(runId: string) {
    const run = await queryOne<DriftRunRow>(`SELECT * FROM config_drift_runs WHERE id=$1`, [runId]);
    if (!run) return;
    const e = env(run.environment);
    try {
      const settings = await this.getSettings(e.name);
      const result = await collectDrift(e, run.git_ref, settings.secretMaxAgeDays);
      // decisions carry over: a finding accepted in the previous run stays accepted while it is unchanged
      const prev = await query<FindingRow>(
        `SELECT f.* FROM config_drift_findings f WHERE f.run_id = (SELECT id FROM config_drift_runs WHERE environment=$1 AND status='SUCCEEDED' AND id<>$2 ORDER BY created_at DESC LIMIT 1)`,
        [e.name, runId],
      );
      for (const f of result.findings) {
        const fp = fingerprint(f);
        const before = prev.find((p) => p.fingerprint === fp);
        const accepted = before?.status === 'ACCEPTED';
        await query(
          `INSERT INTO config_drift_findings(run_id, environment, kind, name, issue, severity, detail, fields, fingerprint, status, resolution, note, resolved_by, resolved_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [runId, e.name, f.kind, f.name, f.issue, f.severity, f.detail, f.fields, fp, accepted ? 'ACCEPTED' : 'OPEN', accepted ? 'ACCEPTED' : null, accepted ? before!.note : null, accepted ? before!.resolved_by : null, accepted ? before!.resolved_at : null],
        );
      }
      const count = (pred: (f: DriftFinding) => boolean) => result.findings.filter(pred).length;
      const newHigh = result.findings.filter((f) => f.severity === 'HIGH' && !prev.some((p) => p.fingerprint === fingerprint(f))).length;
      const summary = {
        mocked: result.mocked,
        compared: result.compared,
        total: result.findings.length,
        high: count((f) => f.severity === 'HIGH'),
        medium: count((f) => f.severity === 'MEDIUM'),
        low: count((f) => f.severity === 'LOW'),
        newHigh,
        byKind: Object.fromEntries(['TARGET_SERVER', 'KVM', 'KVM_ENTRY', 'PROPERTY_SET', 'FLOW_HOOK', 'SECRET'].map((k) => [k, count((f) => f.kind === k)])),
      };
      await query(`UPDATE config_drift_runs SET status='SUCCEEDED', summary=$2, finished_at=now() WHERE id=$1`, [runId, summary]);
      if (newHigh) await notifyRole('OPS', `Configuration drift in ${e.name}: ${newHigh} new high finding(s)`, `The drift check found ${summary.total} difference(s) between git and ${e.name}. Revert them, bring them into git or accept them with a reason.`, `/config/drift/${runId}`).catch(() => undefined);
      if (count((f) => f.kind === 'SECRET' && !prev.some((p) => p.fingerprint === fingerprint(f))))
        await notifyRole('SECURITY', `Secrets to check in ${e.name}`, 'The drift check found missing or old Secret Manager versions (rotation policy).', `/config/drift/${runId}`).catch(() => undefined);
    } catch (err) {
      await query(`UPDATE config_drift_runs SET status='FAILED', error=$2, finished_at=now() WHERE id=$1`, [runId, errText(err)]);
      if (run.requested_by) await notify(run.requested_by, `Drift check failed: ${e.name}`, errText(err), `/config/drift/${runId}`).catch(() => undefined);
    }
  },

  listDriftRuns: (environment?: string) =>
    query<DriftRunRow>(
      `SELECT r.*, u.name AS requested_by_name FROM config_drift_runs r LEFT JOIN users u ON u.id = r.requested_by ${environment ? 'WHERE r.environment=$1' : ''} ORDER BY r.created_at DESC LIMIT 50`,
      environment ? [environment] : [],
    ),

  async getDriftRun(id: string) {
    if (!UUID_RE.test(id)) throw NotFound('Drift check');
    const run = await queryOne<DriftRunRow>(`SELECT r.*, u.name AS requested_by_name FROM config_drift_runs r LEFT JOIN users u ON u.id = r.requested_by WHERE r.id=$1`, [id]);
    if (!run) throw NotFound('Drift check');
    const production = !!findEnvironment(run.environment)?.production;
    const findings = await query<FindingRow & { resolved_by_name: string | null }>(
      `SELECT f.*, u.name AS resolved_by_name FROM config_drift_findings f LEFT JOIN users u ON u.id = f.resolved_by WHERE f.run_id=$1
       ORDER BY CASE f.severity WHEN 'HIGH' THEN 0 WHEN 'MEDIUM' THEN 1 ELSE 2 END, f.kind, f.name`,
      [id],
    );
    const latest = await queryOne<{ id: string }>(`SELECT id FROM config_drift_runs WHERE environment=$1 ORDER BY created_at DESC LIMIT 1`, [run.environment]);
    return { ...run, production, latest: latest?.id === id, findings: findings.map((f) => ({ ...f, actions: f.status === 'OPEN' ? resolutionsFor(f, production) : [] })) };
  },

  async resolveFinding(id: string, input: ResolveInput, user: AuthUser) {
    if (!UUID_RE.test(id)) throw NotFound('Finding');
    const f = await queryOne<FindingRow>(`SELECT * FROM config_drift_findings WHERE id=$1`, [id]);
    if (!f) throw NotFound('Finding');
    if (f.status !== 'OPEN') throw InvalidState(`The finding is ${f.status.toLowerCase()} already`);
    const latest = await queryOne<{ id: string }>(`SELECT id FROM config_drift_runs WHERE environment=$1 AND status='SUCCEEDED' ORDER BY created_at DESC LIMIT 1`, [f.environment]);
    if (latest?.id !== f.run_id) throw InvalidState('A newer drift check exists: resolve the finding there');
    const allowedRoles = f.kind === 'SECRET' ? [...CFG_SECRET_OWNERS, ...CFG_OPERATORS] : CFG_OPERATORS;
    if (!hasRole(user, ...allowedRoles)) throw Forbidden(f.kind === 'SECRET' ? 'Security, OPS or an architect resolves secret findings' : 'OPS or an architect resolves drift findings');
    const e = env(f.environment);
    if (!resolutionsFor(f, e.production).includes(input.action)) throw BadRequest(`${input.action} is not possible for ${f.kind} ${f.issue}`);

    if (input.action === 'ACCEPT') {
      if (!input.note?.trim()) throw BadRequest('Give the reason for accepting the difference');
      await query(`UPDATE config_drift_findings SET status='ACCEPTED', resolution='ACCEPTED', note=$2, resolved_by=$3, resolved_at=now() WHERE id=$1`, [id, input.note.trim(), user.id]);
      await audit(user.id, 'CONFIG_DRIFT_ACCEPTED', 'config_drift_finding', id, { environment: f.environment, finding: f.fingerprint, note: input.note.trim() });
      return this.getDriftRun(f.run_id);
    }

    const kind: ConfigKind = f.kind === 'TARGET_SERVER' ? 'targetserver' : f.kind === 'PROPERTY_SET' ? 'propertyset' : 'kvm';
    let change: ConfigChangeRow;
    if (input.action === 'REVERT') {
      change = await insertChange(
        { environment: e.name, source: 'DRIFT_REVERT', items: [{ kind, name: f.name }], prune: f.kind === 'KVM_ENTRY' && f.issue === 'EXTRA_LIVE', apply: true, comment: input.note ?? `Revert drift: ${f.detail}`, task_ref: input.taskRef ?? null, drift_finding_id: id },
        user,
      );
    } else {
      // live -> git (target servers and property sets only)
      let file: { path: string; content: string };
      if (f.kind === 'TARGET_SERVER') {
        const live = (await apigeeClient.listTargetServers(e.apigeeEnv!))?.[f.name];
        if (!live) throw InvalidState(`${f.name} is no longer in ${e.name}`);
        file = { path: repoPath.targetserver(e.folder, f.name), content: JSON.stringify(targetServerFromLive(live), null, 2) + '\n' };
      } else {
        const text = (await apigeeClient.listPropertySets(e.apigeeEnv!))?.[f.name];
        if (text === undefined) throw InvalidState(`${f.name} is no longer in ${e.name}`);
        const entries = Object.entries(configCheck().parseProperties(text)).map(([key, value]) => ({ key, value }));
        file = { path: repoPath.propertyset(e.folder, f.name), content: propertiesText(f.name, e.folder, entries, `drift check ${f.run_id.slice(0, 8)}`) };
      }
      change = await insertChange(
        { environment: e.name, source: 'DRIFT_TO_GIT', files: [file], items: [{ kind, name: f.name }], apply: false, comment: input.note ?? `Bring live ${f.kind.toLowerCase().replace('_', ' ')} ${f.name} into git`, task_ref: input.taskRef ?? null, drift_finding_id: id },
        user,
      );
    }
    await query(`UPDATE config_drift_findings SET status='RESOLVING', change_id=$2, note=$3, resolved_by=$4 WHERE id=$1`, [id, change.id, input.note ?? null, user.id]);
    await audit(user.id, input.action === 'REVERT' ? 'CONFIG_DRIFT_REVERT_REQUESTED' : 'CONFIG_DRIFT_TO_GIT_REQUESTED', 'config_drift_finding', id, { environment: f.environment, finding: f.fingerprint, change: change.id });
    return this.getDriftRun(f.run_id);
  },

  /** Daily drift check of the readable environments that have it enabled (called by the scheduler). */
  async scheduledDrift() {
    for (const e of configEnvironments().filter((x) => x.readable && x.apigeeEnv)) {
      const s = await this.getSettings(e.name);
      if (!s.driftCheckEnabled) continue;
      const recent = await queryOne(`SELECT id FROM config_drift_runs WHERE environment=$1 AND created_at > now() - make_interval(hours => $2)`, [e.name, SCHEDULED_EVERY_HOURS]);
      if (recent) continue;
      await this.startDrift({ environment: e.name }, null, 'SCHEDULED').catch((err) => logger.warn({ env: e.name, err: errText(err) }, 'scheduled drift check not started'));
    }
  },

  // ---------------------------------------------------------------- secrets
  async secrets(name: string) {
    const e = env(name);
    const settings = await this.getSettings(name);
    const files = await githubClient.readFiles(config.github.baseBranch, (p) => p.startsWith(`kvms/${e.folder}/`) && p.endsWith('.json'));
    if (files === null) return { environment: name, mocked: true, maxAgeDays: settings.secretMaxAgeDays, secrets: [] };
    const now = new Date();
    const secrets = await Promise.all(
      secretRefs(files).map(async (r) => {
        const m = await secretService.metadata(r.ref).then((v) => ({ v, err: null as string | null }), (err) => ({ v: null, err: errText(err) }));
        const age = secretAgeDays(m.v?.createTime, now);
        return {
          ...r,
          exists: m.v ? m.v.exists : null,
          state: m.v?.state ?? null,
          createdAt: m.v?.createTime ?? null,
          ageDays: age,
          overdue: age !== null && age > settings.secretMaxAgeDays,
          error: m.err,
        };
      }),
    );
    return { environment: name, mocked: false, maxAgeDays: settings.secretMaxAgeDays, secrets };
  },
};
