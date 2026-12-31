/**
 * F8 CI/CD & Release Management – the standard: roles, release policy (promotion path, approvals, gates), job names,
 * release records, DORA metrics. Gate rules, the bundle hash and the release record format live once in
 * templates/apim-repo/ci/scripts/quality-gates.js, which the pipelines run and this module loads.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { config } from '../../config';
import type { Role } from '../../types/domain';
import { configEnvironments, EnvironmentRef, Stage } from '../config/config.standard';
import { isProdJob, jobName, manualJob, releaseJobName } from '../../integrations/jenkins/jenkins.client';

// ---------------------------------------------------------------- shared script
export interface GateSettings {
  schema: string;
  unitTests: 'off' | 'when-present' | 'required';
  secretScan: 'block' | 'warn';
  spectral: 'off' | 'warn' | 'block';
  apigeelintExcluded: string;
  /** F2: the "security" gate (profile proxies without own authentication, no proxy without authentication) */
  securityBaseline: 'off' | 'warn' | 'block';
  /** F9: the generated contract tests after deployment (ci/scripts/api-tests.js); block = a failed run fails the job and blocks promotion */
  apiTests: 'off' | 'warn' | 'block';
  /** F10: breaking contract changes without a new major version (ci/scripts/oas-diff.js against the default branch) */
  breakingChanges: 'off' | 'warn' | 'block';
  /** F5: every ServiceCallout followed by a FlowCallout to sf-callout-log-v1 (the service callout log entry) */
  calloutLogging: 'off' | 'warn' | 'block';
}
export interface ReleaseRecord {
  kind?: string;
  artifact: string;
  env: string;
  rev: string;
  bundle?: string;
  commit?: string;
  action?: string;
  gates?: string;
}
export interface SecretFinding {
  path: string;
  line: number;
  rule: string;
}
interface QualityGatesModule {
  DEFAULT_SETTINGS: GateSettings;
  ALLOWED: { unitTests: string[]; secretScan: string[]; spectral: string[]; securityBaseline: string[]; apiTests: string[]; breakingChanges: string[]; calloutLogging: string[] };
  loadSettings(text: string): GateSettings;
  bundleHash(files: { path: string; content: string | Buffer }[]): string;
  scanSecrets(files: { path: string; content: string | Buffer }[]): SecretFinding[];
  formatRecord(r: Partial<ReleaseRecord>): string;
  parseRecord(text: string | null | undefined): ReleaseRecord | null;
  securityGate(input: {
    kind: string;
    artifact: string;
    files: { path: string; content: string | Buffer }[];
    exceptions: { exceptions: { id: string; proxy: string; rule: string; environments: string[]; validTo: string }[] } | null;
    env?: string;
    setting: GateSettings['securityBaseline'];
    today?: string;
  }): { status: 'PASS' | 'WARN' | 'FAIL' | 'SKIP'; detail: string; findings: string[] };
}
export const QUALITY_GATES_SCRIPT = path.join(config.templatesDir, 'apim-repo/ci/scripts/quality-gates.js');
let loaded: QualityGatesModule | undefined;
export function qualityGates(): QualityGatesModule {
  loaded ??= createRequire(__filename)(QUALITY_GATES_SCRIPT) as QualityGatesModule;
  return loaded;
}

/** Bundle hash of a proxy from repository files ({path: content}, paths from the repo root). */
export function proxyBundleHash(proxy: string, files: Record<string, string>): string | null {
  const prefix = `proxies/${proxy}/`;
  const bundle = Object.entries(files)
    .filter(([p]) => p.startsWith(`${prefix}apiproxy/`))
    .map(([p, content]) => ({ path: p.slice(prefix.length), content }));
  return bundle.length ? qualityGates().bundleHash(bundle) : null;
}

// ---------------------------------------------------------------- jobs and files
export const PROMOTE_JOB = jobName('promote', 'platform');
export const ROLLBACK_JOB = jobName('rollback', 'platform');
export const ROLLBACK_PROD_JOB = manualJob(ROLLBACK_JOB, 'prod');
export const GATES_FILE = 'ci/quality-gates.json';
export const POLICY_BRANCH = 'portal/release-policy';

/** Parameters of apigee-promote-platform / apigee-rollback-platform (ci/Jenkinsfile.promote, ci/Jenkinsfile.rollback). */
export const revisionJobParams = (p: { kind: string; name: string; revision: string; env: string; requestId: string }) => ({
  BRANCH: config.github.baseBranch,
  ARTIFACT_KIND: p.kind,
  ARTIFACT_NAME: p.name,
  REVISION: p.revision,
  APIGEE_ENV: p.env,
  APIGEE_ORG: config.apigee.org,
  PROXY_SERVICE_ACCOUNT: config.apigee.proxyServiceAccount,
  REQUEST_ID: p.requestId,
});

