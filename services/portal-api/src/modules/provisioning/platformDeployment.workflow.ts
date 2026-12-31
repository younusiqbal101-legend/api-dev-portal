/**
 * PLATFORM_DEPLOYMENT run (Admin → Integration Health → Platform artifacts): deploys the selected platform proxy /
 * shared flows to ONE non-production environment through their Jenkins jobs, from the APIM repo's base branch.
 * One step per artifact (shared flows first); unselected artifacts are skipped. A failed run resumes at the failed
 * artifact. Same jobs and parameters as `npm run bootstrap:apim -- --deploy`. Production is never deployed from here:
 * each step also creates / refreshes the artifact's manual release-prod and release-nonprod release jobs, which only a person runs.
 */
import { config } from '../../config';
import { registerWorkflow, StepContext } from './engine';
import { githubClient } from '../../integrations/github/github.client';
import { jenkinsClient, jobName } from '../../integrations/jenkins/jenkins.client';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { descriptorPath, PLATFORM_ARTIFACTS, platformJobParams } from '../platform/platform.artifacts';
import { DATA_COLLECTORS } from '../observability/observability.standard';

/** F5: DataCapture refers to org data collectors; deploying sf-analytics-dimensions-v1 before they exist fails in Apigee. */
async function precheck(name: string) {
  if (name !== 'sf-analytics-dimensions-v1') return;
  const live = await apigeeClient.dataCollectors().catch(() => null); // no permission / mock: let the deployment decide
  if (!live) return;
  const missing = DATA_COLLECTORS.map((d) => d.name).filter((n) => !live.includes(n));
  if (missing.length)
    throw new Error(`Data collectors ${missing.join(', ')} do not exist yet. Run an observability deployment first (Observability → Deployments; flow hook mode LEAVE is fine), then retry.`);
}

export interface PlatformDeploymentVars {
  environment: string;
  artifacts: string[];
  branch: string;
  requestedBy?: string;
}

const vars = (ctx: StepContext) => ctx.vars as PlatformDeploymentVars;

registerWorkflow({
  kind: 'PLATFORM_DEPLOYMENT',
  steps: PLATFORM_ARTIFACTS.map((a) => ({
    key: `DEPLOY_${a.name}`,
    title: `Deploy ${a.kind === 'proxy' ? 'proxy' : 'shared flow'} ${a.name}`,
    skip: (ctx: StepContext) => !vars(ctx).artifacts.includes(a.name),
    run: async (ctx: StepContext) => {
      const { environment, branch } = vars(ctx);
      if (!(await githubClient.fileExists(descriptorPath(a), branch)))
        throw new Error(`${a.path} is not on branch ${branch} of the APIM repo. Run "npm run bootstrap:apim", merge its pull request, then retry.`);
      await precheck(a.name);
      const job = jobName(a.kind, a.name);
      const params = platformJobParams(a, { branch, env: environment, org: config.apigee.org, serviceAccount: config.apigee.proxyServiceAccount });
      await jenkinsClient.upsertJob(a.kind, job, params, githubClient.cloneUrl); // idempotent: creates the job if bootstrap never did
      const releaseJobs = config.jenkins.manualPipelines
        ? await jenkinsClient.upsertReleaseJobs(a.kind, a.name, githubClient.cloneUrl, await githubClient.defaultBranch(), { platform: true })
        : [];
      const r = await jenkinsClient.runAndWait(job, params);
      if (r.result !== 'SUCCESS') throw new Error(`Jenkins ${job} #${r.number} finished with ${r.result} (${r.url})`);
      const revisions = await apigeeClient.deployedRevisions(a.kind, a.name, environment);
      if (revisions && !revisions.length) throw new Error(`${job} #${r.number} succeeded, but Apigee reports no deployment of ${a.name} in ${environment}`);
      return {
        [`${a.name} build`]: r.url,
        [`${a.name} revision`]: revisions ? revisions.join(', ') : 'mock',
        ...(releaseJobs.length ? { [`${a.name} release jobs`]: releaseJobs.map((x) => x.job).join(', ') } : {}),
      };
    },
  })),
  onSuccess: async (ctx) => {
    const v = vars(ctx);
    if (v.requestedBy) {
      await notify(v.requestedBy, `Platform artifacts deployed to ${v.environment}`, v.artifacts.join(', '), '/admin/integrations');
      await audit(v.requestedBy, 'PLATFORM_DEPLOYMENT_SUCCEEDED', 'platform_deployment', ctx.runId, { environment: v.environment, artifacts: v.artifacts });
    }
  },
  onFailure: async (ctx, error) => {
    const v = vars(ctx);
    if (v.requestedBy) await notify(v.requestedBy, `Platform deployment to ${v.environment} failed`, error.message, '/admin/integrations');
  },
});
