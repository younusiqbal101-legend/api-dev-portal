import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import { defaultConfigForDesign } from '../src/modules/generator/flowPlan';
import { prunePrefixesForProxy, stalePaths } from '../src/integrations/github/prune';

export const partnerConfig = () =>
  DevRequestConfig.parse({
    proxyName: 'customer-accounts-v1',
    basePath: '/customer-accounts/v1',
    consumerType: 'PARTNER',
    resources: [
      { path: '/accounts', verb: 'GET', operationId: 'listAccounts' },
      { path: '/accounts', verb: 'POST', operationId: 'createAccount' },
      { path: '/accounts/{accountId}', verb: 'GET', operationId: 'getAccount', quotaOverride: { limit: 100, interval: 1, timeUnit: 'minute' } },
    ],
    security: { authType: 'OAUTH2_CC', mtlsRequired: true, scopes: ['accounts.read'] },
    traffic: { spikeArrest: '50ps', quota: { limit: 10000, interval: 1, timeUnit: 'day' } },
    cors: {},
    ipAllowlist: { enabled: true, cidrs: ['203.0.113.0/24'] },
    threatProtection: {},
    target: { serverName: 'customer-core-backend', host: 'customer-core.internal.example.com', basePath: '/core/customers', backendAuth: 'BASIC_FROM_KVM', backendAuthKvm: 'customer-core-creds' },
    kvms: [{ name: 'customer-core-creds', entries: [{ key: 'username', value: 'svc' }, { key: 'password', value: '', secret: true, secretRef: 'projects/p/secrets/x/versions/1' }] }],
    sharedFlows: { postFlow: ['sf-logging-v1'], newSharedFlows: [{ name: 'sf-customer-masking-v1' }] },
    consumers: [{ kind: 'APP_GROUP', consumerName: 'Partner Inc', appGroupName: 'partner-inc', appName: 'partner-inc-accounts', certFingerprint: 'AB:'.repeat(31) + 'AB' }],
    product: { name: 'customer-accounts-v1-product', displayName: 'Customer Accounts v1' },
  });

describe('artifact generator', () => {
  it('generates a complete, consistent bundle', () => {
    const spec = YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
    const files = generateAll({ config: partnerConfig(), specJson: spec, env: 'dev', meta: { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x' } });
    const paths = files.map((f) => f.path);
    expect(paths).toContain('proxies/customer-accounts-v1/apiproxy/proxies/default.xml');
    expect(paths).toContain('targetservers/dev/customer-core-backend.json');
    expect(paths).toContain('kvms/dev/customer-core-creds.json');
    expect(paths).toContain('sharedflows/sf-customer-masking-v1/sharedflowbundle/sf-customer-masking-v1.xml');
    expect(paths).toContain('products/customer-accounts-v1-product.json');

    // every <Step><Name> in the endpoints must have a matching policy file
    const policyNames = new Set(paths.filter((p) => p.includes('/policies/')).map((p) => path.basename(p, '.xml')));
    for (const ep of files.filter((f) => /\/(proxies\/default|targets\/[^/]+)\.xml$/.test(f.path))) {
      for (const m of ep.content.matchAll(/<Step><Name>([^<]+)<\/Name>/g)) expect(policyNames).toContain(m[1]);
    }
    const kvm = files.find((f) => f.path.endsWith('customer-core-creds.json'))!.content;
    expect(kvm).not.toMatch(/"value": ""/); // secret not written as value
    expect(kvm).toContain('secretManager');
  });

  it('rejects partner configs without mTLS', () => {
    const raw: any = partnerConfig();
    raw.security.mtlsRequired = false;
    expect(DevRequestConfig.safeParse(raw).success).toBe(false);
  });
});

const issues = (patch: object) => {
  const r = DevRequestConfig.safeParse({ ...partnerConfig(), ...patch });
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};
const cors = (o: object = {}) => ({ cors: { enabled: true, allowOrigins: ['https://app.example.com'], allowMethods: ['GET'], allowHeaders: ['content-type'], ...o } });

describe('dev request CORS and IP allowlist validation', () => {
  it('accepts valid values', () => {
    expect(issues(cors())).toEqual([]);
    expect(issues({ ipAllowlist: { enabled: true, cidrs: ['10.192.10.0/24', '203.0.113.7'] } })).toEqual([]);
  });
  it('rejects empty CORS lists, only when CORS is enabled', () => {
    expect(issues(cors({ allowMethods: [], allowHeaders: [] }))).toEqual(['cors.allowMethods', 'cors.allowHeaders']);
    expect(issues({ cors: { enabled: false, allowOrigins: [], allowMethods: [], allowHeaders: [] } })).toEqual([]);
  });
  it.each(['www.google.com', '*', 'https://a.example.com/path'])('rejects origin %s', (o) => {
    expect(issues(cors({ allowOrigins: [o] }))).toContain('cors.allowOrigins');
  });
  it.each(['10.192.10.00', '10.0.0.0/33', '10.0.0', '10.0.0.0/8/8'])('rejects CIDR %s', (c) => {
    expect(issues({ ipAllowlist: { enabled: true, cidrs: [c] } })).toContain('ipAllowlist.cidrs');
  });
  it('prefills non-empty CORS methods and headers', () => {
    const d = defaultConfigForDesign('INTERNAL');
    expect(d.cors.allowMethods.length).toBeGreaterThan(0);
    expect(d.cors.allowHeaders.length).toBeGreaterThan(0);
  });
});

describe('removing files that are no longer generated', () => {
  const spec = () => YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
  const meta = { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x' };
  const build = (patch: object) => generateAll({ config: DevRequestConfig.parse({ ...partnerConfig(), ...patch }), specJson: spec(), env: 'dev', meta }).map((f) => f.path);

  it('removes policies of features that were switched off, and nothing else', () => {
    const before = build({ ...cors(), ipAllowlist: { enabled: true, cidrs: ['203.0.113.0/24'] } });
    const onBranch = [...before, 'proxies/other-v1/apiproxy/policies/CORS-Add.xml', 'ci/Jenkinsfile.proxy', 'proxies/customer-accounts-v1/notes.md'];
    const after = build({ cors: { enabled: false }, ipAllowlist: { enabled: false, cidrs: [] } });
    expect(stalePaths(onBranch, after, prunePrefixesForProxy('customer-accounts-v1'))).toEqual([
      'proxies/customer-accounts-v1/apiproxy/policies/AC-IP-Allowlist.xml',
      'proxies/customer-accounts-v1/apiproxy/policies/CORS-Add.xml',
    ]);
  });

  it('removes nothing when the same files are generated again', () => {
    const files = build({});
    expect(stalePaths(files, files, prunePrefixesForProxy('customer-accounts-v1'))).toEqual([]);
  });

  it('refuses unsafe prefixes and proxy names', () => {
    for (const p of ['', '/', 'proxies', '/proxies/']) expect(() => stalePaths(['a'], [], [p])).toThrow();
    for (const n of ['', '../x', 'a/b', 'UPPER']) expect(() => prunePrefixesForProxy(n)).toThrow();
  });
});
