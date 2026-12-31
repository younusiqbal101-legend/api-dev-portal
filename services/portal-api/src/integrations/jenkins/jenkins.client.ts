/**
 * Jenkins REST client: creates parameterised "Pipeline from SCM" jobs pointing at the
 * Jenkinsfiles stored in the APIM repo (ci/Jenkinsfile.*), triggers builds and waits for the result.
 * Auth uses user + API token (CSRF crumb not required for API-token auth on Jenkins >= 2.96).
 */
import crypto from 'node:crypto';
import axios, { AxiosInstance } from 'axios';
import { config, isMock } from '../../config';
import { logger } from '../../common/logger';
import { esc } from '../../modules/generator/xml';
import { branchFilter, releaseBranchPattern, type RelatedBranches } from './releaseBranches';

export type PipelineKind =
  | 'proxy' | 'sharedflow' | 'targetserver' | 'kvm' | 'propertyset' | 'truststore' | 'errors' | 'traffic' | 'observability' | 'config'
  // F2: apigee-security-platform (KVM security-profiles)
  | 'security'
  // F3: apigee-datagov-platform (environment debug mask + KVM data-governance)
  | 'datagov'
  // F8: deploy an existing revision (apigee-promote-platform, apigee-rollback-platform)
  | 'promote' | 'rollback';

export interface BuildResult {
  job: string;
  number: number;
  result: 'SUCCESS' | 'FAILURE' | 'ABORTED' | 'UNSTABLE' | string;
  url: string;
  /** build description; F8 pipelines put their release record line here */
  description?: string | null;
}

