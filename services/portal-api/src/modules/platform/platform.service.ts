/**
 * Admin → Integration Health → Platform artifacts: what is committed and deployed per non-production environment,
 * and deployments of the platform proxy / shared flows through their Jenkins jobs (PLATFORM_DEPLOYMENT runs).
 */
import crypto from 'node:crypto';
import { config, isMock } from '../../config';
import { query, queryOne } from '../../db/pool';
import { BadRequest, InvalidState, NotFound } from '../../common/errors';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { createRun, getRun, startRun } from '../provisioning/engine';
import { githubClient } from '../../integrations/github/github.client';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { jobName } from '../../integrations/jenkins/jenkins.client';
import { descriptorPath, PLATFORM_ARTIFACTS, platformReleaseJobs, selectPlatformArtifacts } from './platform.artifacts';
import type { PlatformDeploymentVars } from '../provisioning/platformDeployment.workflow';

const KIND = 'PLATFORM_DEPLOYMENT';
const errText = (e: any) => (e?.response?.status ? `HTTP ${e.response.status}` : e?.message ?? String(e));

export const platformService = {
  async status() {
    const branch = config.github.baseBranch;
    const environments = config.apigee.nonProdEnvs;
    const artifacts = await Promise.all(
      PLATFORM_ARTIFACTS.map(async (a) => {
        const inRepo = await githubClient.fileExists(descriptorPath(a), branch).then(
          (ok) => ({ ok }),
          (e) => ({ ok: null as boolean | null, error: errText(e) }),
        );
        const deployments: Record<string, { revisions: string[] | null; error?: string }> = {};
        await Promise.all(
          environments.map(async (env) => {
            deployments[env] = await apigeeClient.deployedRevisions(a.kind, a.name, env).then(
              (revisions) => ({ revisions }),
              (e) => ({ revisions: null, error: errText(e) }),
            );
          }),
        );
        return { ...a, job: jobName(a.kind, a.name), releaseJobs: config.jenkins.manualPipelines ? platformReleaseJobs(a) : null, inRepo, deployments };
      }),
    );
    return { branch, environments, mocked: { apigee: isMock('apigee'), github: isMock('github'), jenkins: isMock('jenkins') }, artifacts };
  },

  async deploy(input: { environment: string; artifacts?: string[] }, user: AuthUser) {
    if (!config.apigee.nonProdEnvs.includes(input.environment))
      throw BadRequest(`"${input.environment}" is not a non-production environment (${config.apigee.nonProdEnvs.join(', ')}). Production platform artifacts are deployed in Jenkins.`);
    let selected;
    try {
      selected = selectPlatformArtifacts(input.artifacts);
    } catch (e: any) {
      throw BadRequest(e.message);
    }
    const running = await queryOne(
      `SELECT id FROM provisioning_runs WHERE kind=$1 AND status IN ('PENDING','RUNNING') AND context->>'environment' = $2`,
      [KIND, input.environment],
    );
    if (running) throw InvalidState(`A platform deployment to ${input.environment} is already running`);
    const vars: PlatformDeploymentVars = { environment: input.environment, artifacts: selected.map((a) => a.name), branch: config.github.baseBranch, requestedBy: user.id };
    const runId = await createRun(KIND, crypto.randomUUID(), vars);
    startRun(runId);
    await audit(user.id, 'PLATFORM_DEPLOYMENT_REQUESTED', 'platform_deployment', runId, { environment: input.environment, artifacts: vars.artifacts });
    return getRun(runId);
  },

  async runs() {
    const rows = await query<{ id: string; name: string | null }>(
      `SELECT r.id, u.name FROM provisioning_runs r LEFT JOIN users u ON u.id::text = r.context->>'requestedBy'
       WHERE r.kind=$1 ORDER BY r.created_at DESC LIMIT 10`,
      [KIND],
    );
    return Promise.all(rows.map(async (r) => ({ ...(await getRun(r.id)), requested_by_name: r.name })));
  },

  async retry(runId: string, user: AuthUser) {
    const run = await queryOne<{ kind: string; status: string }>('SELECT kind, status FROM provisioning_runs WHERE id=$1', [runId]);
    if (!run || run.kind !== KIND) throw NotFound('Platform deployment');
    if (run.status !== 'FAILED') throw InvalidState('Only failed deployments can be retried');
    startRun(runId);
    await audit(user.id, 'PLATFORM_DEPLOYMENT_RETRIED', 'platform_deployment', runId);
    return getRun(runId);
  },
};