/** Jobs whose builds can deploy a proxy (their release records are read back). */
export const proxyJobs = (proxy: string) => [
  jobName('proxy', proxy),
  releaseJobName('proxy', proxy, 'branch'),
  releaseJobName('proxy', proxy, 'prod'),
  PROMOTE_JOB,
  ROLLBACK_JOB,
  ROLLBACK_PROD_JOB,
];

// ---------------------------------------------------------------- roles (RACI F8: ARCH accountable, OPS responsible, DEV / TEST / SEC consulted)
export const REL_STAFF: Role[] = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER', 'TESTER'];
/** request promotions and rollbacks */
export const REL_REQUESTERS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];
/** release policy: promotion path, approvals, gates */
export const REL_POLICY_OWNERS: Role[] = ['ARCHITECT'];
/** security gate (secret scan) and Security approval of sensitive APIs */
export const REL_SECURITY_OWNERS: Role[] = ['SECURITY'];
/** roles a policy may ask to approve a promotion */
export const APPROVER_ROLES: Role[] = ['REVIEWER', 'OPS', 'ARCHITECT', 'PRODUCT_OWNER', 'SECURITY'];
/** add test evidence (besides the requester) */
export const EVIDENCE_ROLES: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'TESTER'];

// ---------------------------------------------------------------- release policy
export interface StageRule {
  approvals: Role[];
  changeTicket: boolean;
  evidence: boolean;
  securityForSensitive: boolean;
  /** F9: promotion INTO this stage needs a passing API test run of the revision in the source environment */
  tests: boolean;
}
export interface ReleasePolicy {
  /** portal environment names in promotion order; the first is deployed by the development request, production last */
  path: string[];
  /** rules for promoting INTO each environment of the path (not the first) */
  stages: Record<string, StageRule>;
  /** approvals for production rollbacks (non-production rollbacks never wait) */
  rollbackApprovals: Role[];
  /** production: the bundle on the default branch must be the one tested in the previous environment */
  requireSameBundle: boolean;
  /** published to the APIM repo as ci/quality-gates.json */
  gates: GateSettings;
}

export type StageName = Stage;
const NO_RULE: StageRule = { approvals: [], changeTicket: false, evidence: false, securityForSensitive: false, tests: false };
const STAGE_RULES: Partial<Record<StageName, StageRule>> = {
  uat: { approvals: ['REVIEWER'], changeTicket: false, evidence: true, securityForSensitive: false, tests: false },
  preprod: { approvals: ['OPS'], changeTicket: true, evidence: true, securityForSensitive: false, tests: false },
  prod: { approvals: ['PRODUCT_OWNER'], changeTicket: true, evidence: true, securityForSensitive: true, tests: false },
};
export const defaultStageRule = (stage: StageName): StageRule => ({ ...(STAGE_RULES[stage] ?? NO_RULE) });

/** Default policy: every environment except sandboxes, in configuration order, production last. */
export function defaultPolicy(stageOf: (env: string) => StageName, envs: EnvironmentRef[] = configEnvironments()): ReleasePolicy {
  const pathEnvs = envs.filter((e) => e.production || stageOf(e.name) !== 'sandbox').map((e) => e.name);
  const stages: Record<string, StageRule> = {};
  for (const e of pathEnvs.slice(1)) stages[e] = defaultStageRule(envs.find((x) => x.name === e)?.production ? 'prod' : stageOf(e));
  return { path: pathEnvs, stages, rollbackApprovals: [], requireSameBundle: true, gates: { ...qualityGates().DEFAULT_SETTINGS } };
}

