# Guide 27 – API testing & quality framework (F9): what changed and how it works

This guide explains how framework **F9 API Testing & Quality** (Apigee X Platform Frameworks v1.1) is built into the portal. It covers:

* the test generator and its single source, `ci/scripts/api-tests.js`;
* the contract checks;
* the test stages in the pipelines and the `apim-tests` record line;
* how the portal reads the runs back and uses them in promotions (F8);
* business scenarios, the defect register and the KPIs;
* the new portal role **TESTER**.

It is for the people who run, maintain and roll out the portal: platform engineers, testers, OPS, security and developers of the portal. The step-by-step manual for each role is [Guide 28](28-testing-quality-user-guide.md).

Before F9, this was the **MVP**:

* a smoke-test hook after deployment (`tests/smoke/<proxy>.sh`);
* test YAMLs and certificates for testing from the portal (sandbox).

This version adds the **Next** stage of the framework: generated positive and negative suites from the OpenAPI contract (US-607), contract tests in the pipelines, and the results in the portal.

```
 Design approved → development request → provisioning
        │ generator: tests/api/<proxy>.json   (api-tests.js generateSuite – from the approved OAS + the request's settings)
        ▼
 APIM repo  ci/scripts/api-tests.js  (ONE implementation: portal + pipelines)
        │
 Pipelines (stage "API tests", after the deploy)
   Jenkinsfile.proxy         dev    profile full    credential apim-test-<proxy>
   Jenkinsfile.promote       next   profile full    credential apim-test-<proxy>
   Jenkinsfile.release-prod  prod   profile smoke   credential apim-test-<proxy>-prod
     every success → documented response schema · every 4xx/5xx → standard error model (code, message, reason, APIMsgRefId, timestamp)
     gate apiTests (ci/quality-gates.json): off | warn | block
     build description line 2:  apim-tests artifact=… env=… rev=… result=pass passed=… failed=… … coverage=…
     archived: api-tests-report.json (ids, codes, violation paths / rules – never bodies, values or credentials)
        │
 Portal (Testing & Quality)
   sync (every 6 h + "Sync runs") → test_runs     fail → developer + testers notified
   F8 promotion: failed run + gate "block" → refused;  stage rule "tests" → passing run of the revision required
   Scenarios: TESTER / DEVELOPER write → product owner accepts (never their own)
   Defects:   report → DEVELOPER fixes → TESTER verifies (never their own fix);  found in production = escaped
   KPIs: operation coverage · executed coverage · contract violations per release · security failures · escaped defects
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Test generator | New script `templates/apim-repo/ci/scripts/api-tests.js` (Node 18+, no dependencies). `generateSuite(oas, opts)` builds the suite of an API from its contract: a **positive** test for every operation from the documented example, and the **negative** tests of the framework: missing auth → 401, wrong scope → 403, unknown id → 404, invalid body → 400, over-long string → 400, oversized payload → 413, rate limit → 429. |
| Contract tests | `runSuite` validates every success against the documented response schema of its status code, and every 4xx / 5xx against the **standard error model** of the error framework (exactly `code`, `message`, `reason`, `APIMsgRefId`, `timestamp`; always the model of the script, also for older suites). A violation is recorded as a path and a rule, never as the value. |
| Generator | `generateAll` adds `tests/api/<proxy>.json` to the files provisioning commits. The suite is regenerated with every development request, so it follows the contract. |
| Pipelines | New stage **API tests** in `Jenkinsfile.proxy` (dev), `Jenkinsfile.promote` (every non-production promotion) and `Jenkinsfile.release-prod` (production, smoke profile only). It appends the `apim-tests …` line to the build description and archives `api-tests-report.json`. |
| Quality gate | New setting `apiTests` (`off` / `warn` / `block`, default `warn`) in `ci/quality-gates.json` and in the portal's release policy (F8). `block` fails the build on a failed test. |
| Releases (F8) | A stage rule can require **passing API tests** (`tests`). A promotion is refused when the latest run of the revision in the source environment failed and the gate is `block`, or when the stage rule needs tests and there is no passing run. The result is stored with the promotion's checks as evidence. |
| Portal page | New page **Testing & Quality** (`/testing`), menu group *Development governance*: APIs and generated tests, runs, scenarios, defects, overview (KPIs). |
| Scenarios | New register of business scenarios (Given / When / Then) per API. TESTER or DEVELOPER writes them; the **product owner** of the API accepts or rejects them. |
| Defects | New defect register: category (functional, contract, security, performance, mediation), severity, the environment where it was found. A defect found in production is **escaped**. DEVELOPER fixes, TESTER verifies. |
| Role | New portal role **TESTER** (demo user `tester@example.com`). TESTER also sees the releases pages and adds release evidence (F8). |
| Dashboard | Tasks: scenarios to accept (product owner), fixed defects to verify and failed runs (tester). |

---

## 2. The test generator (`api-tests.js`)

The file is the **single source** of test generation, test execution, the report and the record line. The portal loads the same file (`testing.standard.ts#apiTests`, with `createRequire`), and the pipelines run it from the APIM repo. Never copy its rules into the portal or a Jenkinsfile.

