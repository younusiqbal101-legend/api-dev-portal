/**
 * npm run bootstrap:apim [-- --deploy] [--envs dev,sandbox] [--branch portal/bootstrap]
 *
 * One-time setup of the APIM repository and Apigee platform artifacts for live mode:
 *  1. commits templates/apim-repo (Jenkinsfiles, oauth-token-v1 proxy, sf-mtls-cert-binding-v1, sf-logging-v1, README)
 *     to a branch of the APIM repo and opens a pull request to the base branch (merge it!);
 *  2. creates the Jenkins jobs for the platform artifacts and the shared truststore job;
 *  3. with --deploy: runs the jobs for every environment (default: dev and sandbox).
 * Safe to re-run: commits are no-ops when nothing changed, jobs are updated in place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config, isMock } from '../config';
import { githubClient } from '../integrations/github/github.client';
import { jenkinsClient, jobName, PipelineKind } from '../integrations/jenkins/jenkins.client';
import type { GeneratedFile } from '../modules/generator/xml';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BRANCH = option('branch', 'portal/bootstrap');
const ENVS = option('envs', `${config.apigee.devEnv},${config.apigee.sandboxEnv}`).split(',').map((s) => s.trim()).filter(Boolean);

const ARTIFACTS: { kind: PipelineKind; name: string; path: string }[] = [
  { kind: 'sharedflow', name: 'sf-mtls-cert-binding-v1', path: 'sharedflows/sf-mtls-cert-binding-v1/sharedflowbundle' },
  { kind: 'sharedflow', name: 'sf-logging-v1', path: 'sharedflows/sf-logging-v1/sharedflowbundle' },
  { kind: 'proxy', name: 'oauth-token-v1', path: 'proxies/oauth-token-v1/apiproxy' },
];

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
  const files = readTree(path.join(config.templatesDir, 'apim-repo'));
  console.log(`Committing ${files.length} files to ${config.github.owner}/${config.github.repo} branch ${BRANCH} …`);
  const commit = await githubClient.commitFiles(BRANCH, files, 'chore: bootstrap APIM repository (pipelines, platform proxy and shared flows) via API Developer Portal');
  console.log(`  commit ${commit.commitSha} (${commit.filesChanged} files) ${commit.url}`);
  // If the repository already contains these files (no difference to the base branch) no pull request is needed:
  // the Jenkins jobs read the files from the base branch instead.
  let jobBranch = BRANCH;
  if (commit.filesChanged > 0) {
    const pr = await githubClient.ensurePullRequest(BRANCH, 'Bootstrap APIM repository for the API Developer Portal', 'Adds ci/Jenkinsfile.* and the platform artifacts (oauth-token-v1, sf-mtls-cert-binding-v1, sf-logging-v1). **Merge before the first portal provisioning.**');
    console.log(`  pull request: ${pr}`);
  } else {
    jobBranch = config.github.baseBranch;
    console.log(`  no changes compared with ${config.github.baseBranch} – no pull request needed; Jenkins jobs use ${jobBranch}`);
  }

  // 2. Jenkins jobs
  const repo = githubClient.cloneUrl;
  for (const a of ARTIFACTS) {
    const job = jobName(a.kind, a.name);
    const created = await jenkinsClient.upsertJob(a.kind, job, { BRANCH: jobBranch, ARTIFACT_NAME: a.name, ARTIFACT_PATH: a.path, APIGEE_ENV: ENVS[0], APIGEE_ORG: config.apigee.org, PROXY_SERVICE_ACCOUNT: config.apigee.proxyServiceAccount }, repo);
    console.log(`  Jenkins job ${job} ${created ? 'created' : 'updated'}`);
  }
  const ts = jobName('truststore', '');
  await jenkinsClient.upsertJob('truststore', ts, { BRANCH: config.github.baseBranch, APIGEE_ENV: ENVS[0], CERT_PATH: '' }, repo);
  console.log(`  Jenkins job ${ts} ready (runs on partner onboarding)`);

  // 3. deploy
  if (!flag('deploy')) {
    console.log('\nJobs created. Re-run with --deploy to deploy the platform artifacts to', ENVS.join(', '));
    return;
  }
  for (const env of ENVS)
    for (const a of ARTIFACTS) {
      const job = jobName(a.kind, a.name);
      process.stdout.write(`  deploying ${a.name} to ${env} … `);
      const r = await jenkinsClient.runAndWait(job, { BRANCH: jobBranch, ARTIFACT_NAME: a.name, ARTIFACT_PATH: a.path, APIGEE_ENV: env, APIGEE_ORG: config.apigee.org, PROXY_SERVICE_ACCOUNT: config.apigee.proxyServiceAccount });
      console.log(`${r.result} ${r.url}`);
      if (r.result !== 'SUCCESS') throw new Error(`${job} failed for ${env} – open ${r.url}`);
    }
  console.log('\nPlatform artifacts deployed. Run "npm run preflight" to verify.');
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    const where = e.config?.url ? `${e.config.method?.toUpperCase() ?? 'GET'} ${e.config.baseURL ?? ''}${e.config.url} (HTTP ${e.response?.status ?? '?'})` : '';
    const body = typeof e.response?.data === 'string' && e.response.data.includes('<html') ? '(HTML error page from Jenkins)' : e.response?.data ?? e.message;
    console.error('\nBootstrap failed:', where, body);
    process.exit(1);
  });
