/**
 * Live integration health ("preflight"): checks every external system the portal depends on with the configured
 * credentials and tells the administrator exactly what is missing. Used by Admin → Integration Health and by
 * `npm run preflight` (CI / before switching INTEGRATIONS_MODE=live).
 */
import Anthropic from '@anthropic-ai/sdk';
import { config, isMock, IntegrationName } from '../../config';
import { pool, query } from '../../db/pool';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { githubClient } from '../../integrations/github/github.client';
import { jenkinsClient } from '../../integrations/jenkins/jenkins.client';
import { confluenceClient } from '../../integrations/confluence/confluence.client';
import { secretService } from '../../integrations/secrets/secret.service';
import { verifyMail } from '../notifications/notification.service';
import { PLATFORM } from '../platform/platform.artifacts';
import { DATA_COLLECTORS, FLOW_HOOKS } from '../observability/observability.standard';
import { PROMOTE_JOB, ROLLBACK_JOB, ROLLBACK_PROD_JOB } from '../releases/release.standard';
import { BASELINE_FLOW, SECURITY_KVM } from '../security/security.standard';
import { DATA_KVM } from '../data/data.standard';

export type CheckStatus = 'OK' | 'WARN' | 'FAIL' | 'MOCK';

export interface CheckResult {
  name: string;
  status: CheckStatus;
  message: string;
  hints: string[];
  durationMs: number;
}

/** Platform artifacts every generated proxy relies on (list in modules/platform/platform.artifacts.ts). */
export { PLATFORM };

function describeError(e: any): string {
  const status = e?.response?.status ?? e?.status;
  const body = e?.response?.data ? JSON.stringify(e.response.data).slice(0, 300) : '';
  return [status ? `HTTP ${status}` : null, e?.code, e?.message, body].filter(Boolean).join(' – ');
}

const authHint = (status: number | undefined, text: string) => (status === 401 || status === 403 ? [text] : []);

async function run(name: string, integration: IntegrationName | null, fn: () => Promise<Omit<CheckResult, 'name' | 'durationMs'>>, onError: (e: any) => string[]): Promise<CheckResult> {
  const started = Date.now();
  if (integration && isMock(integration))
    return { name, status: 'MOCK', message: 'Simulated (INTEGRATIONS_MODE=mock or listed in MOCK_INTEGRATIONS)', hints: [], durationMs: 0 };
  try {
    return { name, ...(await fn()), durationMs: Date.now() - started };
  } catch (e: any) {
    return { name, status: 'FAIL', message: describeError(e), hints: onError(e), durationMs: Date.now() - started };
  }
}

