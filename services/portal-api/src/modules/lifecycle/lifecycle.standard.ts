/**
 * F10 API lifecycle, versioning & deprecation – the standard.
 *
 * Breaking-change detection is ci/scripts/oas-diff.js in the APIM repo templates: the SAME file the quality gates run
 * (gate "compat") – the portal loads it here, never re-implements it. The lifecycle state of an API version is derived
 * from the journey phase (modules/journey) and the planned-API register, so the API Lifecycle page and the inventory
 * can never disagree.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { config } from '../../config';
import type { Role } from '../../types/domain';
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import type { GeneratedFile } from '../generator/xml';
import type { Phase } from '../journey/journey.rules';

// ---------------------------------------------------------------- oas-diff.js
export type Level = 'BREAKING' | 'WARNING' | 'COMPATIBLE' | 'INFO';
export type Bump = 'major' | 'minor' | 'patch' | 'none' | 'lower' | 'unknown';
export interface Finding { rule: string; level: Level; operation: string; at: string; detail: string | null }
export interface VersionProblem { rule: 'VER-001' | 'VER-002' | 'VER-003'; severity: 'error' | 'warn'; message: string }
export interface CompareResult {
  schema: string;
  oldVersion: string;
  newVersion: string;
  findings: Finding[];
  counts: Record<Level, number>;
  requiredBump: Bump;
  actualBump: Bump;
  ok: boolean;
  problems: VersionProblem[];
}
interface OasDiffModule {
  SCHEMA: string;
  LEVELS: Level[];
  RULES: Record<string, { level: Level; text: string }>;
  diff(older: unknown, newer: unknown): Finding[];
  compare(older: unknown, newer: unknown, oldVersion?: string, newVersion?: string): CompareResult;
  checkVersion(oldVersion: string, newVersion: string, findings: Finding[]): Pick<CompareResult, 'requiredBump' | 'actualBump' | 'ok' | 'problems'>;
  bumpOf(oldVersion: string, newVersion: string): Bump;
  parseVersion(v: string): { major: number; minor: number; patch: number } | null;
}
export const OAS_DIFF_SCRIPT = path.join(config.templatesDir, 'apim-repo/ci/scripts/oas-diff.js');
let loaded: OasDiffModule | undefined;
export function oasDiff(): OasDiffModule {
  loaded ??= createRequire(__filename)(OAS_DIFF_SCRIPT) as OasDiffModule;
  return loaded;
}

// ---------------------------------------------------------------- states
export type LifecycleState = 'PLANNED' | 'DESIGN' | 'BUILD' | 'PUBLISHED' | 'DEPRECATED' | 'RETIRED' | 'REJECTED';

/** The framework's states with their entry and exit criteria (shown in the portal). */
export const STATES: { key: Exclude<LifecycleState, 'REJECTED'>; label: string; owner: string; entry: string; exit: string }[] = [
  { key: 'PLANNED', label: 'Planned', owner: 'PRODUCT_OWNER', entry: 'The product owner registers the API (name, purpose, consumers, target date).', exit: 'A designer uploads the first design with the same name (→ Design), or the plan is cancelled.' },
  { key: 'DESIGN', label: 'Design', owner: 'DESIGNER', entry: 'A design version is uploaded (governance lint and the compatibility check pass).', exit: 'The design reviewer approves it with the checklist, after the security / data reviews it needs (→ Build).' },
  { key: 'BUILD', label: 'Build', owner: 'DEVELOPER', entry: 'The design is approved.', exit: 'The proxy is deployed and the API is published in the catalogue (→ Published).' },
  { key: 'PUBLISHED', label: 'Published', owner: 'PRODUCT_OWNER', entry: 'Deployed and in the catalogue; consumers can onboard.', exit: 'The product owner deprecates it with a sunset date (→ Deprecated) – usually when the next major version is published.' },
  { key: 'DEPRECATED', label: 'Deprecated', owner: 'PRODUCT_OWNER', entry: 'Sunset date set (at least 3 months, 6 for partner / public APIs); consumers notified; no new onboarding.', exit: 'Retired on or after the sunset date, or earlier when no consumer is left (→ Retired).' },
  { key: 'RETIRED', label: 'Retired', owner: 'OPS', entry: 'Hidden from the catalogue and onboarding; OPS and DATA retirement tasks opened.', exit: '— (the contract stays archived in the APIM repo: contracts/<proxy>.json)' },
];

