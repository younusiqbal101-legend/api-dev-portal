/**
 * Automation executed after the development reviewer APPROVES a development request.
 * Order follows dependencies: developers/apps -> artifacts in git -> pipelines -> deploy
 * (target server, KVM, shared flows BEFORE the proxy that references them) -> product -> access -> docs -> notify.
 */
import { config } from '../../config';
import { query } from '../../db/pool';
import { registerWorkflow, StepContext } from './engine';
import { devRequestsRepo } from '../devrequests/devRequests.repository';
import { designsRepo } from '../designs/designs.repository';
import { DevRequestConfig } from '../devrequests/devRequest.schema';
import { generateAll } from '../generator';
import { productPayload } from '../generator/configGenerator';
import { frameworkKvms, frameworkSharedFlows } from '../generator/frameworks';
import { newTargetServers, reusedTargetServers } from '../generator/targets';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { githubClient } from '../../integrations/github/github.client';
import { prunePrefixesForProxy } from '../../integrations/github/prune';
import { jenkinsClient, jobName, PipelineKind, ReleaseKind, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { secretService } from '../../integrations/secrets/secret.service';
import { OBS_JOB, observabilityJobParams } from '../observability/observability.service';
import { SEC_JOB, securityJobParams, securityService } from '../security/security.service';
import { DATA_JOB, dataJobParams, dataService } from '../data/data.service';
import { confluenceService } from '../confluence/confluence.service';
import { withConfluenceErrors } from '../confluence/confluence.errors';
import { designInput, designPagesUrl } from '../designs/designs.service';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { logger } from '../../common/logger';
import { relatedBranches } from '../releases/release.related';
import { releaseService } from '../releases/release.service';
import { sqliService } from '../sqli/sqli.service';
import { proxyBundleHash, qualityGates } from '../releases/release.standard';

const ENV = () => config.apigee.devEnv;
/** config folders used by the manual release pipelines: every non-prod environment + prod */
const releaseFolders = () => (config.jenkins.manualPipelines ? [...config.apigee.nonProdEnvs, config.apigee.prodConfigFolder] : []);

async function load(ctx: StepContext) {
  const req = await devRequestsRepo.get(ctx.subjectId);
  if (!req) throw new Error('Development request not found');
  const design = await designsRepo.get(req.design_id);
  const cfg = DevRequestConfig.parse(req.config);
  return { req, design: design!, cfg, branch: `portal/${cfg.proxyName}` };
}

async function runPipeline(kind: PipelineKind, artifact: string, branch: string, artifactPath: string) {
  const job = jobName(kind, artifact);
  const r = await jenkinsClient.runAndWait(job, { BRANCH: branch, ARTIFACT_NAME: artifact, ARTIFACT_PATH: artifactPath, APIGEE_ENV: ENV(), APIGEE_ORG: config.apigee.org, PROXY_SERVICE_ACCOUNT: config.apigee.proxyServiceAccount });
  if (r.result !== 'SUCCESS') throw new Error(`Pipeline ${job} #${r.number} finished with ${r.result} (${r.url})`);
  return r;
}

registerWorkflow({
  kind: 'DEV_REQUEST',
  steps: [
    {
      key: 'VALIDATE',
      title: 'Validate development request',
      run: async (ctx) => {
        const { cfg, design } = await load(ctx);
        if (design.status !== 'APPROVED') throw new Error('Design is no longer approved');
        const missing = await apigeeClient.undeployedSharedFlows(frameworkSharedFlows(cfg), ENV());
        if (missing.length) throw new Error(`Framework shared flow(s) not deployed in ${ENV()}: ${missing.join(', ')} – ask the platform team to deploy them, then retry`);
        // F7: items the request reuses (not created by it) must already exist in the environment
        const notLive: string[] = [];
        for (const t of reusedTargetServers(cfg)) if (!(await apigeeClient.targetServerExists(ENV(), t.serverName))) notLive.push(`target server ${t.serverName}`);
        const reused = [...cfg.kvms.filter((k) => !k.isNew).map((k) => k.name), ...(cfg.target.backendAuthKvm && !cfg.kvms.some((k) => k.name === cfg.target.backendAuthKvm) ? [cfg.target.backendAuthKvm] : [])];
        if (reused.length) {
          const maps = await apigeeClient.listKvms(ENV());
          if (maps) notLive.push(...reused.filter((k) => !maps.includes(k)).map((k) => `KVM ${k}`));
        }
        if (notLive.length) throw new Error(`Not in ${ENV()}: ${notLive.join(', ')}. Mark it as new in the request (the portal creates it) or have it deployed first, then retry.`);
        return { proxyName: cfg.proxyName, environment: ENV() };
      },
    },
    {
      key: 'APIGEE_DEVELOPERS',
      title: 'Create developers / AppGroups in Apigee',
      run: async (ctx) => {
        const { cfg } = await load(ctx);
        const owners: { appName: string; kind: string; id: string; created: boolean }[] = [];
        for (const c of cfg.consumers) {
          if (c.kind === 'DEVELOPER') {
            const r = await apigeeClient.ensureDeveloper({ email: c.developerEmail!, firstName: c.firstName ?? c.consumerName, lastName: c.lastName ?? 'Consumer' });
            owners.push({ appName: c.appName, kind: c.kind, id: r.email, created: r.created });
          } else {
            const r = await apigeeClient.ensureAppGroup(c.appGroupName!, c.consumerName, { consumerType: cfg.consumerType });
            owners.push({ appName: c.appName, kind: c.kind, id: r.name, created: r.created });
          }
        }
        return { owners };
      },
    },
    {
      key: 'APIGEE_APPS',
      title: 'Create Developer / AppGroup apps and store client IDs',
      run: async (ctx) => {
        const { cfg, req } = await load(ctx);
        const apps: Record<string, unknown>[] = [];
        for (const c of cfg.consumers) {
          const owner = (ctx.vars.owners as any[]).find((o) => o.appName === c.appName);
          const cred = await apigeeClient.ensureApp(
            { kind: c.kind, id: owner.id },
            // tenant: F5 analytics dimension / log field (consumer organisation)
            { name: c.appName, callbackUrl: c.callbackUrl, attributes: { tenant: c.consumerName, ...c.attributes, consumerType: cfg.consumerType, ...(c.certFingerprint ? { certFingerprint: c.certFingerprint } : {}) } },
          );
          const secretRef = await secretService.put(`apigee-${ENV()}-${c.appName}-secret`, cred.consumerSecret, { app: c.appName, env: ENV() });
          await query(
            `INSERT INTO consumer_credentials(source, source_id, owner_user_id, consumer_name, developer_email, app_group, app_name, environment, client_id, secret_ref)
             SELECT 'DEV_REQUEST',$1,$2,$3,$4,$5,$6,$7,$8,$9
             WHERE NOT EXISTS (SELECT 1 FROM consumer_credentials WHERE app_name=$6 AND environment=$7)`,
            [req.id, req.assignee_id, c.consumerName, c.developerEmail ?? null, c.appGroupName ?? null, c.appName, ENV(), cred.consumerKey, secretRef],
          );
          apps.push({ appName: c.appName, ownerKind: c.kind, ownerId: owner.id, clientId: cred.consumerKey, secretRef });
        }
        return { apps };
      },
    },
    {
      key: 'GENERATE_ARTIFACTS',
      title: 'Generate proxy, shared flow, target server, KVM, product & README artifacts',
      run: async (ctx) => {
        const { cfg, design, branch } = await load(ctx);
        const files = generateAll({
          config: cfg,
          specJson: design.spec_json,
          env: ENV(),
          meta: { title: design.title, version: design.version, designUrl: `${config.portalBaseUrl}/designs/${design.id}`, devHost: config.apigee.hostnames.dev, branch, portalUrl: config.portalBaseUrl },
          placeholderFolders: releaseFolders(),
        });
        return { artifactCount: files.length, artifacts: files.map((f) => f.path) };
      },
    },
    {
      key: 'GIT_COMMIT',
      title: 'Commit artifacts to the APIM GitHub repository',
      run: async (ctx) => {
        const { cfg, design, branch, req } = await load(ctx);
        const files = generateAll({
          config: cfg,
          specJson: design.spec_json,
          env: ENV(),
          meta: { title: design.title, version: design.version, designUrl: `${config.portalBaseUrl}/designs/${design.id}`, devHost: config.apigee.hostnames.dev, branch, portalUrl: config.portalBaseUrl },
          placeholderFolders: releaseFolders(),
        });
        // F2: the proxy's entry for KVM security-profiles in dev (one file per proxy: no conflicts between branches)
        const registration = await securityService.registrationFor(cfg);
        if (registration) files.push(registration.file);
        // F3: the API's mask set + data class for dev – only once data governance has been deployed to dev (Data Governance → Deployments)
        const dataReg = (await dataService.ready(ENV())) ? await dataService.registrationFor(req.id, cfg.proxyName) : null;
        if (dataReg) files.push(dataReg.file);
        // F8: never commit a secret – the same secret scan as the pipelines' quality gate
        const secrets = qualityGates().scanSecrets(files);
        if (secrets.length)
          throw new Error(`Secret scan: ${secrets.map((x) => `${x.path}:${x.line} (${x.rule})`).join(', ')}. Secrets belong in Secret Manager (secret KVM entry); fix the request and retry.`);
        // the proxy bundle is regenerated completely: remove policy files that are no longer generated
        const commit = await githubClient.commitFiles(branch, files, `feat(${cfg.proxyName}): portal generated artifacts for ${design.name} v${design.version}\n\nDev request: ${req.id}`, {
          prune: prunePrefixesForProxy(cfg.proxyName),
        });
        const bundleHash = proxyBundleHash(cfg.proxyName, Object.fromEntries(files.map((f) => [f.path, f.content])));
        return { branch, commitSha: commit.commitSha, commitUrl: commit.url, bundleHash, dataRegistration: dataReg?.path ?? null };
      },
    },
    {
      key: 'JENKINS_PIPELINES',
      title: 'Create / update Jenkins pipelines',
      run: async (ctx) => {
        const { cfg, branch } = await load(ctx);
        const repo = githubClient.cloneUrl;
        const base = { BRANCH: branch, APIGEE_ENV: ENV(), APIGEE_ORG: config.apigee.org, PROXY_SERVICE_ACCOUNT: config.apigee.proxyServiceAccount };
        const jobs: { job: string; created: boolean }[] = [];
        const upsert = async (kind: PipelineKind, name: string, path: string) => {
          const job = jobName(kind, name);
          jobs.push({ job, created: await jenkinsClient.upsertJob(kind, job, { ...base, ARTIFACT_NAME: name, ARTIFACT_PATH: path }, repo) });
        };
        for (const t of newTargetServers(cfg)) await upsert('targetserver', t.serverName, `targetservers/${ENV()}/${t.serverName}.json`);
        for (const k of cfg.kvms.filter((x) => x.isNew)) {
          // KVM pipeline only created when it does not exist yet
          if (!(await jenkinsClient.jobExists(jobName('kvm', k.name)))) await upsert('kvm', k.name, `kvms/${ENV()}/${k.name}.json`);
        }
        for (const f of frameworkKvms(cfg, ENV()))
          // one job per framework KVM, shared by all APIs; each run passes this API's file as ARTIFACT_PATH
          if (!(await jenkinsClient.jobExists(jobName('kvm', f.kvm)))) await upsert('kvm', f.kvm, f.path);
        for (const p of cfg.propertySets) await upsert('propertyset', p.name, `propertysets/${ENV()}/${p.name}.properties`);
        for (const s of cfg.sharedFlows.newSharedFlows) await upsert('sharedflow', s.name, `sharedflows/${s.name}/sharedflowbundle`);
        await upsert('proxy', cfg.proxyName, `proxies/${cfg.proxyName}/apiproxy`);
        // F5: one observability job for the whole platform; this API's run applies only its dashboard and alerts
        jobs.push({ job: OBS_JOB, created: await jenkinsClient.upsertJob('observability', OBS_JOB, observabilityJobParams(branch, ENV(), `proxy:${cfg.proxyName}`), repo) });
        // F2: one security job for the whole platform; this API's run writes only its own KVM entry
        if (cfg.security.profile) jobs.push({ job: SEC_JOB, created: await jenkinsClient.upsertJob('security', SEC_JOB, securityJobParams(branch, ENV()), repo) });
        // F3: one data governance job for the whole platform; this API's run adds only its mask set and A.<proxy> entry
        if (ctx.vars.dataRegistration) jobs.push({ job: DATA_JOB, created: await jenkinsClient.upsertJob('datagov', DATA_JOB, dataJobParams(branch, ENV()), repo) });

        // manual release jobs (release-prod from the default branch, release-nonprod for any branch to non-prod).
        // Created / refreshed here, but NEVER triggered by the portal.
        const releaseJobs: { job: string; created: boolean }[] = [];
        if (config.jenkins.manualPipelines) {
          const defaultBranch = await githubClient.defaultBranch();
          const release = async (kind: ReleaseKind, name: string) => releaseJobs.push(...(await jenkinsClient.upsertReleaseJobs(kind, name, repo, defaultBranch, await relatedBranches(kind, name))));
          for (const t of newTargetServers(cfg)) await release('targetserver', t.serverName);
          // also when the jobs exist: the branch job then lists this API's branch as well
          for (const k of cfg.kvms.filter((x) => x.isNew)) await release('kvm', k.name);
          // framework KVMs with a file per environment (target-responses, target-auth): one pair of jobs, shared by all APIs
          for (const f of frameworkKvms(cfg, ENV()).filter((x) => x.release))
            if (!(await jenkinsClient.jobExists(releaseJobName('kvm', f.kvm, 'prod')))) await release('kvm', f.kvm);
          for (const p of cfg.propertySets) await release('propertyset', p.name);
          for (const s of cfg.sharedFlows.newSharedFlows) await release('sharedflow', s.name);
          await release('proxy', cfg.proxyName);
        }
        return { jobs, releaseJobs };
      },
    },
    {
      key: 'DEPLOY_TARGET_SERVER',
      title: 'Deploy target servers to dev',
      skip: async (ctx) => newTargetServers((await load(ctx)).cfg).length === 0,
      run: async (ctx) => {
        const { cfg, branch } = await load(ctx);
        // one pipeline per server (upsert – a resumed run re-applies the same files)
        const builds: string[] = [];
        for (const t of newTargetServers(cfg)) builds.push((await runPipeline('targetserver', t.serverName, branch, `targetservers/${ENV()}/${t.serverName}.json`)).url);
        return { targetServerBuild: builds[0], targetServerBuilds: builds };
      },
    },
    {
      key: 'DEPLOY_KVMS',
      title: 'Create / update KVMs in dev',
      skip: async (ctx) => {
        const { cfg } = await load(ctx);
        return cfg.kvms.length === 0 && frameworkKvms(cfg, ENV()).length === 0;
      },
      run: async (ctx) => {
        const { cfg, branch } = await load(ctx);
        const builds: string[] = [];
        for (const k of cfg.kvms) builds.push((await runPipeline('kvm', k.name, branch, `kvms/${ENV()}/${k.name}.json`)).url);
        for (const f of frameworkKvms(cfg, ENV())) builds.push((await runPipeline('kvm', f.kvm, branch, f.path)).url);
        return { kvmBuilds: builds };
      },
    },
    {
      key: 'DEPLOY_PROPERTY_SETS',
      title: 'Create / update property sets in dev (F7)',
      skip: async (ctx) => (await load(ctx)).cfg.propertySets.length === 0,
      run: async (ctx) => {
        const { cfg, branch } = await load(ctx);
        if (!(await githubClient.fileExists('ci/Jenkinsfile.propertyset', branch)))
          throw new Error('ci/Jenkinsfile.propertyset is not in the APIM repo yet. Run "npm run bootstrap:apim", merge its pull request, then retry.');
        const builds: string[] = [];
        for (const p of cfg.propertySets) builds.push((await runPipeline('propertyset', p.name, branch, `propertysets/${ENV()}/${p.name}.properties`)).url);
        return { propertySetBuilds: builds };
      },
    },
    {
      key: 'DEPLOY_SHARED_FLOWS',
      title: 'Deploy new shared flows to dev',
      skip: async (ctx) => (await load(ctx)).cfg.sharedFlows.newSharedFlows.length === 0,
      run: async (ctx) => {
        const { cfg, branch } = await load(ctx);
        const builds: string[] = [];
        for (const s of cfg.sharedFlows.newSharedFlows) builds.push((await runPipeline('sharedflow', s.name, branch, `sharedflows/${s.name}/sharedflowbundle`)).url);
        return { sharedFlowBuilds: builds };
      },
    },
    {
      key: 'SECURITY_REGISTER',
      title: 'Register the security profile of the proxy in dev (F2)',
      skip: async (ctx) => !(await load(ctx)).cfg.security.profile,
      run: async (ctx) => {
        const { cfg, branch, req } = await load(ctx);
        const reg = await securityService.registrationFor(cfg);
        if (!reg) return {};
        await githubClient.updateFromBase(branch);
        if (!(await githubClient.fileExists('ci/Jenkinsfile.security', branch)))
          throw new Error(
            `ci/Jenkinsfile.security is not in the APIM repo branch ${config.github.baseBranch} yet. Run "npm run bootstrap:apim", merge its pull request, ` +
              'deploy the security baseline (Security → Deployments), then retry.',
          );
        let buildUrl: string | null = null;
        try {
          const r = await jenkinsClient.runAndWait(SEC_JOB, securityJobParams(branch, ENV(), reg.path));
          buildUrl = r.url;
          if (r.result !== 'SUCCESS') throw new Error(`Pipeline ${SEC_JOB} #${r.number} finished with ${r.result} (${r.url})`);
          const readback = await securityService.verify(ENV(), reg.content);
          await securityService.recordRegistration({ devRequestId: req.id, proxyName: cfg.proxyName, path: reg.path, content: reg.content, branch, commitSha: ctx.vars.commitSha, buildUrl, status: 'SUCCEEDED', readback, userId: req.assignee_id });
          return { securityBuild: r.url, securityRegistration: reg.path, securityProfile: cfg.security.profile };
        } catch (e: any) {
          await securityService
            .recordRegistration({ devRequestId: req.id, proxyName: cfg.proxyName, path: reg.path, content: reg.content, branch, commitSha: ctx.vars.commitSha, buildUrl, status: 'FAILED', error: e.message, userId: req.assignee_id })
            .catch(() => null);
          throw e;
        }
      },
    },
    {
      key: 'DATA_REGISTER',
      title: 'Register the mask set and data class of the API in dev (F3)',
      // skipped until data governance has been deployed to dev once (the next environment deployment then includes this API)
      skip: async (ctx) => !ctx.vars.dataRegistration,
      run: async (ctx) => {
        const { cfg, branch, req } = await load(ctx);
        const reg = await dataService.registrationFor(req.id, cfg.proxyName);
        await githubClient.updateFromBase(branch);
        if (!(await githubClient.fileExists('ci/Jenkinsfile.datagov', branch)))
          throw new Error(
            `ci/Jenkinsfile.datagov is not in the APIM repo branch ${config.github.baseBranch} yet. Run "npm run bootstrap:apim", merge its pull request, then retry.`,
          );
        let buildUrl: string | null = null;
        const base = { devRequestId: req.id, proxyName: cfg.proxyName, path: reg.path, content: reg.content, masked: reg.masked, branch, commitSha: ctx.vars.commitSha, userId: req.assignee_id };
        try {
          const r = await jenkinsClient.runAndWait(DATA_JOB, dataJobParams(branch, ENV(), reg.path));
          buildUrl = r.url;
          if (r.result !== 'SUCCESS') throw new Error(`Pipeline ${DATA_JOB} #${r.number} finished with ${r.result} (${r.url})`);
          const readback = await dataService.verify(ENV(), reg.content);
          await dataService.recordRegistration({ ...base, buildUrl, status: 'SUCCEEDED', readback });
          return { dataBuild: r.url, dataClass: reg.apiClass, masked: reg.masked };
        } catch (e: any) {
          await dataService.recordRegistration({ ...base, buildUrl, status: 'FAILED', error: e.message }).catch(() => null);
          throw e;
        }
      },
    },
    {
      key: 'DEPLOY_PROXY',
      title: 'Deploy API proxy to dev',
      run: async (ctx) => {
        const { cfg, branch } = await load(ctx);
        const r = await runPipeline('proxy', cfg.proxyName, branch, `proxies/${cfg.proxyName}/apiproxy`);
        const dep = await apigeeClient.getProxyDeployment(cfg.proxyName, ENV());
        // F8: the pipeline's release record (revision, bundle hash, gate result) is in the build description
        const rec = qualityGates().parseRecord(r.description);
        return { proxyBuild: r.url, proxyBuildNumber: r.number, proxyBuildDescription: r.description ?? null, proxyRevision: rec?.rev ?? dep.revision ?? 'unknown' };
      },
    },
    {
      key: 'OBSERVABILITY_MONITORING',
      title: 'Create / update the API dashboard and alerts (F5)',
      // never blocks the delivery of the API: a missing IAM role or Jenkinsfile only produces a warning to fix later
      run: async (ctx) => {
        const { cfg, branch } = await load(ctx);
        try {
          if (!(await githubClient.fileExists('ci/Jenkinsfile.observability', branch)))
            return { monitoringWarning: 'ci/Jenkinsfile.observability is not on the branch yet (run npm run bootstrap:apim and merge). Dashboard and alerts are applied at the next observability deployment.' };
          const r = await jenkinsClient.runAndWait(OBS_JOB, observabilityJobParams(branch, ENV(), `proxy:${cfg.proxyName}`));
          if (r.result !== 'SUCCESS') return { monitoringWarning: `${OBS_JOB} #${r.number} finished with ${r.result} (${r.url}). Dashboard and alerts are applied at the next observability deployment.` };
          return { monitoringBuild: r.url };
        } catch (e: any) {
          return { monitoringWarning: `Dashboard and alerts not applied: ${e?.message ?? e}` };
        }
      },
    },
    {
      key: 'APIGEE_PRODUCT',
      title: 'Create / update API product',
      run: async (ctx) => {
        const { cfg, design } = await load(ctx);
        await apigeeClient.upsertProduct(productPayload(cfg, design.spec_json));
        return { productName: cfg.product.name };
      },
    },
    {
      key: 'GRANT_PRODUCT_ACCESS',
      title: 'Grant apps access to the API product',
      run: async (ctx) => {
        const { cfg } = await load(ctx);
        for (const a of ctx.vars.apps as any[]) {
          await apigeeClient.addProductsToAppKey({ kind: a.ownerKind, id: a.ownerId }, a.appName, a.clientId, [cfg.product.name]);
          await query(`UPDATE consumer_credentials SET api_products = array(SELECT DISTINCT unnest(api_products || $2::text[])) WHERE client_id=$1`, [a.clientId, [cfg.product.name]]);
        }
        return {};
      },
    },
    {
      key: 'CONFLUENCE_UPDATE',
      title: 'Publish the developer pages in Confluence',
      // only for APIs the designer published to Confluence; the developer can publish them later from the request
      skip: async (ctx) => !((await load(ctx)).design.published_targets ?? []).includes('CONFLUENCE'),
      run: async (ctx) => {
        const { cfg, design, branch, req } = await load(ctx);
        const input = designInput(design);
        // Same clear Confluence messages as the manual publish path (token / access / unreachable); the engine
        // surfaces a thrown message as "Publish the developer pages in Confluence: <message>".
        const pages = await withConfluenceErrors(
          () =>
            confluenceService.publishDeveloper(input, cfg, {
              environment: ENV(), revision: ctx.vars.proxyRevision ? String(ctx.vars.proxyRevision) : null, branch, designUrl: input.designUrl,
              requestUrl: `${config.portalBaseUrl}/dev-requests/${req.id}`, designPagesUrl: designPagesUrl(design.confluence),
            }),
          { devRequestId: req.id, designId: design.id },
        );
        await designsRepo.setConfluence(design.id, 'DEVELOPER', pages);
        return { confluenceUrl: pages.url };
      },
    },
    {
      key: 'RECORD_DEPLOYMENT',
      title: 'Record deployment & open pull request',
      run: async (ctx) => {
        const { cfg, design, branch, req } = await load(ctx);
        await query(
          `INSERT INTO api_deployments(design_id, dev_request_id, proxy_name, base_path, environment, revision, product_name, git_commit)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (proxy_name, environment) DO UPDATE SET revision=EXCLUDED.revision, git_commit=EXCLUDED.git_commit, deployed_at=now(),
             design_id=EXCLUDED.design_id, dev_request_id=EXCLUDED.dev_request_id, product_name=EXCLUDED.product_name`,
          [design.id, req.id, cfg.proxyName, cfg.basePath, ENV(), ctx.vars.proxyRevision, cfg.product.name, ctx.vars.commitSha],
        );
        // F8 release record of the dev deployment (environment name as the portal knows it)
        await releaseService.recordProvisioning({
          proxy: cfg.proxyName,
          environment: ENV(),
          revision: String(ctx.vars.proxyRevision),
          build: { job: jobName('proxy', cfg.proxyName), number: ctx.vars.proxyBuildNumber ?? 0, url: ctx.vars.proxyBuild, description: ctx.vars.proxyBuildDescription },
          commit: ctx.vars.commitSha ?? null,
          generatedHash: ctx.vars.bundleHash ?? null,
          userId: req.assignee_id ?? null,
        }).catch((e) => logger.warn({ err: e?.message, proxy: cfg.proxyName }, 'release record not written'));
        const prUrl = await githubClient.ensurePullRequest(branch, `${cfg.proxyName}: ${design.title} v${design.version}`, `Generated by API Developer Portal.\n\nDeployed to **${ENV()}** (revision ${ctx.vars.proxyRevision}).`);
        return { pullRequestUrl: prUrl };
      },
    },
  ],
  onSuccess: async (ctx) => {
    const req = await devRequestsRepo.setStatus(ctx.subjectId, 'DEPLOYED_DEV');
    await audit(null, 'PROVISIONING_SUCCEEDED', 'dev_request', ctx.subjectId, { runId: ctx.runId });
    // SQL injection protection: the reviewed settings of the request become the proxy's approved settings, live in dev
    await sqliService.recordProvisioned((await load(ctx)).cfg, req?.assignee_id ?? null).catch((e) => logger.warn({ err: e?.message, proxy: ctx.vars.proxyName }, 'SQL injection settings not recorded'));
    await notify(
      req!.assignee_id,
      `Deployed to ${ENV()}: ${ctx.vars.proxyName}`,
      `All artifacts were generated and deployed to ${ENV()}. Branch ${ctx.vars.branch} is ready for further modification. PR: ${ctx.vars.pullRequestUrl}`,
      `/dev-requests/${ctx.subjectId}`,
    );
  },
  onFailure: async (ctx, error) => {
    const req = await devRequestsRepo.setStatus(ctx.subjectId, 'FAILED');
    await audit(null, 'PROVISIONING_FAILED', 'dev_request', ctx.subjectId, { runId: ctx.runId, error: error.message });
    await notify(req!.assignee_id, `Provisioning failed: ${ctx.vars.proxyName ?? ''}`, error.message, `/dev-requests/${ctx.subjectId}`);
  },
});