export async function integrationHealth(): Promise<{ mode: string; mocked: string[] | 'all'; checks: CheckResult[] }> {
  // dev and sandbox can be the same environment (e.g. both eval): check each one once
  const envs = [...new Set([config.apigee.devEnv, config.apigee.sandboxEnv])];
  const checks = await Promise.all([
    run('Database (PostgreSQL)', null, async () => {
      const { rows } = await pool.query(`SELECT pg_encoding_to_char(encoding) AS enc, version() AS v FROM pg_database WHERE datname=current_database()`);
      const ok = rows[0].enc === 'UTF8';
      return { status: ok ? 'OK' : 'FAIL', message: `${rows[0].v.split(',')[0]}, encoding ${rows[0].enc}`, hints: ok ? [] : ['Re-create the database as UTF8 (scripts/create-database.sql)'] };
    }, () => ['Check DATABASE_URL, network access and credentials']),

    run('Apigee X', 'apigee', async () => {
      const h = await apigeeClient.health(PLATFORM, envs);
      const hints: string[] = [];
      if (h.missingEnvs.length) hints.push(`Environments not found in org ${h.org}: ${h.missingEnvs.join(', ')} – fix APIGEE_DEV_ENV / APIGEE_SANDBOX_ENV`);
      if (h.missingPlatform.length) hints.push(`Platform artifacts not deployed: ${h.missingPlatform.join('; ')} – deploy them below under Platform artifacts (or run "npm run bootstrap:apim -- --deploy")`);
      return {
        status: h.missingEnvs.length ? 'FAIL' : h.missingPlatform.length ? 'WARN' : 'OK',
        message: `org ${h.org} (${h.runtimeType}) as ${h.identity}; environments: ${h.environments.join(', ')}`,
        hints,
      };
    }, (e) => [
      ...authHint(e?.response?.status, 'Grant the portal service account roles/apigee.developerAdmin and roles/apigee.apiAdminV2 on the Apigee project'),
      'Check GOOGLE_APPLICATION_CREDENTIALS (or Workload Identity) and APIGEE_ORG (= GCP project id)',
    ]),

    // F5: never FAILs – observability problems do not stop the portal, they are reported as warnings to fix
    run('Observability (F5)', 'apigee', async () => {
      const hints: string[] = [];
      if (!config.apigee.proxyServiceAccount) hints.push('APIGEE_PROXY_SERVICE_ACCOUNT is empty: sf-logging-v1 cannot write to Cloud Logging (the runtime SA needs roles/logging.logWriter)');
      const collectors = await apigeeClient.dataCollectors().catch((e) => {
        hints.push(`Cannot list data collectors (${describeError(e)}) – grant the portal SA read access to Apigee analytics (apigee.datacollectors.list)`);
        return null;
      });
      const missing = collectors ? DATA_COLLECTORS.map((d) => d.name).filter((n) => !collectors.includes(n)) : [];
      if (missing.length) hints.push(`Data collectors missing: ${missing.join(', ')} – run an observability deployment (Observability → Deployments)`);
      for (const env of envs) {
        const hooks = await apigeeClient.flowHooks(env).catch((e) => {
          hints.push(`${env}: cannot read flow hooks (${describeError(e)}) – grant the portal SA apigee.flowhooks.getSharedFlow (e.g. roles/apigee.readOnlyAdmin)`);
          return null;
        });
        if (!hooks) continue;
        for (const [hook, sf] of Object.entries(FLOW_HOOKS))
          if (hooks[hook]?.sharedFlow !== sf) hints.push(`${env}: ${hook} is "${hooks[hook]?.sharedFlow || 'empty'}", expected ${sf} – set flow hook mode ATTACH and deploy (Observability)`);
      }
      return { status: hints.length ? 'WARN' : 'OK', message: hints.length ? `${hints.length} item(s) to complete` : `flow hooks attached in ${envs.join(', ')}; ${DATA_COLLECTORS.length} data collectors present`, hints };
    }, () => ['See docs/guides/13-observability-framework.md, section 8 (setup checklist)']),

    // F2: never FAILs – the baseline, the Pre-proxy hook with continueOnError=false and a security deployment per environment
    run('Security profiles (F2)', 'apigee', async () => {
      const hints: string[] = [];
      for (const env of envs) {
        const revs = await apigeeClient.deployedRevisions('sharedflow', BASELINE_FLOW, env).catch(() => null);
        if (revs && !revs.length) hints.push(`${env}: ${BASELINE_FLOW} is not deployed – deploy the platform artifacts (baseline before sf-hook-preproxy-v1)`);
        const hooks = await apigeeClient.flowHooks(env).catch(() => null);
        const pre = hooks?.PreProxyFlowHook;
        if (pre?.sharedFlow && pre.continueOnError !== false)
          hints.push(`${env}: the Pre-proxy flow hook has continueOnError=true, so authentication errors of the baseline would be ignored by proxies without a profile – rerun the observability deployment (Observability → Deployments)`);
        const kvms = await apigeeClient.listKvms(env).catch(() => null);
        if (kvms && !kvms.includes(SECURITY_KVM)) hints.push(`${env}: KVM ${SECURITY_KVM} does not exist yet – run a security deployment (Security → Deployments)`);
      }
      const done = await query<{ environment: string }>(`SELECT DISTINCT environment FROM security_deployments WHERE scope='all' AND status='SUCCEEDED'`).catch(() => []);
      const missing = envs.filter((e) => !done.some((d) => d.environment === e));
      if (missing.length) hints.push(`No successful security deployment yet for ${missing.join(', ')} – developers cannot choose a security profile until dev has one`);
      return { status: hints.length ? 'WARN' : 'OK', message: hints.length ? `${hints.length} item(s) to complete` : `baseline live in ${envs.join(', ')}`, hints };
    }, () => ['See docs/guides/19-security-profiles-framework.md, section 10 (setup checklist)']),

    // F3: never FAILs – a data governance deployment per environment, the KVM, and approved designs without the DATA review
    run('Data governance (F3)', 'apigee', async () => {
      const hints: string[] = [];
      for (const env of envs) {
        const kvms = await apigeeClient.listKvms(env).catch(() => null);
        if (kvms && !kvms.includes(DATA_KVM)) hints.push(`${env}: KVM ${DATA_KVM} does not exist yet – run a data governance deployment (Data Governance → Deployments)`);
        const mask = await apigeeClient.getDebugMask(env).catch((e) => {
          hints.push(`${env}: cannot read the debug mask (${describeError(e)}) – grant the portal SA apigee.environments.getDebugmask (roles/apigee.readOnlyAdmin)`);
          return null;
        });
        if (mask && !(mask.variables ?? []).includes('request.header.authorization')) hints.push(`${env}: the debug mask does not hide credentials yet – run a data governance deployment`);
      }
      const done = await query<{ environment: string }>(`SELECT DISTINCT environment FROM data_deployments WHERE scope='all' AND status='SUCCEEDED'`).catch(() => []);
      const missing = envs.filter((e) => !done.some((d) => d.environment === e));
      if (missing.length) hints.push(`No successful data governance deployment yet for ${missing.join(', ')} – development requests register their masks only after dev has one`);
      return { status: hints.length ? 'WARN' : 'OK', message: hints.length ? `${hints.length} item(s) to complete` : `masks live in ${envs.join(', ')}`, hints };
    }, () => ['See docs/guides/21-data-governance-framework.md, section 10 (setup checklist)']),

    // F7: never FAILs – reports read access for the drift check and the result of the latest drift checks
    run('Configuration (F7)', 'apigee', async () => {
      const hints: string[] = [];
      for (const env of envs) {
        await apigeeClient.listTargetServers(env).catch((e) => hints.push(`${env}: cannot list target servers (${describeError(e)}) – grant the portal SA roles/apigee.readOnlyAdmin for the drift check`));
        await apigeeClient.listPropertySets(env).catch((e) => hints.push(`${env}: cannot list property sets (${describeError(e)}) – grant apigee.resourcefiles.list / get (roles/apigee.readOnlyAdmin)`));
      }
      const runs = await query<{ environment: string; status: string; summary: any; created_at: string }>(
        `SELECT DISTINCT ON (environment) environment, status, summary, created_at FROM config_drift_runs ORDER BY environment, created_at DESC`,
      ).catch(() => []);
      for (const r of runs) {
        if (r.status === 'FAILED') hints.push(`${r.environment}: the last drift check failed – Configuration → Drift check`);
        else if (r.summary?.high) hints.push(`${r.environment}: ${r.summary.high} high drift finding(s) open – Configuration → Drift check`);
      }
      const notChecked = envs.filter((e) => !runs.some((r) => r.environment === e));
      if (notChecked.length) hints.push(`No drift check yet for ${notChecked.join(', ')} – run one (Configuration → Drift check)`);
      return { status: hints.length ? 'WARN' : 'OK', message: hints.length ? `${hints.length} item(s) to look at` : `drift checks clean in ${envs.join(', ')}`, hints };
    }, () => ['See docs/guides/15-config-environments-framework.md, section 10 (setup checklist)']),

    // F8: never FAILs – the golden pipeline files in the APIM repo, the promotion / rollback jobs, published gate settings
    run('Releases (F8)', 'jenkins', async () => {
      const hints: string[] = [];
      for (const f of ['ci/scripts/quality-gates.js', 'ci/quality-gates.json', 'ci/Jenkinsfile.promote', 'ci/Jenkinsfile.rollback', 'ci/scripts/api-tests.js', 'ci/scripts/oas-diff.js'])
        if (!(await githubClient.fileExists(f, config.github.baseBranch).catch(() => true))) hints.push(`${f} is not on ${config.github.baseBranch} – run npm run bootstrap:apim and merge its pull request`);
      for (const j of [PROMOTE_JOB, ROLLBACK_JOB, ...(config.jenkins.manualPipelines ? [ROLLBACK_PROD_JOB] : [])])
        if (!isMock('jenkins') && !(await jenkinsClient.jobExists(j).catch(() => true))) hints.push(`Jenkins job ${j} is missing – run npm run bootstrap:apim`);
      const p = await query<{ version: number; published_version: number | null }>('SELECT version, published_version FROM release_policy WHERE id=1').catch(() => []);
      if (p[0] && p[0].published_version !== p[0].version) hints.push('The quality gate settings changed since they were last published – Releases → Release policy → Publish gate settings');
      const outside = await query<{ n: number }>(`SELECT count(*)::int AS n FROM release_deployments WHERE status='LIVE' AND source='OUTSIDE_PIPELINE'`).catch(() => [{ n: 0 }]);
      if (outside[0]?.n) hints.push(`${outside[0].n} live deployment(s) were made outside the pipelines – Releases`);
      return { status: hints.length ? 'WARN' : 'OK', message: hints.length ? `${hints.length} item(s) to look at` : 'golden pipeline files, jobs and gate settings in place', hints };
    }, () => ['See docs/guides/17-cicd-release-framework.md, section 10 (setup checklist)']),

    run('Secret Manager', 'secrets', async () => {
      const h = await secretService.health();
      return { status: 'OK', message: `project ${h.project} reachable`, hints: [] };
    }, (e) => [
      ...authHint(e?.response?.status, 'Grant the portal service account roles/secretmanager.admin (or a custom role with secrets.create/addVersion/access) on SECRETS_PROJECT'),
      'Enable the Secret Manager API (secretmanager.googleapis.com) in the project',
    ]),

    run('GitHub (APIM repository)', 'github', async () => {
      const h = await githubClient.health();
      const hints: string[] = [];
      if (!h.canPush) hints.push('The token cannot push – use a fine-grained token / GitHub App with "Contents: read & write" and "Pull requests: read & write"');
      if (!h.baseBranch) hints.push(`Base branch "${config.github.baseBranch}" does not exist – create it or set GITHUB_APIM_BASE_BRANCH`);
      if (h.missingPipelines.length) {
        const files = h.missingPipelines.map((k) => (k.startsWith('scripts/') ? `ci/${k}` : `ci/Jenkinsfile.${k}`));
        hints.push(`${files.join(', ')} missing on ${config.github.baseBranch} – run "npm run bootstrap:apim" and merge the PR`);
      }
      if (config.jenkins.manualPipelines && !h.baseIsDefault) {
        hints.push(`Info: portal PRs target "${config.github.baseBranch}"; production releases deploy only from the default branch "${h.defaultBranch}", so promote ${config.github.baseBranch} → ${h.defaultBranch} before running a …-prod job`);
      }
      const warn = h.missingPipelines.length > 0;
      return { status: !h.canPush || !h.baseBranch ? 'FAIL' : warn ? 'WARN' : 'OK', message: `${h.fullName}, push=${h.canPush}, default branch=${h.defaultBranch}`, hints };
    }, (e) => [
      ...authHint(e?.status, 'GITHUB_TOKEN is invalid or lacks access to the repository (for org repos with SSO, authorise the token for the org)'),
      ...(e?.status === 404 ? ['Repository not found – check GITHUB_APIM_OWNER / GITHUB_APIM_REPO and that the token can see it'] : []),
      'For GitHub Enterprise set GITHUB_API_URL=https://<host>/api/v3',
    ]),

    run('Jenkins', 'jenkins', async () => {
      const h = await jenkinsClient.health();
      const hints: string[] = [];
      if (!h.folder) hints.push(`Folder "${config.jenkins.folder}" not found – create a Folder item with that name (or set JENKINS_FOLDER=)`);
      if (config.jenkins.manualPipelines && h.misplacedJobs.length) {
        hints.push(`${h.misplacedJobs.length} manual job(s) are still directly in "${config.jenkins.folder}", e.g. ${h.misplacedJobs[0]} – move …-branch jobs to "${config.jenkins.branchFolder || config.jenkins.folder}" and …-prod jobs to "${config.jenkins.prodFolder || config.jenkins.folder}" (Jenkins: job > Move)`);
      }
      if (!h.truststoreJob) hints.push(`Job "${config.jenkins.truststoreJob}" not created yet – it is created on first partner onboarding or by "npm run bootstrap:apim"`);
      if (config.jenkins.manualPipelines && config.jenkins.branchPicker === 'auto' && !h.gitParameterPlugin) {
        hints.push('Git Parameter plugin not installed – the manual …-branch jobs use a text box for BRANCH. Install "git-parameter" for a branch dropdown, then re-run a provisioning (or set JENKINS_BRANCH_PICKER=text to silence this)');
      }
      if (config.jenkins.manualPipelines) {
        hints.push('Manual release jobs need: the "Credentials Binding" + Git plugins (gitUsernamePassword), an HTTPS username/token git credential, and the global property APIGEE_PROD_ENV once production is known (Manage Jenkins > System > Global properties)');
      }
      const warn = !h.truststoreJob || (config.jenkins.manualPipelines && h.misplacedJobs.length > 0) || (config.jenkins.manualPipelines && config.jenkins.branchPicker === 'auto' && !h.gitParameterPlugin);
      return {
        status: !h.folder ? 'FAIL' : warn ? 'WARN' : 'OK',
        message: `authenticated as ${h.user}; manual release jobs: ${config.jenkins.manualPipelines ? `on (branch picker: ${h.branchPicker}, non-prod: ${config.apigee.nonProdEnvs.join(', ')})` : 'off'}`,
        hints,
      };
    }, (e) => [
      ...authHint(e?.response?.status, 'JENKINS_USER / JENKINS_API_TOKEN rejected – create an API token for the bot user; it needs Job/Create, Job/Configure, Job/Build, Job/Read'),
      'Check JENKINS_URL is reachable from the portal (network / firewall / VPN)',
    ]),

    run('Confluence', 'confluence', async () => {
      const h = await confluenceClient.health();
      return {
        status: h.parent ? 'OK' : 'WARN',
        message: `space ${h.space}${h.parent ? `, parent page "${h.parent}"` : ''}`,
        hints: h.parent ? [] : ['CONFLUENCE_PARENT_PAGE_ID not set – API pages will be created at the space root'],
      };
    }, (e) => [
      ...authHint(e?.response?.status, config.confluence.auth === 'basic'
        ? 'Cloud: CONFLUENCE_USER = account e-mail, CONFLUENCE_API_TOKEN = API token (id.atlassian.com). Data Center: set CONFLUENCE_AUTH=bearer with a personal access token'
        : 'Personal access token rejected or lacks space permissions (add, edit pages)'),
      ...(e?.response?.status === 404 ? ['Space or parent page not found – check CONFLUENCE_SPACE_KEY / CONFLUENCE_PARENT_PAGE_ID; Cloud base URL must end with /wiki'] : []),
    ]),

    run('E-mail (SMTP)', 'mail', async () => {
      const h = await verifyMail();
      return { status: 'OK', message: `${h.host}, from ${h.from}`, hints: [] };
    }, () => ['Check SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD; port 465 uses implicit TLS, 587 STARTTLS']),

    run('YAML generator analyzer', null, async () => {
      if (config.specgen.provider !== 'anthropic')
        return { status: 'OK', message: 'rule-based analyzer (documents stay inside the portal)', hints: ['Set ANTHROPIC_API_KEY to enable the AI analyzer'] };
      const client = new Anthropic({ apiKey: config.specgen.anthropicApiKey });
      await client.messages.create({ model: config.specgen.model, max_tokens: 5, messages: [{ role: 'user', content: 'ping' }] });
      return { status: 'OK', message: `Claude ${config.specgen.model} reachable`, hints: [] };
    }, (e) => [
      ...authHint(e?.status, 'ANTHROPIC_API_KEY is invalid'),
      ...(e?.status === 404 ? [`Model ${config.specgen.model} not available for this key – set SPEC_AI_MODEL`] : []),
      'The portal needs outbound HTTPS to api.anthropic.com (proxy / firewall)',
    ]),
  ]);
  return { mode: config.mockIntegrations ? 'mock' : 'live', mocked: config.mockIntegrations ? 'all' : config.partiallyMocked, checks };
}
