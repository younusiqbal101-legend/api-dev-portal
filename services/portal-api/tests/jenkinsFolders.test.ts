/**
 * Folders of the Jenkins jobs (JENKINS_BRANCH_FOLDER / JENKINS_PROD_FOLDER / JENKINS_PORTAL_FOLDER), against a small fake
 * Jenkins: a job has the same name in every folder, a manual job is written with its folder.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const jenkins = vi.hoisted(() => ({
  url: '', user: 'bot', token: 't', folder: 'apigee', branchFolder: 'branch', prodFolder: 'production', portalFolder: 'portal', gitCredentialsId: 'github-apim',
  buildTimeoutSec: 60, truststoreJob: 'apigee-truststore', manualPipelines: true, branchPicker: 'text',
}));
vi.mock('../src/config', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/config')>();
  return { ...original, config: { ...original.config, jenkins }, isMock: () => false };
});

import { isProdJob, JenkinsClient, manualJob, releaseJobName } from '../src/integrations/jenkins/jenkins.client';

const REPO = 'https://github.com/acme/apim.git';
/** items by path, e.g. /job/apigee/job/production */
let items: Map<string, string>;
let requests: string[];
let server: http.Server;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      requests.push(`${req.method} ${url.pathname}`);
      const json = (v: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
      const notFound = () => res.writeHead(404).end();
      const m = url.pathname.match(/^(.*)\/(api\/json|createItem|config\.xml|buildWithParameters)$/);
      if (url.pathname === '/me/api/json') return json({ id: 'bot' });
      if (!m || !items.has(m[1])) return notFound();
      const [, path, action] = m;
      if (action === 'createItem') {
        const child = `${path}/job/${url.searchParams.get('name')}`;
        if (items.has(child)) return res.writeHead(400).end();
        items.set(child, body);
        return res.writeHead(200).end();
      }
      if (action === 'config.xml') {
        items.set(path, body);
        return res.writeHead(200).end();
      }
      const jobs = [...items.keys()].filter((k) => k.startsWith(`${path}/job/`) && !k.slice(path.length + 5).includes('/')).map((k) => ({ name: k.slice(path.length + 5), description: items.get(k)!.match(/<description>(.*?)<\/description>/)?.[1] ?? null }));
      return json({ jobs, builds: [{ number: 7, result: 'SUCCESS', building: false, description: null, timestamp: 1 }] });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  jenkins.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  items = new Map([['/job/apigee', '']]);
  requests = [];
  jenkins.portalFolder = 'portal';
});

const paths = () => [...items.keys()].sort();
const ROLLBACK = 'apigee-rollback-platform';