/** A finished or running build of a job (F8 release records are read from the descriptions). */
export interface BuildInfo {
  number: number;
  result: string | null;
  building: boolean;
  description: string | null;
  url: string;
  timestamp: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function jobName(kind: PipelineKind, artifact: string) {
  if (kind === 'truststore') return config.jenkins.truststoreJob; // one shared job for all certificates
  return `apigee-${kind}-${artifact}`;
}

/**
 * Kinds that get the manual release jobs. truststore stays portal-driven; config (F7, apigee-config-platform) applies
 * non-production only – production configuration goes through the per-item targetserver / kvm / propertyset -prod jobs.
 */
export type ReleaseKind = Exclude<PipelineKind, 'truststore' | 'config' | 'promote' | 'rollback'>;
export type ReleaseMode = 'prod' | 'branch';

/**
 * Jobs are named apigee-<kind>-<artifact> in every folder; the folder says what a job is for. In the portal a manual job is
 * always written with its folder, e.g. release-prod/apigee-proxy-orders-v1 (JENKINS_PROD_FOLDER) or
 * release-nonprod/apigee-proxy-orders-v1 (JENKINS_BRANCH_FOLDER); a name without a folder is the job the portal runs
 * (JENKINS_PORTAL_FOLDER). The release Jenkinsfiles read the kind and artifact from JOB_BASE_NAME.
 */
export function releaseJobName(kind: ReleaseKind, artifact: string, mode: ReleaseMode) {
  return manualJob(`apigee-${kind}-${artifact}`, mode);
}

/** A job name in the folder of the manual production or branch jobs. */
export const manualJob = (name: string, mode: ReleaseMode) => `${mode === 'prod' ? config.jenkins.prodFolder : config.jenkins.branchFolder}/${name}`;

/** True for the manual production jobs. */
export const isProdJob = (job: string) => job.startsWith(`${config.jenkins.prodFolder}/`);

export function folderXml(description: string) {
  return `<?xml version='1.1' encoding='UTF-8'?>
<com.cloudbees.hudson.plugins.folder.Folder plugin="cloudbees-folder">
  <description>${esc(description)}</description>
</com.cloudbees.hudson.plugins.folder.Folder>`;
}

export type ParamDef =
  | { type: 'string'; name: string; value: string; description?: string }
  | { type: 'boolean'; name: string; value: boolean; description?: string }
  | { type: 'choice'; name: string; choices: string[]; description?: string }
  | { type: 'gitBranch'; name: string; defaultBranch: string; filter: string; description?: string };

function paramXml(p: ParamDef): string {
  const desc = `<description>${esc(p.description ?? '')}</description>`;
  switch (p.type) {
    case 'string':
      return `<hudson.model.StringParameterDefinition><name>${esc(p.name)}</name>${desc}<defaultValue>${esc(p.value)}</defaultValue><trim>true</trim></hudson.model.StringParameterDefinition>`;
    case 'boolean':
      return `<hudson.model.BooleanParameterDefinition><name>${esc(p.name)}</name>${desc}<defaultValue>${p.value}</defaultValue></hudson.model.BooleanParameterDefinition>`;
    case 'choice':
      return `<hudson.model.ChoiceParameterDefinition><name>${esc(p.name)}</name>${desc}<choices class="java.util.Arrays$ArrayList"><a class="string-array">${p.choices
        .map((c) => `<string>${esc(c)}</string>`)
        .join('')}</a></choices></hudson.model.ChoiceParameterDefinition>`;
    case 'gitBranch':
      // Git Parameter plugin: lists the matching branches (git ls-remote) every time "Build with Parameters" opens
      return `<net.uaznia.lukanus.hudson.plugins.gitparameter.GitParameterDefinition plugin="git-parameter"><name>${esc(p.name)}</name>${desc}<uuid>${crypto.randomUUID()}</uuid><type>PT_BRANCH</type><branch></branch><tagFilter>*</tagFilter><branchFilter>${esc(p.filter)}</branchFilter><sortMode>ASCENDING_SMART</sortMode><defaultValue>${esc(p.defaultBranch)}</defaultValue><selectedValue>DEFAULT</selectedValue><quickFilterEnabled>true</quickFilterEnabled><listSize>15</listSize><requiredParameter>true</requiredParameter></net.uaznia.lukanus.hudson.plugins.gitparameter.GitParameterDefinition>`;
  }
}

/** Pipeline-from-SCM job. No <triggers>: jobs only run when started (by the portal or by hand). */
export function pipelineJobXml(opts: { description: string; params: ParamDef[]; repoUrl: string; branchSpec: string; scriptPath: string }) {
  const p = opts.params.map((x) => `        ${paramXml(x)}`).join('\n');
  return `<?xml version='1.1' encoding='UTF-8'?>
<flow-definition plugin="workflow-job">
  <description>${esc(opts.description)}</description>
  <keepDependencies>false</keepDependencies>
  <properties>
    <jenkins.model.BuildDiscarderProperty><strategy class="hudson.tasks.LogRotator"><daysToKeep>-1</daysToKeep><numToKeep>30</numToKeep><artifactDaysToKeep>-1</artifactDaysToKeep><artifactNumToKeep>-1</artifactNumToKeep></strategy></jenkins.model.BuildDiscarderProperty>
    <hudson.model.ParametersDefinitionProperty>
      <parameterDefinitions>
${p}
      </parameterDefinitions>
    </hudson.model.ParametersDefinitionProperty>
  </properties>
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsScmFlowDefinition" plugin="workflow-cps">
    <scm class="hudson.plugins.git.GitSCM" plugin="git">
      <configVersion>2</configVersion>
      <userRemoteConfigs>
        <hudson.plugins.git.UserRemoteConfig>
          <url>${esc(opts.repoUrl)}</url>
          <credentialsId>${esc(config.jenkins.gitCredentialsId)}</credentialsId>
        </hudson.plugins.git.UserRemoteConfig>
      </userRemoteConfigs>
      <branches><hudson.plugins.git.BranchSpec><name>${esc(opts.branchSpec)}</name></hudson.plugins.git.BranchSpec></branches>
    </scm>
    <scriptPath>${esc(opts.scriptPath)}</scriptPath>
    <lightweight>false</lightweight>
  </definition>
  <disabled>false</disabled>
</flow-definition>`;
}

function jobConfigXml(kind: PipelineKind, params: Record<string, string>, repoUrl: string) {
  return pipelineJobXml({
    description: `Generated by API Developer Portal – Apigee ${kind} pipeline. Do not edit in Jenkins UI.`,
    params: Object.entries(params).map(([name, value]) => ({ type: 'string' as const, name, value })),
    repoUrl,
    branchSpec: '*/${BRANCH}',
    scriptPath: `ci/Jenkinsfile.${kind}`,
  });
}

/** Manual release jobs. Kind/artifact are encoded in the job name, the branch/environment rules live in the Jenkinsfile. */
export function releaseJobXml(
  mode: ReleaseMode,
  kind: ReleaseKind,
  artifact: string,
  opts: { repoUrl: string; defaultBranch: string; nonProdEnvs: string[]; branchPicker: 'dropdown' | 'text'; related?: RelatedBranches },
) {
  const common: ParamDef[] = [
    { type: 'string', name: 'APIGEE_ORG', value: config.apigee.org, description: 'Apigee org (prod uses the APIGEE_PROD_ORG global property when set)' },
    { type: 'string', name: 'PROXY_SERVICE_ACCOUNT', value: config.apigee.proxyServiceAccount, description: 'Runtime service account for proxies / shared flows (optional)' },
    { type: 'string', name: 'GIT_CREDENTIALS_ID', value: config.jenkins.gitCredentialsId, description: 'Jenkins credential used to check the remote branch head' },
  ];
  const prune: ParamDef[] =
    kind === 'kvm'
      ? [{ type: 'boolean', name: 'PRUNE_ENTRIES', value: false, description: 'Also DELETE entries that exist in Apigee but are no longer in the KVM file' }]
      : [];
  if (mode === 'prod') {
    return pipelineJobXml({
      description:
        `MANUAL production release of ${kind} '${artifact}'. Always deploys the latest commit of the default branch ` +
        `'${opts.defaultBranch}' to the environment in the APIGEE_PROD_ENV global property, after approval. Created by the API Developer Portal; never triggered automatically.`,
      params: [...prune, ...common],
      repoUrl: opts.repoUrl,
      branchSpec: `*/${opts.defaultBranch}`,
      scriptPath: 'ci/Jenkinsfile.release-prod',
    });
  }
  const branchParam: ParamDef =
    opts.branchPicker === 'dropdown'
      ? {
          type: 'gitBranch', name: 'BRANCH', defaultBranch: opts.defaultBranch, filter: branchFilter(releaseBranchPattern(kind, artifact, opts.defaultBranch, opts.related)),
          description: `Branch to deploy (latest commit). Listed: the default branch and the branches of ${artifact}`,
        }
      : { type: 'string', name: 'BRANCH', value: opts.defaultBranch, description: 'Branch to deploy (latest commit), e.g. feature/new-resource' };
  return pipelineJobXml({
    description:
      `MANUAL release of ${kind} '${artifact}' from any branch to a non-production environment. Always deploys the latest commit ` +
      `of the chosen branch. Created by the API Developer Portal; never triggered automatically.`,
    params: [branchParam, { type: 'choice', name: 'TARGET_ENV', choices: opts.nonProdEnvs, description: 'Non-production environment' }, ...prune, ...common],
    repoUrl: opts.repoUrl,
    branchSpec: '*/${BRANCH}',
    scriptPath: 'ci/Jenkinsfile.release-branch',
  });
}

/**
 * F8: manual PRODUCTION rollback job (release-prod/apigee-rollback-platform, ci/Jenkinsfile.rollback). Never triggered by the portal:
 * the portal shows the parameters, a person starts it and approves it in Jenkins.
 */
export function rollbackProdJobXml(repoUrl: string, defaultBranch: string) {
  return pipelineJobXml({
    description:
      'MANUAL production ROLLBACK of a proxy or shared flow to an earlier revision (nothing is rebuilt). Uses the production settings ' +
      '(APIGEE_PROD_ENV …) and asks for approval. Created by the API Developer Portal; never triggered automatically.',
    params: [
      { type: 'choice', name: 'ARTIFACT_KIND', choices: ['proxy', 'sharedflow'], description: 'proxy or shared flow' },
      { type: 'string', name: 'ARTIFACT_NAME', value: '', description: 'Proxy / shared flow name' },
      { type: 'string', name: 'REVISION', value: '', description: 'Revision to roll back to (shown in the portal: Releases → API)' },
      // only the production job has this parameter: the pipeline recognises a production rollback by it
      { type: 'string', name: 'CHANGE_TICKET', value: '', description: 'Change / incident ticket (required)' },
      { type: 'string', name: 'REQUEST_ID', value: '', description: 'Portal rollback request (optional)' },
      { type: 'string', name: 'APIGEE_ORG', value: config.apigee.org, description: 'Apigee org (APIGEE_PROD_ORG wins when set)' },
      { type: 'string', name: 'PROXY_SERVICE_ACCOUNT', value: config.apigee.proxyServiceAccount, description: 'Runtime service account (APIGEE_PROD_PROXY_SERVICE_ACCOUNT wins)' },
    ],
    repoUrl,
    branchSpec: `*/${defaultBranch}`,
    scriptPath: 'ci/Jenkinsfile.rollback',
  });
}

/** charset must be explicit: the XML contains non-ASCII characters (e.g. the en dash in the description) */
const XML_HEADERS = { 'Content-Type': 'application/xml; charset=UTF-8' };

export class JenkinsClient {
  private http: AxiosInstance = axios.create({
    baseURL: config.jenkins.url,
    auth: { username: config.jenkins.user, password: config.jenkins.token },
    timeout: 30000,
  });
  private folderPath = config.jenkins.folder ? `/job/${encodeURIComponent(config.jenkins.folder)}` : '';

