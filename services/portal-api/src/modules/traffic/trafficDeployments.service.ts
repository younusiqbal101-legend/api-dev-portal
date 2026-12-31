/**
 * Traffic limit deployments: pick consumer apps / proxies / products / APIM tasks, freeze the APPROVED limits as KVM
 * entries, commit traffic/sets/<set>.json to the APIM repo and run Jenkins apigee-traffic-<set> for the environment.
 *   - non-production: the portal runs the pipeline and reads the KVM back
 *   - production: the portal commits and creates release-prod/apigee-traffic-<set>; a person runs it from the default branch
 *
 * A consumer entry C.<client_id> always holds ALL approved limits of the app, whatever selected it, so a set never
 * drops limits that belong to another set. Several criteria are combined with OR (everything any criterion touches).
 */
import { query, queryOne } from '../../db/pool';
import { BadRequest, InvalidState, NotFound } from '../../common/errors';
import { config } from '../../config';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify } from '../notifications/notification.service';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { jobName, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { apigeeEnvOf } from '../credentials/selfservice.rules';
import { appIndex, appOwner } from './traffic.context';
import { AppLookup, consumerEntry, consumerKvmKey, deriveSetName, kvmBytes, MAX_KVM_VALUE_BYTES, proxyEntry, proxyKvmKey, SET_NAME_RE, SetEntry, TrafficSelection } from './traffic.limits';
import { approvedOverridesOf } from './traffic.service';

export interface TrafficDeploymentRow {
  id: string;
  set_name: string;
  selection: TrafficSelection;
  environment: string;
  entries: SetEntry[];
  lookups: AppLookup[];
  removals: string[];
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'AWAITING_MANUAL' | 'FAILED';
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  error: string | null;
  comment: string | null;
  requested_by: string | null;
  created_at: string;
  finished_at: string | null;
}

export const isProd = (env: string) => env === config.apigee.prodConfigFolder;
export const allowedEnvironments = () => [...config.apigee.nonProdEnvs, config.apigee.prodConfigFolder];
const has = (v?: string[]) => !!v && v.length > 0;

/** Apps and proxies a selection touches. Empty selection = everything (set "all"). */
async function scope(sel: TrafficSelection) {
  const all = !has(sel.apps) && !has(sel.proxies) && !has(sel.products) && !has(sel.tasks);
  const apps = new Set<string>(sel.apps ?? []);
  const proxies = new Set<string>(sel.proxies ?? []);
  const rows = await query<{ app_name: string }>(
    `SELECT DISTINCT l.app_name FROM traffic_consumer_limits l
     WHERE $1 OR l.proxy_name = ANY($2::text[]) OR l.product_name = ANY($3::text[])
        OR l.apim_task = ANY($4::text[]) OR EXISTS (SELECT 1 FROM traffic_history h WHERE h.entity_id = l.id AND h.apim_task = ANY($4::text[]))`,
    [all, sel.proxies ?? [], sel.products ?? [], sel.tasks ?? []],
  );
  rows.forEach((r) => apps.add(r.app_name));
  const px = await query<{ proxy_name: string }>(
    `SELECT p.proxy_name FROM traffic_proxy_limits p
     WHERE p.approved_snapshot IS NOT NULL AND ($1 OR p.apim_task = ANY($2::text[])
        OR EXISTS (SELECT 1 FROM traffic_history h WHERE h.entity_id = p.id AND h.apim_task = ANY($2::text[])))`,
    [all, sel.tasks ?? []],
  );
  px.forEach((r) => proxies.add(r.proxy_name));
  return { apps: [...apps].sort(), proxies: [...proxies].sort() };
}

/** Resolves a selection to KVM entries (approved data only), app lookups for the pipeline and keys to remove. */
export async function resolveSelection(sel: TrafficSelection) {
  const s = await scope(sel);
  const entries: SetEntry[] = [];
  const lookups: AppLookup[] = [];
  const removals: string[] = [];
  const skipped: { key: string; reason: string }[] = [];
  const summary: { app: string; overrides: number; keys: number }[] = [];
  const apps = await appIndex(s.apps);
  for (const name of s.apps) {
    const app = apps.get(name);
    const overrides = await approvedOverridesOf(name);
    if (!app) {
      skipped.push({ key: `app ${name}`, reason: 'no credentials known to the portal' });
      continue;
    }
    removals.push(...app.inactiveClientIds.map(consumerKvmKey)); // revoked / deleted keys
    const value = consumerEntry(app.consumerName, overrides);
    if (!value) {
      removals.push(...app.activeClientIds.map(consumerKvmKey)); // no limits left: the defaults apply
      summary.push({ app: name, overrides: 0, keys: 0 });
      continue;
    }
    if (kvmBytes(value) > MAX_KVM_VALUE_BYTES) {
      skipped.push({ key: `app ${name}`, reason: `KVM value of ${kvmBytes(value)} bytes is above ${MAX_KVM_VALUE_BYTES}` });
      continue;
    }
    for (const id of app.activeClientIds) entries.push({ key: consumerKvmKey(id), version: value.version, value });
    const owner = appOwner(app);
    if (owner) lookups.push({ app: name, owner, version: value.version, value });
    summary.push({ app: name, overrides: overrides.length, keys: app.activeClientIds.length });
  }
  const proxyRows = await query<{ proxy_name: string; approved_snapshot: any; status: string }>(
    'SELECT proxy_name, approved_snapshot, status FROM traffic_proxy_limits WHERE proxy_name = ANY($1::text[])',
    [s.proxies],
  );
  for (const name of s.proxies) {
    const r = proxyRows.find((x) => x.proxy_name === name);
    if (!r?.approved_snapshot) {
      skipped.push({ key: proxyKvmKey(name), reason: r ? `proxy limits not approved yet (${r.status})` : 'no proxy limits' });
      continue;
    }
    const value = proxyEntry(r.approved_snapshot);
    entries.push({ key: proxyKvmKey(name), version: value.version, value });
  }
  entries.sort((a, b) => a.key.localeCompare(b.key));
  return { setName: deriveSetName(sel), entries, lookups, removals: [...new Set(removals)].sort(), skipped, apps: summary, proxies: s.proxies };
}

const SELECT = `SELECT d.*, u.name AS requested_by_name FROM traffic_deployments d LEFT JOIN users u ON u.id = d.requested_by`;

export const trafficDeploymentsService = {
  environments: () => ({ nonProduction: config.apigee.nonProdEnvs, production: config.apigee.prodConfigFolder, kvm: config.apigee.trafficKvm }),

  async preview(sel: TrafficSelection) {
    const r = await resolveSelection(sel);
    return { ...r, jobs: { portal: jobName('traffic', r.setName), production: releaseJobName('traffic', r.setName, 'prod'), anyBranch: releaseJobName('traffic', r.setName, 'branch') } };
  },

  async create(input: { selection: TrafficSelection; environment: string; setName?: string; comment?: string }, user: AuthUser) {
    if (!allowedEnvironments().includes(input.environment)) throw BadRequest(`Unknown environment "${input.environment}". Allowed: ${allowedEnvironments().join(', ')}`);
    const r = await resolveSelection(input.selection);
    if (!r.entries.length && !r.lookups.length && !r.removals.length) throw BadRequest('Nothing to deploy: the selection has no approved limits');
    const setName = input.setName ?? r.setName;
    if (!SET_NAME_RE.test(setName)) throw BadRequest('Invalid set name');
    const running = await queryOne(`SELECT id FROM traffic_deployments WHERE set_name=$1 AND environment=$2 AND status IN ('PENDING','RUNNING')`, [setName, input.environment]);
    if (running) throw InvalidState(`A deployment of ${setName} to ${input.environment} is already running`);
    const d = await queryOne<TrafficDeploymentRow>(
      `INSERT INTO traffic_deployments(set_name, selection, environment, entries, lookups, removals, comment, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [setName, input.selection, input.environment, JSON.stringify(r.entries), JSON.stringify(r.lookups), r.removals, input.comment ?? null, user.id],
    );
    const runId = await createRun('TRAFFIC_DEPLOYMENT', d!.id, { setName, environment: input.environment });
    startRun(runId);
    await audit(user.id, 'TRAFFIC_DEPLOYMENT_REQUESTED', 'traffic_deployment', d!.id, { setName, environment: input.environment, entries: r.entries.length, removals: r.removals.length });
    return this.get(d!.id);
  },

  list: (f: { environment?: string; status?: string; setName?: string }) =>
    query<TrafficDeploymentRow>(
      `${SELECT} WHERE ($1::text IS NULL OR d.environment=$1) AND ($2::text IS NULL OR d.status=$2) AND ($3::text IS NULL OR d.set_name ILIKE '%' || $3 || '%')
       ORDER BY d.created_at DESC LIMIT 200`,
      [f.environment ?? null, f.status ?? null, f.setName ?? null],
    ).then((rows) => rows.map(({ entries, lookups, ...rest }) => ({ ...rest, entryCount: entries.length, appCount: lookups.length, removalCount: rest.removals.length }))),

  async get(id: string) {
    const d = await queryOne<TrafficDeploymentRow>(`${SELECT} WHERE d.id=$1`, [id]);
    if (!d) throw NotFound('Traffic deployment');
    return { ...d, run: await latestRunFor(id) };
  },

  async retry(id: string, user: AuthUser) {
    const d = await queryOne<TrafficDeploymentRow>('SELECT * FROM traffic_deployments WHERE id=$1', [id]);
    if (!d) throw NotFound('Traffic deployment');
    if (d.status !== 'FAILED') throw InvalidState('Only failed deployments can be retried');
    const run = await latestRunFor(id);
    if (!run) throw InvalidState('No pipeline run to retry');
    await query(`UPDATE traffic_deployments SET status='RUNNING', error=NULL WHERE id=$1`, [id]);
    startRun(run.id);
    await audit(user.id, 'TRAFFIC_DEPLOYMENT_RETRIED', 'traffic_deployment', id);
    return this.get(id);
  },

  /**
   * Reads the traffic-limits KVM of an environment and compares it with the approved limits ("Check what is live"):
   * in sync, outdated (other content version), approved but not deployed, and keys in the KVM the portal does not expect.
   */
  async verifyEnvironment(environment: string, deploymentId?: string, user?: AuthUser) {
    if (!allowedEnvironments().includes(environment)) throw BadRequest(`Unknown environment "${environment}"`);
    const apigeeEnv = isProd(environment) ? config.apigee.prodEnv : environment;
    if (!apigeeEnv) return { environment, verified: false, reason: 'APIGEE_PROD_ENV is not set in the portal yet – production cannot be verified from here' };
    if (isProd(environment) && config.apigee.prodOrg && config.apigee.prodOrg !== config.apigee.org)
      return { environment, verified: false, reason: `Production is in a separate Apigee org (${config.apigee.prodOrg}) – verify there` };
    const live = await apigeeClient.listKvmEntries(apigeeEnv, config.apigee.trafficKvm);
    if (live === null) return { environment, verified: false, reason: 'Apigee is in mock mode – live state cannot be read' };
    const liveVersion = new Map<string, string | null>();
    for (const e of live) {
      try {
        liveVersion.set(e.name, String(JSON.parse(e.value).version ?? ''));
      } catch {
        liveVersion.set(e.name, null);
      }
    }
    const expected = await resolveSelection({});
    let inSync = 0;
    const outdated: { key: string; live: string | null; expected: string }[] = [];
    const notDeployed: string[] = [];
    for (const e of expected.entries) {
      const v = liveVersion.get(e.key);
      if (v === undefined) {
        notDeployed.push(e.key);
        await query('DELETE FROM traffic_environment_state WHERE entry_key=$1 AND environment=$2', [e.key, environment]);
        continue;
      }
      await query(
        `INSERT INTO traffic_environment_state(entry_key, environment, version, deployment_id, verified_at) VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (entry_key, environment) DO UPDATE SET version=EXCLUDED.version, deployment_id=COALESCE(EXCLUDED.deployment_id, traffic_environment_state.deployment_id), verified_at=now()`,
        [e.key, environment, v, deploymentId ?? null],
      );
      if (v === e.version) inSync++;
      else outdated.push({ key: e.key, live: v, expected: e.version });
    }
    const known = new Set(expected.entries.map((e) => e.key));
    const shouldBeRemoved = expected.removals.filter((k) => liveVersion.has(k));
    const unknownInKvm = [...liveVersion.keys()].filter((k) => !known.has(k) && !expected.removals.includes(k));
    if (user) await audit(user.id, 'TRAFFIC_ENVIRONMENT_VERIFIED', 'traffic_environment', null, { environment, inSync, outdated: outdated.length });
    return { environment, verified: true, kvmEntries: live.length, inSync, outdated, notDeployed, shouldBeRemoved, unknownInKvm };
  },

  /**
   * Key rotation / revocation / app deletion changes the client IDs: redeploy the consumer's set so C.<client_id>
   * follows the keys (F4.5 step 7). Only for apps with limits, only to the credential's non-production environment.
   */
  async onCredentialChange(c: { app_name: string; source: string; environment: string }, user: AuthUser) {
    try {
      const has = await queryOne(`SELECT 1 FROM traffic_consumer_limits WHERE app_name=$1 AND approved_snapshot IS NOT NULL`, [c.app_name]);
      if (!has) return null;
      const env = apigeeEnvOf(c, { devEnv: config.apigee.devEnv, sandboxEnv: config.apigee.sandboxEnv });
      if (!config.apigee.nonProdEnvs.includes(env)) return null;
      return await this.create({ selection: { apps: [c.app_name] }, environment: env, comment: 'Automatic: the app credentials changed' }, user);
    } catch (e: any) {
      await notify(user.id, `Traffic limits not redeployed: ${c.app_name}`, `The app's keys changed but the limit set could not be deployed (${e.message}). Ask the API team to deploy consumer-${c.app_name}.`, '/traffic/deployments');
      return null;
    }
  },
};
