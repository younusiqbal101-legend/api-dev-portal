import { describe, expect, it } from 'vitest';
import { DevRequestConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { PLACEHOLDER } from '../src/modules/generator/configGenerator';
import { releaseJobName, releaseJobXml } from '../src/integrations/jenkins/jenkins.client';

const cfg = () =>
  DevRequestConfig.parse({
    proxyName: 'orders-v1',
    basePath: '/orders/v1',
    consumerType: 'INTERNAL',
    resources: [{ path: '/orders', verb: 'GET', operationId: 'listOrders' }],
    security: { authType: 'OAUTH2_CC', scopes: ['orders.read'] },
    traffic: { spikeArrest: '50ps', quota: { limit: 10000, interval: 1, timeUnit: 'day' } },
    cors: {},
    ipAllowlist: { enabled: false, cidrs: [] },
    threatProtection: {},
    target: { serverName: 'orders-backend', host: 'orders.internal.example.com', basePath: '/core/orders', backendAuth: 'BASIC_FROM_KVM', backendAuthKvm: 'orders-creds' },
    kvms: [{ name: 'orders-creds', entries: [{ key: 'username', value: 'svc' }, { key: 'password', value: '', secret: true, secretRef: 'projects/p/secrets/x/versions/1' }] }],
    sharedFlows: { postFlow: ['sf-logging-v1'], newSharedFlows: [] },
    consumers: [{ kind: 'APP_GROUP', consumerName: 'Order Mgmt', appGroupName: 'order-mgmt', appName: 'order-mgmt-orders' }],
    product: { name: 'orders-v1-product', displayName: 'Orders v1' },
  });

const opts = (branchPicker: 'dropdown' | 'text') => ({
  repoUrl: 'https://github.com/acme/apim.git',
  defaultBranch: 'main',
  nonProdEnvs: ['dev', 'sandbox', 'test'],
  branchPicker,
});

describe('manual release jobs', () => {
  it('names jobs so the Jenkinsfile can parse kind and artifact', () => {
    expect(releaseJobName('proxy', 'orders-v1', 'prod')).toBe('release-prod/apigee-proxy-orders-v1');
    expect(releaseJobName('kvm', 'orders-creds', 'branch')).toBe('release-nonprod/apigee-kvm-orders-creds');
  });

  it('prod job is pinned to the default branch, has no BRANCH/TARGET_ENV parameter and no triggers', () => {
    const xml = releaseJobXml('prod', 'proxy', 'orders-v1', opts('dropdown'));
    expect(xml).toContain('<name>*/main</name>');
    expect(xml).toContain('<scriptPath>ci/Jenkinsfile.release-prod</scriptPath>');
    expect(xml).not.toContain('<name>BRANCH</name>');
    expect(xml).not.toContain('<name>TARGET_ENV</name>');
    expect(xml).not.toContain('<triggers>');
    expect(xml).not.toContain('PRUNE_ENTRIES'); // only KVM jobs
  });

  it('branch job offers a branch picker and only non-prod environments', () => {
    const dd = releaseJobXml('branch', 'kvm', 'orders-creds', opts('dropdown'));
    expect(dd).toContain('GitParameterDefinition');
    expect(dd).toContain('<type>PT_BRANCH</type>');
    expect(dd).toContain('<name>*/${BRANCH}</name>');
    expect(dd).toContain('<string>sandbox</string>');
    expect(dd).toContain('<name>PRUNE_ENTRIES</name>');
    expect(dd).toContain('<defaultValue>false</defaultValue>');
    expect(dd).not.toContain('<triggers>');
    const txt = releaseJobXml('branch', 'proxy', 'orders-v1', opts('text'));
    expect(txt).not.toContain('GitParameterDefinition');
    expect(txt).toContain('<name>BRANCH</name>');
  });
});

describe('release placeholders', () => {
  it('adds write-once CHANGE-ME files for prod and other non-prod folders, never for the dev env', () => {
    const files = generateAll({
      config: cfg(),
      specJson: { openapi: '3.0.3', info: { title: 'Orders', version: '1.0.0' }, paths: {} },
      env: 'dev',
      meta: { title: 'Orders API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/orders-v1' },
      placeholderFolders: ['dev', 'sandbox', 'prod'],
    });
    const byPath = new Map(files.map((f) => [f.path, f]));
    const dev = byPath.get('targetservers/dev/orders-backend.json')!;
    expect(dev.ifMissing).toBeFalsy();
    expect(dev.content).not.toContain(PLACEHOLDER);
    for (const folder of ['sandbox', 'prod']) {
      const ts = byPath.get(`targetservers/${folder}/orders-backend.json`)!;
      const kvm = byPath.get(`kvms/${folder}/orders-creds.json`)!;
      expect(ts.ifMissing).toBe(true);
      expect(ts.content).toContain(PLACEHOLDER);
      expect(kvm.ifMissing).toBe(true);
      const parsed = JSON.parse(kvm.content);
      expect(parsed.entries.map((e: any) => e.name)).toEqual(['username', 'password']);
      expect(kvm.content).not.toContain('projects/p/secrets/x'); // dev secret reference is not copied to other envs
    }
  });
});