  /** Path of a job: "<folder>/<name>" for a manual job, "<name>" for a job the portal runs (JENKINS_PORTAL_FOLDER). */
  private jobPath(job: string): string {
    const full = job.includes('/') || !config.jenkins.portalFolder ? job : `${config.jenkins.portalFolder}/${job}`;
    return this.itemPath(full);
  }

  /** Path of an item (folder or job) below JENKINS_FOLDER. */
  private itemPath(item: string): string {
    return this.folderPath + item.split('/').map((s) => `/job/${encodeURIComponent(s)}`).join('');
  }

  /**
   * Jenkins returns absolute URLs (queue item, build) based on its own "Jenkins URL" setting, which can differ from
   * JENKINS_URL (http vs https, internal vs external host, reverse proxy). Keep only the path relative to our base URL.
   */
  private relPath(absolute: string): string {
    const basePath = new URL(config.jenkins.url).pathname.replace(/\/$/, '');
    let p = new URL(absolute, config.jenkins.url).pathname;
    if (basePath && p.startsWith(basePath)) p = p.slice(basePath.length);
    return p.endsWith('/') ? p : `${p}/`;
  }

  /** Connectivity / permission check used by the integration health page. */
  async health() {
    const { data: me } = await this.http.get('/me/api/json');
    let folder = true;
    let misplacedJobs: string[] = [];
    if (this.folderPath) {
      try {
        const { data } = await this.http.get(`${this.folderPath}/api/json`, { params: { tree: 'jobs[name,description]' } });
        // the portal's jobs still directly in JENKINS_FOLDER although they have a folder of their own
        misplacedJobs = ((data.jobs ?? []) as { name: string; description?: string | null }[])
          .filter((j) => j.description?.startsWith('MANUAL') || (j.description?.startsWith('Generated by API Developer Portal') && config.jenkins.portalFolder))
          .map((j) => j.name);
      } catch (e: any) {
        if (e.response?.status !== 404) throw e;
        folder = false;
      }
    }
    const truststoreJob = folder ? await this.jobExists(config.jenkins.truststoreJob) : false;
    const gitParameterPlugin = await this.hasPlugin('git-parameter');
    return { user: me.id as string, folder, truststoreJob, gitParameterPlugin, branchPicker: await this.branchPicker(), misplacedJobs };
  }

