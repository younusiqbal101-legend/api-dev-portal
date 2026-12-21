/**
 * Configuration management framework: the KVM file merge (key level, secrets as Secret Manager references only,
 * config.maskedKeys), the value rules, the reserved platform KVMs in step with the shared flow, the sf-config-lookup-v1
 * bundle and its JavaScript run against a simulated Apigee message context, the FlowCallout snippet, the F7 completeness
 * check reading lookup FlowCallouts, the platform artifact order and migration 021.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  flowCalloutSnippet, kvmFileText, LOOKUP_FLOW, MASKED_KEYS_ENTRY, mergeKvmFile, RESERVED_KVM_DEFAULTS, reservedKvms, secretIdOf, valueProblems,
} from '../src/modules/kvmconfig/kvmconfig.standard';
import { CopyInput, EntryInput, Selection } from '../src/modules/kvmconfig/kvmconfig.schema';
import { changeBranch } from '../src/modules/config/config.service';
import { PLATFORM_ARTIFACTS } from '../src/modules/platform/platform.artifacts';
import { PATTERNS } from '../src/modules/patterns/patterns.standard';

const ROOT = path.resolve(__dirname, '../../..');
const BUNDLE = path.join(ROOT, 'templates/apim-repo/sharedflows', LOOKUP_FLOW, 'sharedflowbundle');
const read = (...p: string[]) => fs.readFileSync(path.join(BUNDLE, ...p), 'utf8');
const INPUT_JS = read('resources/jsc/config-input.js');
const RESULT_JS = read('resources/jsc/config-result.js');
const REF = (k: string) => `projects/p1/secrets/kvm-dev-backend-config-${k}/versions/3`;

// ---------------------------------------------------------------- simulated message context
type Vars = Record<string, any>;
function ctx(initial: Vars) {
  const v: Vars = { ...initial };
  const context = {
    getVariable: (n: string) => (n in v ? v[n] : null),
    setVariable: (n: string, x: any) => (v[n] = x),
    removeVariable: (n: string) => delete v[n],
  };
  const exec = (src: string) => vm.runInNewContext(src, { context });
  return { v, exec };
}
/** JS-CfgInput → (KVM-CfgGet simulated from `kvm`) → JS-CfgResult, stopping where FC-CfgRaise would raise */
function lookup(input: Vars, kvm: Record<string, string> | null, carry: Vars = {}) {
  const c = ctx({ ...carry, ...Object.fromEntries(Object.entries(input).map(([k, x]) => [`config.input.${k}`, x])) });
  c.exec(INPUT_JS);
  if (c.v['config.result.raise'] === 'true') return c.v;
  if (kvm) {
    const key = c.v['config.key'];
    if (key in kvm) c.v['private.config.raw'] = kvm[key];
    if (MASKED_KEYS_ENTRY in kvm) c.v['config.maskedKeys'] = kvm[MASKED_KEYS_ENTRY];
  }
  c.exec(RESULT_JS);
  return c.v;
}

// ---------------------------------------------------------------- KVM file merge
describe('mergeKvmFile', () => {
  const existing = JSON.stringify({ name: 'backend-config', encrypted: true, entries: [{ name: 'fromApiEditor', value: 'keep' }, { name: 'timeoutMs', value: '1000' }] });

  it('changes only the given keys and keeps the others (the F7 API editor shares the file)', () => {
    const f = mergeKvmFile(existing, 'backend-config', [{ key: 'timeoutMs', value: '3000' }, { key: 'region', value: 'eu' }], []);
    expect(f.entries).toEqual([{ name: 'fromApiEditor', value: 'keep' }, { name: 'timeoutMs', value: '3000' }, { name: 'region', value: 'eu' }]);
    expect(f.name).toBe('backend-config');
  });
  it('writes a secret as a Secret Manager reference only and lists it in config.maskedKeys', () => {
    const f = mergeKvmFile(undefined, 'backend-config', [{ key: 'partnerApiKey', secretRef: REF('partnerApiKey') }, { key: 'a', value: '1' }, { key: 'zToken', secretRef: REF('zToken') }], []);
    expect(f.entries.find((e) => e.name === 'partnerApiKey')).toEqual({ name: 'partnerApiKey', valueFrom: { secretManager: REF('partnerApiKey') } });
    expect(f.entries.find((e) => e.name === MASKED_KEYS_ENTRY)).toEqual({ name: MASKED_KEYS_ENTRY, value: 'partnerApiKey,zToken' });
    expect(f.encrypted).toBe(true);
    expect(kvmFileText(f)).not.toMatch(/"value":\s*"[^"]*secret/i);
  });
  it('removes keys and drops config.maskedKeys when no secret is left', () => {
    const start = mergeKvmFile(existing, 'backend-config', [{ key: 'k', secretRef: REF('k') }], []);
    const f = mergeKvmFile(kvmFileText(start), 'backend-config', [], ['k', 'timeoutMs']);
    expect(f.entries).toEqual([{ name: 'fromApiEditor', value: 'keep' }]);
  });
  it('recomputes config.maskedKeys from the file (a stale list is never kept)', () => {
    const stale = JSON.stringify({ name: 'm', entries: [{ name: MASKED_KEYS_ENTRY, value: 'gone,other' }, { name: 'x', valueFrom: { secretManager: REF('x') } }] });
    expect(mergeKvmFile(stale, 'm', [], []).entries).toEqual([{ name: 'x', valueFrom: { secretManager: REF('x') } }, { name: MASKED_KEYS_ENTRY, value: 'x' }]);
  });
  it('refuses a broken file and an upsert of config.maskedKeys', () => {
    expect(() => mergeKvmFile('{', 'm', [], [])).toThrow(/not valid JSON/);
    expect(() => mergeKvmFile('{"name":"m"}', 'm', [], [])).toThrow(/no entries/);
    expect(() => mergeKvmFile(undefined, 'm', [{ key: MASKED_KEYS_ENTRY, value: 'a' }], [])).toThrow(/written by the portal/);
  });
});

