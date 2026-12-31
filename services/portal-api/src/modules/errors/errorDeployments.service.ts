/**
 * Error deployments: pick errors by proxy / APIM task / tag / system / keys / text, freeze their APPROVED versions,
 * commit errors/sets/<set>.json to the APIM repo and run the Jenkins job apigee-errors-<set> for the environment.
 *   - non-production environments: the portal runs the pipeline and verifies the KVM afterwards
 *   - production: the portal commits and creates release-prod/apigee-errors-<set>; a person runs it from the default branch
 */
import { query, queryOne } from '../../db/pool';
import { BadRequest, InvalidState, NotFound } from '../../common/errors';
import { config } from '../../config';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { jobName, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { buildWhere, ErrorRow } from './errors.repository';
import { DEFAULT_CODE, deriveSetName, GLOBAL_SYSTEM, kvmObject, searchTerms, Selection, SetEntry, SET_NAME_RE } from './errors.kvm';

export interface DeploymentRow {
  id: string;
  set_name: string;
  selection: Selection;
  environment: string;
  entries: SetEntry[];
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
  requested_by_name?: string;
  created_at: string;
  finished_at: string | null;
}

export const isProd = (env: string) => env === config.apigee.prodConfigFolder;
export const allowedEnvironments = () => [...config.apigee.nonProdEnvs, config.apigee.prodConfigFolder];

/** Resolves a selection to KVM entries (approved versions), removals (deprecated keys) and skipped errors. */
export async function resolveSelection(sel: Selection) {
  const { sql, params } = buildWhere({
    proxies: sel.proxies, tasks: sel.tasks, tags: sel.tags, systems: sel.systems, keys: sel.keys, q: sel.q ? searchTerms(sel.q) : undefined,
  });
  const rows = await query<ErrorRow>(`SELECT e.* FROM error_definitions e ${sql} ORDER BY e.error_key`, params);

  if (sel.includeDefaults !== false && rows.length) {
    const have = new Set(rows.map((r) => r.error_key));
    const defaults = [...new Set([...rows.map((r) => `${r.system_code}.${DEFAULT_CODE}`), `${GLOBAL_SYSTEM}.${DEFAULT_CODE}`])].filter((k) => !have.has(k));
    if (defaults.length) rows.push(...(await query<ErrorRow>(`SELECT e.* FROM error_definitions e WHERE e.error_key = ANY($1::text[])`, [defaults])));
  }

  const entries: (SetEntry & { pendingChange: boolean; status: string; httpStatus: number; isDefault: boolean })[] = [];
  const removals: string[] = [];
  const skipped: { key: string; status: string; reason: string }[] = [];
  for (const r of rows) {
    if (r.status === 'DEPRECATED') removals.push(r.error_key);
    else if (r.approved_snapshot)
      entries.push({
        key: r.error_key,
        version: r.approved_snapshot.version,
        value: kvmObject(r.approved_snapshot),
        pendingChange: r.approved_version !== r.version,
        status: r.status,
        httpStatus: r.approved_snapshot.http_status,
        isDefault: r.error_code === DEFAULT_CODE,
      });
    else skipped.push({ key: r.error_key, status: r.status, reason: 'never approved' });
  }
  entries.sort((a, b) => a.key.localeCompare(b.key));
  removals.sort();
  return { setName: deriveSetName(sel), entries, removals, skipped };
}

const SELECT = `SELECT d.*, u.name AS requested_by_name FROM error_deployments d LEFT JOIN users u ON u.id = d.requested_by`;

export const errorDeploymentsService = {
  environments: () => ({ nonProduction: config.apigee.nonProdEnvs, production: config.apigee.prodConfigFolder, kvm: config.apigee.errorKvm }),

  async preview(sel: Selection) {
    const r = await resolveSelection(sel);
    return { ...r, jobs: { portal: jobName('errors', r.setName), production: releaseJobName('errors', r.setName, 'prod'), anyBranch: releaseJobName('errors', r.setName, 'branch') } };
  },

  async create(input: { selection: Selection; environment: string; setName?: string; comment?: string }, user: AuthUser) {
    if (!allowedEnvironments().includes(input.environment))
      throw BadRequest(`Unknown environment "${input.environment}". Allowed: ${allowedEnvironments().join(', ')}`);
    const r = await resolveSelection(input.selection);
    if (!r.entries.length && !r.removals.length) throw BadRequest('Nothing to deploy: the selection contains no approved or deprecated errors');
    const setName = input.setName ?? r.setName;
    if (!SET_NAME_RE.test(setName)) throw BadRequest('Invalid set name');
    const running = await queryOne(`SELECT id FROM error_deployments WHERE set_name=$1 AND environment=$2 AND status IN ('PENDING','RUNNING')`, [setName, input.environment]);
    if (running) throw InvalidState(`A deployment of ${setName} to ${input.environment} is already running`);
    const entries = r.entries.map(({ key, version, value }) => ({ key, version, value }));
    const d = await queryOne<DeploymentRow>(
      `INSERT INTO error_deployments(set_name, selection, environment, entries, removals, comment, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [setName, input.selection, input.environment, JSON.stringify(entries), r.removals, input.comment ?? null, user.id],
    );
    const runId = await createRun('ERROR_DEPLOYMENT', d!.id, { setName, environment: input.environment });
    startRun(runId);
    await audit(user.id, 'ERROR_DEPLOYMENT_REQUESTED', 'error_deployment', d!.id, { setName, environment: input.environment, entries: entries.length, removals: r.removals.length });
    return this.get(d!.id);
  },

  list: (f: { environment?: string; status?: string; setName?: string }) =>
    query<DeploymentRow>(
      `${SELECT} WHERE ($1::text IS NULL OR d.environment=$1) AND ($2::text IS NULL OR d.status=$2) AND ($3::text IS NULL OR d.set_name ILIKE '%' || $3 || '%')
       ORDER BY d.created_at DESC LIMIT 200`,
      [f.environment ?? null, f.status ?? null, f.setName ?? null],
    ).then((rows) => rows.map(({ entries, ...rest }) => ({ ...rest, entryCount: entries.length, removalCount: rest.removals.length }))),

  async get(id: string) {
    const d = await queryOne<DeploymentRow>(`${SELECT} WHERE d.id=$1`, [id]);
    if (!d) throw NotFound('Error deployment');
    return { ...d, run: await latestRunFor(id) };
  },

  async retry(id: string, user: AuthUser) {
    const d = await queryOne<DeploymentRow>('SELECT * FROM error_deployments WHERE id=$1', [id]);
    if (!d) throw NotFound('Error deployment');
    if (d.status !== 'FAILED') throw InvalidState('Only failed deployments can be retried');
    const run = await latestRunFor(id);
    if (!run) throw InvalidState('No pipeline run to retry');
    await query(`UPDATE error_deployments SET status='RUNNING', error=NULL WHERE id=$1`, [id]);
    startRun(run.id);
    await audit(user.id, 'ERROR_DEPLOYMENT_RETRIED', 'error_deployment', id);
    return this.get(id);
  },

  /**
   * Reads the environment KVM from Apigee and records which catalogue version is live per error.
   * Used after every non-prod run and on demand (e.g. after a manual production run).
   */
  async verifyEnvironment(environment: string, deploymentId?: string, user?: AuthUser) {
    if (!allowedEnvironments().includes(environment)) throw BadRequest(`Unknown environment "${environment}"`);
    const apigeeEnv = isProd(environment) ? config.apigee.prodEnv : environment;
    if (!apigeeEnv) return { environment, verified: false, reason: 'APIGEE_PROD_ENV is not set in the portal yet – production cannot be verified from here' };
    if (isProd(environment) && config.apigee.prodOrg && config.apigee.prodOrg !== config.apigee.org)
      return { environment, verified: false, reason: `Production is in a separate Apigee org (${config.apigee.prodOrg}) – verify there` };
    const live = await apigeeClient.listKvmEntries(apigeeEnv, config.apigee.errorKvm);
    if (live === null) return { environment, verified: false, reason: 'Apigee is in mock mode – live state cannot be read' };
    const liveVersion = new Map<string, number | null>();
    for (const e of live) {
      try {
        liveVersion.set(e.name, Number(JSON.parse(e.value).version ?? 0));
      } catch {
        liveVersion.set(e.name, null);
      }
    }
    const errors = await query<{ id: string; error_key: string; approved_version: number | null; status: string }>(
      'SELECT id, error_key, approved_version, status FROM error_definitions',
    );
    let inSync = 0;
    const outdated: { key: string; live: number | null; approved: number | null }[] = [];
    const missing: string[] = [];
    for (const e of errors) {
      const v = liveVersion.get(e.error_key);
      if (v === undefined) {
        await query('DELETE FROM error_environment_state WHERE error_id=$1 AND environment=$2', [e.id, environment]);
        if (e.approved_version && e.status !== 'DEPRECATED') missing.push(e.error_key);
        continue;
      }
      await query(
        `INSERT INTO error_environment_state(error_id, environment, version, deployment_id, verified_at) VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (error_id, environment) DO UPDATE SET version=EXCLUDED.version, deployment_id=COALESCE(EXCLUDED.deployment_id, error_environment_state.deployment_id), verified_at=now()`,
        [e.id, environment, v, deploymentId ?? null],
      );
      if (v === e.approved_version) inSync++;
      else outdated.push({ key: e.error_key, live: v, approved: e.approved_version });
    }
    const known = new Set(errors.map((e) => e.error_key));
    const unknownInKvm = [...liveVersion.keys()].filter((k) => !known.has(k));
    if (user) await audit(user.id, 'ERROR_ENVIRONMENT_VERIFIED', 'error_environment', null, { environment, inSync, outdated: outdated.length });
    return { environment, verified: true, kvmEntries: live.length, inSync, outdated, notDeployed: missing, unknownInKvm };
  },
};
