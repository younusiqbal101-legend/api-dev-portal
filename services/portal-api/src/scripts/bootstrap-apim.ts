/**
 * npm run bootstrap:apim [-- --deploy] [--envs dev,sandbox] [--branch portal/bootstrap]
 *
 * One-time setup of the APIM repository and Apigee platform artifacts for live mode:
 *  1. commits templates/apim-repo (Jenkinsfiles incl. F7 Jenkinsfile.config / .propertyset and ci/scripts/config-check.js, F8 Jenkinsfile.promote / .rollback, ci/scripts/quality-gates.js and ci/quality-gates.json, oauth-token-v1 proxy, sf-mtls-cert-binding-v1, sf-error-handler-v1, sf-traffic-policy-v1, F5 sf-trace-context-v1 / sf-analytics-dimensions-v1 / sf-logging-v1 / sf-target-logging-v1 / sf-callout-log-v1 / sf-hook-preproxy-v1 / sf-hook-postproxy-v1 / sf-hook-pretarget-v1 / sf-hook-posttarget-v1,
 *     F2 Jenkinsfile.security / sf-security-baseline-v1 / sf-authz-claim-match-v1, F3 Jenkinsfile.datagov and the data class in sf-logging-v1, F6 sf-target-auth-v1 / sf-cache-v1 / sf-idempotency-v1,
 *     F9 ci/scripts/api-tests.js and the "API tests" stage of the proxy / promote / release-prod Jenkinsfiles,
 *     F10 ci/scripts/oas-diff.js and the "compat" gate with the default-branch fetch in Jenkinsfile.proxy,
 *     configuration management sf-config-lookup-v1 and the lookup FlowCallouts in ci/scripts/config-check.js,
 *     SQL injection protection sf-sqli-protection-v1 and its log field in sf-logging-v1,
 *     target response handling sf-target-response-v1, README)
 *     to a branch of the APIM repo and opens a pull request to the base branch (merge it!);
 *  2. creates the Jenkins jobs for the platform artifacts (automatic job + manual release-prod / release-nonprod release jobs)
 *     the shared truststore job and the F8 promote / rollback jobs;
 *  3. with --deploy: runs the jobs for every environment (default: dev and sandbox).
 * Safe to re-run: commits are no-ops when nothing changed, jobs are updated in place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config, isMock } from '../config';
import { githubClient } from '../integrations/github/github.client';
import { jenkinsClient, jobName } from '../integrations/jenkins/jenkins.client';
import { dataCollectorsFile } from '../modules/observability/observability.files';
import { OBS_ARTIFACT, OBS_JOB, observabilityJobParams } from '../modules/observability/observability.service';
import { CONFIG_JOB, configJobParams } from '../modules/config/config.service';
import { SEC_JOB, securityJobParams } from '../modules/security/security.service';
import { SEC_ARTIFACT } from '../modules/security/security.standard';
import { DATA_JOB, dataJobParams } from '../modules/data/data.service';
import { DATA_ARTIFACT } from '../modules/data/data.standard';
import { PROMOTE_JOB, revisionJobParams, ROLLBACK_JOB, ROLLBACK_PROD_JOB } from '../modules/releases/release.standard';
import { PLATFORM_ARTIFACTS, PlatformArtifact, platformJobParams } from '../modules/platform/platform.artifacts';
import type { GeneratedFile } from '../modules/generator/xml';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BRANCH = option('branch', 'portal/bootstrap');
const ENVS = option('envs', `${config.apigee.devEnv},${config.apigee.sandboxEnv}`).split(',').map((s) => s.trim()).filter((s, i, all) => s && all.indexOf(s) === i);

const ARTIFACTS = PLATFORM_ARTIFACTS;
const jobParams = (a: PlatformArtifact, branch: string, env: string) =>
  platformJobParams(a, { branch, env, org: config.apigee.org, serviceAccount: config.apigee.proxyServiceAccount });

function readTree(dir: string, base = dir): GeneratedFile[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? readTree(full, base) : [{ path: path.relative(base, full).split(path.sep).join('/'), content: fs.readFileSync(full, 'utf8') }];
  });
}

async function main() {
  const mocked = (['github', 'jenkins'] as const).filter((n) => isMock(n));
  if (mocked.length) console.warn(`WARNING: ${mocked.join(', ')} mocked – nothing will be created. Set INTEGRATIONS_MODE=live.`);

  // 1. repository content
  // + the F5 data collector list, so the observability job can create them before sf-analytics-dimensions-v1 is deployed
  const files = [...readTree(path.join(config.templatesDir, 'apim-repo')), dataCollectorsFile()];
  console.log(`Committing ${files.length} files to ${config.github.owner}/${config.github.repo} branch ${BRANCH} …`);
  const commit = await githubClient.commitFiles(BRANCH, files, 'chore: bootstrap APIM repository (pipelines, platform proxy and shared flows) via API Developer Portal');
  console.log(`  commit ${commit.commitSha} (${commit.filesChanged} files) ${commit.url}`);
  // If the repository already contains these files (no difference to the base branch) no pull request is needed:
  // the Jenkins jobs read the files from the base branch instead.
  let jobBranch = BRANCH;
  if (commit.filesChanged > 0) {
    const pr = await githubClient.ensurePullRequest(BRANCH, 'Bootstrap APIM repository for the API Developer Portal', 'Adds ci/Jenkinsfile.* and the platform artifacts (oauth-token-v1, sf-mtls-cert-binding-v1, sf-error-handler-v1, sf-traffic-policy-v1, F5 sf-trace-context-v1 / sf-analytics-dimensions-v1 / sf-logging-v1 / sf-target-logging-v1 / sf-callout-log-v1 / sf-hook-preproxy-v1 / sf-hook-postproxy-v1 / sf-hook-pretarget-v1 / sf-hook-posttarget-v1, F2 sf-security-baseline-v1 / sf-authz-claim-match-v1 / Jenkinsfile.security, F3 Jenkinsfile.datagov). **Merge before the first portal provisioning.**');
    console.log(`  pull request: ${pr}`);
  } else {
    jobBranch = config.github.baseBranch;
    console.log(`  no changes compared with ${config.github.baseBranch} – no pull request needed; Jenkins jobs use ${jobBranch}`);
  }

  // 2. Jenkins jobs
  const repo = githubClient.cloneUrl;
  // manual release jobs (Guide 09) build from the repository's default branch; they are never run by the portal
  const defaultBranch = config.jenkins.manualPipelines ? await githubClient.defaultBranch() : '';
  for (const a of ARTIFACTS) {
    const job = jobName(a.kind, a.name);
    const created = await jenkinsClient.upsertJob(a.kind, job, jobParams(a, jobBranch, ENVS[0]), repo);
    console.log(`  Jenkins job ${job} ${created ? 'created' : 'updated'}`);
    if (config.jenkins.manualPipelines)
      for (const r of await jenkinsClient.upsertReleaseJobs(a.kind, a.name, repo, defaultBranch, { platform: true }))
        console.log(`  Jenkins job ${r.job} ${r.created ? 'created' : 'updated'} (manual release, never run by the portal)`);
  }
  // F5: one observability job for the platform (settings, data collectors, hooks, dashboards); run by the portal
  await jenkinsClient.upsertJob('observability', OBS_JOB, observabilityJobParams(jobBranch, ENVS[0]), repo);
  console.log(`  Jenkins job ${OBS_JOB} ready (Observability → Deployments)`);
  if (config.jenkins.manualPipelines)
    for (const r of await jenkinsClient.upsertReleaseJobs('observability', OBS_ARTIFACT, repo, defaultBranch))
      console.log(`  Jenkins job ${r.job} ${r.created ? 'created' : 'updated'} (manual release, never run by the portal)`);
  // F2: one security job for the platform (KVM security-profiles); run by the portal
  await jenkinsClient.upsertJob('security', SEC_JOB, securityJobParams(jobBranch, ENVS[0]), repo);
  console.log(`  Jenkins job ${SEC_JOB} ready (Security → Deployments)`);
  if (config.jenkins.manualPipelines)
    for (const r of await jenkinsClient.upsertReleaseJobs('security', SEC_ARTIFACT, repo, defaultBranch))
      console.log(`  Jenkins job ${r.job} ${r.created ? 'created' : 'updated'} (manual release, never run by the portal)`);
  // F3: one data governance job for the platform (debug mask + KVM data-governance); run by the portal
  await jenkinsClient.upsertJob('datagov', DATA_JOB, dataJobParams(jobBranch, ENVS[0]), repo);
  console.log(`  Jenkins job ${DATA_JOB} ready (Data Governance → Deployments)`);
  if (config.jenkins.manualPipelines)
    for (const r of await jenkinsClient.upsertReleaseJobs('datagov', DATA_ARTIFACT, repo, defaultBranch))
      console.log(`  Jenkins job ${r.job} ${r.created ? 'created' : 'updated'} (manual release, never run by the portal)`);
  // F7: one configuration job for the platform (apply / check target servers, KVMs, property sets); run by the portal
  await jenkinsClient.upsertJob('config', CONFIG_JOB, configJobParams(jobBranch, ENVS[0]), repo);
  console.log(`  Jenkins job ${CONFIG_JOB} ready (Configuration → API configuration and Drift check)`);
  // F8: promotion and rollback of existing revisions (portal-run, non-production) + the manual production rollback job
  for (const [kind, job] of [['promote', PROMOTE_JOB], ['rollback', ROLLBACK_JOB]] as const) {
    await jenkinsClient.upsertJob(kind, job, revisionJobParams({ kind: 'proxy', name: '', revision: '', env: ENVS[0], requestId: '' }), repo);
    console.log(`  Jenkins job ${job} ready (Releases → promotion / rollback)`);
  }
  if (config.jenkins.manualPipelines) {
    await jenkinsClient.upsertRollbackProdJob(ROLLBACK_PROD_JOB, repo, defaultBranch);
    console.log(`  Jenkins job ${ROLLBACK_PROD_JOB} ready (manual production rollback, never run by the portal)`);
  }
  const ts = jobName('truststore', '');
  await jenkinsClient.upsertJob('truststore', ts, { BRANCH: config.github.baseBranch, APIGEE_ENV: ENVS[0], CERT_PATH: '' }, repo);
  console.log(`  Jenkins job ${ts} ready (runs on partner onboarding)`);

  // 3. deploy
  if (!flag('deploy')) {
    console.log('\nJobs created. Re-run with --deploy, or use Admin → Integration Health → Platform artifacts, to deploy the platform artifacts to', ENVS.join(', '));
    return;
  }
  for (const env of ENVS) {
    // F5: data collectors first (sf-analytics-dimensions-v1 refers to them); flow hooks are attached later from the portal
    process.stdout.write(`  creating F5 data collectors (${env}) … `);
    const c = await jenkinsClient.runAndWait(OBS_JOB, observabilityJobParams(jobBranch, env, 'collectors'));
    console.log(`${c.result} ${c.url}`);
    if (c.result !== 'SUCCESS') throw new Error(`${OBS_JOB} (collectors) failed for ${env} – open ${c.url}`);
    for (const a of ARTIFACTS) {
      const job = jobName(a.kind, a.name);
      process.stdout.write(`  deploying ${a.name} to ${env} … `);
      const r = await jenkinsClient.runAndWait(job, jobParams(a, jobBranch, env));
      console.log(`${r.result} ${r.url}`);
      if (r.result !== 'SUCCESS') throw new Error(`${job} failed for ${env} – open ${r.url}`);
    }
  }
  console.log('\nPlatform artifacts deployed. Run "npm run preflight" to verify.');
  console.log('F5: attach the flow hooks from the portal (Observability → Settings, then Deployments) – see docs/guides/13-observability-framework.md.');
  console.log('F2: save the security settings and run a security deployment per environment (Security → Deployments), then rerun the');
  console.log('    observability deployment so the Pre-proxy hook is attached with continueOnError=false – see docs/guides/19-security-profiles-framework.md.');
  console.log('F3: redeploy sf-logging-v1 (data class in the log), then run a data governance deployment per environment (Data Governance →');
  console.log('    Deployments) and route the log classes to their retention – see docs/guides/21-data-governance-framework.md.');
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    const where = e.config?.url ? `${e.config.method?.toUpperCase() ?? 'GET'} ${e.config.baseURL ?? ''}${e.config.url} (HTTP ${e.response?.status ?? '?'})` : '';
    const body = typeof e.response?.data === 'string' && e.response.data.includes('<html') ? '(HTML error page from Jenkins)' : e.response?.data ?? e.message;
    console.error('\nBootstrap failed:', where, body);
    process.exit(1);
  });