### 2.1 Options from the development request

`suiteOptions(config)` in `testing.standard.ts` turns the development request into generator options:

| Option | From | Effect |
|---|---|---|
| `basePath`, `proxy` | request | URLs and test ids |
| `secured` | always (every proxy authenticates its consumers) | *missing auth* tests are generated |
| `mtls` | `mtlsRequired` or the profile `partner-mtls-oauth` (F2) | *missing auth* expects 401 **or** 403 (the TLS layer may answer first) |
| `apiKeyHeader` | `API_KEY` security | the credential goes in this header |
| `apiScopes`, `scopesEnforced` | the request's scopes; not for API keys (they carry no scopes) and not with the `SF-AUTH` shared flow (it does not check scopes) | *wrong scope → 403* tests |
| `payloadLimitBytes` | `threatProtection.maxPayloadKb × 1024` (default 512 KB) | *oversized payload* sends the limit + 1 KB |

### 2.2 Tests generated per operation

| Kind | Category | Generated when | Request | Expects |
|---|---|---|---|---|
| `POSITIVE` | FUNCTIONAL | always, unless a path parameter has no example (then *skipped* with the reason "no example for path parameter(s) …") | documented example of the request body and parameters | the documented 2xx status; body valid against its schema |
| `AUTH_MISSING` | SECURITY | operation secured | no credential | 401 (mTLS: 401 or 403) + error model |
| `SCOPE_WRONG` | SECURITY | operation has scopes and the proxy enforces them | the *limited* credential | 403 + error model |
| `NOT_FOUND` | FUNCTIONAL | operation has a path parameter | an unknown value that still matches the parameter's pattern (digits → 9…, uuid → `ffffffff-…`) | 404 + error model |
| `BODY_INVALID` | VALIDATION | body with required fields | `{}` | 400 + error model |
| `STRING_TOO_LONG` | VALIDATION | a body string with `maxLength` | `maxLength + 1` characters | 400 + error model |
| `PAYLOAD_TOO_LARGE` | VALIDATION | body and a payload limit | limit + 1024 bytes | 413 + error model |
| `RATE_LIMIT` | TRAFFIC | one per API, on the first GET | up to 300 calls | a 429 + error model |

Tests that create data are marked `mutating`. The coverage of a suite (`coverage(suite)`) counts operations with a positive **and** a negative test.

**Good examples in the contract are the designer's part of F9.** An operation without an example for a path parameter gets no positive test; the API page shows the missing examples.

### 2.3 Profiles

| Profile | Used in | Runs |
|---|---|---|
| `full` | dev and every non-production promotion | everything except `RATE_LIMIT` |
| `smoke` | production | GET positives and `AUTH_MISSING` only – no data is created in production |
| `traffic` | perf / uat on request | everything, including `RATE_LIMIT` |

### 2.4 Running

```
node ci/scripts/api-tests.js run --suite tests/api/<proxy>.json --env <apigee env> [--rev <revision>]
     [--base-url https://host | --hosts ci/test-hosts.json | --org <org> --token-file .token]
     [--profile full|smoke|traffic] [--settings ci/quality-gates.json] [--report api-tests-report.json] [--record .test-record]
```

* **Host**: `--base-url`, else `ci/test-hosts.json` (`{"<env>": "api-uat.example.com"}`), else the first hostname of the Apigee environment group the environment is attached to. The lookup needs `--org`, `--token-file` and read access to environment groups.
* **Credentials** (optional): the environment variable `APIM_TEST_CREDENTIALS` holds JSON: `{"apiKey": …}`, `{"bearer": …}` or `{"clientId", "clientSecret", "tokenUrl", "scope"}`. An optional `limited` object holds a credential **without** the operation scopes, for the 403 tests. For mTLS, `APIM_TEST_CERT_FILE` / `APIM_TEST_KEY_FILE`. The script gets one client-credentials token per run. A test that needs a missing credential is **skipped** with the reason, so the suite still runs without credentials.
* **Exit code**: `0` passed (or the gate is `off` / `warn`), `1` a test failed and the gate is `block`, `2` the run could not start (no host, invalid credentials JSON). Invalid credentials JSON is reported without printing it.

