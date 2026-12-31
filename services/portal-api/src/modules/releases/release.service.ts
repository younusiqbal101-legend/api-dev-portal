/**
 * F8 CI/CD & Release Management in the portal:
 *   - release policy (ARCHITECT; Security owns the security gate): promotion path, approvals / change ticket / test evidence
 *     per target environment, quality-gate settings published to the APIM repo as ci/quality-gates.json
 *   - release record: one release per bundle (content hash); where each revision is deployed, by which pipeline, with which
 *     gate result – read from the release record line every pipeline writes into its build description, and from Apigee
 *   - promotion requests: the same revision to the next environment of the path (build once, deploy many) after the
 *     approvals; production through the release-prod job from the default branch, then checked against the tested bundle
 *   - rollback: an earlier revision back in one action (production: the manual release-prod/apigee-rollback-platform job)
 *   - DORA metrics per environment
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
import { BuildInfo, jenkinsClient } from '../../integrations/jenkins/jenkins.client';
import { configService } from '../config/config.service';
import { configCheck, configEnvironments, EnvironmentRef, findEnvironment } from '../config/config.standard';
import { testingService } from '../testing/testing.service';
import {
  APPROVER_ROLES, changedFields, doraMetrics, EVIDENCE_ROLES, GATES_FILE, isSensitive, nextInPath, normalizePolicy, policyProblems, POLICY_BRANCH, portalEnvOf,
  previousInPath, proxyBundleHash, proxyJobs, qualityGates, REL_POLICY_OWNERS, REL_REQUESTERS, REL_SECURITY_OWNERS, ReleasePolicy, ReleaseRecord, requiredApprovals,
  ROLLBACK_PROD_JOB, sourceOf, StageName,
} from './release.standard';
import type { DecisionInput, EvidenceInput, PolicyInput, PromotionInput, RollbackInput } from './release.schema';

const errText = (e: any) => (e?.response?.status ? `HTTP ${e.response.status}${e.response.status === 403 ? ' (no permission)' : ''}` : e?.message ?? String(e));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = ['PENDING_APPROVAL', 'RUNNING', 'AWAITING_MANUAL'];

function env(name: string): EnvironmentRef {
  const e = findEnvironment(name);
  if (!e) throw BadRequest(`Unknown environment "${name}". Allowed: ${configEnvironments().map((x) => x.name).join(', ')}`);
  return e;
}
async function stageMap(): Promise<(e: string) => StageName> {
  const m = new Map<string, StageName>();
  for (const e of configEnvironments()) m.set(e.name, (await configService.getSettings(e.name)).stage);
  return (e) => m.get(e) ?? 'other';
}

// ---------------------------------------------------------------- API context
export interface ApiInfo {
  proxy: string;
  title: string | null;
  designId: string | null;
  devRequestId: string | null;
  specVersion: string | null;
  consumerType: string | null;
  classification: string | null;
  productOwnerId: string | null;
  developerId: string | null;
  sensitive: boolean;
}
async function apiInfo(proxy: string): Promise<ApiInfo> {
  const r = await queryOne<any>(
    `SELECT r.id AS dev_request_id, r.design_id, r.assignee_id, d.title, d.version, d.consumer_type, d.data_classification, d.product_owner_id
     FROM dev_requests r JOIN api_designs d ON d.id = r.design_id
     WHERE r.config->>'proxyName' = $1 ORDER BY r.updated_at DESC LIMIT 1`,
    [proxy],
  );
  return {
    proxy,
    title: r?.title ?? null,
    designId: r?.design_id ?? null,
    devRequestId: r?.dev_request_id ?? null,
    specVersion: r?.version ?? null,
    consumerType: r?.consumer_type ?? null,
    classification: r?.data_classification ?? null,
    productOwnerId: r?.product_owner_id ?? null,
    developerId: r?.assignee_id ?? null,
    sensitive: isSensitive(r?.consumer_type, r?.data_classification),
  };
}

// ---------------------------------------------------------------- rows
export interface ReleaseRequestRow {
  id: string;
  type: 'PROMOTION' | 'ROLLBACK';
  proxy_name: string;
  kind: string;
  release_id: string | null;
  source_env: string | null;
  target_env: string;
  revision: string | null;
  from_revision: string | null;
  status: string;
  change_ticket: string | null;
  notes: string | null;
  evidence: { label: string; url: string; addedBy: string; addedAt: string }[];
  required_approvals: Role[];
  policy_version: number | null;
  sensitive: boolean;
  checks: any;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  manual_params: Record<string, string> | null;
  readback: any;
  error: string | null;
  requested_by: string | null;
  created_at: string;
  approved_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  requested_by_name?: string;
  bundle_hash?: string | null;
}
const REQUEST_SELECT = `SELECT q.*, u.name AS requested_by_name, rl.bundle_hash FROM release_requests q
  LEFT JOIN users u ON u.id = q.requested_by LEFT JOIN releases rl ON rl.id = q.release_id`;

export interface DeploymentInput {
  proxy: string;
  kind?: 'proxy' | 'sharedflow';
  environment: string;
  revision: string;
  source: 'PROVISIONING' | 'PIPELINE' | 'PROMOTION' | 'ROLLBACK' | 'OUTSIDE_PIPELINE';
  action?: string | null;
  recordKey: string;
  buildUrl?: string | null;
  gates?: string | null;
  bundleHash?: string | null;
  commit?: string | null;
  gateReport?: any;
  requestId?: string | null;
  userId?: string | null;
  deployedAt?: Date | null;
}

/** Releases are per bundle; a revision maps to a release within one Apigee org. */
async function releaseOfRevision(proxy: string, e: EnvironmentRef, revision: string): Promise<string | null> {
  const sameOrg = configEnvironments().filter((x) => x.org === e.org).map((x) => x.name);
  const r = await queryOne<{ release_id: string }>(
    `SELECT release_id FROM release_deployments WHERE proxy_name=$1 AND revision=$2 AND environment = ANY($3) AND release_id IS NOT NULL ORDER BY deployed_at LIMIT 1`,
    [proxy, revision, sameOrg],
  );
  return r?.release_id ?? null;
}