/** The journey phase (single definition of where a design stands) → the F10 state. */
export function stateOfPhase(phase: Phase): LifecycleState {
  return phase === 'LIVE' ? 'PUBLISHED' : phase;
}

export const VERSIONING_POLICY = [
  'Semantic versioning (MAJOR.MINOR.PATCH) in info.version; the major version is in the base path (/v1, /v2) and every major version is its own proxy (<api>-v<major>).',
  'MINOR and PATCH versions must be backward compatible: a BREAKING change needs a new major version (VER-001, blocks the upload / submission and – with the gate "block" – the pipeline).',
  'Additive changes (new operation, optional field, response field) need at least a new minor version (VER-002, warning); documentation-only changes a patch.',
  'WARNING findings (removed request field, new enum value in a response, new success code) may break strict consumers: the design reviewer decides.',
  'A new version is compared with the latest approved (or deprecated) version of the same API below it; the result is shown on the design and to the reviewer.',
  'When a new major version is published, the product owner deprecates the old one with a sunset date and the replacement; it is retired after the sunset date or when no consumer is left.',
];

// ---------------------------------------------------------------- roles
/** who sees the API Inventory & Versions page */
export const LIFECYCLE_STAFF: Role[] = ['PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'OPS', 'DATA', 'SECURITY', 'TESTER', 'PUBLISHER'];
/** register and cancel planned APIs (the named product owner of the plan, or ADMIN) */
export const PLANNERS: Role[] = ['PRODUCT_OWNER'];
export const TASKS = {
  OPS_RETIRE: { role: 'OPS' as Role, title: 'Undeploy the retired API and revoke its products' },
  DATA_RETIRE: { role: 'DATA' as Role, title: 'Check retention and close the data entries of the retired API' },
};
export type TaskKind = keyof typeof TASKS;

// ---------------------------------------------------------------- contract file
export const contractPath = (proxy: string) => `contracts/${proxy}.json`;
/** contracts/<proxy>.json – the approved contract the proxy was generated from (compared by the "compat" quality gate). */
export function contractFile(c: Pick<DevRequestConfig, 'proxyName'>, spec: unknown): GeneratedFile {
  return { path: contractPath(c.proxyName), content: `${JSON.stringify(spec, null, 2)}\n` };
}

// ---------------------------------------------------------------- compatibility
/** Status of design versions that can be a baseline: approved ones (deprecated and retired included – consumers had them). */
export const BASELINE_STATUSES = ['APPROVED', 'DEPRECATED', 'RETIRED'];

/** The baseline of a new version: the highest approved version of the same API lower than it (or null for a first version). */
export function selectBaseline<T extends { version: string; status: string }>(candidates: T[], newVersion: string): T | null {
  const od = oasDiff();
  const higher = (from: string, to: string) => ['major', 'minor', 'patch'].includes(od.bumpOf(from, to));
  const lower = candidates.filter((c) => BASELINE_STATUSES.includes(c.status) && higher(c.version, newVersion));
  lower.sort((a, b) => (higher(a.version, b.version) ? 1 : higher(b.version, a.version) ? -1 : 0));
  return lower[0] ?? null;
}

export const MAX_STORED_FINDINGS = 200;
export interface Compat extends Omit<CompareResult, 'schema'> { baselineId: string | null; baselineVersion: string | null; truncated: boolean; checkedAt: string }

/** Compatibility of a new version with its baseline (null baseline = first version of the API: nothing to compare). */
export function compatOf(baseline: { id: string; version: string; spec_json: unknown } | null, spec: unknown, version: string, now = new Date()): Compat {
  if (!baseline)
    return {
      baselineId: null, baselineVersion: null, oldVersion: '', newVersion: version, findings: [], counts: { BREAKING: 0, WARNING: 0, COMPATIBLE: 0, INFO: 0 },
      requiredBump: 'none', actualBump: 'unknown', ok: true, problems: [], truncated: false, checkedAt: now.toISOString(),
    };
  const { schema: _s, ...r } = oasDiff().compare(baseline.spec_json, spec, baseline.version, version);
  return { ...r, findings: r.findings.slice(0, MAX_STORED_FINDINGS), truncated: r.findings.length > MAX_STORED_FINDINGS, baselineId: baseline.id, baselineVersion: baseline.version, checkedAt: now.toISOString() };
}

/** The blocking problems as a governance report (same shape as the lint report, so the upload shows them like rule violations). */
export function compatReport(c: Compat) {
  const violations: { ruleId: string; severity: 'error' | 'warn' | 'info'; message: string; path: string }[] = c.problems.map((p) => ({ ruleId: p.rule, severity: p.severity, message: p.message, path: 'info.version' }));
  const breaking = c.findings.filter((f) => f.level === 'BREAKING').slice(0, 20);
  for (const f of breaking) violations.push({ ruleId: f.rule, severity: 'info', message: `${oasDiff().RULES[f.rule]?.text ?? f.rule}${f.detail ? ` (${f.detail})` : ''}`, path: `${f.operation} ${f.at}`.trim() });
  const errors = violations.filter((v) => v.severity === 'error').length;
  return { valid: errors === 0, errorCount: errors, warnCount: violations.filter((v) => v.severity === 'warn').length, infoCount: violations.filter((v) => v.severity === 'info').length, violations, checkedAt: c.checkedAt };
}

/** A short summary for lists. */
export const compatSummary = (c: Compat | null | undefined) =>
  c ? { baselineVersion: c.baselineVersion, requiredBump: c.requiredBump, actualBump: c.actualBump, ok: c.ok, counts: c.counts, problems: c.problems } : null;

// ---------------------------------------------------------------- dates / KPIs
export const daysBetween = (from: string | Date, to: string | Date) => Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000);
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round(((s[m - 1]! + s[m]!) / 2) * 10) / 10;
}

