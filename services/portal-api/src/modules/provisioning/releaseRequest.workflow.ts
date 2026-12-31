/**
 * RELEASE_REQUEST run (F8): carries out an approved promotion or rollback.
 *   non-production  apigee-promote-platform / apigee-rollback-platform deploys the EXISTING revision (nothing is rebuilt),
 *                   then the portal checks Apigee and records the deployment
 *   production      the jobs are created, the request waits (AWAITING_MANUAL) for a person to run
 *                   release-prod/apigee-proxy-<proxy> (promotion, from the default branch) or release-prod/apigee-rollback-platform (rollback);
 *                   "Check production run" then reads the build's release record (releaseService.checkProduction)
 * Every step is idempotent, so a failed run can be retried.
 */
import { config, isMock } from '../../config';
import { query, queryOne } from '../../db/pool';
import { registerWorkflow, StepContext } from './engine';
import { githubClient } from '../../integrations/github/github.client';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { jenkinsClient, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { notify, notifyRole } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { findEnvironment } from '../config/config.standard';
import { relatedBranches } from '../releases/release.related';
import { ReleaseRequestRow, releaseService } from '../releases/release.service';
import { nextInPath, PROMOTE_JOB, qualityGates, revisionJobParams, ROLLBACK_JOB, ROLLBACK_PROD_JOB } from '../releases/release.standard';

async function load(ctx: StepContext) {
  const r = await queryOne<ReleaseRequestRow>('SELECT * FROM release_requests WHERE id=$1', [ctx.subjectId]);
  if (!r) throw new Error('Release request not found');
  const e = findEnvironment(r.target_env);
  if (!e) throw new Error(`Environment ${r.target_env} is no longer configured`);
  const job = r.type === 'PROMOTION' ? PROMOTE_JOB : ROLLBACK_JOB;
  return { r, e, job };
}
const production = async (ctx: StepContext) => (await load(ctx)).e.production;

registerWorkflow({
  kind: 'RELEASE_REQUEST',
  steps: [
    {
      key: 'PRECHECK',
      title: 'Check the revision and the target environment',
      run: async (ctx) => {
        const { r, e } = await load(ctx);
        if (e.production) return { production: true };
        if (!r.revision) throw new Error('No revision on the request');
        if (!e.apigeeEnv) throw new Error(`${e.name} has no Apigee environment`);
        if (!isMock('apigee')) {
          const revisions = await apigeeClient.listRevisions('proxy', r.proxy_name);
          if (revisions && !revisions.includes(r.revision)) throw new Error(`Revision ${r.revision} of ${r.proxy_name} does not exist any more`);
        }
        const script = r.type === 'PROMOTION' ? 'ci/Jenkinsfile.promote' : 'ci/Jenkinsfile.rollback';
        if (!(await githubClient.fileExists(script, config.github.baseBranch)))
          throw new Error(`${script} is not in the APIM repo branch ${config.github.baseBranch} yet. Run "npm run bootstrap:apim", merge its pull request, then retry.`);
        return { revision: r.revision, environment: e.apigeeEnv };
      },
    },
    {
      key: 'JENKINS_JOBS',
      title: 'Create / update the release Jenkins jobs',
      run: async (ctx) => {
        const { r, e, job } = await load(ctx);
        const repo = githubClient.cloneUrl;
        if (!e.production) {
          await jenkinsClient.upsertJob(r.type === 'PROMOTION' ? 'promote' : 'rollback', job, revisionJobParams({ kind: 'proxy', name: r.proxy_name, revision: r.revision!, env: e.apigeeEnv!, requestId: r.id }), repo);
          await query('UPDATE release_requests SET job_name=$2 WHERE id=$1', [r.id, job]);
          return { job };
        }
        const defaultBranch = await githubClient.defaultBranch();
        let manualJob: string;
        let manualParams: Record<string, string>;
        if (r.type === 'PROMOTION') {
          manualJob = releaseJobName('proxy', r.proxy_name, 'prod');
          if (config.jenkins.manualPipelines) await jenkinsClient.upsertReleaseJobs('proxy', r.proxy_name, repo, defaultBranch, await relatedBranches('proxy', r.proxy_name));
          manualParams = {};
        } else {
          manualJob = ROLLBACK_PROD_JOB;
          await jenkinsClient.upsertRollbackProdJob(ROLLBACK_PROD_JOB, repo, defaultBranch);
          manualParams = { ARTIFACT_KIND: 'proxy', ARTIFACT_NAME: r.proxy_name, REVISION: r.revision!, CHANGE_TICKET: r.change_ticket ?? '', REQUEST_ID: r.id };
        }
        await query('UPDATE release_requests SET manual_job=$2, manual_params=$3 WHERE id=$1', [r.id, manualJob, manualParams]);
        return { manualJob, manualParams };
      },
    },
    {
      key: 'RUN_PIPELINE',
      title: 'Deploy the revision',
      skip: production,
      run: async (ctx) => {
        const { r, e, job } = await load(ctx);
        const b = await jenkinsClient.runAndWait(job, revisionJobParams({ kind: 'proxy', name: r.proxy_name, revision: r.revision!, env: e.apigeeEnv!, requestId: r.id }));
        await query('UPDATE release_requests SET build_url=$2 WHERE id=$1', [r.id, b.url]);
        const rec = qualityGates().parseRecord(b.description);
        const deployed = rec ?? (isMock('jenkins') ? { artifact: r.proxy_name, env: e.apigeeEnv!, rev: r.revision!, action: r.type === 'PROMOTION' ? 'promote' : 'rollback' } : null);
        // the revision is live as soon as the pipeline wrote its record, even when the smoke test failed afterwards
        if (deployed)
          await releaseService.recordDeployment({
            proxy: r.proxy_name, environment: r.target_env, revision: deployed.rev, source: r.type === 'PROMOTION' ? 'PROMOTION' : 'ROLLBACK',
            action: deployed.action ?? null, recordKey: b.url, buildUrl: b.url, requestId: r.id, userId: r.requested_by,
          });
        if (b.result !== 'SUCCESS')
          throw new Error(`Pipeline ${job} #${b.number} finished with ${b.result} (${b.url})${deployed ? ` – revision ${deployed.rev} is deployed; check the smoke test` : ''}`);
        return { buildUrl: b.url, buildNumber: b.number, deployedRevision: deployed?.rev ?? null };
      },
    },
    {
      key: 'VERIFY',
      title: 'Check what is live',
      skip: production,
      run: async (ctx) => {
        const { r, e } = await load(ctx);
        const live = await apigeeClient.deployedRevisions('proxy', r.proxy_name, e.apigeeEnv!);
        const readback = live === null ? { verified: false, reason: 'Apigee is mocked' } : { verified: live.includes(r.revision!), live };
        await query('UPDATE release_requests SET readback=$2 WHERE id=$1', [r.id, readback]);
        if (live !== null && !live.includes(r.revision!)) throw new Error(`Revision ${r.revision} is not deployed in ${e.name} (live: ${live.join(', ') || 'none'})`);
        return { readback };
      },
    },
  ],
  onSuccess: async (ctx) => {
    const { r, e } = await load(ctx);
    const what = r.type === 'PROMOTION' ? `promotion to ${r.target_env}` : `rollback in ${r.target_env}`;
    if (e.production) {
      await query(`UPDATE release_requests SET status='AWAITING_MANUAL', error=NULL WHERE id=$1`, [r.id]);
      const job = (await queryOne<{ manual_job: string }>('SELECT manual_job FROM release_requests WHERE id=$1', [r.id]))!.manual_job;
      const body =
        r.type === 'PROMOTION'
          ? `Merge the release into the default branch, run ${job} (approval in Jenkins), then "Check production run" in the portal.`
          : `Run ${job} with REVISION=${r.revision}, ARTIFACT_NAME=${r.proxy_name}, CHANGE_TICKET=${r.change_ticket ?? ''}, then "Check production run".`;
      if (r.requested_by) await notify(r.requested_by, `Ready for production: ${what} – ${r.proxy_name}`, body, `/releases/requests/${r.id}`);
      await notifyRole('OPS', `Production run needed: ${what} – ${r.proxy_name}`, body, `/releases/requests/${r.id}`);
      await audit(r.requested_by, 'RELEASE_REQUEST_AWAITING_MANUAL', 'release_request', r.id, { job });
      return;
    }
    await query(`UPDATE release_requests SET status='DEPLOYED', finished_at=now(), error=NULL WHERE id=$1`, [r.id]);
    const { policy } = await releaseService.getPolicy();
    const next = r.type === 'PROMOTION' ? nextInPath(policy, r.target_env) : null;
    if (r.requested_by)
      await notify(
        r.requested_by,
        `${r.type === 'PROMOTION' ? 'Promoted' : 'Rolled back'}: ${r.proxy_name} in ${r.target_env}`,
        `Revision ${r.revision} is live in ${r.target_env}.${next ? ` Next in the path: ${next}.` : ''}`,
        `/releases/apis/${r.proxy_name}`,
      );
    await audit(r.requested_by, r.type === 'PROMOTION' ? 'RELEASE_PROMOTED' : 'RELEASE_ROLLED_BACK', 'release_request', r.id, { environment: r.target_env, revision: r.revision });
  },
  onFailure: async (ctx, error) => {
    const { r } = await load(ctx);
    await query(`UPDATE release_requests SET status='FAILED', error=$2 WHERE id=$1`, [r.id, error.message]);
    if (r.requested_by) await notify(r.requested_by, `Release request failed: ${r.proxy_name} in ${r.target_env}`, error.message, `/releases/requests/${r.id}`);
  },
});