/** Newest deployment of (proxy, environment) is LIVE; older LIVE ones are REPLACED, or ROLLED_BACK when a rollback replaced them. */
async function recompute(proxy: string, environment: string) {
  const rows = await query<{ id: string; action: string | null; status: string; deployed_at: string }>(
    `SELECT id, action, status, deployed_at FROM release_deployments WHERE proxy_name=$1 AND environment=$2 ORDER BY deployed_at DESC, id`,
    [proxy, environment],
  );
  for (const [i, r] of rows.entries()) {
    if (i === 0) {
      if (r.status !== 'LIVE') await query(`UPDATE release_deployments SET status='LIVE', replaced_at=NULL WHERE id=$1`, [r.id]);
      continue;
    }
    if (r.status !== 'LIVE') continue;
    const next = rows[i - 1];
    await query(`UPDATE release_deployments SET status=$2, replaced_at=$3 WHERE id=$1`, [r.id, next.action === 'rollback' ? 'ROLLED_BACK' : 'REPLACED', next.deployed_at]);
  }
}

const gateSummary = (report: any) =>
  report && Array.isArray(report.gates)
    ? { result: report.result, gates: report.gates.map((g: any) => ({ name: String(g.name), status: String(g.status), detail: String(g.detail ?? '').slice(0, 300) })), settings: report.settings ?? null }
    : null;

