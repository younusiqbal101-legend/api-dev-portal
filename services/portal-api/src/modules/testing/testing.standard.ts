/**
 * F9 API testing & quality framework: the standard.
 *
 * The test suite of an API is generated from its approved contract by templates/apim-repo/ci/scripts/api-tests.js –
 * the SAME file the pipelines run (like quality-gates.js for F8): the portal generates and commits
 * tests/api/<proxy>.json, the proxy / promote / production jobs run it after deploying and write an "apim-tests" line
 * next to the release record, and the portal reads that line back. Never duplicate the generator, the contract
 * validator or the record format here.
 *
 * Roles (F9 RACI): TESTER owns the test strategy, scenarios and evidence; DEVELOPER keeps the generated tests green and
 * fixes defects; SECURITY defines the security test set and reviews findings; DESIGNER writes the examples the tests
 * come from; OPS runs the test stages and environments; PRODUCT_OWNER accepts business scenarios.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { config } from '../../config';
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { apiKeyHeader } from '../generator/frameworks';
import type { GeneratedFile } from '../generator/xml';
import type { Role } from '../../types/domain';

export interface SuiteTest {
  id: string;
  kind: string;
  category: string;
  name: string;
  operationId: string;
  method: string;
  path: string;
  pathTemplate: string;
  auth: 'primary' | 'limited' | 'none';
  expect: { status: number[]; errorModel?: boolean; schemas?: Record<string, unknown> };
  skip?: string;
  note?: string;
  mutating?: boolean;
  [k: string]: unknown;
}
export interface Suite {
  schema: string;
  proxy: string | null;
  basePath: string;
  apiKeyHeader: string;
  operations: { operationId: string; method: string; path: string; kinds: string[]; positive: boolean; negative: number }[];
  tests: SuiteTest[];
  hash: string;
  [k: string]: unknown;
}
export interface TestResult {
  id: string;
  kind: string;
  category: string;
  operationId: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  httpStatus?: number;
  reason?: string;
  violations?: { path: string; rule: string; contract?: boolean; errorModel?: boolean }[];
}
export interface TestRecord {
  artifact: string;
  env: string;
  rev?: string;
  suite?: string;
  profile?: string;
  result: string;
  passed?: string;
  failed?: string;
  skipped?: string;
  contract?: string;
  security?: string;
  coverage?: string;
}
interface ApiTestsModule {
  SCHEMA: string;
  KINDS: Record<string, { category: string; label: string }>;
  CATEGORIES: string[];
  PROFILES: Record<string, (t: SuiteTest) => boolean>;
  ERROR_MODEL: unknown;
  generateSuite(oas: unknown, opts: Record<string, unknown>): Suite;
  suiteHash(s: Suite): string;
  coverage(s: Suite): { operations: number; withPositive: number; withNegative: number; covered: number; pct: number | null };
  validateSchema(schema: unknown, value: unknown, root: unknown): { path: string; rule: string }[];
  runSuite(s: Suite, opts: Record<string, unknown>): Promise<TestResult[]>;
  summarize(s: Suite, r: TestResult[]): { result: string; passed: number; failed: number; skipped: number; contract: number; security: number; coverage: number | null; byCategory: Record<string, { passed: number; failed: number; skipped: number }> };
  formatTestRecord(r: Record<string, unknown>): string;
  parseTestRecord(text: string | null | undefined): TestRecord | null;
}
export const API_TESTS_SCRIPT = path.join(config.templatesDir, 'apim-repo/ci/scripts/api-tests.js');
let loaded: ApiTestsModule | undefined;
export function apiTests(): ApiTestsModule {
  loaded ??= createRequire(__filename)(API_TESTS_SCRIPT) as ApiTestsModule;
  return loaded;
}

// ---------------------------------------------------------------- roles
/** who sees the Testing & Quality page */
export const TEST_STAFF: Role[] = ['TESTER', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DESIGNER', 'APPROVER', 'OPS', 'PRODUCT_OWNER', 'ARCHITECT', 'DATA'];
/** write and submit business scenarios */
export const SCENARIO_AUTHORS: Role[] = ['TESTER', 'DEVELOPER'];
/** report defects */
export const DEFECT_REPORTERS: Role[] = ['TESTER', 'DEVELOPER', 'REVIEWER', 'OPS', 'SECURITY', 'ARCHITECT', 'PRODUCT_OWNER'];
/** mark a defect fixed */
export const DEFECT_FIXERS: Role[] = ['DEVELOPER', 'TESTER'];
/** verify (close) or reject a defect – the tester, never the one who fixed it */
export const DEFECT_VERIFIERS: Role[] = ['TESTER'];
/** sync test runs from the pipelines */
export const RUN_SYNCERS: Role[] = ['TESTER', 'DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER'];

export const DEFECT_CATEGORIES = ['FUNCTIONAL', 'CONTRACT', 'SECURITY', 'PERFORMANCE', 'MEDIATION'] as const;
export const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export const SCENARIO_STATUSES = ['DRAFT', 'SUBMITTED', 'ACCEPTED', 'REJECTED'] as const;
export const DEFECT_STATUSES = ['OPEN', 'FIXED', 'CLOSED', 'REJECTED'] as const;

// ---------------------------------------------------------------- suite
export const testSuitePath = (proxy: string) => `tests/api/${proxy}.json`;
export const functionalSuiteDir = (proxy: string) => `tests/functional/${proxy}/`;

/** Generator options from the development request: what the proxy enforces decides which negative tests exist. */
export function suiteOptions(c: Pick<DevRequestConfig, 'proxyName' | 'basePath' | 'security' | 'threatProtection' | 'frameworks'>) {
  const apiKey = c.security.authType === 'API_KEY';
  return {
    proxy: c.proxyName,
    basePath: c.basePath,
    secured: true,
    mtls: !!c.security.mtlsRequired || c.security.profile === 'partner-mtls-oauth',
    apiKeyHeader: apiKeyHeader(c),
    payloadLimitBytes: (c.threatProtection?.maxPayloadKb ?? 512) * 1024,
    apiScopes: c.security.scopes ?? [],
    /* API keys carry no scopes; SF-AUTH does not check them */
    scopesEnforced: !apiKey && !c.frameworks?.auth,
  };
}
export function suiteFor(c: DevRequestConfig, spec: unknown): Suite {
  return apiTests().generateSuite(spec, suiteOptions(c));
}
/** tests/api/<proxy>.json – regenerated with every provisioning from the approved contract (testers' own suites live in tests/functional/). */
export function testSuiteFile(c: DevRequestConfig, spec: unknown): GeneratedFile {
  const suite = suiteFor(c, spec);
  return { path: testSuitePath(c.proxyName), content: `${JSON.stringify(suite, null, 2)}\n` };
}

// ---------------------------------------------------------------- runs
/** The failed tests of a report, reduced to what the portal stores (ids, codes, violation paths / rules). */
export function failuresOf(report: unknown): { id: string; kind: string; category: string; httpStatus: number | null; reason: string | null; violations: { path: string; rule: string }[] }[] {
  const results = (report as { results?: TestResult[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results
    .filter((r) => r && r.status === 'FAIL' && typeof r.id === 'string')
    .slice(0, 100)
    .map((r) => ({
      id: r.id.slice(0, 200),
      kind: String(r.kind ?? ''),
      category: String(r.category ?? ''),
      httpStatus: typeof r.httpStatus === 'number' ? r.httpStatus : null,
      reason: typeof r.reason === 'string' ? r.reason.slice(0, 200) : null,
      violations: (Array.isArray(r.violations) ? r.violations : []).slice(0, 20).map((v) => ({ path: String(v.path).slice(0, 200), rule: String(v.rule).slice(0, 80) })),
    }));
}
const int = (v: string | undefined) => (v !== undefined && /^\d+$/.test(v) ? Number(v) : 0);
export function runFromRecord(rec: TestRecord) {
  return {
    result: (['pass', 'fail', 'none', 'off'].includes(rec.result) ? rec.result : 'none') as 'pass' | 'fail' | 'none' | 'off',
    passed: int(rec.passed),
    failed: int(rec.failed),
    skipped: int(rec.skipped),
    contract: int(rec.contract),
    security: int(rec.security),
    coverage: rec.coverage && /^\d+$/.test(rec.coverage) ? Number(rec.coverage) : null,
  };
}

// ---------------------------------------------------------------- KPIs
/** Median of numbers (null when empty). */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10;
}