### 2.5 Report and record line

`api-tests-report.json` holds, per test: id, kind, category, status (PASS / FAIL / SKIP), HTTP status, reason and contract violations as `{path, rule}`. The record line written to `.test-record` is:

```
apim-tests artifact=<proxy> env=<env> rev=<rev> suite=<hash> profile=<profile> result=pass|fail|none|off passed= failed= skipped= contract= security= coverage=<pct>
```

`result=none` means nothing ran (all tests skipped); `off` means the gate is off. The line goes into the build description **after** the `apim-release` line (F8), so the release record stays the first line.

**Results, reports and records never hold a response body, a field value or a credential.**

---

## 3. Pipelines

| Jenkinsfile | Environment | Profile | Jenkins credential (secret text, optional) | Host lookup |
|---|---|---|---|---|
| `ci/Jenkinsfile.proxy` | dev | full | `apim-test-<proxy>` | environment group (deployer token) |
| `ci/Jenkinsfile.promote` | target of the promotion | full | `apim-test-<proxy>` | environment group (deployer token) |
| `ci/Jenkinsfile.release-prod` | production | smoke | `apim-test-<proxy>-prod` | environment group (deployer token) |

The stage runs only when `tests/api/<proxy>.json` and the script exist, so older proxies are not affected. The script runs with `set +e` and its exit code is kept in `.api-tests-exit`:

* `1` → `error` (build fails – only with the gate `block`);
* any other non-zero code → `unstable` (the tests could not run; the deploy stays).

A missing Jenkins credential is caught (`CredentialNotFoundException`), and the suite runs without it. The `post` step appends `.test-record` to the description and archives `api-tests-report.json`. The F5 smoke script (`tests/smoke/<proxy>.sh`) still runs after the API tests.

---

## 4. Portal

### 4.1 Pages

| Page | Who | What |
|---|---|---|
| **Testing & Quality** (`/testing`), menu group *Development governance* | TESTER, DEVELOPER, REVIEWER, SECURITY, DESIGNER, APPROVER, OPS, PRODUCT_OWNER, ARCHITECT, DATA (and ADMIN) | Tabs: **APIs & generated tests** (coverage, missing examples, latest run per environment; drawer with the suite, *Download* and *Sync runs*), **Runs** (filter by API / environment / result; failures with violations), **Scenarios**, **Defects**, **Overview** (KPIs). Deep links: `?tab=runs&proxy=`, `?tab=scenarios&scenario=`, `?tab=defects&defect=` |
| Releases → Policy (F8) | ARCHITECT (gates and stage rules), SECURITY | Column **Passing API tests (F9)** per stage; select **API tests** (off / warn / block) among the gates |
| Releases → request | release roles | Check row **API tests** with the result and the build link |
| Dashboard | PRODUCT_OWNER, TESTER | Tasks: scenarios to accept; fixed defects to verify; failed runs |

### 4.2 Roles (F9 RACI → portal roles)

| F9 role | Portal role | In the portal |
|---|---|---|
| TEST – owns the test strategy, scenario suites, evidence | **TESTER** (new) | Scenarios, defects (verify / close / reject), sync runs, release evidence |
| DEV – unit tests; fixes failures; keeps generated tests green | DEVELOPER | Scenarios, fixes defects, sync runs |
| SEC – security test set; reviews findings | SECURITY | Notified of SECURITY defects; reviews security failures; reports defects |
| DES – good examples in the spec | DESIGNER | Missing examples on the API page; no write actions |
| OPS – test stages, environments, test data | OPS | Pipelines, Jenkins credentials, `ci/test-hosts.json`; reports defects, syncs runs |
| PO – accepts business scenarios | PRODUCT_OWNER | Accepts / rejects scenarios of their APIs (never their own) |

Segregation of duties enforced by the service:

* the product owner never accepts their **own** scenario, and only the product owner **of the API** decides (any product owner when the API has none);
* a tester never closes a defect **they fixed**, and never rejects a defect **they reported**;
* only TESTER verifies (close / reopen / reject); only DEVELOPER or TESTER marks a defect fixed.

### 4.3 Data model (`019_testing_quality.sql`)