// ---------------------------------------------------------------- value rules
describe('value rules', () => {
  const e = (over: Partial<Parameters<typeof valueProblems>[0]>) => ({ key_name: 'timeoutMs', secret: false, value: '1000', secret_ref: null, ...over });
  it('accepts a plain value and a secret with a reference', () => {
    expect(valueProblems(e({}))).toEqual([]);
    expect(valueProblems(e({ key_name: 'apiKey', secret: true, value: null, secret_ref: REF('apiKey') }))).toEqual([]);
  });
  it('refuses empty values, CHANGE-ME, a secret without a reference and secret-like keys stored in plain text', () => {
    expect(valueProblems(e({ value: '' }))[0]).toMatch(/no value/);
    expect(valueProblems(e({ value: 'CHANGE-ME' }))[0]).toMatch(/CHANGE-ME/);
    expect(valueProblems(e({ secret: true, value: null, secret_ref: null }))[0]).toMatch(/Secret Manager/);
    expect(valueProblems(e({ key_name: 'partnerPassword', value: 'x' }))[0]).toMatch(/looks like a secret/);
  });
  it('never puts the value into a message', () => {
    expect(valueProblems(e({ key_name: 'clientSecret', value: 'Sup3rS3cret' })).join(' ')).not.toContain('Sup3rS3cret');
  });
  it('names one Secret Manager secret per environment / KVM / key', () => {
    expect(secretIdOf('dev', 'backend-config', 'apiKey')).toBe('kvm-dev-backend-config-apiKey');
  });
});

// ---------------------------------------------------------------- schema
describe('input validation', () => {
  const ok = { environment: 'dev', kvmName: 'backend-config', keyName: 'timeoutMs', value: '1000', apimTask: 'APIM-1234' };
  it('needs environment, APIM task, KVM name and key name', () => {
    expect(EntryInput.safeParse(ok).success).toBe(true);
    for (const k of ['environment', 'kvmName', 'keyName', 'apimTask'] as const) expect(EntryInput.safeParse({ ...ok, [k]: undefined }).success, k).toBe(false);
    expect(EntryInput.safeParse({ ...ok, kvmName: 'has space' }).success).toBe(false);
    expect(EntryInput.safeParse({ ...ok, apimTask: 'x' }).success).toBe(false);
  });
  it('a deployment selection names at least one KVM, task or entry; copy needs entries', () => {
    expect(Selection.safeParse({}).success).toBe(false);
    expect(Selection.safeParse({ kvms: ['backend-config'] }).success).toBe(true);
    expect(CopyInput.safeParse({ ids: [], toEnvironment: 'test', apimTask: 'APIM-1' }).success).toBe(false);
  });
});

// ---------------------------------------------------------------- reserved platform KVMs
describe('platform KVMs', () => {
  it('the portal and the shared flow refuse the same platform KVMs', () => {
    const js = /var RESERVED = (\[[^\]]+\])/.exec(INPUT_JS)![1];
    expect(JSON.parse(js).sort()).toEqual([...RESERVED_KVM_DEFAULTS].sort());
    for (const k of RESERVED_KVM_DEFAULTS) expect(reservedKvms()).toContain(k);
  });
});

