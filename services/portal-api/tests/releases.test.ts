/**
 * F8 CI/CD & Release Management: the quality-gate script shared with the pipelines (bundle hash, secret scan, gates,
 * release records), the release policy, promotion rules, DORA metrics and the pipeline files.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { generateAll } from '../src/modules/generator';
import { jobName, rollbackProdJobXml } from '../src/integrations/jenkins/jenkins.client';
import type { EnvironmentRef } from '../src/modules/config/config.standard';
import {
  changedFields, defaultPolicy, doraMetrics, isSensitive, nextInPath, normalizePolicy, policyProblems, portalEnvOf, previousInPath, PROMOTE_JOB, proxyBundleHash, proxyJobs,
  QUALITY_GATES_SCRIPT, qualityGates, requiredApprovals, revisionJobParams, ROLLBACK_JOB, ROLLBACK_PROD_JOB, sourceOf, StageName,
} from '../src/modules/releases/release.standard';
import { partnerConfig } from './generator.test';

const REPO = path.join(__dirname, '../../../templates/apim-repo');
const SCRIPT = path.join(REPO, 'ci/scripts/quality-gates.js');
const spec = () => YAML.parse(fs.readFileSync(path.join(__dirname, '../../../templates/samples/customer-accounts-v1.yaml'), 'utf8'));
const meta = { title: 'Customer Accounts API', version: '1.0.0', designUrl: 'x', devHost: 'api-dev', branch: 'portal/x' };
const generated = () => generateAll({ config: partnerConfig(), specJson: spec(), env: 'dev', meta, placeholderFolders: ['sandbox', 'prod'] });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'f8-'));
const write = (root: string, files: { path: string; content: string }[]) => {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f.path)), { recursive: true });
    fs.writeFileSync(path.join(root, f.path), f.content);
  }
};
const ENVS: EnvironmentRef[] = [
  { name: 'dev', folder: 'dev', production: false, org: 'o', apigeeEnv: 'dev', readable: true },
  { name: 'sandbox', folder: 'sandbox', production: false, org: 'o', apigeeEnv: 'sandbox', readable: true },
  { name: 'sit', folder: 'sit', production: false, org: 'o', apigeeEnv: 'sit', readable: true },
  { name: 'uat', folder: 'uat', production: false, org: 'o', apigeeEnv: 'uat', readable: true },
  { name: 'prod', folder: 'prod', production: true, org: 'o-prod', apigeeEnv: 'prod-1', readable: false },
];
const stageOf = (e: string): StageName => (['dev', 'sandbox', 'sit', 'uat'].includes(e) ? (e as StageName) : 'other');

describe('F8 shared script', () => {
  it('the portal loads the same quality-gates.js the pipelines run', () => {
    expect(QUALITY_GATES_SCRIPT).toBe(SCRIPT);
    expect(Object.keys(qualityGates())).toEqual(expect.arrayContaining(['bundleHash', 'scanSecrets', 'parseRecord', 'formatRecord', 'loadSettings']));
  });

  it('gate settings fall back to the defaults; invalid JSON is an error; the template file is valid', () => {
    const q = qualityGates();
    expect(q.loadSettings('')).toEqual(q.DEFAULT_SETTINGS);
    expect(q.loadSettings('{"unitTests":"required","secretScan":"nope","spectral":"warn"}')).toMatchObject({ unitTests: 'required', secretScan: 'block', spectral: 'warn' });
    expect(() => q.loadSettings('{')).toThrow(/not valid JSON/);
    expect(q.loadSettings(fs.readFileSync(path.join(REPO, 'ci/quality-gates.json'), 'utf8'))).toEqual(q.DEFAULT_SETTINGS);
  });
});

describe('F8 bundle hash (release identity)', () => {
  it('does not depend on order or location; changes with any content', () => {
    const q = qualityGates();
    const a = [{ path: 'apiproxy/a.xml', content: '<a/>' }, { path: 'apiproxy/policies/b.xml', content: '<b/>' }];
    expect(q.bundleHash(a)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(q.bundleHash([...a].reverse())).toBe(q.bundleHash(a));
    expect(q.bundleHash([a[0], { ...a[1], content: '<b />' }])).not.toBe(q.bundleHash(a));
    expect(q.bundleHash([a[0], { ...a[1], path: 'apiproxy/policies/c.xml' }])).not.toBe(q.bundleHash(a));
  });

  it('the pipeline (files on disk) and the portal (files from git) compute the same hash for a generated proxy', () => {
    const files = generated();
    const root = tmp();
    write(root, files);
    const cli = spawnSync(process.execPath, [SCRIPT, 'hash', '--bundle', path.join(root, 'proxies/customer-accounts-v1/apiproxy')], { encoding: 'utf8' });
    expect(cli.status).toBe(0);
    const portal = proxyBundleHash('customer-accounts-v1', Object.fromEntries(files.map((f) => [f.path, f.content])));
    expect(cli.stdout.trim()).toBe(portal);
    expect(proxyBundleHash('other-v1', Object.fromEntries(files.map((f) => [f.path, f.content])))).toBeNull();
  });
});

describe('F8 secret scan', () => {
  it('finds nothing in the APIM repository templates or in generated artifacts', () => {
    const q = qualityGates();
    const cli = spawnSync(process.execPath, [SCRIPT, 'scan', '.'], { cwd: REPO, encoding: 'utf8' });
    expect(cli.stdout).toContain('no secrets found');
    expect(cli.status).toBe(0);
    expect(q.scanSecrets(generated())).toEqual([]);
  });

  it('detects keys, tokens, private keys, literal credentials and plain KVM secrets – and never returns the matched text', () => {
    const q = qualityGates();
    // key-shaped values are assembled at run time, so this file holds no real-looking secret
    const files = [
      { path: 'p/apiproxy/resources/jsc/a.js', content: 'var apiKey = "a8F3kd92Ls0qWm11";\nvar tokenHeader = "Authorization";\nvar s = context.getVariable("private.client.secret");' },
      { path: 'p/apiproxy/policies/BA.xml', content: '<BasicAuthentication><Password>s3cret1</Password></BasicAuthentication>\n<Password ref="private.pwd"/>' },
      { path: 'p/apiproxy/targets/t.xml', content: '<URL>https://user:pa55word@backend.example.com/x</URL>\n<URL>https://{user}:{pwd}@backend/x</URL>' },
      { path: 'kvms/dev/k.json', content: JSON.stringify({ entries: [{ name: 'password', value: 'x1y2' }, { name: 'clientSecret', valueFrom: { secretManager: 'projects/p/secrets/s/versions/1' } }, { name: 'timeout', value: '30' }] }) },
      { path: 'x/key.pem', content: `-----BEGIN ${'RSA '}PRIVATE KEY-----\nabc` },
      { path: 'x/c.json', content: `{"k": "${'AIza'}${'x'.repeat(35)}"}` },
      { path: 'x/t.txt', content: `token ${'ghp_'}${'a'.repeat(36)}` },
    ];
    const found = q.scanSecrets(files);
    expect(found.map((f) => `${f.path}:${f.line}:${f.rule}`).sort()).toEqual(
      [
        'p/apiproxy/resources/jsc/a.js:1:hard-coded-secret',
        'p/apiproxy/policies/BA.xml:1:literal-credential-in-policy',
        'p/apiproxy/targets/t.xml:1:credentials-in-url',
        'kvms/dev/k.json:1:kvm-plain-secret',
        'x/key.pem:1:private-key',
        'x/c.json:1:google-api-key',
        'x/t.txt:1:github-token',
      ].sort(),
    );
    for (const f of found) expect(Object.keys(f).sort()).toEqual(['line', 'path', 'rule']);
  });
});

describe('F8 quality gates (CLI)', () => {
  /** a repository with one proxy, a fake npx (apigeelint) and optional unit tests */
  const repo = (opts: { settings?: object; js?: string; test?: string; lintExit?: number }) => {
    const root = tmp();
    const bin = path.join(root, '.bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho "fake npx $*"\nexit ${opts.lintExit ?? 0}\n`, { mode: 0o755 });
    const files = [
      { path: 'proxies/p-v1/apiproxy/p-v1.xml', content: '<APIProxy name="p-v1"/>' },
      { path: 'proxies/p-v1/apiproxy/resources/oas/spec.yaml', content: 'openapi: 3.0.3' },
      // F2: a proxy with a security profile (the baseline authenticates; the "security" gate passes)
      { path: 'proxies/p-v1/apiproxy/policies/FC-SecurityGuard.xml', content: '<FlowCallout name="FC-SecurityGuard"><SharedFlowBundle>sf-error-handler-v1</SharedFlowBundle></FlowCallout>' },
      ...(opts.js ? [{ path: 'proxies/p-v1/apiproxy/resources/jsc/x.js', content: opts.js }] : []),
      ...(opts.test ? [{ path: 'tests/unit/p-v1/x.test.js', content: opts.test }] : []),
      ...(opts.settings ? [{ path: 'ci/quality-gates.json', content: JSON.stringify(opts.settings) }] : []),
    ];
    write(root, files);
    const run = () =>
      spawnSync(process.execPath, [SCRIPT, 'gates', '--kind', 'proxy', '--artifact', 'p-v1', '--bundle', 'proxies/p-v1/apiproxy', '--report', 'r.json'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      });
    const report = () => JSON.parse(fs.readFileSync(path.join(root, 'r.json'), 'utf8'));
    return { root, run, report };
  };
  const status = (r: any, g: string) => r.gates.find((x: any) => x.name === g).status;

  it('passes a clean proxy and writes the report with the bundle hash', () => {
    const r = repo({});
    const out = r.run();
    expect(out.status).toBe(0);
    const rep = r.report();
    expect(rep).toMatchObject({ schema: 'apim-gates v1', artifact: 'p-v1', result: 'PASS' });
    expect(status(rep, 'lint')).toBe('PASS');
    expect(status(rep, 'spec')).toBe('PASS');
    expect(rep.bundleHash).toBe(spawnSync(process.execPath, [SCRIPT, 'hash', '--bundle', path.join(r.root, 'proxies/p-v1/apiproxy')], { encoding: 'utf8' }).stdout.trim());
  });

  it('blocks on lint errors and on secrets (warn only when the policy says so)', () => {
    expect(repo({ lintExit: 1 }).run().status).toBe(1);
    const leak = repo({ js: 'var clientSecret = "Zx81kd93LmQp02";' });
    expect(leak.run().status).toBe(1);
    expect(status(leak.report(), 'secrets')).toBe('FAIL');
    const warn = repo({ js: 'var clientSecret = "Zx81kd93LmQp02";', settings: { secretScan: 'warn' } });
    expect(warn.run().status).toBe(0);
    expect(warn.report().result).toBe('WARN');
  });

  it('unit tests: run when present, required blocks code without tests, failures block', () => {
    const ok = repo({ js: 'var a = 1;', test: "require('node:test')('ok', () => {});" });
    expect(ok.run().status).toBe(0);
    expect(status(ok.report(), 'unit')).toBe('PASS');
    const failing = repo({ js: 'var a = 1;', test: "require('node:test')('bad', () => { throw new Error('x'); });" });
    expect(failing.run().status).toBe(1);
    const missing = repo({ js: 'var a = 1;', settings: { unitTests: 'required' } });
    expect(missing.run().status).toBe(1);
    expect(status(missing.report(), 'unit')).toBe('FAIL');
    const lenient = repo({ js: 'var a = 1;' });
    expect(lenient.run().status).toBe(0);
    expect(status(lenient.report(), 'unit')).toBe('WARN');
  });

  it('usage errors exit 2', () => {
    expect(spawnSync(process.execPath, [SCRIPT, 'gates', '--kind', 'kvm'], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' }).status).toBe(2);
  });
});

describe('F8 release records', () => {
  it('round-trips the record line and finds it inside a build description', () => {
    const q = qualityGates();
    const line = q.formatRecord({ kind: 'proxy', artifact: 'orders-v1', env: 'uat', rev: '7', bundle: 'sha256:ab', commit: '1a2b', action: 'promote', gates: 'pass' });
    expect(line).toBe('apim-release kind=proxy artifact=orders-v1 env=uat rev=7 bundle=sha256:ab commit=1a2b action=promote gates=pass');
    expect(q.parseRecord(`build 12\n${line}\n`)).toEqual({ kind: 'proxy', artifact: 'orders-v1', env: 'uat', rev: '7', bundle: 'sha256:ab', commit: '1a2b', action: 'promote', gates: 'pass' });
    expect(q.parseRecord('proxy orders-v1 -> PROD prod @ 1a2b3c4d')).toBeNull();
    expect(q.parseRecord('apim-release kind=proxy env=dev')).toBeNull();
    expect(q.parseRecord(null)).toBeNull();
  });

  it('the deploy script writes the same format', () => {
    const sh = fs.readFileSync(path.join(REPO, 'ci/scripts/apigee-deploy.sh'), 'utf8');
    const fn = sh.slice(sh.indexOf('release_record() {'), sh.indexOf('\n}\n', sh.indexOf('release_record() {')) + 3);
    const root = tmp();
    const out = spawnSync('bash', ['-c', `set -euo pipefail\nWORKSPACE=${root}\nARTIFACT_NAME=orders-v1\nDEPLOY_ENV=uat\n${fn}\nrelease_record proxy 7 deploy sha256:ab pass >/dev/null`], { cwd: root, encoding: 'utf8' });
    expect(out.status).toBe(0);
    expect(qualityGates().parseRecord(fs.readFileSync(path.join(root, '.release-record'), 'utf8'))).toMatchObject({ artifact: 'orders-v1', env: 'uat', rev: '7', bundle: 'sha256:ab', action: 'deploy', gates: 'pass' });
  });

  it('maps a record to the portal environment and the deployment source', () => {
    expect(portalEnvOf({ artifact: 'a', env: 'prod-1', rev: '3' }, 'release-prod/apigee-proxy-a', ENVS)).toBe('prod');
    expect(portalEnvOf({ artifact: 'a', env: 'whatever', rev: '3' }, ROLLBACK_PROD_JOB, ENVS)).toBe('prod');
    expect(portalEnvOf({ artifact: 'a', env: 'uat', rev: '3' }, PROMOTE_JOB, ENVS)).toBe('uat');
    expect(portalEnvOf({ artifact: 'a', env: 'unknown', rev: '3' }, 'apigee-proxy-a', ENVS)).toBeNull();
    expect([sourceOf('promote'), sourceOf('rollback'), sourceOf('deploy'), sourceOf(undefined)]).toEqual(['PROMOTION', 'ROLLBACK', 'PIPELINE', 'PIPELINE']);
    expect(proxyJobs('a')).toEqual(['apigee-proxy-a', 'release-nonprod/apigee-proxy-a', 'release-prod/apigee-proxy-a', 'apigee-promote-platform', 'apigee-rollback-platform', 'release-prod/apigee-rollback-platform']);
  });
});

describe('F8 release policy', () => {
  it('default: every environment except sandboxes, production last, stricter rules towards production', () => {
    const p = defaultPolicy(stageOf, ENVS);
    expect(p.path).toEqual(['dev', 'sit', 'uat', 'prod']);
    expect(Object.keys(p.stages)).toEqual(['sit', 'uat', 'prod']);
    expect(p.stages.sit.approvals).toEqual([]);
    expect(p.stages.uat).toMatchObject({ approvals: ['REVIEWER'], evidence: true });
    expect(p.stages.prod).toMatchObject({ approvals: ['PRODUCT_OWNER'], changeTicket: true, evidence: true, securityForSensitive: true });
    expect(p.requireSameBundle).toBe(true);
    expect(policyProblems(p, ENVS)).toEqual([]);
    expect([previousInPath(p, 'uat'), nextInPath(p, 'uat'), previousInPath(p, 'dev'), nextInPath(p, 'prod')]).toEqual(['sit', 'prod', null, null]);
  });

  it('a stored policy is completed: unknown environments dropped, new targets get their default rule, invalid roles removed', () => {
    const p = normalizePolicy({ path: ['dev', 'gone', 'uat', 'prod'], stages: { uat: { approvals: ['OPS', 'CONSUMER' as any], changeTicket: false, evidence: false, securityForSensitive: false } } } as any, stageOf, ENVS);
    expect(p.path).toEqual(['dev', 'uat', 'prod']);
    expect(p.stages.uat.approvals).toEqual(['OPS']);
    expect(p.stages.prod.approvals).toEqual(['PRODUCT_OWNER']);
    expect(p.gates.secretScan).toBe('block');
  });

  it('reports invalid policies', () => {
    const p = defaultPolicy(stageOf, ENVS);
    expect(policyProblems({ ...p, path: ['prod', 'dev'] }, ENVS).join()).toContain('Production must be the last');
    expect(policyProblems({ ...p, path: ['dev', 'dev', 'prod'] }, ENVS).join()).toContain('appears twice');
    expect(policyProblems({ ...p, path: ['dev', 'nope'] }, ENVS).join()).toContain('Unknown environment');
    expect(policyProblems({ ...p, stages: { ...p.stages, sit: { ...p.stages.sit, approvals: ['DESIGNER'] } } }, ENVS).join()).toContain('cannot approve');
    expect(policyProblems({ ...p, gates: { ...p.gates, apigeelintExcluded: 'bad rule' } }, ENVS).join()).toContain('apigeelintExcluded');
  });

  it('separates the security fields (Security) from the rest (architect)', () => {
    const p = defaultPolicy(stageOf, ENVS);
    expect(changedFields(p, { ...p, gates: { ...p.gates, secretScan: 'warn' } })).toEqual({ security: true, securityWeakened: true, other: false });
    expect(changedFields(p, { ...p, stages: { ...p.stages, prod: { ...p.stages.prod, securityForSensitive: false } } })).toEqual({ security: true, securityWeakened: true, other: false });
    expect(changedFields(p, { ...p, gates: { ...p.gates, unitTests: 'required' } })).toEqual({ security: false, securityWeakened: false, other: true });
    expect(changedFields(p, { ...p, path: ['dev', 'uat', 'prod'] })).toEqual({ security: false, securityWeakened: false, other: true });
  });

  it('only Security relaxes a security setting; making one stricter is not a relaxation', () => {
    const p = defaultPolicy(stageOf, ENVS);
    const relaxed = { ...p, gates: { ...p.gates, secretScan: 'warn' as const } };
    expect(changedFields(relaxed, p)).toEqual({ security: true, securityWeakened: false, other: false });
    const uatSecurity = { ...p, stages: { ...p.stages, uat: { ...p.stages.uat, securityForSensitive: true } } };
    expect(changedFields(p, uatSecurity).securityWeakened).toBe(false);
    expect(changedFields(uatSecurity, p).securityWeakened).toBe(true);
  });

  it('Security approves production for partner / external APIs and confidential / restricted data', () => {
    const p = defaultPolicy(stageOf, ENVS);
    expect([isSensitive('PARTNER', null), isSensitive('INTERNAL', 'restricted'), isSensitive('INTERNAL', 'INTERNAL')]).toEqual([true, true, false]);
    expect(requiredApprovals(p.stages.prod, true)).toEqual(['PRODUCT_OWNER', 'SECURITY']);
    expect(requiredApprovals(p.stages.prod, false)).toEqual(['PRODUCT_OWNER']);
    expect(requiredApprovals(p.stages.uat, true)).toEqual(['REVIEWER']);
    expect(requiredApprovals(undefined, true)).toEqual([]);
  });
});

describe('F8 DORA metrics', () => {
  it('frequency, lead time, change failure rate, time to restore, share through the pipeline', () => {
    const t = (h: number) => new Date(Date.UTC(2026, 11, 1) + h * 3_600_000).toISOString();
    const m = doraMetrics(
      [
        { deployed_at: t(10), status: 'REPLACED', source: 'PROMOTION', action: 'promote', release_created_at: t(0) },
        { deployed_at: t(30), status: 'ROLLED_BACK', source: 'PROMOTION', action: 'deploy', release_created_at: t(20) },
        { deployed_at: t(31), status: 'LIVE', source: 'ROLLBACK', action: 'rollback', release_created_at: t(0) },
        { deployed_at: t(50), status: 'LIVE', source: 'OUTSIDE_PIPELINE', action: 'deploy', release_created_at: null },
      ],
      [{ created_at: t(30.5), finished_at: t(31) }],
      14,
    );
    expect(m).toEqual({ days: 14, deployments: 3, rollbacks: 1, deploymentsPerWeek: 1.5, leadTimeHours: 10, changeFailureRate: 33.3, timeToRestoreHours: 0.5, throughPipeline: 75 });
    expect(doraMetrics([], [], 30)).toMatchObject({ deployments: 0, leadTimeHours: null, changeFailureRate: null, throughPipeline: null });
  });
});

describe('F8 pipeline files', () => {
  const read = (p: string) => fs.readFileSync(path.join(REPO, p), 'utf8');

  it('apigee-deploy.sh: gates before import, secret scan of configuration files, revision kind, release record', () => {
    const sh = read('ci/scripts/apigee-deploy.sh');
    expect(spawnSync('bash', ['-n', path.join(REPO, 'ci/scripts/apigee-deploy.sh')]).status).toBe(0);
    expect(sh.indexOf('quality-gates.js gates')).toBeGreaterThan(0);
    expect(sh.indexOf('quality-gates.js gates')).toBeLessThan(sh.indexOf('action=import'));
    expect(sh).toMatch(/\(targetservers\|kvms\|propertysets\)\/ \]\]; then scan_config/);
    expect(sh).toMatch(/revision\)\s+deploy_revision/);
    expect(sh).toContain('release_record "$kind" "$REV" deploy "$hash" "$gates"');
    expect(sh).toContain('release_record "$kind" "$rev" "$action"');
  });

  it('dev pipelines run the gates and write the record; release jobs put it into the description', () => {
    for (const f of ['ci/Jenkinsfile.proxy', 'ci/Jenkinsfile.sharedflow']) {
      expect(read(f)).toContain('quality-gates.js gates');
      expect(read(f)).toContain('apim-release kind=');
      expect(read(f)).toMatch(/archiveArtifacts artifacts: 'gates-report.json(,api-tests-report.json)?'/);
    }
    const proxy = read('ci/Jenkinsfile.proxy');
    expect(proxy.indexOf("stage('Release record')")).toBeLessThan(proxy.indexOf("stage('Smoke test')"));
    for (const f of ['ci/Jenkinsfile.release-prod', 'ci/Jenkinsfile.release-branch', 'ci/Jenkinsfile.promote', 'ci/Jenkinsfile.rollback'])
      expect(read(f)).toContain("readFile('.release-record')");
  });

  it('promotion refuses production; the production rollback asks for approval and a change ticket', () => {
    expect(read('ci/Jenkinsfile.promote')).toMatch(/\['prod', 'production', 'prd'\]/);
    const rb = read('ci/Jenkinsfile.rollback');
    // the pipeline recognises the production job by its CHANGE_TICKET parameter: only that job may have it
    expect(rb).toContain("env.PRODUCTION = params.CHANGE_TICKET != null ? 'true' : 'false'");
    expect(rollbackProdJobXml('https://github.com/o/r.git', 'main')).toContain('<name>CHANGE_TICKET</name>');
    expect(rollbackProdJobXml('https://github.com/o/r.git', 'main')).not.toContain('<name>APIGEE_ENV</name>');
    expect(Object.keys(revisionJobParams({ kind: 'proxy', name: 'a', revision: '1', env: 'dev', requestId: 'r' }))).not.toContain('CHANGE_TICKET');
    expect(rb).toContain("stage('Approval')");
    expect(rb).toContain('CHANGE_TICKET is required');
    for (const f of ['ci/Jenkinsfile.promote', 'ci/Jenkinsfile.rollback']) expect(read(f)).toContain('KIND=revision');
  });

  it('job names and the production rollback job definition', () => {
    expect([PROMOTE_JOB, ROLLBACK_JOB, ROLLBACK_PROD_JOB]).toEqual(['apigee-promote-platform', 'apigee-rollback-platform', 'release-prod/apigee-rollback-platform']);
    expect(jobName('promote', 'platform')).toBe(PROMOTE_JOB);
    const xml = rollbackProdJobXml('https://github.com/o/r.git', 'main');
    expect(xml).toContain('<scriptPath>ci/Jenkinsfile.rollback</scriptPath>');
    expect(xml).toContain('<name>*/main</name>');
    for (const p of ['ARTIFACT_KIND', 'ARTIFACT_NAME', 'REVISION', 'CHANGE_TICKET']) expect(xml).toContain(`<name>${p}</name>`);
    expect(xml).not.toContain('<triggers>');
  });
});
