/**
 * Folders of the manual Jenkins jobs (JENKINS_BRANCH_FOLDER / JENKINS_PROD_FOLDER), against a small fake Jenkins:
 * …-branch and …-prod jobs go into their folder, the jobs the portal runs stay in JENKINS_FOLDER, and with empty
 * settings every job is where it always was.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const jenkins = vi.hoisted(() => ({
  url: '', user: 'bot', token: 't', folder: 'apigee', branchFolder: '', prodFolder: '', gitCredentialsId: 'github-apim',
  buildTimeoutSec: 60, truststoreJob: 'apigee-truststore', manualPipelines: true, branchPicker: 'text',
}));
vi.mock('../src/config', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/config')>();
  return { ...original, config: { ...original.config, jenkins }, isMock: () => false };
});

import { JenkinsClient, manualJobFolder } from '../src/integrations/jenkins/jenkins.client';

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
  Object.assign(jenkins, { branchFolder: 'branch', prodFolder: 'production' });
});

const paths = () => [...items.keys()].sort();

describe('folders of the manual jobs', () => {
  it('finds the folder from the job name', () => {
    expect(manualJobFolder('apigee-proxy-orders-v1-prod')).toBe('production');
    expect(manualJobFolder('apigee-rollback-platform-prod')).toBe('production');
    expect(manualJobFolder('apigee-proxy-orders-v1-branch')).toBe('branch');
    expect(manualJobFolder('apigee-proxy-orders-v1')).toBe('');
  });

  it('creates the folders once and puts the manual jobs into them, names unchanged', async () => {
    const client = new JenkinsClient();
    expect(await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main')).toEqual([
      { job: 'apigee-proxy-orders-v1-prod', created: true },
      { job: 'apigee-proxy-orders-v1-branch', created: true },
    ]);
    await client.upsertRollbackProdJob('apigee-rollback-platform-prod', REPO, 'main');
    expect(paths()).toEqual([
      '/job/apigee',
      '/job/apigee/job/branch',
      '/job/apigee/job/branch/job/apigee-proxy-orders-v1-branch',
      '/job/apigee/job/production',
      '/job/apigee/job/production/job/apigee-proxy-orders-v1-prod',
      '/job/apigee/job/production/job/apigee-rollback-platform-prod',
    ]);
    expect(items.get('/job/apigee/job/production')).toContain('<com.cloudbees.hudson.plugins.folder.Folder');
    expect(items.get('/job/apigee/job/production/job/apigee-proxy-orders-v1-prod')).toContain('ci/Jenkinsfile.release-prod');
  });

  it('updates an existing manual job in its folder instead of creating a second one', async () => {
    const client = new JenkinsClient();
    await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main');
    const before = paths();
    expect((await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main')).map((j) => j.created)).toEqual([false, false]);
    expect(paths()).toEqual(before);
  });

  it('keeps the jobs the portal runs directly in JENKINS_FOLDER, whatever their name', async () => {
    const client = new JenkinsClient();
    await client.upsertJob('proxy', 'apigee-proxy-orders-v1', {}, REPO);
    await client.upsertJob('errors', 'apigee-errors-tag-prod', {}, REPO); // error set "tag-prod", not a release job
    expect(paths()).toEqual(['/job/apigee', '/job/apigee/job/apigee-errors-tag-prod', '/job/apigee/job/apigee-proxy-orders-v1']);
    await expect(client.runAndWait('apigee-errors-tag-prod', {})).rejects.toThrow(); // the fake has no queue
    expect(requests).toContain('POST /job/apigee/job/apigee-errors-tag-prod/buildWithParameters');
  });

  it('reads builds and their links from the folder', async () => {
    const client = new JenkinsClient();
    await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main');
    expect(await client.jobExists('apigee-proxy-orders-v1-prod')).toBe(true);
    const [b] = await client.recentBuilds('apigee-proxy-orders-v1-prod');
    expect(b.url).toBe(`${jenkins.url}/job/apigee/job/production/job/apigee-proxy-orders-v1-prod/7/`);
  });

  it('reports manual jobs that are not in their folder yet', async () => {
    const client = new JenkinsClient();
    Object.assign(jenkins, { branchFolder: '', prodFolder: '' }); // created before the folders were switched on
    await client.upsertReleaseJobs('proxy', 'a-v1', REPO, 'main');
    await client.upsertRollbackProdJob('apigee-rollback-platform-prod', REPO, 'main');
    await client.upsertJob('proxy', 'apigee-proxy-a-v1', {}, REPO);
    await client.upsertJob('errors', 'apigee-errors-tag-prod', {}, REPO); // run by the portal: belongs where it is
    Object.assign(jenkins, { branchFolder: 'branch', prodFolder: 'production' });
    expect((await client.health()).misplacedJobs).toEqual(['apigee-proxy-a-v1-prod', 'apigee-proxy-a-v1-branch', 'apigee-rollback-platform-prod']);
  });

  it('changes nothing while the settings are empty', async () => {
    Object.assign(jenkins, { branchFolder: '', prodFolder: '' });
    const client = new JenkinsClient();
    await client.upsertReleaseJobs('proxy', 'orders-v1', REPO, 'main');
    expect(paths()).toEqual(['/job/apigee', '/job/apigee/job/apigee-proxy-orders-v1-branch', '/job/apigee/job/apigee-proxy-orders-v1-prod']);
    expect((await client.health()).misplacedJobs).toEqual([]);
  });
});
