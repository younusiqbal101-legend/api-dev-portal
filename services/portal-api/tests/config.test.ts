/**
 * F7 Configuration, Environments & Secrets: the completeness check shared with the pipeline, the drift comparisons,
 * the configuration editor's validation, property sets in the development request and the pipeline files.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { DevRequestConfig } from '../src/modules/devrequests/devRequest.schema';
import { generateAll } from '../src/modules/generator';
import {
  compareFlowHooks, compareKvms, comparePropertySets, compareTargetServers, fingerprint, gitKvms, resolutionsFor, secretFindings, secretRefs, sortFindings, targetServerFromLive,
} from '../src/modules/config/config.drift';
import { buildConfigFiles, generatePropertySets, propertySetPlaceholders, propertySetProblems, valuesFromFiles } from '../src/modules/config/config.files';
import { apiReferences, scopeOf } from '../src/modules/config/config.service';
import { CONFIG_CHECK_SCRIPT, configCheck, configEnvironments, defaultStage, mapRepo, platformKvms, repoPath } from '../src/modules/config/config.standard';
import { releaseJobName } from '../src/integrations/jenkins/jenkins.client';
import { partnerConfig } from './generator.test';

const REPO = path.join(__dirname, '../../../templates/apim-repo');
const spec = () => YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const meta = { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x' };

const withPropertySets = () =>
  DevRequestConfig.parse({ ...partnerConfig(), propertySets: [{ name: 'customer_core', entries: [{ key: 'timeout.ms', value: '5000' }, { key: 'region', value: 'eu' }] }] });

describe('F7 standard', () => {
  it('loads the pipeline script the portal shares', () => {
    expect(fs.existsSync(CONFIG_CHECK_SCRIPT)).toBe(true);
    expect(Object.keys(configCheck())).toEqual(expect.arrayContaining(['bundleReferences', 'checkCompleteness', 'combine', 'isProblem', 'parseProperties']));
  });

  it('environments: every non-prod environment plus the prod folder', () => {
    const envs = configEnvironments();
    expect(envs.at(-1)).toMatchObject({ name: 'prod', folder: 'prod', production: true });
    expect(envs.filter((e) => !e.production).every((e) => e.readable && e.apigeeEnv === e.name)).toBe(true);
  });

  it('default stages', () => {
    expect(['dev', 'sit2', 'uat', 'preprod', 'prod', 'sandbox', 'test', 'eval'].map(defaultStage)).toEqual(['dev', 'sit', 'uat', 'preprod', 'prod', 'sandbox', 'sit', 'other']);
  });

  it('platform KVMs are excluded from API configuration', () => {
    expect(platformKvms()).toEqual(['error-catalog', 'traffic-limits', 'observability-config', 'sqli-protection']);
  });

  it('parses .properties files', () => {
    expect(configCheck().parseProperties('# c\n! c\na=1\nb : two words\n timeout.ms=5000\nempty=\nflag\n')).toEqual({ a: '1', b: 'two words', 'timeout.ms': '5000', empty: '', flag: '' });
  });
});

describe('F7 completeness check (shared with ci/scripts/config-check.js)', () => {
  const bundleOf = (files: { path: string; content: string }[]) => files.filter((f) => f.path.startsWith('proxies/customer-accounts-v1/apiproxy/'));

  it('finds the target server and the KVM keys of a generated proxy – the same as the portal derives from the request', () => {
    const files = generateAll({ config: partnerConfig(), specJson: spec(), env: 'dev', meta });
    const refs = configCheck().bundleReferences(bundleOf(files));
    expect(refs.targetServers).toEqual(['customer-core-backend']);
    expect(refs.kvms).toEqual([{ name: 'customer-core-creds', keys: ['password', 'username'], dynamicKeys: false }]);
    const portal = apiReferences(partnerConfig());
    expect(portal.targetServers).toEqual(refs.targetServers);
    expect(portal.kvms.map((k) => [k.name, [...k.keys].sort()])).toEqual(refs.kvms.map((k) => [k.name, k.keys]));
  });

  it('finds property sets in XML and JavaScript, skips proxy-scoped ones, environment scope only for KVMs', () => {
    const refs = configCheck().bundleReferences([
      { path: 'apiproxy/policies/AM.xml', content: '<AssignMessage><AssignVariable><Ref>propertyset.customer_core.timeout.ms</Ref></AssignVariable></AssignMessage>' },
      { path: 'apiproxy/resources/jsc/x.js', content: "var r = context.getVariable('propertyset.customer_core.region'); context.getVariable('propertyset.local.k');" },
      { path: 'apiproxy/resources/properties/local.properties', content: 'k=1' },
      { path: 'apiproxy/policies/K1.xml', content: '<KeyValueMapOperations name="K1" mapIdentifier="org-map"><Scope>organization</Scope><Get assignTo="a"><Key><Parameter>x</Parameter></Key></Get></KeyValueMapOperations>' },
      { path: 'apiproxy/policies/K2.xml', content: '<KeyValueMapOperations name="K2" mapIdentifier="env-map"><Get assignTo="a"><Key><Parameter ref="request.header.k"/></Key></Get><Get assignTo="b"><Key><Parameter>fixed</Parameter></Key></Get></KeyValueMapOperations>' },
      { path: 'apiproxy/targets/default.xml', content: '<TargetEndpoint><HTTPTargetConnection><LoadBalancer><Server name="b1"/><Server name="b2"/></LoadBalancer></HTTPTargetConnection></TargetEndpoint>' },
    ]);
    expect(refs).toEqual({
      targetServers: ['b1', 'b2'],
      kvms: [{ name: 'env-map', keys: ['fixed'], dynamicKeys: true }],
      propertySets: [{ name: 'customer_core', keys: ['region', 'timeout.ms'] }],
    });
  });

  it('reports missing files, placeholders, missing keys; framework KVM files count; platform KVMs are skipped', () => {
    const { checkCompleteness, combine, isProblem } = configCheck();
    const refs = {
      targetServers: ['b1'],
      kvms: [{ name: 'creds', keys: ['user', 'pass'], dynamicKeys: false }, { name: 'FW-Quota-Configs', keys: ['customer-accounts-v1'], dynamicKeys: false }, { name: 'error-catalog', keys: [], dynamicKeys: true }],
      propertySets: [{ name: 'ps', keys: ['a', 'b'] }],
    };
    const repo = mapRepo({
      'targetservers/uat/b1.json': '{"host":"CHANGE-ME-uat-backend-host"}',
      'kvms/uat/creds.json': JSON.stringify({ entries: [{ name: 'user', value: 'u' }] }),
      'kvms/uat/framework/customer-accounts-v1/FW-Quota-Configs.json': JSON.stringify({ entries: [{ name: 'customer-accounts-v1', value: '{}' }] }),
      'propertysets/uat/ps.properties': 'a=1\n',
    });
    const items = checkCompleteness(refs, repo, 'uat', platformKvms());
    expect(items.map((i) => [i.kind, i.name, i.status, i.missingKeys ?? null])).toEqual([
      ['targetserver', 'b1', 'PLACEHOLDER', null],
      ['kvm', 'creds', 'MISSING_KEYS', ['pass']],
      ['kvm', 'FW-Quota-Configs', 'OK', null],
      ['kvm', 'error-catalog', 'PLATFORM', null],
      ['propertyset', 'ps', 'MISSING_KEYS', ['b']],
    ]);
    expect(items.filter((i) => isProblem(i.status))).toHaveLength(3);

    // a missing file is a warning when the item is live (configured outside git), a problem otherwise
    const missing = checkCompleteness({ targetServers: ['b9'], kvms: [], propertySets: [] }, mapRepo({}), 'uat');
    expect(combine(missing, []).map((i) => i.status)).toEqual(['NOT_IN_GIT']);
    expect(combine(missing, [{ kind: 'targetserver', name: 'b9' }]).map((i) => i.status)).toEqual(['MISSING']);
    expect(combine(missing, null).map((i) => i.status)).toEqual(['MISSING']);
    const ok = checkCompleteness({ targetServers: ['b1'], kvms: [], propertySets: [] }, mapRepo({ 'targetservers/uat/b1.json': '{"host":"h"}' }), 'uat');
    expect(combine(ok, [{ kind: 'targetserver', name: 'b1' }]).map((i) => i.status)).toEqual(['NOT_LIVE']);
    expect(['NOT_IN_GIT', 'OK', 'PLATFORM'].map(isProblem)).toEqual([false, false, false]);
  });

  it('the CLI blocks an incomplete environment and passes a complete one (no live check without a token)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfgchk-'));
    try {
      const w = (p: string, c: string) => (fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }), fs.writeFileSync(path.join(dir, p), c));
      w('proxies/p/apiproxy/targets/default.xml', '<TargetEndpoint><HTTPTargetConnection><LoadBalancer><Server name="b1"/></LoadBalancer></HTTPTargetConnection></TargetEndpoint>');
      w('proxies/p/apiproxy/policies/AM.xml', '<AssignMessage><Set><Headers><Header name="x">{propertyset.ps.a}</Header></Headers></Set></AssignMessage>');
      w('targetservers/prod/b1.json', '{"host":"CHANGE-ME"}');
      const run = () => spawnSync(process.execPath, [CONFIG_CHECK_SCRIPT, '--bundle', 'proxies/p/apiproxy', '--folder', 'prod'], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH } });
      let r = run();
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('PLACEHOLDER');
      expect(r.stdout).toMatch(/MISSING\s+propertyset\s+ps/);
      w('targetservers/prod/b1.json', '{"host":"backend.prod.internal"}');
      w('propertysets/prod/ps.properties', 'a=1\n');
      r = run();
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(spawnSync(process.execPath, [CONFIG_CHECK_SCRIPT], { encoding: 'utf8' }).status).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('F7 drift comparison', () => {
  const ts = (o: object) => JSON.stringify({ name: 'b1', host: 'h1', port: 443, isEnabled: true, protocol: 'HTTP', sSLInfo: { enabled: true, enforce: true, ignoreValidationErrors: false }, ...o });

  it('target servers: Apigee defaults are not differences; host changes, extras, missing and placeholders are', () => {
    const live = { b1: { name: 'b1', host: 'h1', port: '443', sSLInfo: { enabled: true, enforce: true } } };
    expect(compareTargetServers({ 'targetservers/dev/b1.json': ts({}) }, live)).toEqual([]);
    const f = compareTargetServers(
      { 'targetservers/dev/b1.json': ts({ host: 'h2' }), 'targetservers/dev/b2.json': ts({ name: 'b2' }), 'targetservers/dev/b3.json': '{"host":"CHANGE-ME"}' },
      { ...live, b4: { name: 'b4', host: 'x', port: 443 } },
    );
    expect(f.map((x) => [x.name, x.issue, x.fields])).toEqual([
      ['b1', 'DIFFERENT', ['host']],
      ['b2', 'MISSING_LIVE', []],
      ['b3', 'PLACEHOLDER', []],
      ['b4', 'EXTRA_LIVE', []],
    ]);
  });

  it('brings a live target server into git in the repository format', () => {
    const j = targetServerFromLive({ name: 'b1', host: 'h', port: '8443', sSLInfo: { enabled: true, clientAuthEnabled: true, keyStore: 'ks', keyAlias: 'k', trustStore: 'ts' } });
    expect(j).toEqual({ name: 'b1', host: 'h', port: 8443, isEnabled: true, protocol: 'HTTP', sSLInfo: { enabled: true, enforce: false, ignoreValidationErrors: false, clientAuthEnabled: true, keyStore: 'ks', keyAlias: 'k', trustStore: 'ts' } });
    expect(compareTargetServers({ 'targetservers/dev/b1.json': JSON.stringify(j) }, { b1: { name: 'b1', host: 'h', port: 8443, sSLInfo: { enabled: true, clientAuthEnabled: true, keyStore: 'ks', keyAlias: 'k', trustStore: 'ts' } } })).toEqual([]);
  });

  it('KVMs: secret values are never compared, plain ones are; names only in the findings; platform KVMs ignored', () => {
    const git = gitKvms({
      'kvms/dev/creds.json': JSON.stringify({ entries: [{ name: 'user', value: 'svc' }, { name: 'password', valueFrom: { secretManager: 'projects/p/secrets/s/versions/1' } }, { name: 'gone', value: 'x' }] }),
      'kvms/dev/framework/api-a/FW-Quota-Configs.json': JSON.stringify({ entries: [{ name: 'api-a', value: '1' }] }),
      'kvms/dev/framework/api-b/FW-Quota-Configs.json': JSON.stringify({ entries: [{ name: 'api-b', value: '2' }] }),
      'kvms/dev/missing.json': JSON.stringify({ entries: [] }),
      'kvms/dev/error-catalog.json': JSON.stringify({ entries: [{ name: 'X', value: 'y' }] }),
    });
    expect(git.get('FW-Quota-Configs')!.entries.size).toBe(2);
    const live = {
      creds: [{ name: 'user', value: 'changed-in-console' }, { name: 'password', value: 'the-real-secret' }, { name: 'extra', value: 'e' }],
      'FW-Quota-Configs': [{ name: 'api-a', value: '1' }, { name: 'api-b', value: '2' }],
    };
    const f = compareKvms(git, ['creds', 'FW-Quota-Configs', 'error-catalog', 'console-made'], live, platformKvms());
    expect(f.map((x) => [x.kind, x.name, x.issue, x.fields])).toEqual([
      ['KVM_ENTRY', 'creds', 'MISSING_LIVE', ['gone']],
      ['KVM_ENTRY', 'creds', 'DIFFERENT', ['user']],
      ['KVM_ENTRY', 'creds', 'EXTRA_LIVE', ['extra']],
      ['KVM', 'missing', 'MISSING_LIVE', []],
      ['KVM', 'console-made', 'EXTRA_LIVE', []],
    ]);
    expect(JSON.stringify(f)).not.toContain('the-real-secret');
    expect(JSON.stringify(f)).not.toContain('changed-in-console');
  });

  it('property sets, flow hooks', () => {
    const f = comparePropertySets(
      { 'propertysets/dev/a.properties': 'x=1\ny=2\n', 'propertysets/dev/b.properties': 'k=1', 'propertysets/dev/c.properties': 'k=CHANGE-ME' },
      { a: 'x=1\ny=3\nz=4', d: 'k=1' },
    );
    expect(f.map((x) => [x.name, x.issue, x.fields])).toEqual([['a', 'DIFFERENT', ['y', 'z']], ['b', 'MISSING_LIVE', []], ['c', 'PLACEHOLDER', []], ['d', 'EXTRA_LIVE', []]]);
    const h = compareFlowHooks({ PreProxyFlowHook: 'sf-hook-preproxy-v1', PostProxyFlowHook: '' }, { PreProxyFlowHook: { sharedFlow: '' }, PostProxyFlowHook: { sharedFlow: '' } });
    expect(h.map((x) => [x.name, x.issue])).toEqual([['PreProxyFlowHook', 'DIFFERENT']]);
  });

  it('secrets: missing, disabled and older than the rotation policy; unknown metadata is not a finding', () => {
    const refs = secretRefs({
      'kvms/dev/a.json': JSON.stringify({ entries: [{ name: 'p', valueFrom: { secretManager: 'projects/p/secrets/a/versions/1' } }, { name: 'q', valueFrom: { secretManager: 'projects/CHANGE-ME/secrets/x/versions/latest' } }] }),
      'kvms/dev/b.json': JSON.stringify({ entries: [{ name: 'p', valueFrom: { secretManager: 'projects/p/secrets/a/versions/1' } }, { name: 'r', valueFrom: { secretManager: 'projects/p/secrets/b/versions/2' } }] }),
      'kvms/dev/c.json': JSON.stringify({ entries: [{ name: 's', valueFrom: { secretManager: 'projects/p/secrets/c/versions/3' } }, { name: 't', valueFrom: { secretManager: 'projects/p/secrets/d/versions/1' } }] }),
    });
    expect(refs.map((r) => [r.ref, r.usedBy])).toEqual([
      ['projects/p/secrets/a/versions/1', ['a/p', 'b/p']],
      ['projects/p/secrets/b/versions/2', ['b/r']],
      ['projects/p/secrets/c/versions/3', ['c/s']],
      ['projects/p/secrets/d/versions/1', ['c/t']],
    ]);
    const now = new Date('2026-12-20T00:00:00Z');
    const f = secretFindings(refs, {
      'projects/p/secrets/a/versions/1': { exists: true, state: 'ENABLED', createTime: '2026-01-01T00:00:00Z' },
      'projects/p/secrets/b/versions/2': { exists: false },
      'projects/p/secrets/c/versions/3': { exists: true, state: 'DISABLED', createTime: '2026-12-01T00:00:00Z' },
      'projects/p/secrets/d/versions/1': null,
    }, 180, now);
    expect(f.map((x) => [x.name, x.issue])).toEqual([
      ['projects/p/secrets/a/versions/1', 'SECRET_OLD'],
      ['projects/p/secrets/b/versions/2', 'SECRET_MISSING'],
      ['projects/p/secrets/c/versions/3', 'SECRET_MISSING'],
    ]);
    expect(sortFindings(f)[0]!.severity).toBe('HIGH');
    expect(fingerprint(f[0]!)).toBe('SECRET:projects/p/secrets/a/versions/1:SECRET_OLD');
  });

  it('offers only sensible resolutions; production is never reverted from the portal; KVMs are never copied into git', () => {
    expect(resolutionsFor({ kind: 'TARGET_SERVER', issue: 'DIFFERENT' }, false)).toEqual(['REVERT', 'TO_GIT', 'ACCEPT']);
    expect(resolutionsFor({ kind: 'TARGET_SERVER', issue: 'DIFFERENT' }, true)).toEqual(['TO_GIT', 'ACCEPT']);
    expect(resolutionsFor({ kind: 'KVM_ENTRY', issue: 'DIFFERENT' }, false)).toEqual(['REVERT', 'ACCEPT']);
    expect(resolutionsFor({ kind: 'KVM_ENTRY', issue: 'EXTRA_LIVE' }, false)).toEqual(['REVERT', 'ACCEPT']);
    expect(resolutionsFor({ kind: 'KVM', issue: 'EXTRA_LIVE' }, false)).toEqual(['ACCEPT']);
    expect(resolutionsFor({ kind: 'PROPERTY_SET', issue: 'EXTRA_LIVE' }, false)).toEqual(['TO_GIT', 'ACCEPT']);
    expect(resolutionsFor({ kind: 'FLOW_HOOK', issue: 'DIFFERENT' }, false)).toEqual(['ACCEPT']);
    expect(resolutionsFor({ kind: 'SECRET', issue: 'SECRET_OLD' }, false)).toEqual(['ACCEPT']);
    expect(resolutionsFor({ kind: 'TARGET_SERVER', issue: 'PLACEHOLDER' }, false)).toEqual(['ACCEPT']);
  });
});

describe('F7 API configuration editor', () => {
  const values = () => ({
    targetServers: [{ name: 'b1', host: 'backend.uat.internal', port: 443, sslEnabled: true }],
    kvms: [{ name: 'creds', encrypted: true, entries: [{ key: 'user', value: 'svc' }, { key: 'password', secret: true, secretRef: 'projects/p/secrets/creds-uat/versions/2' }] }],
    propertySets: [{ name: 'ps', entries: [{ key: 'timeout.ms', value: '3000' }] }],
  });

  it('builds the files, the pipeline items and the secret references', () => {
    const r = buildConfigFiles(values(), 'uat', false);
    expect(r.files.map((f) => f.path)).toEqual(['targetservers/uat/b1.json', 'kvms/uat/creds.json', 'propertysets/uat/ps.properties']);
    expect(scopeOf(r.items)).toBe('targetserver:b1,kvm:creds,propertyset:ps');
    expect(r.secretRefs).toEqual(['projects/p/secrets/creds-uat/versions/2']);
    expect(JSON.parse(r.files[1]!.content).entries[1]).toEqual({ name: 'password', valueFrom: { secretManager: 'projects/p/secrets/creds-uat/versions/2' } });
    expect(r.files[2]!.content).toContain('timeout.ms=3000');
    // round trip: what the editor shows next time
    const back = valuesFromFiles(Object.fromEntries(r.files.map((f) => [f.path, f.content])), { targetServers: ['b1'], kvms: ['creds'], propertySets: ['ps', 'nope'] }, 'uat');
    expect(back.targetServers[0]).toMatchObject({ name: 'b1', present: true, host: 'backend.uat.internal', port: 443, sslEnabled: true });
    expect(back.kvms[0]!.entries).toEqual([{ key: 'user', secret: false, value: 'svc' }, { key: 'password', secret: true, secretRef: 'projects/p/secrets/creds-uat/versions/2' }]);
    expect(back.propertySets).toEqual([{ name: 'ps', present: true, entries: [{ key: 'timeout.ms', value: '3000' }] }, { name: 'nope', present: false, entries: [] }]);
  });

  it('rejects placeholders, secret values, secret-looking plain entries, bad references and non-TLS backends', () => {
    const bad = values();
    bad.targetServers[0]!.host = 'CHANGE-ME-uat-backend-host';
    bad.kvms[0]!.entries.push({ key: 'apiKey', value: 'abc' }, { key: 'token', secret: true } as any, { key: 'x', secretRef: 'my-secret' } as any);
    bad.propertySets[0]!.entries.push({ key: 'client_secret', value: 's' });
    const err = (() => {
      try {
        buildConfigFiles(bad, 'uat', false);
        return '';
      } catch (e: any) {
        return e.message as string;
      }
    })();
    for (const m of ['still contains CHANGE-ME', 'apiKey looks like a secret', 'token is a secret', 'is not a Secret Manager reference', 'client_secret" looks like a secret'])
      expect(err).toContain(m);
    expect(() => buildConfigFiles({ ...values(), targetServers: [{ name: 'b1', host: 'h', port: 80, sslEnabled: false }] }, 'uat', false)).toThrow(/TLS is mandatory/);
    expect(() => buildConfigFiles({ targetServers: [{ name: 'b1', host: 'localhost', port: 443, sslEnabled: true }], kvms: [], propertySets: [] }, 'prod', true)).toThrow(/not a production host/);
    expect(() => buildConfigFiles({ targetServers: [], kvms: [], propertySets: [] }, 'uat', false)).toThrow(/Nothing to change/);
  });
});

describe('F7 property sets in the development request', () => {
  it('are validated: no secrets, valid names and keys, no duplicates', () => {
    expect(propertySetProblems({ name: 'ok_name', entries: [{ key: 'a.b', value: 'x' }] })).toEqual([]);
    expect(propertySetProblems({ name: 'bad-name', entries: [{ key: 'password', value: 'x' }, { key: 'a', value: 'line\nbreak' }, { key: 'a', value: '' }] })).toHaveLength(4);
    const r = DevRequestConfig.safeParse({ ...partnerConfig(), propertySets: [{ name: 'p1', entries: [{ key: 'apiKey', value: 'x' }] }, { name: 'p1', entries: [] }] });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('looks like a secret');
    expect(JSON.stringify(r.error?.issues)).toContain('appears twice');
  });

  it('are generated for dev with CHANGE-ME placeholders for the other environments, listed in the README', () => {
    const c = withPropertySets();
    expect(generatePropertySets(c, 'dev')[0]).toMatchObject({ path: 'propertysets/dev/customer_core.properties' });
    expect(propertySetPlaceholders(c, ['prod'])[0]).toMatchObject({ path: 'propertysets/prod/customer_core.properties', ifMissing: true });
    const files = generateAll({ config: c, specJson: spec(), env: 'dev', meta, placeholderFolders: ['dev', 'sit', 'prod'] });
    const byPath = Object.fromEntries(files.map((f) => [f.path, f.content]));
    expect(byPath['propertysets/dev/customer_core.properties']).toContain('timeout.ms=5000');
    expect(byPath['propertysets/prod/customer_core.properties']).toContain('timeout.ms=CHANGE-ME');
    expect(byPath['propertysets/sit/customer_core.properties']).toContain('region=CHANGE-ME');
    const readme = byPath['proxies/customer-accounts-v1/README.md']!;
    expect(readme).toContain('## Configuration per environment (F7)');
    expect(readme).toContain('`propertyset.customer_core.timeout.ms`');
    expect(readme).toContain('apigee-propertyset-customer_core');
    expect(apiReferences(c).propertySets).toEqual([{ name: 'customer_core', keys: ['timeout.ms', 'region'] }]);
  });

  it('a request without property sets parses as before', () => {
    expect(partnerConfig().propertySets).toEqual([]);
  });
});

describe('F7 pipeline files', () => {
  const read = (p: string) => fs.readFileSync(path.join(REPO, p), 'utf8');

  it('apigee-deploy.sh has the propertyset and config kinds and runs the check before a proxy import', () => {
    const sh = read('ci/scripts/apigee-deploy.sh');
    expect(spawnSync('bash', ['-n', path.join(REPO, 'ci/scripts/apigee-deploy.sh')]).status).toBe(0);
    expect(sh).toMatch(/propertyset\)\s+deploy_propertyset/);
    expect(sh).toMatch(/config\)\s+deploy_config/);
    expect(sh).toContain('[ "$coll" = "apis" ] && config_check');
    expect(sh.indexOf('config_check "$dir/$folder"')).toBeLessThan(sh.indexOf('action=import'));
  });

  it('release jobs know the propertyset kind; config jobs refuse production', () => {
    for (const f of ['ci/Jenkinsfile.release-prod', 'ci/Jenkinsfile.release-branch']) expect(read(f)).toContain('|propertyset|');
    for (const f of ['ci/Jenkinsfile.config', 'ci/Jenkinsfile.propertyset']) expect(read(f)).toMatch(/\['prod', 'production', 'prd'\]/);
    expect(read('ci/Jenkinsfile.proxy')).toContain('config-check.js');
    expect(releaseJobName('propertyset', 'customer_core', 'prod')).toBe('release-prod/apigee-propertyset-customer_core');
  });

  it('repository paths', () => {
    expect([repoPath.targetserver('prod', 'b'), repoPath.kvm('prod', 'k'), repoPath.propertyset('prod', 'p')]).toEqual(['targetservers/prod/b.json', 'kvms/prod/k.json', 'propertysets/prod/p.properties']);
  });
});