describe('folders of the Jenkins jobs', () => {
  it('names a manual job with its folder, without an ending', () => {
    expect(releaseJobName('proxy', 'orders-v1', 'prod')).toBe('production/apigee-proxy-orders-v1');
    expect(releaseJobName('proxy', 'orders-v1', 'branch')).toBe('branch/apigee-proxy-orders-v1');
    expect(manualJob(ROLLBACK, 'prod')).toBe('production/apigee-rollback-platform');
    expect(['production/apigee-errors-tag', 'branch/apigee-errors-tag-prod', 'apigee-errors-tag-prod', 'apigee-errors-production'].map(isProdJob)).toEqual([true, false, false, false]);
  });

  it('keeps the three jobs of one artifact apart although they have the same name', async () => {
    const client = new JenkinsClient();
    await client.upsertJob('proxy', 'apigee-proxy-orders-v1', {}, REPO);
    expect(await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main')).toEqual([
      { job: 'production/apigee-proxy-orders-v1', created: true },
      { job: 'branch/apigee-proxy-orders-v1', created: true },
    ]);
    await client.upsertJob('rollback', ROLLBACK, {}, REPO);
    await client.upsertRollbackProdJob(manualJob(ROLLBACK, 'prod'), REPO, 'main');
    expect(paths()).toEqual([
      '/job/apigee',
      '/job/apigee/job/branch',
      '/job/apigee/job/branch/job/apigee-proxy-orders-v1',
      '/job/apigee/job/portal',
      '/job/apigee/job/portal/job/apigee-proxy-orders-v1',
      '/job/apigee/job/portal/job/apigee-rollback-platform',
      '/job/apigee/job/production',
      '/job/apigee/job/production/job/apigee-proxy-orders-v1',
      '/job/apigee/job/production/job/apigee-rollback-platform',
    ]);
    expect(items.get('/job/apigee/job/production')).toContain('<com.cloudbees.hudson.plugins.folder.Folder');
    expect(items.get('/job/apigee/job/production')).toContain('Manual production jobs');
    expect(items.get('/job/apigee/job/branch')).toContain('Manual jobs');
    expect(items.get('/job/apigee/job/portal')).toContain('Jobs run by the API Developer Portal');
    expect(items.get('/job/apigee/job/production/job/apigee-proxy-orders-v1')).toContain('ci/Jenkinsfile.release-prod');
    expect(items.get('/job/apigee/job/branch/job/apigee-proxy-orders-v1')).toContain('ci/Jenkinsfile.release-branch');
    expect(items.get('/job/apigee/job/portal/job/apigee-proxy-orders-v1')).toContain('ci/Jenkinsfile.proxy');
  });

  it('updates an existing job in its folder instead of creating a second one', async () => {
    const client = new JenkinsClient();
    await client.upsertJob('proxy', 'apigee-proxy-orders-v1', {}, REPO);
    await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main');
    const before = paths();
    expect((await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main')).map((j) => j.created)).toEqual([false, false]);
    expect(await client.upsertJob('proxy', 'apigee-proxy-orders-v1', {}, REPO)).toBe(false);
    expect(paths()).toEqual(before);
    expect(items.get('/job/apigee/job/portal/job/apigee-proxy-orders-v1')).toContain('ci/Jenkinsfile.proxy');
  });

  it('starts only the job in the portal folder', async () => {
    const client = new JenkinsClient();
    for (const j of ['apigee-proxy-orders-v1', 'apigee-errors-tag-prod']) {
      await client.upsertJob('proxy', j, {}, REPO);
      await expect(client.runAndWait(j, {})).rejects.toThrow(); // the fake has no queue
      expect(requests).toContain(`POST /job/apigee/job/portal/job/${j}/buildWithParameters`);
    }
    expect(requests.filter((r) => r.endsWith('buildWithParameters') && !r.includes('/portal/'))).toEqual([]);
  });

  it('reads builds and their links from the folder of the job', async () => {
    const client = new JenkinsClient();
    await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main');
    const prod = releaseJobName('proxy', 'orders-v1', 'prod');
    expect(await client.jobExists(prod)).toBe(true);
    expect(await client.jobExists('apigee-proxy-orders-v1')).toBe(false); // the job the portal runs does not exist yet
    expect((await client.recentBuilds(prod))[0].url).toBe(`${jenkins.url}/job/apigee/job/production/job/apigee-proxy-orders-v1/7/`);
    expect(await client.recentBuilds('apigee-proxy-orders-v1')).toEqual([]);
  });

  it('keeps the jobs the portal runs directly in JENKINS_FOLDER while JENKINS_PORTAL_FOLDER is empty', async () => {
    jenkins.portalFolder = '';
    const client = new JenkinsClient();
    await client.upsertJob('proxy', 'apigee-proxy-orders-v1', {}, REPO);
    expect(paths()).toEqual(['/job/apigee', '/job/apigee/job/apigee-proxy-orders-v1']);
    expect((await client.health()).misplacedJobs).toEqual([]);
    jenkins.portalFolder = 'portal'; // switched on later: the job must be moved
    expect((await client.health()).misplacedJobs).toEqual(['apigee-proxy-orders-v1']);
  });

  it('reports manual jobs that are directly in JENKINS_FOLDER', async () => {
    items.set('/job/apigee/job/apigee-proxy-a-v1', '<description>MANUAL production release of proxy a-v1</description>');
    items.set('/job/apigee/job/somebody-else', '<description>Not ours</description>');
    expect((await new JenkinsClient().health()).misplacedJobs).toEqual(['apigee-proxy-a-v1']);
  });
});
