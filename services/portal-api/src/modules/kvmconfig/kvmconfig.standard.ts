/**
 * Configuration management framework – the standard of the KVM configuration catalogue.
 *
 *   entry       environment + KVM name + key name + value (or a Secret Manager reference for a secret) + APIM task
 *   approval    every new version (and every removal) is approved by a reviewer who did not make the change
 *   deployment  approved entries are merged key by key into the F7 KVM file kvms/<env>/<kvm>.json (other keys are kept)
 *               and applied by the F7 configuration pipeline (apigee-config-platform); production through the release-prod job
 *   runtime     proxies read a key with the shared flow sf-config-lookup-v1 (KVM name + key in, value out)
 *
 * Secret values never reach the portal database, git, Jenkins logs or the shared flow's public variables: they go to
 * Secret Manager on save, the KVM file holds valueFrom.secretManager, and the KVM entry config.maskedKeys lists the
 * secret keys so sf-config-lookup-v1 always returns them in private.config.value.
 */
import { config } from '../../config';
import type { Role } from '../../types/domain';
import { DATA_KVM } from '../data/data.standard';
import { OBS_CONFIG_KVM } from '../observability/observability.standard';
import { TARGET_AUTH_KVM } from '../patterns/patterns.standard';
import { SECURITY_KVM } from '../security/security.standard';
import { TARGET_RESPONSE_KVM } from '../targetresponse/targetresponse.standard';
import { SECRET_LIKE_KEY_RE, SQLI_KVM } from '../config/config.standard';

export const LOOKUP_FLOW = 'sf-config-lookup-v1';
/** KVM entry written by the portal: comma-separated secret keys of the KVM (read by sf-config-lookup-v1). */
export const MASKED_KEYS_ENTRY = 'config.maskedKeys';
/** KVM and key names: what the configuration pipeline accepts (ci/scripts/apigee-deploy.sh). */
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
export const MAX_VALUE_LENGTH = 10000;
export const PLACEHOLDER = 'CHANGE-ME';

/** KVMs owned by the platform frameworks – never edited here and refused by sf-config-lookup-v1 (config-input.js). */
export const reservedKvms = () => [...new Set([config.apigee.errorKvm, config.apigee.trafficKvm, OBS_CONFIG_KVM, SECURITY_KVM, DATA_KVM, TARGET_AUTH_KVM, SQLI_KVM, TARGET_RESPONSE_KVM])];
/** The list built into sf-config-lookup-v1 (default names) – kept in step with config-input.js (tested). */
export const RESERVED_KVM_DEFAULTS = ['error-catalog', 'traffic-limits', OBS_CONFIG_KVM, SECURITY_KVM, DATA_KVM, TARGET_AUTH_KVM, SQLI_KVM, TARGET_RESPONSE_KVM];

// ---------------------------------------------------------------- roles
/** every role that reads the catalogue and the deployments */
export const KVC_STAFF: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'SECURITY', 'TESTER'];
/** create, change, submit, copy entries and request removals */
export const KVC_AUTHORS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];
/** approve / reject a change – never their own */
export const KVC_REVIEWERS: Role[] = ['REVIEWER', 'OPS', 'ARCHITECT'];
/** deploy approved entries to an environment */
export const KVC_DEPLOYERS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];

// ---------------------------------------------------------------- statuses
export type EntryStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REMOVED';
export type ChangeType = 'UPSERT' | 'REMOVE';
export interface Snapshot {
  version: number;
  secret: boolean;
  value: string | null;
  secretRef: string | null;
  removed?: boolean;
}

/** Problems that keep a value from being submitted (messages never contain the value). */
export function valueProblems(e: { key_name: string; secret: boolean; value: string | null; secret_ref: string | null }): string[] {
  const out: string[] = [];
  if (e.secret) {
    if (!e.secret_ref) out.push(`${e.key_name} is a secret without a value – enter the value (it goes to Secret Manager)`);
  } else {
    if (e.value === null || e.value === '') out.push(`${e.key_name} has no value`);
    else if (e.value.includes(PLACEHOLDER)) out.push(`${e.key_name} still contains ${PLACEHOLDER}`);
    if (SECRET_LIKE_KEY_RE.test(e.key_name)) out.push(`${e.key_name} looks like a secret – tick "Secret" so the value goes to Secret Manager`);
  }
  return out;
}

/** Secret Manager secret id of an entry (one secret per environment / KVM / key; every change adds a version). */
export const secretIdOf = (environment: string, kvm: string, key: string) => `kvm-${environment}-${kvm}-${key}`;