* `test_runs` – one run of one environment: revision, suite hash, profile, result (`pass` / `fail` / `none` / `off`), counts, coverage, `failures` (failed tests only: id, kind, category, HTTP status, violation paths / rules), job, build URL, `record_key` UNIQUE (the build URL – a run is stored once).
* `test_scenarios` – proxy, title, steps (Given / When / Then), operations, `feature_path` (the executable version in `tests/functional/<proxy>/`), status DRAFT / SUBMITTED / ACCEPTED / REJECTED, author and decision.
* `defects` – proxy, title, description, category, severity, `found_in`, `escaped` (set when the environment is production), revision, test id, link, status OPEN / FIXED / CLOSED / REJECTED, who and when for report, fix and close, resolution.

The suite itself is **not** stored: it is generated from the contract and lives in the APIM repo.

### 4.4 API (`/api/v1/testing`, all TEST_STAFF)

| Method and path | What |
|---|---|
| `GET /standard` | Kinds, profiles, error model, roles, categories, severities, suite paths |
| `GET /kpis?days=` | KPIs (7–365 days, default 90) |
| `GET /apis` | Every API with a development request: coverage, missing examples, latest run per environment |
| `GET /apis/:proxy/suite` | The suite as provisioning commits it, with coverage |
| `POST /apis/:proxy/sync` | Read the runs of the API from Jenkins (RUN_SYNCERS) |
| `GET /runs?proxy=&environment=&result=&limit=` | Runs |
| `GET/POST /scenarios`, `GET/PUT /scenarios/:id` | Scenarios (write: TESTER, DEVELOPER) |
| `POST /scenarios/:id/submit` | Submit to the product owner |
| `POST /scenarios/:id/decision` | `{decision: ACCEPTED|REJECTED, comment}` (PRODUCT_OWNER) |
| `GET/POST /defects`, `GET /defects/:id` | Defects (report: DEFECT_REPORTERS) |
| `POST /defects/:id/fix` | `{fixedRevision?, resolution}` (DEVELOPER, TESTER) |
| `POST /defects/:id/verify` | `{decision: CLOSED|REOPENED|REJECTED, comment}` (TESTER) |

### 4.5 Sync

The scheduler job `test-run-sync` (with the other background jobs, every 6 hours) and the button *Sync runs* read the last 30 builds of the API's jobs (`jenkinsClient.recentBuilds`). Each build with an `apim-tests` line for the API becomes one run. For a failed run, the failures are read from the archived `api-tests-report.json`. A new failed run notifies the developer of the API and every TESTER. In mock mode Jenkins returns no builds, so no runs appear.

### 4.6 KPIs (Overview tab)

| KPI (framework) | Portal |
|---|---|
| Test coverage of operations (target 100 % with positive and negative tests) | **Generated coverage** (operations with a positive and a negative test / all operations, all APIs) and **executed coverage** in dev (median of the latest run per API); missing examples |
| Escaped defects | Defects found in production, by severity |
| Contract violations found per release | Contract violations / distinct API revisions tested |
| Security findings by severity | SECURITY defects by severity, and security test failures in runs |
| (extra) | Pass rate of runs, open defects, median days to close, scenarios by status |

---

## 5. Integration with existing portal flows

* **F1 design governance**: good examples are part of the design review. The suite is generated from the **approved** contract (`$ref`s to the standards library resolved), so shared components are tested too.
* **F2 security profiles**: the scopes of the request give the *wrong scope* tests (the baseline checks them); the profile `partner-mtls-oauth` (or *mTLS required*) lets *missing auth* accept 403, because the TLS layer may answer first. For production the Jenkins credential `apim-test-<proxy>-prod` belongs to a dedicated test app.
* **F3 data governance**: test data must be synthetic; reports never contain bodies or values, so no classified data reaches the portal.
* **F4 traffic**: the `RATE_LIMIT` test runs only in the `traffic` profile, so normal runs do not use up quotas. The test app should have its own (small) product limits.
* **F5 observability**: test calls are logged like any call. Filter on the test app's client id to separate them.
* **F7 configuration**: `ci/test-hosts.json` is optional configuration in the APIM repo; credentials are Jenkins credentials, never files.
* **F8 releases**: the `apiTests` gate and the stage rule `tests` are part of the release policy. The test result is stored in the promotion's checks; promotion still deploys the same revision.

---

## 6. Setup checklist (go-live)