  /** true when the plugin is installed and active (needs Overall/Read; false if the plugin list cannot be read). */
  async hasPlugin(shortName: string): Promise<boolean> {
    if (isMock('jenkins')) return true;
    try {
      const { data } = await this.http.get('/pluginManager/api/json', { params: { depth: 1, tree: 'plugins[shortName,active]' } });
      return (data.plugins ?? []).some((p: any) => p.shortName === shortName && p.active);
    } catch (e: any) {
      logger.warn({ err: e.message }, 'cannot read Jenkins plugin list – assuming plugin is missing');
      return false;
    }
  }

  /** Branch selection used by the manual branch job: explicit setting, or dropdown when the Git Parameter plugin is installed. */
  async branchPicker(): Promise<'dropdown' | 'text'> {
    if (config.jenkins.branchPicker !== 'auto') return config.jenkins.branchPicker;
    return (await this.hasPlugin('git-parameter')) ? 'dropdown' : 'text';
  }

  async jobExists(job: string) {
    if (isMock('jenkins')) return false;
    return this.itemExists(this.jobPath(job));
  }

  private async itemExists(path: string) {
    try {
      await this.http.get(`${path}/api/json`);
      return true;
    } catch (e: any) {
      if (e.response?.status === 404) return false;
      throw e;
    }
  }

