/**
 * CONFIG_CHANGE run (F7): commit an environment's target server / KVM / property set files to the APIM repo, create the
 * jobs, apply the items with Jenkins apigee-config-platform (non-production) and read them back from Apigee.
 *   EDITOR        values from Configuration → API configuration; branch portal/config-<proxy>-<env> + PR
 *   DRIFT_REVERT  no commit: re-applies the item from the base branch (git is right, the console change is undone)
 *   DRIFT_TO_GIT  commit only (the live state is right): branch portal/config-drift-<env> + PR, nothing applied
 * Production stops after the commit with AWAITING_MANUAL: run release-prod/apigee-<kind>-<name> after the merge.
 * Every step is idempotent, so a failed run can be retried.
 */
import { config } from '../../config';
import { query, queryOne } from '../../db/pool';
import { registerWorkflow, StepContext } from './engine';
import { githubClient } from '../../integrations/github/github.client';
import { relatedBranches } from '../releases/release.related';
import { jenkinsClient, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { CONFIG_JOB, configJobParams, ConfigChangeRow, configService, scopeOf } from '../config/config.service';
import { findEnvironment } from '../config/config.standard';
import { kvmConfigService } from '../kvmconfig/kvmconfig.service';
import { sqliService } from '../sqli/sqli.service';

async function load(ctx: StepContext) {
  const c = await queryOne<ConfigChangeRow>('SELECT * FROM config_changes WHERE id=$1', [ctx.subjectId]);
  if (!c) throw new Error('Configuration change not found');
  const e = findEnvironment(c.environment);
  if (!e) throw new Error(`Environment ${c.environment} is no longer configured`);
  return { c, e, branch: c.branch ?? config.github.baseBranch };
}

const skipApply = async (ctx: StepContext) => {
  const { c, e } = await load(ctx);
  return e.production || !c.apply;
};

registerWorkflow({
  kind: 'CONFIG_CHANGE',
  steps: [
    {
      key: 'GIT_COMMIT',
      title: 'Commit the environment configuration to the APIM GitHub repository',
      skip: async (ctx) => (await load(ctx)).c.files.length === 0,
      run: async (ctx) => {
        const { c, branch } = await load(ctx);
        await query(`UPDATE config_changes SET status='RUNNING' WHERE id=$1`, [c.id]);
        const what = c.items.map((i) => `${i.kind} ${i.name}`).join(', ');
        const commit = await githubClient.commitFiles(
          branch,
          c.files.map((f) => ({ path: f.path, content: f.content })),
          `chore(config): ${c.environment} – ${what}${c.task_ref ? ` [${c.task_ref}]` : ''}\n\nConfiguration change: ${c.id}`,
        );
        const prUrl = await githubClient.ensurePullRequest(
          branch,
          c.source === 'DRIFT_TO_GIT'
            ? `Configuration drift (F7): ${c.environment}`
            : c.source === 'KVM_CATALOGUE'
              ? `KVM configuration: ${c.environment}`
              : c.source === 'SQLI'
                ? `SQL injection protection: ${c.environment}`
                : `Configuration (F7): ${c.proxy_name} in ${c.environment}`,
          (c.source === 'KVM_CATALOGUE'
            ? `Approved entries of the KVM configuration catalogue (configuration management framework), merged key by key into the KVM files.\n\n`
            : c.source === 'SQLI'
              ? `Approved SQL injection patterns, the general settings and the settings per API (read by sf-sqli-protection-v1).\n\n`
              : `Environment configuration from the API Developer Portal (F7 Configuration, Environments & Secrets).\n\n`) +
            `* Environment: **${c.environment}**\n* Items: ${what}\n` +
            (c.secret_refs.length ? `* Secret Manager references (values are never in git): ${c.secret_refs.map((r) => `\`${r}\``).join(', ')}\n` : '') +
            (c.task_ref ? `* Task: ${c.task_ref}\n` : '') +
            (c.source === 'DRIFT_TO_GIT' ? '\nThis copies what is live in the environment into git (drift accepted as the new truth).\n' : '') +
            `\nMerge into the default branch before running the production jobs (\`release-prod/apigee-<kind>-<name>\`).`,
        );
        await query('UPDATE config_changes SET commit_sha=$2, pr_url=$3 WHERE id=$1', [c.id, commit.commitSha, prUrl]);
        return { branch, commitSha: commit.commitSha, commitUrl: commit.url, prUrl, files: c.files.length };
      },
    },
    {
      key: 'JENKINS_JOBS',
      title: 'Create / update the configuration Jenkins jobs',
      run: async (ctx) => {
        const { c, e, branch } = await load(ctx);
        const repo = githubClient.cloneUrl;
        await jenkinsClient.upsertJob('config', CONFIG_JOB, configJobParams(branch, config.apigee.devEnv), repo);
        const releaseJobs: string[] = [];
        if (config.jenkins.manualPipelines) {
          const defaultBranch = await githubClient.defaultBranch();
          for (const i of c.items) releaseJobs.push(...(await jenkinsClient.upsertReleaseJobs(i.kind, i.name, repo, defaultBranch, await relatedBranches(i.kind, i.name))).map((j) => j.job));
        }
        const manualJobs = e.production && c.apply ? c.items.map((i) => releaseJobName(i.kind, i.name, 'prod')) : [];
        await query('UPDATE config_changes SET job_name=$2, manual_jobs=$3 WHERE id=$1', [c.id, e.production ? null : CONFIG_JOB, manualJobs]);
        return { job: CONFIG_JOB, releaseJobs, manualJobs };
      },
    },
    {
      key: 'RUN_PIPELINE',
      title: 'Apply the configuration to the environment',
      skip: skipApply,
      run: async (ctx) => {
        const { c, e, branch } = await load(ctx);
        const sync = branch === config.github.baseBranch ? 'base branch' : await githubClient.updateFromBase(branch);
        if (!(await githubClient.fileExists('ci/Jenkinsfile.config', branch)))
          throw new Error(
            `ci/Jenkinsfile.config is not in the APIM repo branch ${config.github.baseBranch} yet. Run "npm run bootstrap:apim", merge its pull request, then retry.`,
          );
        const r = await jenkinsClient.runAndWait(CONFIG_JOB, configJobParams(branch, e.apigeeEnv!, scopeOf(c.items), c.prune));
        await query('UPDATE config_changes SET build_url=$2 WHERE id=$1', [c.id, r.url]);
        if (r.result !== 'SUCCESS') throw new Error(`Pipeline ${CONFIG_JOB} #${r.number} finished with ${r.result} (${r.url})`);
        return { buildUrl: r.url, buildNumber: r.number, branchSync: sync };
      },
    },
    {
      key: 'VERIFY',
      title: 'Check what is live',
      skip: skipApply,
      run: async (ctx) => {
        const { c } = await load(ctx);
        const v = await configService.verifyChange(c);
        await query('UPDATE config_changes SET readback=$2 WHERE id=$1', [c.id, v]);
        return { readback: v };
      },
    },
  ],
  onSuccess: async (ctx) => {
    const { c, e } = await load(ctx);
    const manual = e.production && c.apply;
    await query(`UPDATE config_changes SET status=$2, finished_at=now(), error=NULL WHERE id=$1`, [c.id, manual ? 'AWAITING_MANUAL' : 'SUCCEEDED']);
    if (c.source === 'KVM_CATALOGUE') await kvmConfigService.onChangeFinished(c.id, manual ? 'AWAITING_MANUAL' : 'SUCCEEDED');
    if (c.source === 'SQLI') await sqliService.onChangeFinished(c.id, manual ? 'AWAITING_MANUAL' : 'SUCCEEDED');
    if (c.drift_finding_id)
      await query(`UPDATE config_drift_findings SET status='RESOLVED', resolution=$2, resolved_at=now() WHERE id=$1 AND status='RESOLVING'`, [
        c.drift_finding_id, c.source === 'DRIFT_TO_GIT' ? 'BROUGHT_INTO_GIT' : 'REVERTED',
      ]);
    if (c.requested_by)
      await notify(
        c.requested_by,
        manual ? `Configuration ready for production: ${c.proxy_name ?? c.environment}` : `Configuration ${c.apply ? 'applied to' : 'committed for'} ${c.environment}`,
        manual
          ? `Merge the pull request into the default branch, then run: ${c.manual_jobs.join(', ')}.`
          : c.apply
            ? `${c.items.map((i) => `${i.kind} ${i.name}`).join(', ')} applied and verified.`
            : `Merge the pull request so git matches what is live.`,
        `/config/changes/${c.id}`,
      );
    await audit(c.requested_by, manual ? 'CONFIG_CHANGE_AWAITING_MANUAL' : 'CONFIG_CHANGE_SUCCEEDED', 'config_change', c.id, { environment: c.environment, items: c.items });
  },
  onFailure: async (ctx, error) => {
    const { c } = await load(ctx);
    await query(`UPDATE config_changes SET status='FAILED', error=$2, finished_at=now() WHERE id=$1`, [c.id, error.message]);
    // the finding becomes open again, so someone can decide differently
    if (c.drift_finding_id) await query(`UPDATE config_drift_findings SET status='OPEN', change_id=NULL WHERE id=$1 AND status='RESOLVING'`, [c.drift_finding_id]);
    if (c.requested_by) await notify(c.requested_by, `Configuration change failed: ${c.environment}`, error.message, `/config/changes/${c.id}`);
  },
});