1. Apply migration 019 (`npm run seed` or the API start). The seed adds `tester@example.com`; give real testers the **TESTER** role in *Admin → Users*.
2. Run `npm run bootstrap:apim`. The PR contains `ci/scripts/api-tests.js`, the three changed Jenkinsfiles and `"apiTests": "warn"` in `ci/quality-gates.json`. Merge it; the pipelines pick up the new stage on their next run. **Committing to the APIM repo needs the user's explicit OK.**
3. Host lookup: the deployer service account (`apigee-deployer`) needs read access to environment groups (`apigee.envgroups.list`, `apigee.envgroupattachments.list`, part of `roles/apigee.environmentAdmin` or a custom role). Check with `gcloud projects get-iam-policy` first. If you prefer not to grant it, commit `ci/test-hosts.json` with one host per environment. **Changing IAM needs the user's explicit OK.**
4. Test credentials (optional but needed for most tests): per API, create a **test app** in each non-production environment, then a Jenkins *secret text* credential `apim-test-<proxy>` with the JSON from §2.4 (and `apim-test-<proxy>-prod` with a production test app for the smoke profile). Add a `limited` credential without the operation scopes to run the 403 tests. Only OPS enter these values in Jenkins; never in the repo, the portal or a ticket. **Creating Jenkins credentials needs the user's explicit OK.**
5. Leave the gate at `warn` for the pilot. ARCHITECT switches it to `block` (Releases → Policy) once two weeks of runs are green, and set **Passing API tests** on the stages where you want it.
6. Pilot: one API with good examples. Deploy to dev, sync the runs, fix the failures, promote with the stage rule `tests`.

### 6.1 Rollback of F9 itself

* Set `apiTests` to `off` in the release policy: the stage still records `result=off` and never fails a build.
* Deleting `tests/api/<proxy>.json` skips the stage for that API.
* Migration 019 is forward-only. The tables can stay unused.

---

## 7. Tests

`tests/testing.test.ts` (15 tests) covers:

* suite generation from the reference contract (every kind, unknown values matching patterns, missing examples, mTLS, API keys, scopes, payload limits, profiles);
* the schema validator and the error model;
* the runner against a stub (pass, fail, skip without credentials, violations without values);
* the record line (format and parse);
* the CLI end to end against a local HTTP server (exit codes per gate, report, record);
* the portal integration (options from a development request, generator output, failures from a report);
* the pipelines (stage present in the three Jenkinsfiles, smoke profile in production, no unescaped `$(` in Groovy strings);
* migration 019.

`tests/releases.test.ts` covers the new `apiTests` gate and the `tests` stage rule.

---

## 8. Not built (F9 Advanced and limits of this version)

* **Security tests**: OWASP ZAP API scan and the auth matrix (mTLS without a certificate, token of another customer / BOLA). Today: *missing auth* and *wrong scope* only.
* **Performance gates**: k6 scripts per tier (F4) with thresholds on p95 and error rate.
* **Mock backends** from the contract's examples for early testing and the sandbox (US-1003).
* **JavaScript unit tests** of resources and shared flows with ≥ 80 % coverage as a gate (Mocha / Jest).
* **Runner for the functional suites** (`tests/functional/<proxy>/`, apickli / Newman). The portal keeps the scenarios and their acceptance; the executable features run outside the pipelines for now.
* **Defects in Jira**: the register is in the portal; a link field holds the Jira key.
* The generated tests use only documented examples; no data is created before a test, so a positive test of an operation that needs existing data passes only when the example id exists in the environment.

---

## 9. Files

| File | Purpose |
|---|---|
| `templates/apim-repo/ci/scripts/api-tests.js` | Generator, runner, validator, report, record line, CLI (single source) |
| `templates/apim-repo/ci/Jenkinsfile.proxy`, `Jenkinsfile.promote`, `Jenkinsfile.release-prod` | Stage *API tests* |
| `templates/apim-repo/ci/scripts/quality-gates.js`, `ci/quality-gates.json` | Gate `apiTests` |
| `services/portal-api/src/modules/testing/testing.standard.ts` | Loader, roles, options from the request, suite file, failures |
| `…/testing/testing.{schema,service,routes}.ts` | Sync, promotion check, scenarios, defects, KPIs |
| `…/db/migrations/019_testing_quality.sql` | `test_runs`, `test_scenarios`, `defects` |
| `…/releases/release.standard.ts`, `release.schema.ts`, `release.service.ts` | Gate and stage rule; promotion check |
| `…/generator/index.ts` | `tests/api/<proxy>.json` in the generated files |
| `…/scheduler.ts`, `types/domain.ts`, `db/seed.ts` | Sync job, TESTER role, demo tester |
| `apps/portal-web/src/pages/testing/TestingPage.tsx`, `pages/releases/*` | Portal |
| `services/portal-api/tests/testing.test.ts` | Tests |