  /** Creates a job the portal runs, or updates its config when it already exists (always in JENKINS_PORTAL_FOLDER). Returns true if newly created. */
  async upsertJob(kind: PipelineKind, name: string, params: Record<string, string>, repoUrl: string): Promise<boolean> {
    return this.upsertJobXml(name, jobConfigXml(kind, params, repoUrl));
  }

  /** Creates or updates the manual production and branch jobs of one artifact. They are never triggered by the portal. */
  async upsertReleaseJobs(kind: ReleaseKind, artifact: string, repoUrl: string, defaultBranch: string, related: RelatedBranches = {}) {
    const branchPicker = await this.branchPicker();
    const out: { job: string; created: boolean }[] = [];
    for (const mode of ['prod', 'branch'] as const) {
      const job = releaseJobName(kind, artifact, mode);
      const xml = releaseJobXml(mode, kind, artifact, { repoUrl, defaultBranch, nonProdEnvs: config.apigee.nonProdEnvs, branchPicker, related });
      out.push({ job, created: await this.upsertJobXml(job, xml) });
    }
    return out;
  }

  /** F8: creates or updates the manual production rollback job (release-prod/apigee-rollback-platform). */
  async upsertRollbackProdJob(name: string, repoUrl: string, defaultBranch: string) {
    return this.upsertJobXml(name, rollbackProdJobXml(repoUrl, defaultBranch));
  }

  /** F8: the latest builds of a job, newest first ([] when the job does not exist, or in mock mode). */
  async recentBuilds(name: string, limit = 25): Promise<BuildInfo[]> {
    if (isMock('jenkins')) return [];
    try {
      const { data } = await this.http.get(`${this.jobPath(name)}/api/json`, {
        params: { tree: `builds[number,result,building,description,timestamp]{0,${Math.max(1, Math.min(limit, 100))}}` },
      });
      const base = `${config.jenkins.url.replace(/\/$/, '')}${this.jobPath(name)}`;
      return ((data.builds ?? []) as any[]).map((b) => ({
        number: b.number, result: b.result ?? null, building: !!b.building, description: b.description ?? null, url: `${base}/${b.number}/`, timestamp: b.timestamp ?? 0,
      }));
    } catch (e: any) {
      if (e.response?.status === 404) return [];
      throw e;
    }
  }

