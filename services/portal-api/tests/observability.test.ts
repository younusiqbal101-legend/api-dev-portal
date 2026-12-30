/**
 * F5: the portal side of the observability framework – generated monitoring files, log/trace links,
 * generator wiring (operation markers, fault-path logging, hook-provided flows) and the platform deploy order.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { generateAll } from '../src/modules/generator';
import { buildFlowPlan, HOOK_PROVIDED_FLOWS, OBS_FAULT_CONDITION, OBS_FAULT_STEP, opMarkerName } from '../src/modules/generator/flowPlan';
import { frameworkSharedFlows } from '../src/modules/generator/frameworks';
import {
  DEFAULT_SETTINGS, environmentDeploymentFiles, environmentFile, proxyAlerts, proxyDashboard,
} from '../src/modules/observability/observability.files';
import { FindInput } from '../src/modules/observability/observability.schema';
import { observabilityService } from '../src/modules/observability/observability.service';
import {
  CORRELATION_ID_RE, DATA_COLLECTORS, ERROR_METRIC_RESOURCE, FLOW_HOOKS, LOG_SCHEMA, NEVER_LOGGED, OBS_SHARED_FLOWS, PH, PROXY_FAULT_PATH_FLOWS, dashboardTitle, latencyBucket,
} from '../src/modules/observability/observability.standard';
import { PLATFORM_ARTIFACTS } from '../src/modules/platform/platform.artifacts';
import { partnerConfig } from './generator.test';

const REPO = path.join(__dirname, '../../../templates/apim-repo');

describe('F5 standard', () => {
  it('log schema has unique names and never contains forbidden data', () => {
    const names = LOG_SCHEMA.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.slice(0, 2)).toEqual(['schemaVersion', 'logType']);
    for (const banned of ['client_id', 'clientId', 'apiKey', 'authorization', 'path', 'queryString', 'clientIp', 'requestBody', 'responseBody'])
      expect(names).not.toContain(banned);
    expect(NEVER_LOGGED.length).toBeGreaterThan(0);
  });

  it('latency buckets', () => {
    expect([null, 0, 99, 100, 499, 500, 999, 1000, 2999, 3000].map(latencyBucket)).toEqual(['none', 'lt100ms', 'lt100ms', '100-499ms', '100-499ms', '500-999ms', '500-999ms', '1-3s', '1-3s', 'gt3s']);
  });

  it('data collector names follow the dc_apim_ convention', () => {
    for (const d of DATA_COLLECTORS) expect(d.name).toMatch(/^dc_apim_[a-z_]+$/);
  });

  it('correlation ids: what the gateway keeps', () => {
    expect(CORRELATION_ID_RE.test('order-2026.12:abc_1')).toBe(true);
    expect(CORRELATION_ID_RE.test('a'.repeat(65))).toBe(false);
    expect(CORRELATION_ID_RE.test('x" OR 1=1')).toBe(false);
  });
});

describe('F5 generated files', () => {
  const s = { ...DEFAULT_SETTINGS('eval'), ipSaltSecret: 'projects/p/secrets/apim-ip-salt/versions/1', traceSamplingRate: 0.05, notificationChannels: ['projects/p/notificationChannels/1'], version: 3 };

  it('environment file holds settings and the salt reference, never a value', () => {
    const f = JSON.parse(environmentFile(s, { generatedBy: 'ops@example.com', deploymentId: 'd1' }).content);
    expect(f).toMatchObject({ environment: 'eval', version: 3, deploymentId: 'd1', trace: { exporter: 'CLOUD_TRACE', samplingRate: 0.05 }, ipHashSalt: { secretManager: 'projects/p/secrets/apim-ip-salt/versions/1' } });
    expect(f.flowHooks.mode).toBe('ATTACH');
    expect(Object.fromEntries(Object.entries(f.flowHooks.hooks).map(([k, v]: any) => [k, v.sharedFlow]))).toEqual(FLOW_HOOKS);
    // the Pre-proxy hook stops on errors since F2 (security baseline); the Post-proxy hook never stops a call
    expect(f.flowHooks.hooks.PreProxyFlowHook.continueOnError).toBe(false);
    expect(f.flowHooks.hooks.PostProxyFlowHook.continueOnError).toBe(true);
    expect(JSON.parse(environmentFile(DEFAULT_SETTINGS('eval'), { generatedBy: 'x' }).content)).toMatchObject({ trace: null, ipHashSalt: null });
  });

  it('dashboard and alerts are environment-neutral templates', () => {
    const dash = JSON.parse(proxyDashboard('orders-v1').content);
    expect(dash.displayName).toBe(dashboardTitle('orders-v1'));
    expect(dash.mosaicLayout.tiles).toHaveLength(6);
    expect(proxyDashboard('orders-v1').content).not.toContain('eval');
    const alerts = proxyAlerts('orders-v1', 'https://portal.example.com').content;
    for (const p of [PH.env, PH.errorRateRatio, PH.latencyP95Ms, PH.channels]) expect(alerts).toContain(p);
    expect(alerts).toContain('https://portal.example.com');
    for (const p of JSON.parse(alerts).alertPolicies) expect(p.userLabels).toMatchObject({ framework: 'f5', proxy: 'orders-v1' });
  });

  it('an environment deployment commits settings, shared files and each known proxy once', () => {
    const paths = environmentDeploymentFiles(s, ['b-v1', 'a-v1', 'b-v1'], { portalUrl: 'https://p', generatedBy: 'x' }).map((f) => f.path);
    expect(paths).toEqual([
      'observability/environments/eval.json',
      'observability/datacollectors.json',
      'observability/logging/metrics.json',
      'observability/monitoring/alerts/platform.json',
      'observability/monitoring/proxies/a-v1/dashboard.json',
      'observability/monitoring/proxies/a-v1/alerts.json',
      'observability/monitoring/proxies/b-v1/dashboard.json',
      'observability/monitoring/proxies/b-v1/alerts.json',
    ]);
  });

  it('every placeholder used by the templates is one the pipeline fills', () => {
    const deployScript = fs.readFileSync(path.join(REPO, 'ci/scripts/apigee-deploy.sh'), 'utf8');
    const content = environmentDeploymentFiles(s, ['orders-v1'], { portalUrl: 'https://p', generatedBy: 'x' }).map((f) => f.content).join('\n');
    const used = new Set([...content.matchAll(/\$\{([A-Z0-9_]+)\}/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(0);
    for (const ph of used) expect(deployScript, ph).toContain(ph);
  });

  it('every alert and chart filter restricts resource.type (Cloud Monitoring answers HTTP 400 without it)', () => {
    const files = environmentDeploymentFiles(s, ['orders-v1'], { portalUrl: 'https://p', generatedBy: 'x' });
    const filters: string[] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          if (k === 'filter' && typeof x === 'string' && x.includes('metric.type=')) filters.push(x);
          else walk(x);
        }
    };
    for (const f of files.filter((x) => x.path.includes('/monitoring/'))) walk(JSON.parse(f.content));
    expect(filters.length).toBeGreaterThanOrEqual(8);
    for (const f of filters) expect(f, f).toMatch(/resource\.type="[^"]+"/);
  });

  it('the log metric resource type is the one sf-logging-v1 writes with', () => {
    const ml = fs.readFileSync(path.join(REPO, 'sharedflows/sf-logging-v1/sharedflowbundle/policies/ML-CloudLogging.xml'), 'utf8');
    expect(ml).toContain(`<ResourceType>${ERROR_METRIC_RESOURCE}</ResourceType>`);
  });
});

describe('F5 find a call / links (no logs are read by the portal)', () => {
  it('builds a Logs Explorer query for a correlation id and a trace id', async () => {
    const byCorr = await observabilityService.find('order-123');
    expect(byCorr.kind).toBe('CORRELATION_ID');
    expect(byCorr.logsQuery).toContain('(jsonPayload.correlationId="order-123" OR jsonPayload.messageId="order-123")');
    expect(byCorr.logsUrl).toMatch(/^https:\/\/console\.cloud\.google\.com\/logs\/query;query=/);
    const byTrace = await observabilityService.find('4BF92F3577B34DA6A3CE929D0E0E4736');
    expect(byTrace.kind).toBe('TRACE_ID');
    expect(byTrace.logsQuery).toContain('jsonPayload.traceId="4bf92f3577b34da6a3ce929d0e0e4736"');
  });

  it('accepts the APIMsgRefId of an error body, up to the length of the contract', async () => {
    const id = 'r'.repeat(128);
    expect(FindInput.parse({ id }).id).toBe(id);
    expect((await observabilityService.find(id)).logsQuery).toContain(`jsonPayload.messageId="${id}"`);
    expect(FindInput.safeParse({ id: `${id}r` }).success).toBe(false);
  });

  it('rejects ids the gateway would never log (no query injection)', async () => {
    await expect(observabilityService.find('x" OR severity>=ERROR')).rejects.toThrow(/Not a valid correlation id/);
  });

  it('API links point to the dashboard and the API logs', () => {
    const l = observabilityService.apiLinks('orders-v1');
    expect(l.dashboardTitle).toBe('APIM – orders-v1');
    expect(decodeURIComponent(l.errorLogsUrl)).toContain('jsonPayload.status>=400');
    expect(() => observabilityService.apiLinks('../etc')).toThrow(/Invalid proxy name/);
  });
});

describe('F5 generator wiring', () => {
  const spec = YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
  const files = generateAll({ config: partnerConfig(), specJson: spec, env: 'dev', meta: { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x', portalUrl: 'https://portal.example.com' } });
  const file = (p: string) => files.find((f) => f.path === p)?.content ?? '';
  const proxyEp = file('proxies/customer-accounts-v1/apiproxy/proxies/default.xml');

  it('every operation flow starts with its operation marker (path template, never the raw path)', () => {
    for (const op of ['listAccounts', 'createAccount', 'getAccount']) {
      expect(proxyEp).toMatch(new RegExp(`<Flow name="${op}">[\\s\\S]*?<Request>\\s*<Step><Name>${opMarkerName(op)}</Name>`));
      const marker = file(`proxies/customer-accounts-v1/apiproxy/policies/${opMarkerName(op)}.xml`);
      expect(marker).toContain('obs.input.operation');
      expect(marker).toContain('continueOnError="true"');
    }
    expect(file(`proxies/customer-accounts-v1/apiproxy/policies/${opMarkerName('getAccount')}.xml`)).toContain('/accounts/{accountId}');
  });

  it('the DefaultFaultRule logs errors once through the post-proxy hook shared flow', () => {
    const rule = proxyEp.match(/<DefaultFaultRule[\s\S]*?<\/DefaultFaultRule>/)![0];
    const steps = [...rule.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);
    expect(steps.at(-1)).toBe(OBS_FAULT_STEP);
    expect(rule).toContain(`<Condition>${OBS_FAULT_CONDITION.replace(/"/g, '&quot;')}</Condition>`);
    expect(file(`proxies/customer-accounts-v1/apiproxy/policies/${OBS_FAULT_STEP}.xml`)).toMatch(/continueOnError="true"[\s\S]*sf-hook-postproxy-v1/);
  });

  it('shared flows provided by the flow hooks are not attached to the proxy again', () => {
    const plan = buildFlowPlan(partnerConfig() as any);
    // faultPath calls the post-proxy hook on purpose (hooks do not run on the fault path), guarded by obs.logged
    const { platformPreProxy, platformPostProxy, platformPreTarget, platformPostTarget, faultPath, targetFaultPath, ...bundle } = plan;
    const attached = Object.values(bundle).flat().map((s) => s.policy);
    for (const sf of HOOK_PROVIDED_FLOWS) expect(attached.join(' ')).not.toContain(sf);
    expect(proxyEp).not.toContain('FC-sf-logging-v1');
    expect(platformPreProxy.length + platformPostProxy.length).toBeGreaterThan(0);
    expect(faultPath.map((s) => s.policy)).toEqual([OBS_FAULT_STEP]);
  });

  it('the pre-deploy check requires the shared flows the fault path calls', () => {
    const required = frameworkSharedFlows(partnerConfig());
    for (const sf of PROXY_FAULT_PATH_FLOWS) expect(required).toContain(sf);
  });

  it('the proxy commit includes its dashboard and alerts', () => {
    expect(file('observability/monitoring/proxies/customer-accounts-v1/dashboard.json')).toContain('APIM – customer-accounts-v1');
    expect(file('observability/monitoring/proxies/customer-accounts-v1/alerts.json')).toContain('https://portal.example.com');
  });
});

describe('F5 platform artifacts', () => {
  it('all F5 shared flows are platform artifacts with a bundle in the APIM repo template', () => {
    for (const sf of OBS_SHARED_FLOWS) {
      const a = PLATFORM_ARTIFACTS.find((x) => x.name === sf);
      expect(a, sf).toBeDefined();
      expect(fs.existsSync(path.join(REPO, a!.path, `${sf}.xml`)), sf).toBe(true);
    }
  });

  it('deploy order: called flows before the hook wrappers that call them', () => {
    const idx = (n: string) => PLATFORM_ARTIFACTS.findIndex((a) => a.name === n);
    expect(idx('sf-trace-context-v1')).toBeLessThan(idx('sf-hook-preproxy-v1'));
    for (const sf of ['sf-analytics-dimensions-v1', 'sf-logging-v1']) expect(idx(sf)).toBeLessThan(idx('sf-hook-postproxy-v1'));
  });
});