/** The retirement tasks of a retired version. deployments: where it ran (environment, proxy, product). */
export function retirementTasks(d: { name: string; version: string; title: string }, deployments: { environment: string; proxy_name: string; product_name: string | null }[]) {
  const envs = [...new Set(deployments.map((x) => `${x.proxy_name} in ${x.environment}`))];
  const products = [...new Set(deployments.map((x) => x.product_name).filter(Boolean))];
  return [
    {
      kind: 'OPS_RETIRE' as TaskKind,
      role: TASKS.OPS_RETIRE.role,
      title: `${TASKS.OPS_RETIRE.title}: ${d.title} v${d.version}`,
      detail: [
        envs.length ? `Undeploy ${envs.join(', ')} (production through the release-prod job).` : 'No deployment is recorded – check Apigee.',
        products.length ? `Remove the API products ${products.join(', ')} from the remaining apps, then delete them.` : 'No API product is recorded.',
        'Check the remaining traffic is zero (API Inventory & Versions → impact).',
      ].join(' '),
    },
    {
      kind: 'DATA_RETIRE' as TaskKind,
      role: TASKS.DATA_RETIRE.role,
      title: `${TASKS.DATA_RETIRE.title}: ${d.title} v${d.version}`,
      detail: 'Check that logs and data of this API follow the retention of its data class, and remove its entries from the data registrations (data/registrations/<env>/<proxy>.json) with the next data deployment.',
    },
  ];
}