/** A stored policy completed with defaults: unknown environments are dropped, new path environments get their default rule. */
export function normalizePolicy(stored: Partial<ReleasePolicy> | null | undefined, stageOf: (env: string) => StageName, envs: EnvironmentRef[] = configEnvironments()): ReleasePolicy {
  const d = defaultPolicy(stageOf, envs);
  if (!stored) return d;
  const known = new Set(envs.map((e) => e.name));
  const pathEnvs = Array.isArray(stored.path) && stored.path.length ? stored.path.filter((e) => known.has(e)) : d.path;
  const stages: Record<string, StageRule> = {};
  for (const e of pathEnvs.slice(1)) {
    const s = stored.stages?.[e];
    const fallback = d.stages[e] ?? defaultStageRule(envs.find((x) => x.name === e)?.production ? 'prod' : stageOf(e));
    stages[e] = s
      ? { approvals: (s.approvals ?? []).filter((r) => APPROVER_ROLES.includes(r)), changeTicket: !!s.changeTicket, evidence: !!s.evidence, securityForSensitive: !!s.securityForSensitive, tests: !!s.tests }
      : fallback;
  }
  return {
    path: pathEnvs,
    stages,
    rollbackApprovals: (stored.rollbackApprovals ?? []).filter((r) => APPROVER_ROLES.includes(r)),
    requireSameBundle: stored.requireSameBundle ?? true,
    gates: qualityGates().loadSettings(JSON.stringify(stored.gates ?? {})),
  };
}

/** Everything wrong with a policy (empty = valid). */
export function policyProblems(p: ReleasePolicy, envs: EnvironmentRef[] = configEnvironments()): string[] {
  const out: string[] = [];
  const known = new Map(envs.map((e) => [e.name, e]));
  if (p.path.length < 2) out.push('The promotion path needs at least two environments');
  const seen = new Set<string>();
  p.path.forEach((e, i) => {
    if (!known.has(e)) out.push(`Unknown environment "${e}" in the promotion path`);
    if (seen.has(e)) out.push(`"${e}" appears twice in the promotion path`);
    seen.add(e);
    if (known.get(e)?.production && i !== p.path.length - 1) out.push('Production must be the last environment of the promotion path');
  });
  for (const [e, s] of Object.entries(p.stages)) {
    if (!p.path.slice(1).includes(e)) out.push(`Stage rule for "${e}", which is not a promotion target`);
    for (const r of s.approvals) if (!APPROVER_ROLES.includes(r)) out.push(`${r} cannot approve promotions (allowed: ${APPROVER_ROLES.join(', ')})`);
    if (new Set(s.approvals).size !== s.approvals.length) out.push(`Duplicate approval role for "${e}"`);
  }
  for (const r of p.rollbackApprovals) if (!APPROVER_ROLES.includes(r)) out.push(`${r} cannot approve rollbacks`);
  const g = qualityGates().ALLOWED;
  if (!g.unitTests.includes(p.gates.unitTests)) out.push(`unitTests must be one of ${g.unitTests.join(', ')}`);
  if (!g.secretScan.includes(p.gates.secretScan)) out.push(`secretScan must be one of ${g.secretScan.join(', ')}`);
  if (!g.spectral.includes(p.gates.spectral)) out.push(`spectral must be one of ${g.spectral.join(', ')}`);
  if (!g.securityBaseline.includes(p.gates.securityBaseline)) out.push(`securityBaseline must be one of ${g.securityBaseline.join(', ')}`);
  if (!g.apiTests.includes(p.gates.apiTests)) out.push(`apiTests must be one of ${g.apiTests.join(', ')}`);
  if (!g.breakingChanges.includes(p.gates.breakingChanges)) out.push(`breakingChanges must be one of ${g.breakingChanges.join(', ')}`);
  if (!g.calloutLogging.includes(p.gates.calloutLogging)) out.push(`calloutLogging must be one of ${g.calloutLogging.join(', ')}`);
  if (!/^([A-Z]{2}[0-9]{3}(,[A-Z]{2}[0-9]{3})*)?$/.test(p.gates.apigeelintExcluded)) out.push('apigeelintExcluded: comma-separated apigeelint rule ids, e.g. BN003');
  return out;
}

const STRICTNESS: Record<GateSettings['securityBaseline'], number> = { off: 0, warn: 1, block: 2 };

/**
 * The fields Security owns (secret scan, F2 security gate, Security approval of sensitive APIs); everything else belongs
 * to the architect.
 */
export function changedFields(before: ReleasePolicy, after: ReleasePolicy) {
  const strip = (p: ReleasePolicy) =>
    JSON.stringify({ ...p, gates: { ...p.gates, secretScan: null, securityBaseline: null }, stages: Object.fromEntries(Object.entries(p.stages).map(([k, v]) => [k, { ...v, securityForSensitive: null }])) });
  const keys = Object.keys({ ...before.stages, ...after.stages });
  const security =
    before.gates.secretScan !== after.gates.secretScan ||
    before.gates.securityBaseline !== after.gates.securityBaseline ||
    keys.some((k) => !!before.stages[k]?.securityForSensitive !== !!after.stages[k]?.securityForSensitive);
  /** a security setting relaxed: the secret scan from block to warn, the security gate made weaker, or Security approval dropped for sensitive APIs */
  const securityWeakened =
    (before.gates.secretScan === 'block' && after.gates.secretScan !== 'block') ||
    STRICTNESS[after.gates.securityBaseline] < STRICTNESS[before.gates.securityBaseline] ||
    keys.some((k) => !!before.stages[k]?.securityForSensitive && !after.stages[k]?.securityForSensitive);
  return { security, securityWeakened, other: strip(before) !== strip(after) };
}