// ---------------------------------------------------------------- bundle
describe('sf-config-lookup-v1 bundle', () => {
  const steps = (xml: string) => [...xml.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);
  it('every step has a policy file, every policy is used, JS files exist, errors go through sf-error-handler-v1', () => {
    const policies = fs.readdirSync(path.join(BUNDLE, 'policies')).map((f) => f.replace(/\.xml$/, ''));
    const used = new Set(steps(read('sharedflows/default.xml')));
    expect([...used].filter((s) => !policies.includes(s))).toEqual([]);
    expect(policies.filter((p) => !used.has(p))).toEqual([]);
    for (const p of policies) {
      const xml = read('policies', `${p}.xml`);
      const res = /<ResourceURL>jsc:\/\/([^<]+)<\/ResourceURL>/.exec(xml);
      if (res) expect(fs.existsSync(path.join(BUNDLE, 'resources/jsc', res[1])), res[1]).toBe(true);
      if (/<FlowCallout/.test(xml)) expect(xml).toContain('<SharedFlowBundle>sf-error-handler-v1</SharedFlowBundle>');
    }
    expect(fs.existsSync(path.join(BUNDLE, `${LOOKUP_FLOW}.xml`))).toBe(true);
  });
  it('reads environment scope into private.* only, with a short cache', () => {
    const kvm = read('policies/KVM-CfgGet.xml');
    expect(kvm).toContain('<MapName ref="config.kvm"/>');
    expect(kvm).toContain('<Scope>environment</Scope>');
    expect(kvm).toMatch(/<ExpiryTimeInSecs>120<\/ExpiryTimeInSecs>/);
    const assigned = [...kvm.matchAll(/assignTo="([^"]+)"/g)].map((m) => m[1]);
    expect(assigned).toEqual(['private.config.raw', 'config.maskedKeys']);
  });
  it('JavaScript is ES5', () => {
    for (const src of [INPUT_JS, RESULT_JS]) {
      expect(src).not.toMatch(/\b(let|const)\s|=>|`/);
      expect(() => new vm.Script(src)).not.toThrow();
    }
  });
  it('is a platform artifact deployed after sf-error-handler-v1 and listed in the pattern catalogue', () => {
    const names = PLATFORM_ARTIFACTS.map((a) => a.name);
    expect(names.indexOf(LOOKUP_FLOW)).toBeGreaterThan(names.indexOf('sf-error-handler-v1'));
    expect(PATTERNS.find((p) => p.name === LOOKUP_FLOW)?.status).toBe('PLATFORM');
  });
});

// ---------------------------------------------------------------- JavaScript behaviour
describe('sf-config-lookup-v1 JavaScript', () => {
  const KVM = { timeoutMs: '3000', partnerApiKey: 'k-123', [MASKED_KEYS_ENTRY]: 'partnerApiKey' };

  it('returns a plain value in config.value and the assignTo variable', () => {
    const v = lookup({ kvm: 'backend-config', key: 'timeoutMs', assignTo: 'backend.timeoutMs' }, KVM);
    expect(v['config.result.raise']).toBe('false');
    expect(v['config.found']).toBe('true');
    expect(v['config.value']).toBe('3000');
    expect(v['backend.timeoutMs']).toBe('3000');
    expect(v['private.config.value']).toBeUndefined();
  });
  it('returns a secret only in private.* – also when the caller did not say it is a secret (config.maskedKeys)', () => {
    const v = lookup({ kvm: 'backend-config', key: 'partnerApiKey' }, KVM);
    expect(v['private.config.value']).toBe('k-123');
    expect(v['config.value']).toBeUndefined();
    const bad = lookup({ kvm: 'backend-config', key: 'partnerApiKey', assignTo: 'partner.key' }, KVM);
    expect(bad['config.result.code']).toBe('CONFIG_LOOKUP_INVALID');
    expect(bad['partner.key']).toBeUndefined();
    const ok = lookup({ kvm: 'backend-config', key: 'partnerApiKey', assignTo: 'private.partner.key', secret: 'true' }, KVM);
    expect(ok['private.partner.key']).toBe('k-123');
    expect(lookup({ kvm: 'backend-config', key: 'timeoutMs', assignTo: 'x', secret: 'true' }, KVM)['config.result.code']).toBe('CONFIG_LOOKUP_INVALID');
  });
  it('raises CONFIG_KEY_NOT_FOUND for a missing required key, uses the default or nothing otherwise', () => {
    const v = lookup({ kvm: 'backend-config', key: 'nope' }, KVM);
    expect(v['config.result.code']).toBe('CONFIG_KEY_NOT_FOUND');
    expect(v['config.result.status']).toBe('500');
    expect(v['config.result.message']).toContain('nope');
    const d = lookup({ kvm: 'backend-config', key: 'nope', required: 'false', default: '5', assignTo: 'a.b' }, KVM);
    expect([d['config.result.raise'], d['config.found'], d['config.value'], d['a.b']]).toEqual(['false', 'false', '5', '5']);
    const n = lookup({ kvm: 'backend-config', key: 'nope', required: 'false' }, KVM);
    expect([n['config.result.raise'], n['config.found'], n['config.value']]).toEqual(['false', 'false', undefined]);
  });
  it('leaves nothing of an earlier call in the same request', () => {
    const first = lookup({ kvm: 'backend-config', key: 'partnerApiKey' }, KVM);
    const second = lookup({ kvm: 'other', key: 'missing', required: 'false' }, { a: '1' }, first);
    expect(second['config.value']).toBeUndefined();
    expect(second['private.config.value']).toBeUndefined();
    expect(second['config.found']).toBe('false');
  });
  it('refuses invalid input and platform KVMs before the KVM is read', () => {
    expect(lookup({ key: 'a' }, KVM)['config.result.code']).toBe('CONFIG_LOOKUP_INVALID');
    expect(lookup({ kvm: 'backend-config' }, KVM)['config.result.code']).toBe('CONFIG_LOOKUP_INVALID');
    expect(lookup({ kvm: 'backend-config', key: MASKED_KEYS_ENTRY }, KVM)['config.result.code']).toBe('CONFIG_LOOKUP_INVALID');
    expect(lookup({ kvm: 'backend-config', key: 'a', assignTo: '1bad var' }, KVM)['config.result.code']).toBe('CONFIG_LOOKUP_INVALID');
    for (const k of RESERVED_KVM_DEFAULTS) {
      const v = lookup({ kvm: k, key: 'a' }, KVM);
      expect(v['config.result.code'], k).toBe('CONFIG_LOOKUP_INVALID');
      expect(v['config.kvm']).toBeUndefined();
    }
  });
  it('never puts a value into an error message', () => {
    const v = lookup({ kvm: 'backend-config', key: 'partnerApiKey', assignTo: 'public.x' }, KVM);
    expect(v['config.result.message']).not.toContain('k-123');
  });
});

// ---------------------------------------------------------------- snippet + F7 completeness check
describe('usage in a proxy', () => {
  const require_ = createRequire(__filename);
  const cc = require_(path.join(ROOT, 'templates/apim-repo/ci/scripts/config-check.js'));
  it('the snippet calls the shared flow with the KVM and key', () => {
    const s = flowCalloutSnippet('backend-config', 'partnerApiKey', { secret: true, assignTo: 'private.partner.key' });
    expect(s).toContain(`<SharedFlowBundle>${LOOKUP_FLOW}</SharedFlowBundle>`);
    expect(s).toContain('<Parameter name="config.input.kvm">backend-config</Parameter>');
    expect(s).toContain('<Parameter name="config.input.secret">true</Parameter>');
    expect(s).toMatch(/name="FC-Config-partnerApiKey"/);
  });
  it('the F7 pre-deploy check sees the keys a proxy reads through the shared flow', () => {
    const files = [
      { path: 'policies/FC-Config-timeoutMs.xml', content: flowCalloutSnippet('backend-config', 'timeoutMs', { assignTo: 'b.t' }) },
      { path: 'policies/FC-Config-opt.xml', content: flowCalloutSnippet('optional-config', 'flag', { required: false }) },
    ];
    const refs = cc.bundleReferences(files);
    expect(refs.kvms).toEqual([{ name: 'backend-config', keys: ['timeoutMs'], dynamicKeys: false }]);
    const repo = { read: (p: string) => (p === 'kvms/dev/backend-config.json' ? JSON.stringify({ name: 'backend-config', entries: [{ name: 'other', value: '1' }] }) : undefined), list: () => [] };
    const items = cc.checkCompleteness(refs, repo, 'dev');
    expect(items.find((i: any) => i.kind === 'kvm')).toMatchObject({ status: 'MISSING_KEYS', missingKeys: ['timeoutMs'] });
  });
});

// ---------------------------------------------------------------- F7 change + migration
describe('F7 change and migration 021', () => {
  it('a catalogue deployment works on its own branch per environment', () => {
    expect(changeBranch({ source: 'KVM_CATALOGUE', proxy_name: null, environment: 'test' })).toBe('portal/kvm-config-test');
  });
  it('migration 021 adds the tables, the KVM_CATALOGUE source and keeps secret values out of the database', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../src/db/migrations/021_kvm_config.sql'), 'utf8');
    for (const t of ['kvm_entries', 'kvm_entry_history', 'kvm_deployments', 'kvm_entry_live']) expect(sql).toMatch(new RegExp(`CREATE TABLE (IF NOT EXISTS )?${t} \\(`));
    expect(sql).toContain("'KVM_CATALOGUE'");
    expect(sql).toMatch(/NOT secret OR value IS NULL/);
    expect(sql).toMatch(/UNIQUE\s*\(environment, kvm_name, key_name\)/);
  });
});
