/**
 * F7 Configuration, Environments & Secrets – the standard: environments, repository layout, naming rules for property
 * sets and secrets, and the pre-deploy completeness check (shared with the pipeline).
 *
 * What goes where (ARCH decision, docs/05-development-guidelines.md §Configuration):
 *   target server  – backend host / port / TLS per environment
 *   property set   – non-secret settings read as propertyset.<name>.<key> (timeouts, feature switches, URLs)
 *   KVM            – secrets (encrypted, Secret Manager reference in git) and values changed without redeploying
 *   product attr.  – per-product / per-consumer settings (tier, security profile)
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { config } from '../../config';
import { OBS_CONFIG_KVM } from '../observability/observability.standard';

export const PLACEHOLDER = 'CHANGE-ME';
export const SECRET_REF_RE = /^projects\/[a-z0-9-]+\/secrets\/[A-Za-z0-9_-]+\/versions\/([0-9]+|latest)$/;
export const PROPERTY_SET_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{1,62}$/;
export const PROPERTY_KEY_RE = /^[A-Za-z][A-Za-z0-9_.]{0,99}$/;
/** Key names that suggest a secret: not allowed in property sets or plain KVM entries. */
export const SECRET_LIKE_KEY_RE = /(pass(word|wd)?|secret|token|api[-_]?key|private[-_]?key|credential)/i;
export const STAGES = ['dev', 'sit', 'uat', 'preprod', 'prod', 'sandbox', 'perf', 'other'] as const;
export type Stage = (typeof STAGES)[number];

export type ConfigKind = 'targetserver' | 'kvm' | 'propertyset';
export const CONFIG_KINDS: ConfigKind[] = ['targetserver', 'kvm', 'propertyset'];

/** The configuration pipeline (non-production): apigee-config-platform. */
export const CONFIG_ARTIFACT = 'platform';

/** KVM of the SQL injection protection (modules/sqli; here because modules/sqli imports this file). */
export const SQLI_KVM = 'sqli-protection';
/** KVMs filled by platform frameworks (error catalogue, F4, F5, SQL injection) – not part of an API's configuration. */
export const platformKvms = () => [config.apigee.errorKvm, config.apigee.trafficKvm, OBS_CONFIG_KVM, SQLI_KVM];

export const repoPath = {
  targetserver: (folder: string, name: string) => `targetservers/${folder}/${name}.json`,
  kvm: (folder: string, name: string) => `kvms/${folder}/${name}.json`,
  propertyset: (folder: string, name: string) => `propertysets/${folder}/${name}.properties`,
};
export const folderPrefixes = (folder: string) => [`targetservers/${folder}/`, `kvms/${folder}/`, `propertysets/${folder}/`];

// ---------------------------------------------------------------- environments
export interface EnvironmentRef {
  /** portal key and repo config folder: the non-prod environment name, or "prod" */
  name: string;
  folder: string;
  production: boolean;
  org: string;
  /** Apigee environment name; null for production when APIGEE_PROD_ENV is not set */
  apigeeEnv: string | null;
  /** the portal can read it back (non-prod, or production in the same org with APIGEE_PROD_ENV set) */
  readable: boolean;
}

export function configEnvironments(): EnvironmentRef[] {
  const nonProd = config.apigee.nonProdEnvs.map((e) => ({ name: e, folder: e, production: false, org: config.apigee.org, apigeeEnv: e, readable: true }));
  const prodEnv = config.apigee.prodEnv || null;
  const prod: EnvironmentRef = {
    name: config.apigee.prodConfigFolder,
    folder: config.apigee.prodConfigFolder,
    production: true,
    org: config.apigee.prodOrg || config.apigee.org,
    apigeeEnv: prodEnv,
    readable: !!prodEnv && !config.apigee.prodOrg,
  };
  return [...nonProd, prod];
}

export const findEnvironment = (name: string) => configEnvironments().find((e) => e.name === name);

/** A sensible default stage from the environment name. */
export function defaultStage(name: string): Stage {
  const n = name.toLowerCase();
  if (n === config.apigee.prodConfigFolder || /prod|prd/.test(n)) return /pre/.test(n) ? 'preprod' : 'prod';
  for (const s of ['dev', 'sit', 'uat', 'sandbox', 'perf'] as const) if (n.includes(s)) return s;
  if (n.includes('test')) return 'sit';
  return 'other';
}

// ---------------------------------------------------------------- completeness check (shared with the pipeline)
export interface BundleRefs {
  targetServers: string[];
  kvms: { name: string; keys: string[]; dynamicKeys: boolean }[];
  propertySets: { name: string; keys: string[] }[];
  /** KVMs with one file per API written by the portal (target-responses): checked, but not edited as API configuration */
  frameworkKvms?: { name: string; keys: string[]; dynamicKeys: boolean }[];
}
export type CheckStatus = 'OK' | 'PLATFORM' | 'MISSING_FILE' | 'PLACEHOLDER' | 'MISSING_KEYS' | 'NOT_IN_GIT' | 'NOT_LIVE' | 'MISSING';
export interface CheckItem {
  kind: ConfigKind;
  name: string;
  file: string;
  status: CheckStatus;
  missingKeys?: string[];
  detail: string;
}
interface ConfigCheckModule {
  parseProperties(text: string): Record<string, string>;
  bundleReferences(files: { path: string; content: string }[]): BundleRefs;
  checkCompleteness(refs: BundleRefs, repo: { read(p: string): string | undefined; list(prefix: string): string[] }, folder: string, platformKvms?: string[]): CheckItem[];
  combine(items: CheckItem[], missingLive: { kind: ConfigKind; name: string }[] | null): CheckItem[];
  isProblem(status: CheckStatus): boolean;
}

/** templates/apim-repo/ci/scripts/config-check.js – the one implementation used by Jenkins and the portal. */
export const CONFIG_CHECK_SCRIPT = path.join(config.templatesDir, 'apim-repo/ci/scripts/config-check.js');
let loaded: ConfigCheckModule | undefined;
export function configCheck(): ConfigCheckModule {
  loaded ??= createRequire(__filename)(CONFIG_CHECK_SCRIPT) as ConfigCheckModule;
  return loaded;
}

/** Repository view over a {path: content} map (files read from GitHub or generated). */
export const mapRepo = (files: Record<string, string>) => ({
  read: (p: string) => files[p],
  list: (prefix: string) => Object.keys(files).filter((p) => p.startsWith(prefix)),
});