// ---------------------------------------------------------------- promotion rules
/** Partner / external APIs and confidential / restricted data (same rule as the security review of designs). */
export const isSensitive = (consumerType: string | null | undefined, classification: string | null | undefined) =>
  ['PARTNER', 'EXTERNAL'].includes(String(consumerType ?? '').toUpperCase()) || ['CONFIDENTIAL', 'RESTRICTED'].includes(String(classification ?? '').toUpperCase());

export const requiredApprovals = (rule: StageRule | undefined, sensitive: boolean): Role[] =>
  [...new Set<Role>([...(rule?.approvals ?? []), ...(sensitive && rule?.securityForSensitive ? (['SECURITY'] as Role[]) : [])])];

export const previousInPath = (p: ReleasePolicy, env: string) => {
  const i = p.path.indexOf(env);
  return i > 0 ? p.path[i - 1] : null;
};
export const nextInPath = (p: ReleasePolicy, env: string) => {
  const i = p.path.indexOf(env);
  return i >= 0 && i < p.path.length - 1 ? p.path[i + 1] : null;
};

export const CHANGE_TICKET_RE = /^[A-Za-z0-9][A-Za-z0-9_./-]{2,40}$/;

/** Portal environment of a release record: production for the release-prod jobs, otherwise the Apigee environment name. */
export function portalEnvOf(record: ReleaseRecord, job: string, envs: EnvironmentRef[] = configEnvironments()): string | null {
  const prod = envs.find((e) => e.production);
  if (isProdJob(job)) return prod?.name ?? null;
  const e = envs.find((x) => !x.production && x.apigeeEnv === record.env);
  if (e) return e.name;
  if (prod && (record.env === prod.apigeeEnv || record.env === prod.name)) return prod.name;
  return null;
}

/** Source of a deployment from its release record. */
export const sourceOf = (action: string | undefined) => (action === 'promote' ? 'PROMOTION' : action === 'rollback' ? 'ROLLBACK' : 'PIPELINE');

// ---------------------------------------------------------------- DORA
export interface DoraDeployment {
  deployed_at: string | Date;
  status: string;
  source: string;
  action: string | null;
  release_created_at: string | Date | null;
}
export interface DoraRestore {
  created_at: string | Date;
  finished_at: string | Date | null;
}
const hours = (a: string | Date, b: string | Date) => (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
};

/**
 * DORA metrics of one environment over a window (see Guide 17, section 7):
 *   deployment frequency  deployments (not rollbacks) per week
 *   lead time             median hours from the release's first deployment (dev) to this environment
 *   change failure rate   share of deployments that were rolled back
 *   time to restore       median hours from rollback request to the rollback being live
 *   through the pipeline  share of deployments made by a pipeline (not seen first in Apigee)
 */
export function doraMetrics(deployments: DoraDeployment[], restores: DoraRestore[], days: number) {
  const changes = deployments.filter((d) => d.action !== 'rollback' && d.source !== 'ROLLBACK');
  const lead = changes.filter((d) => d.release_created_at).map((d) => Math.max(0, hours(d.release_created_at!, d.deployed_at)));
  const failed = changes.filter((d) => d.status === 'ROLLED_BACK').length;
  const restore = restores.filter((r) => r.finished_at).map((r) => Math.max(0, hours(r.created_at, r.finished_at!)));
  return {
    days,
    deployments: changes.length,
    rollbacks: deployments.length - changes.length,
    deploymentsPerWeek: Math.round((changes.length / (days / 7)) * 10) / 10,
    leadTimeHours: median(lead),
    changeFailureRate: changes.length ? Math.round((failed / changes.length) * 1000) / 10 : null,
    timeToRestoreHours: median(restore),
    throughPipeline: deployments.length ? Math.round((deployments.filter((d) => d.source !== 'OUTSIDE_PIPELINE').length / deployments.length) * 1000) / 10 : null,
  };
}