// ---------------------------------------------------------------- service
export const releaseService = {
  // ---------------------------------------------------------------- policy
  async getPolicy() {
    const row = await queryOne<any>(`SELECT p.*, u.name AS updated_by_name FROM release_policy p LEFT JOIN users u ON u.id = p.updated_by WHERE p.id=1`);
    const policy = normalizePolicy(row?.policy, await stageMap());
    return {
      policy,
      version: row?.version ?? 0,
      saved: !!row,
      updatedBy: row?.updated_by_name ?? null,
      updatedAt: row?.updated_at ?? null,
      published: row?.published_version ? { version: row.published_version, prUrl: row.published_pr_url, at: row.published_at, current: row.published_version === row.version } : null,
      environments: configEnvironments().map((e) => ({ name: e.name, production: e.production, apigeeEnv: e.apigeeEnv })),
      approverRoles: APPROVER_ROLES,
    };
  },

  async updatePolicy(input: PolicyInput, user: AuthUser) {
    const current = await this.getPolicy();
    if (current.version !== input.version) throw Conflict(`The release policy was changed by someone else (version ${current.version}). Reload and try again.`);
    const next = normalizePolicy(input.policy as ReleasePolicy, await stageMap());
    const problems = policyProblems(next);
    if (problems.length) throw BadRequest(problems.join('; '), problems);
    const changed = changedFields(current.policy, next);
    if (!changed.security && !changed.other) throw BadRequest('Nothing to change');
    if (changed.other && !hasRole(user, ...REL_POLICY_OWNERS)) throw Forbidden('Only an architect changes the promotion path, approvals and gates');
    if (changed.security && !hasRole(user, ...REL_POLICY_OWNERS, ...REL_SECURITY_OWNERS)) throw Forbidden('Only Security or an architect changes the security gate');
    // Security defines the security gates: an architect may make them stricter, only Security relaxes them
    if (changed.securityWeakened && !hasRole(user, ...REL_SECURITY_OWNERS))
      throw Forbidden('Only Security relaxes the secret scan, the security gate or the Security approval for sensitive APIs');
    await query(
      `INSERT INTO release_policy(id, policy, version, updated_by, updated_at) VALUES (1,$1,1,$2,now())
       ON CONFLICT (id) DO UPDATE SET policy=EXCLUDED.policy, version=release_policy.version+1, updated_by=EXCLUDED.updated_by, updated_at=now()`,
      [next, user.id],
    );
    await audit(user.id, 'RELEASE_POLICY_UPDATED', 'release_policy', '1', { before: current.policy, after: next });
    return this.getPolicy();
  },

  /** Commits ci/quality-gates.json (the gate settings of the policy) to the APIM repo with a pull request. */
  async publishGates(user: AuthUser) {
    if (!hasRole(user, ...REL_POLICY_OWNERS, ...REL_SECURITY_OWNERS)) throw Forbidden('Only an architect or Security publishes the gate settings');
    const p = await this.getPolicy();
    const content = `${JSON.stringify({ ...p.policy.gates, schema: 'apim-quality-gates v1' }, null, 2)}\n`;
    const commit = await githubClient.commitFiles(POLICY_BRANCH, [{ path: GATES_FILE, content }], `chore(release-policy): quality gate settings (policy v${p.version})`);
    const prUrl = await githubClient.ensurePullRequest(
      POLICY_BRANCH,
      'Release policy (F8): quality gate settings',
      `Quality gate settings from the API Developer Portal release policy (version ${p.version}).\n\n` +
        `* unit tests: **${p.policy.gates.unitTests}**\n* secret scan: **${p.policy.gates.secretScan}**\n* Spectral: **${p.policy.gates.spectral}**\n* security (F2): **${p.policy.gates.securityBaseline}**\n* API tests (F9): **${p.policy.gates.apiTests}**\n* breaking changes (F10): **${p.policy.gates.breakingChanges}**\n* service callout logging (F5): **${p.policy.gates.calloutLogging}**\n` +
        `* apigeelint excluded rules: ${p.policy.gates.apigeelintExcluded || 'none'}\n\nEvery pipeline reads \`${GATES_FILE}\` from the branch it builds; merge into the base and the default branch.`,
    );
    await query(`UPDATE release_policy SET published_version=version, published_pr_url=$1, published_at=now() WHERE id=1`, [prUrl]);
    await audit(user.id, 'RELEASE_GATES_PUBLISHED', 'release_policy', '1', { version: p.version, commit: commit.commitSha, prUrl });
    return { prUrl, commitSha: commit.commitSha, version: p.version };
  },

  // ---------------------------------------------------------------- release record
  async recordDeployment(d: DeploymentInput) {
    const e = findEnvironment(d.environment);
    if (!e) throw new Error(`Unknown environment ${d.environment}`);
    const info = await apiInfo(d.proxy);
    let releaseId: string | null = null;
    if (d.bundleHash) {
      const r = await queryOne<{ id: string }>(
        `INSERT INTO releases(proxy_name, kind, bundle_hash, design_id, dev_request_id, spec_version, git_commit, gates)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (proxy_name, bundle_hash) DO UPDATE SET git_commit=COALESCE(releases.git_commit, EXCLUDED.git_commit),
           gates=COALESCE(releases.gates, EXCLUDED.gates), design_id=COALESCE(releases.design_id, EXCLUDED.design_id),
           dev_request_id=COALESCE(releases.dev_request_id, EXCLUDED.dev_request_id), spec_version=COALESCE(releases.spec_version, EXCLUDED.spec_version)
         RETURNING id`,
        [d.proxy, d.kind ?? 'proxy', d.bundleHash, info.designId, info.devRequestId, info.specVersion, d.commit ?? null, gateSummary(d.gateReport) ?? (d.gates ? { result: d.gates.toUpperCase() } : null)],
      );
      releaseId = r!.id;
    } else releaseId = await releaseOfRevision(d.proxy, e, d.revision);

    const inserted = await queryOne<{ id: string }>(
      `INSERT INTO release_deployments(release_id, proxy_name, environment, revision, source, action, build_url, gates, request_id, record_key, deployed_by, deployed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12, now()))
       ON CONFLICT (record_key) DO NOTHING RETURNING id`,
      [releaseId, d.proxy, d.environment, d.revision, d.source, d.action ?? null, d.buildUrl ?? null, d.gates ?? null, d.requestId ?? null, d.recordKey, d.userId ?? null, d.deployedAt ?? null],
    );
    if (!inserted) return { recorded: false, releaseId };
    await recompute(d.proxy, d.environment);
    // keep the catalogue's environment list in step (same proxy, base path and product)
    await query(
      `INSERT INTO api_deployments(design_id, dev_request_id, proxy_name, base_path, environment, revision, product_name, git_commit)
       SELECT design_id, dev_request_id, proxy_name, base_path, $2, $3, product_name, $4 FROM api_deployments WHERE proxy_name=$1 ORDER BY deployed_at DESC LIMIT 1
       ON CONFLICT (proxy_name, environment) DO UPDATE SET revision=EXCLUDED.revision, git_commit=COALESCE(EXCLUDED.git_commit, api_deployments.git_commit), deployed_at=now()`,
      [d.proxy, d.environment, d.revision, d.commit ?? null],
    );
    return { recorded: true, releaseId, id: inserted.id };
  },

  /** Record of the dev deployment made by a development request (provisioning). */
  async recordProvisioning(p: { proxy: string; environment: string; revision: string; build: { job: string; number: number; url: string; description?: string | null }; commit: string | null; generatedHash: string | null; userId: string | null }) {
    const rec = qualityGates().parseRecord(p.build.description);
    const report = rec ? await jenkinsClient.buildArtifactJson(p.build.job, p.build.number, 'gates-report.json').catch(() => null) : null;
    return this.recordDeployment({
      proxy: p.proxy,
      environment: p.environment,
      revision: rec?.rev ?? p.revision,
      source: 'PROVISIONING',
      action: 'deploy',
      recordKey: p.build.url,
      buildUrl: p.build.url,
      gates: rec?.gates ?? null,
      bundleHash: rec?.bundle ?? p.generatedHash,
      commit: rec?.commit ?? p.commit,
      gateReport: report,
      userId: p.userId,
    });
  },

  /**
   * Reads what happened: the release record lines of the proxy's pipelines (Jenkins build descriptions) and, for the
   * environments the portal can read, what is live in Apigee. A live revision no pipeline deployed is recorded as
   * OUTSIDE_PIPELINE (console deployment).
   */
  async syncProxy(proxy: string) {
    const notes: string[] = [];
    let records = 0;
    for (const job of proxyJobs(proxy)) {
      let builds: BuildInfo[] = [];
      try {
        builds = await jenkinsClient.recentBuilds(job, 30);
      } catch (e) {
        notes.push(`${job}: ${errText(e)}`);
        continue;
      }
      for (const b of [...builds].reverse()) {
        const rec = qualityGates().parseRecord(b.description);
        if (!rec || b.building || rec.artifact !== proxy || (rec.kind && rec.kind !== 'proxy')) continue;
        const envName = portalEnvOf(rec, job);
        if (!envName) continue;
        const r = await this.recordDeployment({
          proxy, environment: envName, revision: rec.rev, source: sourceOf(rec.action), action: rec.action ?? 'deploy', recordKey: b.url, buildUrl: b.url,
          gates: rec.gates ?? null, bundleHash: rec.bundle ?? null, commit: rec.commit ?? null, deployedAt: b.timestamp ? new Date(b.timestamp) : null,
        });
        if (r.recorded) records++;
      }
    }
    let outside = 0;
    for (const e of configEnvironments()) {
      if (!e.readable || !e.apigeeEnv || isMock('apigee')) continue;
      let live: string[] | null;
      try {
        live = await apigeeClient.deployedRevisions('proxy', proxy, e.apigeeEnv);
      } catch (err) {
        notes.push(`${e.name}: ${errText(err)}`);
        continue;
      }
      for (const rev of live ?? []) {
        const current = await queryOne<{ id: string; revision: string }>(`SELECT id, revision FROM release_deployments WHERE proxy_name=$1 AND environment=$2 AND status='LIVE'`, [proxy, e.name]);
        if (current?.revision === rev) continue;
        const r = await this.recordDeployment({ proxy, environment: e.name, revision: rev, source: 'OUTSIDE_PIPELINE', action: 'deploy', recordKey: `observed:${e.name}:${rev}:${current?.id ?? 'none'}` });
        if (r.recorded) {
          outside++;
          await notifyRole('OPS', `Deployed outside the pipelines: ${proxy}`, `Revision ${rev} is live in ${e.name}, but no pipeline deployed it. Releases → ${proxy}.`, `/releases/apis/${proxy}`);
        }
      }
    }
    return { proxy, records, outside, notes };
  },

  async scheduledSync() {
    const proxies = await query<{ proxy_name: string }>('SELECT DISTINCT proxy_name FROM api_deployments ORDER BY proxy_name');
    for (const p of proxies) await this.syncProxy(p.proxy_name).catch((e) => logger.warn({ proxy: p.proxy_name, err: errText(e) }, 'release sync failed'));
  },

  // ---------------------------------------------------------------- views
  async overview(days = 30) {
    const { policy } = await this.getPolicy();
    const proxies = await query<{ proxy_name: string }>(
      `SELECT proxy_name FROM (SELECT proxy_name FROM api_deployments UNION SELECT proxy_name FROM release_deployments) x GROUP BY proxy_name ORDER BY proxy_name`,
    );
    const live = await query<any>(
      `SELECT d.proxy_name, d.environment, d.revision, d.source, d.deployed_at, r.bundle_hash, r.spec_version
       FROM release_deployments d LEFT JOIN releases r ON r.id = d.release_id WHERE d.status='LIVE'`,
    );
    const legacy = await query<any>(`SELECT proxy_name, environment, revision, deployed_at FROM api_deployments`);
    const open = await query<{ proxy_name: string; n: number }>(`SELECT proxy_name, count(*)::int AS n FROM release_requests WHERE status = ANY($1) GROUP BY proxy_name`, [OPEN]);
    const apis = proxies.map(({ proxy_name: proxy }) => ({
      proxy,
      openRequests: open.find((o) => o.proxy_name === proxy)?.n ?? 0,
      environments: Object.fromEntries(
        policy.path.map((envName) => {
          const l = live.find((x) => x.proxy_name === proxy && x.environment === envName);
          const g = legacy.find((x) => x.proxy_name === proxy && x.environment === envName);
          return [
            envName,
            l
              ? { revision: l.revision, release: l.bundle_hash ? l.bundle_hash.slice(7, 19) : null, specVersion: l.spec_version, source: l.source, deployedAt: l.deployed_at }
              : g
                ? { revision: g.revision, release: null, specVersion: null, source: 'NOT_RECORDED', deployedAt: g.deployed_at }
                : null,
          ];
        }),
      ),
    }));
    const target = policy.path[policy.path.length - 1];
    return { path: policy.path, apis, dora: await this.dora(target, days), doraEnvironment: target };
  },

  async apiReleases(proxy: string) {
    const info = await apiInfo(proxy);
    const known = await queryOne(`SELECT 1 FROM api_deployments WHERE proxy_name=$1 UNION SELECT 1 FROM release_deployments WHERE proxy_name=$1 LIMIT 1`, [proxy]);
    if (!known && !info.devRequestId) throw NotFound(`API ${proxy}`);
    const { policy, version } = await this.getPolicy();
    const deployments = await query<any>(
      `SELECT d.*, r.bundle_hash, r.spec_version, r.git_commit, u.name AS deployed_by_name FROM release_deployments d
       LEFT JOIN releases r ON r.id = d.release_id LEFT JOIN users u ON u.id = d.deployed_by
       WHERE d.proxy_name=$1 ORDER BY d.deployed_at DESC LIMIT 200`,
      [proxy],
    );
    const releases = await query<any>(`SELECT * FROM releases WHERE proxy_name=$1 ORDER BY created_at DESC LIMIT 50`, [proxy]);
    const requests = await query<ReleaseRequestRow>(`${REQUEST_SELECT} WHERE q.proxy_name=$1 ORDER BY q.created_at DESC LIMIT 30`, [proxy]);
    const orgRevisions = await apigeeClient.listRevisions('proxy', proxy).catch(() => null);
    const environments = await Promise.all(
      configEnvironments().map(async (e) => {
        const rows = deployments.filter((d) => d.environment === e.name);
        const current = rows.find((d) => d.status === 'LIVE') ?? null;
        let apigee: { revisions: string[] | null; error: string | null } = { revisions: null, error: null };
        if (e.readable && e.apigeeEnv && !isMock('apigee'))
          apigee = await apigeeClient.deployedRevisions('proxy', proxy, e.apigeeEnv).then((r) => ({ revisions: r, error: null }), (err) => ({ revisions: null, error: errText(err) }));
        const earlier = [...new Set(rows.filter((d) => d.revision !== current?.revision).map((d) => d.revision as string))];
        const candidates = e.production || !orgRevisions ? earlier : [...new Set([...earlier, ...orgRevisions.filter((r) => r !== current?.revision).reverse()])];
        return {
          name: e.name,
          production: e.production,
          readable: e.readable,
          inPath: policy.path.includes(e.name),
          previous: previousInPath(policy, e.name),
          next: nextInPath(policy, e.name),
          rule: policy.stages[e.name] ?? null,
          requiredApprovals: requiredApprovals(policy.stages[e.name], info.sensitive),
          current,
          liveInApigee: apigee.revisions,
          liveError: apigee.error,
          inStep: apigee.revisions === null || !current ? null : apigee.revisions.includes(current.revision),
          rollbackCandidates: candidates.slice(0, 15),
        };
      }),
    );
    return { api: info, policyVersion: version, path: policy.path, environments, deployments, releases, requests };
  },

  // ---------------------------------------------------------------- requests
  async listRequests(f: { status?: string; proxy?: string; awaiting?: boolean }, user: AuthUser) {
    const rows = await query<ReleaseRequestRow>(
      `${REQUEST_SELECT} WHERE ($1::text IS NULL OR q.status=$1) AND ($2::text IS NULL OR q.proxy_name=$2) ORDER BY q.created_at DESC LIMIT 200`,
      [f.status ?? null, f.proxy ?? null],
    );
    if (!f.awaiting) return rows;
    const out: ReleaseRequestRow[] = [];
    for (const r of rows.filter((x) => x.status === 'PENDING_APPROVAL')) if ((await this.rolesUserCanDecide(r, user)).length) out.push(r);
    return out;
  },

  async getRequest(id: string) {
    if (!UUID_RE.test(id)) throw NotFound('Release request');
    const r = await queryOne<ReleaseRequestRow>(`${REQUEST_SELECT} WHERE q.id=$1`, [id]);
    if (!r) throw NotFound('Release request');
    const approvals = await query(`SELECT a.*, u.name AS user_name FROM release_approvals a JOIN users u ON u.id = a.user_id WHERE a.request_id=$1 ORDER BY a.created_at`, [id]);
    const release = r.release_id ? await queryOne(`SELECT * FROM releases WHERE id=$1`, [r.release_id]) : null;
    return { ...r, approvals, release, run: await latestRunFor(id) };
  },

  /** Roles the user may still decide for a pending request (never the requester; PRODUCT_OWNER = the API's named product owner). */
  async rolesUserCanDecide(r: ReleaseRequestRow, user: AuthUser): Promise<Role[]> {
    if (r.status !== 'PENDING_APPROVAL' || r.requested_by === user.id) return [];
    const decided = new Set((await query<{ role: Role }>(`SELECT role FROM release_approvals WHERE request_id=$1`, [r.id])).map((a) => a.role));
    const info = await apiInfo(r.proxy_name);
    return r.required_approvals.filter((role) => {
      if (decided.has(role) || !hasRole(user, role)) return false;
      if (role === 'PRODUCT_OWNER' && info.productOwnerId && info.productOwnerId !== user.id && !user.roles.includes('ADMIN')) return false;
      return true;
    });
  },

  async createPromotion(input: PromotionInput, user: AuthUser) {
    if (!hasRole(user, ...REL_REQUESTERS)) throw Forbidden('Only developers, OPS or architects request promotions');
    const { policy, version } = await this.getPolicy();
    const target = env(input.targetEnv);
    const source = previousInPath(policy, target.name);
    if (!policy.path.includes(target.name)) throw BadRequest(`${target.name} is not in the promotion path (${policy.path.join(' → ')})`);
    if (!source) throw BadRequest(`${target.name} is the first environment of the path: it is deployed by the development request`);
    const src = env(source);
    if (!target.production && target.org !== src.org) throw BadRequest(`${source} and ${target.name} are in different Apigee orgs: a revision cannot be promoted across orgs`);
    const info = await apiInfo(input.proxyName);
    if (!info.devRequestId) throw NotFound(`API ${input.proxyName}`);

    const from = await queryOne<{ revision: string; release_id: string | null; bundle_hash: string | null }>(
      `SELECT d.revision, d.release_id, r.bundle_hash FROM release_deployments d LEFT JOIN releases r ON r.id=d.release_id WHERE d.proxy_name=$1 AND d.environment=$2 AND d.status='LIVE'`,
      [input.proxyName, source],
    );
    if (!from) throw BadRequest(`${input.proxyName} has no recorded deployment in ${source}: deploy it there first (or Check what is live)`);
    const already = await queryOne<{ revision: string; release_id: string | null }>(
      `SELECT revision, release_id FROM release_deployments WHERE proxy_name=$1 AND environment=$2 AND status='LIVE'`,
      [input.proxyName, target.name],
    );
    if (already && ((!target.production && already.revision === from.revision) || (from.release_id && already.release_id === from.release_id)))
      throw BadRequest(`This release is already live in ${target.name}`);

    const rule = policy.stages[target.name];
    if (rule?.changeTicket && !input.changeTicket) throw BadRequest(`A change ticket is required for ${target.name}`);
    const required = requiredApprovals(rule, info.sensitive);
    const checks = await this.promotionChecks(input.proxyName, target, from.bundle_hash, policy);
    if (checks.configuration.complete === false)
      throw BadRequest(`The configuration of ${target.name} is incomplete: ${checks.configuration.problems.join(', ')}. Fill it first (Configuration → API configuration).`);
    // F9: the API tests of the revision in the source environment (a failed run blocks when the gate is "block")
    const tests = await testingService.promotionCheck(input.proxyName, source, from.revision, policy.gates.apiTests, !!rule?.tests);
    if (tests.blocking) throw BadRequest(tests.message!);
    const allChecks = { ...checks, tests: { required: tests.required, setting: tests.setting, result: tests.result, runId: tests.runId, ranAt: tests.ranAt, buildUrl: tests.buildUrl } };

    const evidence = input.evidence.map((x) => ({ ...x, addedBy: user.name, addedAt: new Date().toISOString() }));
    const waits = required.length > 0 || (!!rule?.evidence && evidence.length === 0);
    let r: ReleaseRequestRow | null;
    try {
      r = await queryOne<ReleaseRequestRow>(
        `INSERT INTO release_requests(type, proxy_name, release_id, source_env, target_env, revision, from_revision, status, change_ticket, notes, evidence,
           required_approvals, policy_version, sensitive, checks, requested_by)
         VALUES ('PROMOTION',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [
          input.proxyName, from.release_id, source, target.name, target.production ? null : from.revision, already?.revision ?? null,
          waits ? 'PENDING_APPROVAL' : 'RUNNING', input.changeTicket ?? null, input.notes ?? null, JSON.stringify(evidence), JSON.stringify(required), version, info.sensitive,
          allChecks, user.id,
        ],
      );
    } catch (e: any) {
      if (e?.code === '23505') throw InvalidState(`A release request for ${input.proxyName} in ${target.name} is already open`);
      throw e;
    }
    await audit(user.id, 'RELEASE_PROMOTION_REQUESTED', 'release_request', r!.id, { proxy: input.proxyName, from: source, to: target.name, revision: from.revision, required });
    if (waits) await this.notifyApprovers(r!, info);
    else await this.start(r!.id);
    return this.getRequest(r!.id);
  },

  /** Configuration completeness of the target (F7) and, for production, whether the default branch holds the tested bundle. */
  async promotionChecks(proxy: string, target: EnvironmentRef, testedHash: string | null, policy: ReleasePolicy) {
    const configuration: { complete: boolean | null; problems: string[]; note?: string } = { complete: null, problems: [] };
    try {
      const c = await configService.apiConfig(proxy);
      const e = c.environments.find((x) => x.name === target.name);
      if (e?.checked) {
        const problems = e.items.filter((i) => configCheck().isProblem(i.status)).map((i) => `${i.kind} ${i.name} (${i.status})`);
        configuration.complete = problems.length === 0;
        configuration.problems = problems;
      } else configuration.note = 'not checked (repository not readable)';
    } catch (e) {
      configuration.note = `not checked: ${errText(e)}`;
    }
    let defaultBranch: { branch: string; hash: string | null; same: boolean | null; note?: string } | null = null;
    if (target.production && policy.requireSameBundle) {
      try {
        const branch = await githubClient.defaultBranch();
        const files = await githubClient.readFiles(branch, (p) => p.startsWith(`proxies/${proxy}/apiproxy/`));
        const hash = files ? proxyBundleHash(proxy, files) : null;
        defaultBranch = { branch, hash, same: hash && testedHash ? hash === testedHash : null, note: files === null ? 'GitHub is mocked' : hash ? undefined : 'the proxy is not on the default branch yet' };
      } catch (e) {
        defaultBranch = { branch: '?', hash: null, same: null, note: errText(e) };
      }
    }
    return { configuration, defaultBranch, checkedAt: new Date().toISOString() };
  },

  async createRollback(input: RollbackInput, user: AuthUser) {
    if (!hasRole(user, ...REL_REQUESTERS)) throw Forbidden('Only developers, OPS or architects request rollbacks');
    const { policy, version } = await this.getPolicy();
    const e = env(input.environment);
    if (e.production && !input.changeTicket) throw BadRequest('A change or incident ticket is required for a production rollback');
    const info = await apiInfo(input.proxyName);
    const current = await queryOne<{ revision: string }>(`SELECT revision FROM release_deployments WHERE proxy_name=$1 AND environment=$2 AND status='LIVE'`, [input.proxyName, e.name]);
    if (current?.revision === input.revision) throw BadRequest(`Revision ${input.revision} is already live in ${e.name}`);
    if (!e.production && !isMock('apigee')) {
      const revisions = await apigeeClient.listRevisions('proxy', input.proxyName);
      if (revisions && !revisions.includes(input.revision)) throw BadRequest(`Revision ${input.revision} of ${input.proxyName} does not exist (revisions: ${revisions.join(', ') || 'none'})`);
    } else if (e.production) {
      const known = await queryOne(`SELECT 1 FROM release_deployments WHERE proxy_name=$1 AND environment=$2 AND revision=$3`, [input.proxyName, e.name, input.revision]);
      if (!known) throw BadRequest(`Revision ${input.revision} was never recorded in ${e.name}; production rolls back only to a revision it ran before`);
    }
    const required = e.production ? [...new Set(policy.rollbackApprovals)] : [];
    const releaseId = await releaseOfRevision(input.proxyName, e, input.revision);
    let r: ReleaseRequestRow | null;
    try {
      r = await queryOne<ReleaseRequestRow>(
        `INSERT INTO release_requests(type, proxy_name, release_id, target_env, revision, from_revision, status, change_ticket, notes, required_approvals, policy_version, sensitive, requested_by)
         VALUES ('ROLLBACK',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [input.proxyName, releaseId, e.name, input.revision, current?.revision ?? null, required.length ? 'PENDING_APPROVAL' : 'RUNNING', input.changeTicket ?? null, input.notes ?? null,
          JSON.stringify(required), version, info.sensitive, user.id],
      );
    } catch (err: any) {
      if (err?.code === '23505') throw InvalidState(`A release request for ${input.proxyName} in ${e.name} is already open`);
      throw err;
    }
    await audit(user.id, 'RELEASE_ROLLBACK_REQUESTED', 'release_request', r!.id, { proxy: input.proxyName, environment: e.name, from: current?.revision ?? null, to: input.revision });
    await notifyRole('OPS', `Rollback requested: ${input.proxyName} in ${e.name}`, `Revision ${current?.revision ?? '?'} → ${input.revision}. ${input.notes ?? ''}`.trim(), `/releases/requests/${r!.id}`);
    if (required.length) await this.notifyApprovers(r!, info);
    else await this.start(r!.id);
    return this.getRequest(r!.id);
  },

  async notifyApprovers(r: ReleaseRequestRow, info: ApiInfo) {
    const what = r.type === 'PROMOTION' ? `Promotion to ${r.target_env}` : `Rollback in ${r.target_env}`;
    for (const role of r.required_approvals) {
      if (role === 'PRODUCT_OWNER' && info.productOwnerId) await notify(info.productOwnerId, `Approve: ${what} – ${r.proxy_name}`, 'You are the product owner of this API.', `/releases/requests/${r.id}`);
      else await notifyRole(role, `Approve: ${what} – ${r.proxy_name}`, `Needs one ${role} approval.`, `/releases/requests/${r.id}`);
    }
  },

  async decide(id: string, input: DecisionInput, user: AuthUser) {
    const r = await this.getRequest(id);
    if (r.status !== 'PENDING_APPROVAL') throw InvalidState(`The request is ${r.status}`);
    if (r.requested_by === user.id) throw Forbidden('You cannot approve your own request');
    const allowed = await this.rolesUserCanDecide(r, user);
    if (!allowed.length) throw Forbidden(`Needs: ${r.required_approvals.join(', ')} (the API's product owner for PRODUCT_OWNER)`);
    const role = input.role ?? allowed[0];
    if (!allowed.includes(role)) throw Forbidden(`You cannot decide as ${role} on this request`);
    if (input.decision === 'REJECTED' && !input.comment?.trim()) throw BadRequest('Give the reason for the rejection');
    const { policy } = await this.getPolicy();
    if (input.decision === 'APPROVED' && r.type === 'PROMOTION' && policy.stages[r.target_env]?.evidence && !r.evidence.length)
      throw BadRequest(`Test evidence is required for ${r.target_env}: add it to the request first`);
    await query(`INSERT INTO release_approvals(request_id, role, user_id, decision, comment) VALUES ($1,$2,$3,$4,$5)`, [id, role, user.id, input.decision, input.comment ?? null]);
    await audit(user.id, input.decision === 'APPROVED' ? 'RELEASE_REQUEST_APPROVED' : 'RELEASE_REQUEST_REJECTED', 'release_request', id, { role, comment: input.comment ?? null });
    if (input.decision === 'REJECTED') {
      await query(`UPDATE release_requests SET status='REJECTED', finished_at=now() WHERE id=$1`, [id]);
      if (r.requested_by) await notify(r.requested_by, `Rejected: ${r.type === 'PROMOTION' ? 'promotion to' : 'rollback in'} ${r.target_env} – ${r.proxy_name}`, input.comment ?? '', `/releases/requests/${id}`);
      return this.getRequest(id);
    }
    const decided = new Set((await query<{ role: Role }>(`SELECT role FROM release_approvals WHERE request_id=$1 AND decision='APPROVED'`, [id])).map((a) => a.role));
    const evidenceMissing = r.type === 'PROMOTION' && !!policy.stages[r.target_env]?.evidence && !r.evidence.length;
    if (r.required_approvals.every((x) => decided.has(x)) && !evidenceMissing) await this.start(id);
    return this.getRequest(id);
  },

  async addEvidence(id: string, input: EvidenceInput, user: AuthUser) {
    const r = await this.getRequest(id);
    if (r.type !== 'PROMOTION') throw BadRequest('Evidence belongs to promotions');
    if (r.status !== 'PENDING_APPROVAL') throw InvalidState(`Evidence can be added while the request waits for approval (now ${r.status})`);
    if (r.requested_by !== user.id && !hasRole(user, ...EVIDENCE_ROLES)) throw Forbidden('Only the requester, developers, reviewers, OPS or architects add evidence');
    const evidence = [...r.evidence, { label: input.label, url: input.url, addedBy: user.name, addedAt: new Date().toISOString() }].slice(-20);
    await query(`UPDATE release_requests SET evidence=$2 WHERE id=$1`, [id, JSON.stringify(evidence)]);
    await audit(user.id, 'RELEASE_EVIDENCE_ADDED', 'release_request', id, input);
    // no approvals needed and evidence was the only thing missing
    if (!r.required_approvals.length) await this.start(id);
    else {
      const approved = new Set((await query<{ role: Role }>(`SELECT role FROM release_approvals WHERE request_id=$1 AND decision='APPROVED'`, [id])).map((a) => a.role));
      if (r.required_approvals.every((x) => approved.has(x))) await this.start(id);
    }
    return this.getRequest(id);
  },

  async cancel(id: string, user: AuthUser) {
    const r = await this.getRequest(id);
    if (!['PENDING_APPROVAL', 'AWAITING_MANUAL'].includes(r.status)) throw InvalidState(`A ${r.status} request cannot be cancelled`);
    if (r.requested_by !== user.id && !hasRole(user, 'OPS', 'ARCHITECT')) throw Forbidden('Only the requester, OPS or an architect cancels a request');
    await query(`UPDATE release_requests SET status='CANCELLED', finished_at=now() WHERE id=$1`, [id]);
    await audit(user.id, 'RELEASE_REQUEST_CANCELLED', 'release_request', id, {});
    return this.getRequest(id);
  },

  async start(id: string) {
    const r = await queryOne<{ id: string }>(
      `UPDATE release_requests SET status='RUNNING', approved_at=COALESCE(approved_at, now()), started_at=now(), error=NULL WHERE id=$1 AND status IN ('PENDING_APPROVAL','RUNNING') RETURNING id`,
      [id],
    );
    if (!r) return;
    const runId = await createRun('RELEASE_REQUEST', id);
    startRun(runId);
  },

  async retry(id: string, user: AuthUser) {
    const r = await this.getRequest(id);
    if (r.status !== 'FAILED') throw InvalidState('Only a failed request can be retried');
    if (r.requested_by !== user.id && !hasRole(user, 'OPS', 'ARCHITECT')) throw Forbidden('Only the requester, OPS or an architect retries a request');
    if (!r.run) throw InvalidState('No run to retry');
    await query(`UPDATE release_requests SET status='RUNNING', error=NULL WHERE id=$1`, [id]);
    await audit(user.id, 'RELEASE_REQUEST_RETRIED', 'release_request', id, {});
    startRun((r.run as any).id);
    return this.getRequest(id);
  },

  /**
   * Production (manual job): finds the release-prod build that ran after the approval, records it and checks that it deployed the
   * bundle that was tested (promotion) or the requested revision (rollback).
   */
  async checkProduction(id: string, user: AuthUser) {
    const r = await this.getRequest(id);
    if (r.status !== 'AWAITING_MANUAL') throw InvalidState(`The request is ${r.status}`);
    if (!r.manual_job) throw InvalidState('No production job recorded on the request');
    const since = new Date(r.approved_at ?? r.created_at).getTime();
    let builds: BuildInfo[] = await jenkinsClient.recentBuilds(r.manual_job, 20);
    if (isMock('jenkins'))
      builds = [{
        number: 1, result: 'SUCCESS', building: false, timestamp: Date.now(), url: `${config.jenkins.url}/job/${r.manual_job.replace('/', '/job/')}/1/`,
        description: qualityGates().formatRecord({
          kind: 'proxy', artifact: r.proxy_name, env: config.apigee.prodEnv || 'prod', rev: r.revision ?? '1', bundle: r.bundle_hash ?? undefined,
          action: r.type === 'ROLLBACK' ? 'rollback' : 'deploy',
        }),
      }];
    const match = builds.find((b) => {
      const rec = qualityGates().parseRecord(b.description);
      if (!rec || b.building || rec.artifact !== r.proxy_name || b.timestamp < since) return false;
      return r.type === 'ROLLBACK' ? rec.action === 'rollback' && rec.rev === r.revision : rec.action !== 'rollback';
    });
    if (!match) return { found: false, message: `No ${r.manual_job} build since the approval has a release record for ${r.proxy_name} yet. Run the job, then check again.`, request: r };
    const rec = qualityGates().parseRecord(match.description) as ReleaseRecord;
    await this.recordDeployment({
      proxy: r.proxy_name, environment: r.target_env, revision: rec.rev, source: r.type === 'ROLLBACK' ? 'ROLLBACK' : 'PROMOTION', action: rec.action ?? 'deploy',
      recordKey: match.url, buildUrl: match.url, gates: rec.gates ?? null, bundleHash: rec.bundle ?? null, commit: rec.commit ?? null, requestId: r.id, userId: r.requested_by,
      deployedAt: match.timestamp ? new Date(match.timestamp) : null,
    });
    const sameBundle = r.type === 'PROMOTION' ? (rec.bundle && r.bundle_hash ? rec.bundle === r.bundle_hash : null) : null;
    const smokeOk = match.result === 'SUCCESS';
    const readback = { build: match.url, result: match.result, revision: rec.rev, bundle: rec.bundle ?? null, tested: r.bundle_hash ?? null, sameBundle, checkedBy: user.name };
    const status = smokeOk ? 'DEPLOYED' : 'FAILED';
    const error = smokeOk ? null : `${r.manual_job} deployed revision ${rec.rev} but finished with ${match.result} (smoke test?) – check the API and roll back if needed`;
    await query(`UPDATE release_requests SET status=$2, readback=$3, build_url=$4, error=$5, finished_at=now() WHERE id=$1`, [id, status, readback, match.url, error]);
    await audit(user.id, 'RELEASE_PRODUCTION_CHECKED', 'release_request', id, readback);
    if (sameBundle === false)
      for (const role of ['OPS', 'ARCHITECT'] as Role[])
        await notifyRole(role, `Production differs from the tested release: ${r.proxy_name}`, `${r.manual_job} deployed ${rec.bundle}, the promoted release was ${r.bundle_hash}.`, `/releases/requests/${id}`);
    if (r.requested_by) await notify(r.requested_by, `${status === 'DEPLOYED' ? 'Live in production' : 'Production run failed'}: ${r.proxy_name}`, error ?? `Revision ${rec.rev}.`, `/releases/requests/${id}`);
    return { found: true, request: await this.getRequest(id) };
  },

  // ---------------------------------------------------------------- DORA
  async dora(environment: string, days = 30) {
    env(environment);
    const d = Math.min(Math.max(Math.round(days), 1), 365);
    const deployments = await query<any>(
      `SELECT d.deployed_at, d.status, d.source, d.action, r.created_at AS release_created_at FROM release_deployments d LEFT JOIN releases r ON r.id = d.release_id
       WHERE d.environment=$1 AND d.deployed_at > now() - make_interval(days => $2)`,
      [environment, d],
    );
    const restores = await query<any>(
      `SELECT created_at, finished_at FROM release_requests WHERE type='ROLLBACK' AND status='DEPLOYED' AND target_env=$1 AND finished_at > now() - make_interval(days => $2)`,
      [environment, d],
    );
    return { environment, ...doraMetrics(deployments, restores, d) };
  },
};