// ---------------------------------------------------------------- KVM file merge
export interface KvmFileEntry {
  name: string;
  value?: string;
  valueFrom?: { secretManager: string };
}
export interface KvmFile {
  name: string;
  encrypted: boolean;
  entries: KvmFileEntry[];
}
export interface Upsert {
  key: string;
  value?: string | null;
  secretRef?: string | null;
}

/**
 * Merges approved entries into the F7 KVM file of one environment. Keys that are not in the upserts / removals stay as
 * they are (they may come from the F7 API configuration editor), so several APIs and the catalogue share a KVM.
 * The config.maskedKeys entry lists every secret key of the file afterwards (removed when there is none).
 */
export function mergeKvmFile(existing: string | undefined, kvm: string, upserts: Upsert[], removals: string[]): KvmFile {
  let file: KvmFile = { name: kvm, encrypted: true, entries: [] };
  if (existing !== undefined) {
    let parsed: any;
    try {
      parsed = JSON.parse(existing);
    } catch {
      throw new Error(`kvms/…/${kvm}.json in the APIM repo is not valid JSON – fix the file first`);
    }
    if (!parsed || !Array.isArray(parsed.entries)) throw new Error(`kvms/…/${kvm}.json in the APIM repo has no entries array – fix the file first`);
    file = { name: kvm, encrypted: parsed.encrypted !== false, entries: parsed.entries.filter((e: any) => e && typeof e.name === 'string') };
  }
  const byName = new Map(file.entries.map((e) => [e.name, e] as const));
  for (const u of upserts) {
    if (u.key === MASKED_KEYS_ENTRY) throw new Error(`${MASKED_KEYS_ENTRY} is written by the portal`);
    byName.set(u.key, u.secretRef ? { name: u.key, valueFrom: { secretManager: u.secretRef } } : { name: u.key, value: u.value ?? '' });
  }
  for (const k of removals) byName.delete(k);
  byName.delete(MASKED_KEYS_ENTRY);
  const entries = [...byName.values()];
  const masked = entries.filter((e) => e.valueFrom?.secretManager).map((e) => e.name).sort();
  if (masked.length) entries.push({ name: MASKED_KEYS_ENTRY, value: masked.join(',') });
  return { name: kvm, encrypted: file.encrypted || masked.length > 0, entries };
}

export const kvmFileText = (f: KvmFile) => `${JSON.stringify(f, null, 2)}\n`;

// ---------------------------------------------------------------- usage in a proxy
/** The FlowCallout a developer adds to a proxy to read one key (shown on the page, copy and paste). */
export function flowCalloutSnippet(kvm: string, key: string, opts: { secret?: boolean; assignTo?: string; required?: boolean } = {}) {
  const policy = `FC-Config-${key.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 60);
  const params = [
    `    <Parameter name="config.input.kvm">${kvm}</Parameter>`,
    `    <Parameter name="config.input.key">${key}</Parameter>`,
    ...(opts.assignTo ? [`    <Parameter name="config.input.assignTo">${opts.assignTo}</Parameter>`] : []),
    ...(opts.secret ? ['    <Parameter name="config.input.secret">true</Parameter>'] : []),
    ...(opts.required === false ? ['    <Parameter name="config.input.required">false</Parameter>'] : []),
  ];
  return `<FlowCallout continueOnError="false" enabled="true" name="${policy}">\n  <SharedFlowBundle>${LOOKUP_FLOW}</SharedFlowBundle>\n  <Parameters>\n${params.join('\n')}\n  </Parameters>\n</FlowCallout>`;
}

export const LOOKUP_USAGE = {
  sharedFlow: LOOKUP_FLOW,
  inputs: [
    { name: 'config.input.kvm', description: 'name of the environment KVM', required: true },
    { name: 'config.input.key', description: 'key name in that KVM', required: true },
    { name: 'config.input.assignTo', description: 'flow variable that also receives the value (private.* for a secret)', required: false },
    { name: 'config.input.secret', description: 'true = return the value in private.config.value only', required: false },
    { name: 'config.input.required', description: 'false = a missing key is no error (config.found = false)', required: false },
    { name: 'config.input.default', description: 'value used when the key is missing and required = false', required: false },
  ],
  outputs: ['config.found', 'config.value (plain values)', 'private.config.value (secrets)', '<assignTo>'],
  errors: ['CONFIG.CONFIG_LOOKUP_INVALID 500 – invalid input, platform KVM, secret without private.* assignTo', 'CONFIG.CONFIG_KEY_NOT_FOUND 500 – required key not in this environment'],
  cacheSeconds: 120,
};