  /** F8: a JSON artifact of a build (gates-report.json), or null when it is not there. */
  async buildArtifactJson(name: string, number: number, file: string): Promise<any | null> {
    if (isMock('jenkins')) return null;
    try {
      const { data } = await this.http.get(`${this.jobPath(name)}/${number}/artifact/${file}`, { responseType: 'json' });
      return typeof data === 'object' ? data : null;
    } catch (e: any) {
      if (e.response?.status === 404) return null;
      throw e;
    }
  }

  /** Creates a folder inside JENKINS_FOLDER when it does not exist yet. */
  private async ensureFolder(folder: string) {
    const path = this.itemPath(folder);
    if (await this.itemExists(path)) return;
    const xml = folderXml(
      folder === config.jenkins.portalFolder
        ? 'Jobs run by the API Developer Portal: deployments to non-production, promotion and rollback. Do not start, rename or move them by hand.'
        : folder === config.jenkins.prodFolder
        ? 'Manual production jobs: default branch only, with approval. Created by the API Developer Portal; never started by it.'
        : 'Manual jobs: any branch to a non-production environment. Created by the API Developer Portal; never started by it.',
    );
    try {
      await this.http.post(`${this.folderPath}/createItem`, xml, { headers: XML_HEADERS, params: { name: folder } });
    } catch (e) {
      if (!(await this.itemExists(path))) throw e; // another run created it in the meantime
    }
  }

  private async upsertJobXml(job: string, xml: string): Promise<boolean> {
    if (isMock('jenkins')) {
      logger.info({ name: job }, '[jenkins:mock] upsert job');
      return true;
    }
    if (await this.jobExists(job)) {
      await this.http.post(`${this.jobPath(job)}/config.xml`, xml, { headers: XML_HEADERS });
      return false;
    }
    const [name, folder = config.jenkins.portalFolder] = job.split('/').reverse();
    if (folder) await this.ensureFolder(folder);
    const parent = folder ? this.itemPath(folder) : this.folderPath;
    await this.http.post(`${parent}/createItem`, xml, { headers: XML_HEADERS, params: { name } });
    return true;
  }

  /** Triggers a build and blocks until it finishes (or times out). Only for jobs the portal runs (JENKINS_PORTAL_FOLDER). */
  async runAndWait(name: string, params: Record<string, string>): Promise<BuildResult> {
    if (isMock('jenkins')) {
      await sleep(300);
      return { job: name, number: 1, result: 'SUCCESS', url: `${config.jenkins.url}/job/${name}/1/` };
    }
    const jobPath = this.jobPath(name);
    const trigger = await this.http.post(`${jobPath}/buildWithParameters`, null, { params });
    const queueLocation: string = trigger.headers.location;
    const queueId = queueLocation?.match(/\/queue\/item\/(\d+)/)?.[1];
    if (!queueId) throw new Error(`Jenkins did not return a queue location for ${name} (check job parameters / permissions)`);
    const deadline = Date.now() + config.jenkins.buildTimeoutSec * 1000;

    // Build the paths ourselves from the job name and build number. Jenkins' own absolute URLs depend on its
    // "Jenkins URL" setting, which may not match JENKINS_URL, so we do not follow them.

    // wait until the queue item becomes a build
    let number = 0;
    while (!number) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${name} to start`);
      await sleep(3000);
      const { data } = await this.http.get(`/queue/item/${queueId}/api/json`);
      if (data.cancelled) throw new Error(`Build of ${name} was cancelled in queue`);
      if (data.executable) number = data.executable.number;
    }
    const buildPath = `${jobPath}/${number}/`;
    const buildUrl = `${config.jenkins.url.replace(/\/$/, '')}${buildPath}`;

    // wait for completion
    for (;;) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${name} #${number}`);
      await sleep(5000);
      const { data } = await this.http.get(`${buildPath}api/json`, { params: { tree: 'building,result,description' } });
      if (!data.building && data.result) return { job: name, number, result: data.result, url: buildUrl, description: data.description ?? null };
    }
  }
}

export const jenkinsClient = new JenkinsClient();
