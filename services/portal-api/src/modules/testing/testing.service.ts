/**
 * F9 API testing & quality: suites generated from the approved contract, test runs read back from the pipelines,
 * the promotion test check (F8), business scenarios (tester → product owner), the defect register and the KPIs.
 * Runs and defects hold test ids, status codes and violation paths / rules only – never bodies, values or secrets.
 */
import { BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { logger } from '../../common/logger';
import { query, queryOne } from '../../db/pool';
import { jenkinsClient, type BuildInfo } from '../../integrations/jenkins/jenkins.client';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { configEnvironments, findEnvironment } from '../config/config.standard';
import { DevRequestConfig, normalizeConfig } from '../devrequests/devRequest.schema';
import { notify, notifyRole } from '../notifications/notification.service';
import { portalEnvOf, proxyJobs } from '../releases/release.standard';
import type { DefectInput, ScenarioInput } from './testing.schema';
import {
  apiTests, DEFECT_CATEGORIES, DEFECT_FIXERS, DEFECT_REPORTERS, DEFECT_STATUSES, DEFECT_VERIFIERS, failuresOf, functionalSuiteDir, median, RUN_SYNCERS, runFromRecord,
  SCENARIO_AUTHORS, SCENARIO_STATUSES, SEVERITIES, suiteFor, TEST_STAFF, testSuitePath,
} from './testing.standard';

const errText = (e: any) => (e?.response?.status ? `HTTP ${e.response.status}${e.response.status === 403 ? ' (no permission)' : ''}` : e?.message ?? String(e));

interface ApiRow {
  dev_request_id: string;
  status: string;
  config: any;
  assignee_id: string | null;
  title: string;
  version: string;
  spec_json: unknown;
  product_owner_id: string | null;
  design_status: string;
}
/** The latest development request of a proxy with its design (contract, product owner). */
async function apiOf(proxy: string): Promise<ApiRow | null> {
  return queryOne<ApiRow>(
    `SELECT r.id AS dev_request_id, r.status, r.config, r.assignee_id, d.title, d.version, d.spec_json, d.product_owner_id, d.status AS design_status
     FROM dev_requests r JOIN api_designs d ON d.id = r.design_id
     WHERE r.config->>'proxyName' = $1 ORDER BY r.updated_at DESC LIMIT 1`,
    [proxy],
  );
}
function parsedConfig(row: ApiRow) {
  const r = DevRequestConfig.safeParse(normalizeConfig(row.config));
  return r.success ? r.data : null;
}

export interface TestRunRow {
  id: string;
  proxy_name: string;
  environment: string;
  revision: string | null;
  suite_hash: string | null;
  profile: string | null;
  result: 'pass' | 'fail' | 'none' | 'off';
  passed: number;
  failed: number;
  skipped: number;
  contract_violations: number;
  security_failures: number;
  coverage_pct: number | null;
  failures: { id: string; kind: string; category: string; httpStatus: number | null; reason: string | null; violations: { path: string; rule: string }[] }[];
  job: string | null;
  build_url: string | null;
  ran_at: string;
}
export interface ScenarioRow {
  id: string;
  proxy_name: string;
  title: string;
  steps: string;
  operations: string[];
  feature_path: string | null;
  status: (typeof SCENARIO_STATUSES)[number];
  created_by: string | null;
  created_by_name: string | null;
  decided_by_name: string | null;
  decision_comment: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface DefectRow {
  id: string;
  proxy_name: string;
  title: string;
  description: string | null;
  category: (typeof DEFECT_CATEGORIES)[number];
  severity: (typeof SEVERITIES)[number];
  found_in: string;
  escaped: boolean;
  revision: string | null;
  test_id: string | null;
  link: string | null;
  status: (typeof DEFECT_STATUSES)[number];
  fixed_revision: string | null;
  resolution: string | null;
  reported_by: string | null;
  reported_by_name: string | null;
  fixed_by: string | null;
  fixed_by_name: string | null;
  fixed_at: string | null;
  closed_by_name: string | null;
  closed_at: string | null;
  created_at: string;
}
const S_SELECT = `SELECT s.*, c.name AS created_by_name, d.name AS decided_by_name FROM test_scenarios s
  LEFT JOIN users c ON c.id = s.created_by LEFT JOIN users d ON d.id = s.decided_by`;
const D_SELECT = `SELECT x.*, r.name AS reported_by_name, f.name AS fixed_by_name, c.name AS closed_by_name FROM defects x
  LEFT JOIN users r ON r.id = x.reported_by LEFT JOIN users f ON f.id = x.fixed_by LEFT JOIN users c ON c.id = x.closed_by`;

const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

export const testingService = {
  standard() {
    const t = apiTests();
    return {
      schema: t.SCHEMA,
      kinds: t.KINDS,
      categories: t.CATEGORIES,
      profiles: Object.keys(t.PROFILES),
      defectCategories: DEFECT_CATEGORIES,
      severities: SEVERITIES,
      environments: configEnvironments().map((e) => ({ name: e.name, production: e.production })),
      roles: { staff: TEST_STAFF, scenarioAuthors: SCENARIO_AUTHORS, defectReporters: DEFECT_REPORTERS, defectFixers: DEFECT_FIXERS, defectVerifiers: DEFECT_VERIFIERS, runSyncers: RUN_SYNCERS },
    };
  },

  // ---------------------------------------------------------------- suites
  /** Every API with a development request: generated coverage and the latest run per environment. */
  async apis() {
    const rows = await query<ApiRow & { proxy: string }>(
      `SELECT DISTINCT ON (r.config->>'proxyName') r.config->>'proxyName' AS proxy, r.id AS dev_request_id, r.status, r.config, r.assignee_id, d.title, d.version,
              d.spec_json, d.product_owner_id, d.status AS design_status
       FROM dev_requests r JOIN api_designs d ON d.id = r.design_id
       WHERE r.config ? 'proxyName' ORDER BY r.config->>'proxyName', r.updated_at DESC`,
    );
    const runs = await query<TestRunRow>(`SELECT DISTINCT ON (proxy_name, environment) * FROM test_runs ORDER BY proxy_name, environment, ran_at DESC`);
    const open = await query<{ proxy_name: string; n: string }>(`SELECT proxy_name, count(*) AS n FROM defects WHERE status IN ('OPEN','FIXED') GROUP BY proxy_name`);
    return rows
      .filter((r) => typeof r.proxy === 'string' && r.proxy)
      .map((r) => {
        const cfg = parsedConfig(r);
        let cov: ReturnType<ReturnType<typeof apiTests>['coverage']> | null = null;
        let tests = 0;
        let missingExamples = 0;
        if (cfg) {
          try {
            const s = suiteFor(cfg, r.spec_json);
            cov = apiTests().coverage(s);
            tests = s.tests.length;
            missingExamples = s.tests.filter((t) => t.skip).length;
          } catch (e) {
            logger.warn({ proxy: r.proxy, err: errText(e) }, 'suite generation failed');
          }
        }
        return {
          proxy: r.proxy,
          title: r.title,
          version: r.version,
          devRequestId: r.dev_request_id,
          status: r.status,
          tests,
          coverage: cov,
          missingExamples,
          openDefects: Number(open.find((o) => o.proxy_name === r.proxy)?.n ?? 0),
          latestRuns: runs.filter((x) => x.proxy_name === r.proxy).map((x) => ({ environment: x.environment, result: x.result, revision: x.revision, ranAt: x.ran_at, failed: x.failed })),
        };
      });
  },

  /** The suite of one API as the provisioning commits it (tests/api/<proxy>.json), with its coverage. */
  async suite(proxy: string) {
    const row = await apiOf(proxy);
    if (!row) throw NotFound(`API ${proxy}`);
    const cfg = parsedConfig(row);
    if (!cfg) throw BadRequest(`The development request of ${proxy} is not complete yet: the suite is generated from its configuration and the approved contract`);
    const suite = suiteFor(cfg, row.spec_json);
    return {
      proxy,
      title: row.title,
      version: row.version,
      devRequestId: row.dev_request_id,
      path: testSuitePath(proxy),
      functionalDir: functionalSuiteDir(proxy),
      coverage: apiTests().coverage(suite),
      suite,
    };
  },

  // ---------------------------------------------------------------- runs
  /** Reads the "apim-tests" lines of the proxy's pipeline builds (and the failed tests from their reports). */
  async syncProxy(proxy: string, user?: AuthUser) {
    if (user && !hasRole(user, ...RUN_SYNCERS)) throw Forbidden('Only testers, developers, reviewers, OPS or architects sync test runs');
    const notes: string[] = [];
    let recorded = 0;
    for (const job of proxyJobs(proxy)) {
      let builds: BuildInfo[] = [];
      try {
        builds = await jenkinsClient.recentBuilds(job, 30);
      } catch (e) {
        notes.push(`${job}: ${errText(e)}`);
        continue;
      }
      for (const b of builds) {
        if (b.building) continue;
        const rec = apiTests().parseTestRecord(b.description);
        if (!rec || rec.artifact !== proxy) continue;
        const environment = portalEnvOf({ artifact: proxy, env: rec.env, rev: rec.rev ?? '' } as any, job);
        if (!environment) continue;
        const exists = await queryOne(`SELECT 1 FROM test_runs WHERE record_key=$1`, [b.url]);
        if (exists) continue;
        const run = runFromRecord(rec);
        let failures: ReturnType<typeof failuresOf> = [];
        if (run.failed > 0) {
          try {
            failures = failuresOf(await jenkinsClient.buildArtifactJson(job, b.number, 'api-tests-report.json'));
          } catch (e) {
            notes.push(`${job} #${b.number}: report not readable (${errText(e)})`);
          }
        }
        await query(
          `INSERT INTO test_runs(proxy_name, environment, revision, suite_hash, profile, result, passed, failed, skipped, contract_violations, security_failures, coverage_pct,
             failures, job, build_url, record_key, ran_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT (record_key) DO NOTHING`,
          [
            proxy, environment, rec.rev ?? null, rec.suite ?? null, rec.profile ?? null, run.result, run.passed, run.failed, run.skipped, run.contract, run.security, run.coverage,
            JSON.stringify(failures), job, b.url, b.url, b.timestamp ? new Date(b.timestamp) : new Date(),
          ],
        );
        recorded++;
        if (run.result === 'fail') {
          const api = await apiOf(proxy);
          const msg = `${run.failed} failed (${run.contract} contract, ${run.security} security) in ${environment}${rec.rev ? `, revision ${rec.rev}` : ''}.`;
          if (api?.assignee_id) await notify(api.assignee_id, `API tests failed: ${proxy}`, msg, `/testing?tab=runs&proxy=${proxy}`);
          await notifyRole('TESTER', `API tests failed: ${proxy}`, msg, `/testing?tab=runs&proxy=${proxy}`);
        }
      }
    }
    return { proxy, recorded, notes };
  },

  async scheduledSync() {
    const proxies = await query<{ proxy_name: string }>('SELECT DISTINCT proxy_name FROM api_deployments ORDER BY proxy_name');
    for (const p of proxies) await this.syncProxy(p.proxy_name).catch((e) => logger.warn({ proxy: p.proxy_name, err: errText(e) }, 'test run sync failed'));
  },

  async runs(f: { proxy?: string; environment?: string; result?: string; limit?: number }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.proxy) where.push(`proxy_name = $${args.push(f.proxy)}`);
    if (f.environment) where.push(`environment = $${args.push(f.environment)}`);
    if (f.result) where.push(`result = $${args.push(f.result)}`);
    return query<TestRunRow>(
      `SELECT * FROM test_runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ran_at DESC LIMIT ${Math.min(Math.max(f.limit ?? 100, 1), 500)}`,
      args,
    );
  },

  async latestRun(proxy: string, environment: string, revision?: string | null) {
    return queryOne<TestRunRow>(
      `SELECT * FROM test_runs WHERE proxy_name=$1 AND environment=$2 ${revision ? 'AND revision=$3' : ''} ORDER BY ran_at DESC LIMIT 1`,
      revision ? [proxy, environment, revision] : [proxy, environment],
    );
  },

  /**
   * F8 promotion check: a failed run of the revision in the source environment blocks when the apiTests gate is
   * "block"; a stage rule with "tests" needs a passing run of the revision in the source environment.
   */
  async promotionCheck(proxy: string, source: string, revision: string, setting: string, required: boolean) {
    const run = await this.latestRun(proxy, source, revision);
    const info = { required, setting, runId: run?.id ?? null, result: run?.result ?? null, ranAt: run?.ran_at ?? null, buildUrl: run?.build_url ?? null };
    if (run?.result === 'fail' && setting === 'block')
      return { ...info, blocking: true, message: `The API tests of revision ${revision} failed in ${source} (${run.failed} failed). Fix the API or the contract, redeploy and test again (Testing & Quality → Runs).` };
    if (required && run?.result !== 'pass')
      return {
        ...info,
        blocking: true,
        message: run
          ? `Promotion needs passing API tests of revision ${revision} in ${source}; the latest run is "${run.result}".`
          : `Promotion needs passing API tests of revision ${revision} in ${source}; no run is recorded (Testing & Quality → Runs → Sync).`,
      };
    return { ...info, blocking: false, message: null };
  },

  // ---------------------------------------------------------------- scenarios
  async scenarios(f: { proxy?: string; status?: string }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.proxy) where.push(`s.proxy_name = $${args.push(f.proxy)}`);
    if (f.status) where.push(`s.status = $${args.push(f.status)}`);
    return query<ScenarioRow>(`${S_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.updated_at DESC LIMIT 500`, args);
  },
  async scenario(id: string) {
    const s = await queryOne<ScenarioRow>(`${S_SELECT} WHERE s.id=$1`, [id]);
    if (!s) throw NotFound('Scenario');
    return s;
  },
  async createScenario(input: ScenarioInput, user: AuthUser) {
    if (!(await apiOf(input.proxyName))) throw NotFound(`API ${input.proxyName}`);
    const s = await queryOne<{ id: string }>(
      `INSERT INTO test_scenarios(proxy_name, title, steps, operations, feature_path, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [input.proxyName, input.title, input.steps, JSON.stringify(input.operations), input.featurePath ?? null, user.id],
    );
    await audit(user.id, 'TEST_SCENARIO_CREATED', 'test_scenario', s!.id, { proxy: input.proxyName, title: input.title });
    return this.scenario(s!.id);
  },
  async updateScenario(id: string, input: ScenarioInput, user: AuthUser) {
    const s = await this.scenario(id);
    if (s.created_by !== user.id && !hasRole(user, 'TESTER')) throw Forbidden('Only the author or a tester edits a scenario');
    if (s.status === 'SUBMITTED') throw InvalidState('The scenario waits for the product owner – edit it after the decision');
    if (input.proxyName !== s.proxy_name) throw BadRequest('A scenario stays with its API');
    // an accepted or rejected scenario that is changed needs a new acceptance
    await query(`UPDATE test_scenarios SET title=$2, steps=$3, operations=$4, feature_path=$5, status='DRAFT', updated_at=now() WHERE id=$1`, [
      id, input.title, input.steps, JSON.stringify(input.operations), input.featurePath ?? null,
    ]);
    await audit(user.id, 'TEST_SCENARIO_UPDATED', 'test_scenario', id, { previousStatus: s.status });
    return this.scenario(id);
  },
  async submitScenario(id: string, user: AuthUser) {
    const s = await this.scenario(id);
    if (s.created_by !== user.id && !hasRole(user, 'TESTER')) throw Forbidden('Only the author or a tester submits a scenario');
    if (!['DRAFT', 'REJECTED'].includes(s.status)) throw InvalidState(`The scenario is ${s.status}`);
    await query(`UPDATE test_scenarios SET status='SUBMITTED', decided_by=NULL, decided_at=NULL, decision_comment=NULL, updated_at=now() WHERE id=$1`, [id]);
    await audit(user.id, 'TEST_SCENARIO_SUBMITTED', 'test_scenario', id, { proxy: s.proxy_name });
    const api = await apiOf(s.proxy_name);
    const link = `/testing?tab=scenarios&scenario=${id}`;
    if (api?.product_owner_id) await notify(api.product_owner_id, `Scenario to accept: ${s.title}`, `${s.proxy_name}: a business scenario waits for your acceptance.`, link);
    else await notifyRole('PRODUCT_OWNER', `Scenario to accept: ${s.title}`, `${s.proxy_name} has no product owner – any product owner may accept it.`, link);
    return this.scenario(id);
  },
  /** The API's product owner (any product owner when the API has none) accepts or rejects – never their own scenario. */
  async decideScenario(id: string, decision: 'ACCEPTED' | 'REJECTED', comment: string, user: AuthUser) {
    const s = await this.scenario(id);
    if (s.status !== 'SUBMITTED') throw InvalidState(`The scenario is ${s.status}`);
    if (!hasRole(user, 'PRODUCT_OWNER')) throw Forbidden('Only the product owner accepts business scenarios');
    if (s.created_by === user.id) throw Forbidden('Segregation of duties: you cannot accept your own scenario');
    const api = await apiOf(s.proxy_name);
    if (api?.product_owner_id && api.product_owner_id !== user.id && !user.roles.includes('ADMIN')) throw Forbidden('Only the product owner of this API decides');
    const u = await queryOne(`UPDATE test_scenarios SET status=$2, decided_by=$3, decided_at=now(), decision_comment=$4, updated_at=now() WHERE id=$1 AND status='SUBMITTED' RETURNING id`, [
      id, decision, user.id, comment,
    ]);
    if (!u) throw Conflict('The scenario was decided by someone else. Reload.');
    await audit(user.id, `TEST_SCENARIO_${decision}`, 'test_scenario', id, { proxy: s.proxy_name, comment });
    if (s.created_by) await notify(s.created_by, `Scenario ${decision.toLowerCase()}: ${s.title}`, comment, `/testing?tab=scenarios&scenario=${id}`);
    return this.scenario(id);
  },

  // ---------------------------------------------------------------- defects
  async defects(f: { proxy?: string; status?: string; category?: string; escaped?: boolean }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.proxy) where.push(`x.proxy_name = $${args.push(f.proxy)}`);
    if (f.status) where.push(`x.status = $${args.push(f.status)}`);
    if (f.category) where.push(`x.category = $${args.push(f.category)}`);
    if (f.escaped !== undefined) where.push(`x.escaped = $${args.push(f.escaped)}`);
    return query<DefectRow>(`${D_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY x.created_at DESC LIMIT 500`, args);
  },
  async defect(id: string) {
    const d = await queryOne<DefectRow>(`${D_SELECT} WHERE x.id=$1`, [id]);
    if (!d) throw NotFound('Defect');
    return d;
  },
  async reportDefect(input: DefectInput, user: AuthUser) {
    if (!hasRole(user, ...DEFECT_REPORTERS)) throw Forbidden('Your role cannot report defects');
    const env = findEnvironment(input.foundIn);
    if (!env) throw BadRequest(`Unknown environment ${input.foundIn}`);
    const api = await apiOf(input.proxyName);
    if (!api) throw NotFound(`API ${input.proxyName}`);
    const d = await queryOne<{ id: string }>(
      `INSERT INTO defects(proxy_name, title, description, category, severity, found_in, escaped, revision, test_id, link, reported_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [input.proxyName, input.title, input.description ?? null, input.category, input.severity, env.name, env.production, input.revision ?? null, input.testId ?? null, input.link ?? null, user.id],
    );
    await audit(user.id, 'DEFECT_REPORTED', 'defect', d!.id, { proxy: input.proxyName, category: input.category, severity: input.severity, escaped: env.production });
    const link = `/testing?tab=defects&defect=${d!.id}`;
    const title = `${env.production ? 'Escaped defect' : 'Defect'} (${input.severity}): ${input.proxyName}`;
    if (api.assignee_id && api.assignee_id !== user.id) await notify(api.assignee_id, title, input.title, link);
    if (!hasRole(user, 'TESTER')) await notifyRole('TESTER', title, input.title, link);
    if (input.category === 'SECURITY') await notifyRole('SECURITY', title, input.title, link);
    return this.defect(d!.id);
  },
  async fixDefect(id: string, fixedRevision: string | undefined, resolution: string, user: AuthUser) {
    if (!hasRole(user, ...DEFECT_FIXERS)) throw Forbidden('Only developers or testers mark a defect fixed');
    const d = await this.defect(id);
    if (d.status !== 'OPEN') throw InvalidState(`The defect is ${d.status}`);
    await query(`UPDATE defects SET status='FIXED', fixed_by=$2, fixed_at=now(), fixed_revision=$3, resolution=$4 WHERE id=$1`, [id, user.id, fixedRevision ?? null, resolution]);
    await audit(user.id, 'DEFECT_FIXED', 'defect', id, { fixedRevision, resolution });
    await notifyRole('TESTER', `Defect fixed – verify: ${d.title}`, `${d.proxy_name}${fixedRevision ? `, revision ${fixedRevision}` : ''}`, `/testing?tab=defects&defect=${id}`);
    return this.defect(id);
  },
  /** The tester verifies a fix (CLOSED), sends it back (REOPENED → OPEN) or rejects an OPEN report (not a defect). Never the one who fixed it. */
  async verifyDefect(id: string, decision: 'CLOSED' | 'REOPENED' | 'REJECTED', comment: string, user: AuthUser) {
    if (!hasRole(user, ...DEFECT_VERIFIERS)) throw Forbidden('Only testers verify defects');
    const d = await this.defect(id);
    if (decision === 'REJECTED') {
      if (d.status !== 'OPEN') throw InvalidState('Only open reports are rejected');
      if (d.reported_by === user.id) throw Forbidden('Segregation of duties: you cannot reject your own report');
      await query(`UPDATE defects SET status='REJECTED', closed_by=$2, closed_at=now(), resolution=$3 WHERE id=$1`, [id, user.id, comment]);
    } else {
      if (d.status !== 'FIXED') throw InvalidState('Only fixed defects are verified');
      if (d.fixed_by === user.id) throw Forbidden('Segregation of duties: the person who fixed the defect does not verify it');
      if (decision === 'CLOSED') await query(`UPDATE defects SET status='CLOSED', closed_by=$2, closed_at=now() WHERE id=$1`, [id, user.id]);
      else await query(`UPDATE defects SET status='OPEN', fixed_by=NULL, fixed_at=NULL, resolution=$2 WHERE id=$1`, [id, `Reopened: ${comment}`]);
    }
    await audit(user.id, `DEFECT_${decision}`, 'defect', id, { comment });
    if (d.fixed_by && decision === 'REOPENED') await notify(d.fixed_by, `Defect reopened: ${d.title}`, comment, `/testing?tab=defects&defect=${id}`);
    if (d.reported_by && d.reported_by !== user.id) await notify(d.reported_by, `Defect ${decision.toLowerCase()}: ${d.title}`, comment, `/testing?tab=defects&defect=${id}`);
    return this.defect(id);
  },

  // ---------------------------------------------------------------- KPIs
  async kpis(days = 90) {
    const since = daysAgo(days);
    const apis = await this.apis();
    const withSuite = apis.filter((a) => a.coverage && a.coverage.operations > 0);
    const ops = withSuite.reduce((n, a) => n + a.coverage!.operations, 0);
    const covered = withSuite.reduce((n, a) => n + a.coverage!.covered, 0);
    const devName = configEnvironments()[0]?.name;
    // executed coverage: latest run per API in the first environment of the path (dev)
    const devCoverage = await query<{ coverage_pct: number }>(
      `SELECT DISTINCT ON (proxy_name) coverage_pct FROM test_runs WHERE environment=$1 AND coverage_pct IS NOT NULL ORDER BY proxy_name, ran_at DESC`,
      [devName],
    );
    const runs = await query<{ result: string; contract_violations: number; security_failures: number; proxy_name: string; revision: string | null }>(
      `SELECT result, contract_violations, security_failures, proxy_name, revision FROM test_runs WHERE ran_at >= $1`,
      [since],
    );
    const releases = new Set(runs.map((r) => `${r.proxy_name}@${r.revision ?? '?'}`));
    const contract = runs.reduce((n, r) => n + r.contract_violations, 0);
    const defects = await query<{ category: string; severity: string; escaped: boolean; status: string; created_at: string; closed_at: string | null }>(
      `SELECT category, severity, escaped, status, created_at, closed_at FROM defects WHERE created_at >= $1`,
      [since],
    );
    const bySeverity = (rows: typeof defects) => Object.fromEntries(SEVERITIES.map((s) => [s, rows.filter((d) => d.severity === s).length]));
    const scen = await query<{ status: string; n: string }>(`SELECT status, count(*) AS n FROM test_scenarios GROUP BY status`);
    return {
      days,
      operationCoverage: { operations: ops, covered, pct: ops ? Math.round((covered / ops) * 100) : null, apis: withSuite.length, missingExamples: apis.reduce((n, a) => n + a.missingExamples, 0) },
      executedCoverageDev: median(devCoverage.map((r) => r.coverage_pct)),
      runs: { total: runs.length, passed: runs.filter((r) => r.result === 'pass').length, failed: runs.filter((r) => r.result === 'fail').length, passRatePct: runs.length ? Math.round((runs.filter((r) => r.result === 'pass').length / runs.length) * 100) : null },
      contractViolations: { total: contract, releases: releases.size, perRelease: releases.size ? Math.round((contract / releases.size) * 10) / 10 : null },
      securityTestFailures: runs.reduce((n, r) => n + r.security_failures, 0),
      escapedDefects: { total: defects.filter((d) => d.escaped).length, bySeverity: bySeverity(defects.filter((d) => d.escaped)) },
      securityFindings: bySeverity(defects.filter((d) => d.category === 'SECURITY')),
      defects: {
        total: defects.length,
        open: defects.filter((d) => d.status === 'OPEN' || d.status === 'FIXED').length,
        byCategory: Object.fromEntries(DEFECT_CATEGORIES.map((c) => [c, defects.filter((d) => d.category === c).length])),
        medianDaysToClose: median(defects.filter((d) => d.closed_at && d.status === 'CLOSED').map((d) => Math.round(((Date.parse(d.closed_at!) - Date.parse(d.created_at)) / 86400000) * 10) / 10)),
      },
      scenarios: Object.fromEntries(SCENARIO_STATUSES.map((s) => [s, Number(scen.find((x) => x.status === s)?.n ?? 0)])),
    };
  },
};
