# Guide 28 – API testing & quality: what each role does

This is the hands-on manual for framework F9. Tests are **generated from the approved contract** and run in the pipeline after every deployment. The results come back to the portal, and a failed run can block a promotion. Testers add business scenarios, which the product owner accepts, and every defect goes through one register.

Find your role in the table and follow your section. How it works inside is in [Guide 27](27-testing-quality-framework.md). The releases side (gates, promotions) is in [Guide 18](18-cicd-release-user-guide.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Tester (QA) | **TESTER** (new) | [1](#1-tester-tester) | **accountable**: test strategy, scenarios, evidence; verify fixes; watch the runs |
| API developer | DEVELOPER | [2](#2-api-developer-developer) | keep the generated tests green; fix defects; write scenarios with the tester |
| API designer | DESIGNER | [3](#3-api-designer-designer) | good examples in the contract – they become the positive tests |
| Security | SECURITY | [4](#4-security-security) | the security test set; review security failures and defects |
| Operations | OPS | [5](#5-operations-ops) | test stages, test credentials in Jenkins, hosts, test data |
| Product owner | PRODUCT_OWNER | [6](#6-product-owner-product_owner) | accept the business scenarios of your APIs |
| Architect, reviewer, approver, data | ARCHITECT, REVIEWER, APPROVER, DATA | [7](#7-other-roles) | gate settings; review evidence |
| Portal administrator | ADMIN | [8](#8-portal-administrator-admin) | migration, roles, bootstrap, checks |

**Words used in this guide**

* **Suite**: the generated tests of one API, `tests/api/<proxy>.json` in the APIM repo. It is regenerated with every development request.
* **Positive test**: calls an operation with the documented example and expects the documented 2xx answer.
* **Negative test**: missing auth → 401, wrong scope → 403, unknown id → 404, invalid body → 400, over-long string → 400, oversized payload → 413, rate limit → 429.
* **Contract check**: every success must match the schema in the contract; every error must have exactly `code`, `message`, `reason`, `APIMsgRefId` and `timestamp`. A mismatch is a **contract violation**.
* **Profile**: which tests run: *full* (dev and test environments), *smoke* (production: read-only, nothing is created), *traffic* (adds the rate-limit test).
* **Run**: one execution of the suite against one environment, read back from the pipeline.
* **Gate `apiTests`**: *off*, *warn* (default: the run is recorded, nothing is blocked) or *block* (a failed run fails the build and blocks promotion).
* **Scenario**: a business test case (Given / When / Then) that the tester writes and the product owner accepts.
* **Escaped defect**: a defect found in production.

Everything is on **Development governance → Testing & Quality** (`/testing`).

---

## 1. Tester (TESTER)

You are **accountable** for F9: the test strategy of each API, the scenario suites and the evidence for releases.

### 1.1 When a design is approved

1. Open **Testing & Quality → APIs & generated tests**. Each API with a development request shows its number of generated tests, its coverage (operations with a positive **and** a negative test) and its **missing examples**.
2. Click **Tests** to open the suite: every test with its kind, operation, credential (*primary*, *limited*, *none*) and expected status. A skipped test shows why (e.g. *no example for path parameter(s) accountId*).
3. Missing examples or a coverage below 100 %: ask the designer to add examples (section 3). Do not edit the suite by hand – it is regenerated.
4. Plan the tests: the generated suite covers the contract; your **scenarios** cover the business behaviour.
5. Agree **test data** with the backend team: synthetic only, never production personal data (F3). The example ids in the contract must exist in the test environments, or the positive tests get 404.

### 1.2 Write scenarios

1. **Scenarios → New scenario**. Choose the API, a title, and the steps as *Given / When / Then*. Name the operations it covers.
2. Optional: **Executable version in the APIM repo** – the path of the apickli feature or Newman collection under `tests/functional/<proxy>/`.
3. Save (status DRAFT). Edit until it is complete, then **Submit for acceptance**. The product owner of the API is notified.
4. A rejected scenario comes back with the comment. Change it and submit again.

### 1.3 Watch the runs (daily)

1. The dashboard lists *API tests failed: <proxy>*. You are also notified.
2. **Runs** (filter by API, environment, result): each run shows revision, profile, pass / fail / skip, contract violations, security failures, coverage and a link to the Jenkins build.
3. Open a failed run: each failed test with its status and its violations (*path* + *rule*, e.g. `$.balance type`). The report never contains the body.
4. Decide:
   * the **API** is wrong → **Report a defect** (category CONTRACT, FUNCTIONAL or SECURITY), with the test id and revision;
   * the **contract** is wrong → talk to the designer; a new design version regenerates the suite;
   * the **environment** is wrong (host, credential, test data) → OPS (section 5).
5. Runs appear after the next sync. To see one at once, click **Sync runs** on the API.

### 1.4 Defects

1. **Report a defect**: API, title, *What happened* (steps, expected, actual – no personal data, no secrets), category, severity, **Found in** (the environment), revision, test id, link (Jira key or build). A defect found in production is marked **escaped** automatically.
2. The developer marks it **FIXED** with the revision. The dashboard lists *Defect fixed – verify*.
3. Test the fixed revision, then **Verified – close** or **Reopen** (with a comment). You cannot verify a fix you made yourself.
4. A report that is not a defect: **Not a defect** (with the reason). You cannot reject a report you made yourself.

### 1.5 Release evidence

* Before a promotion, check **Runs** for the revision in the source environment. If the stage needs passing API tests (Releases → Policy), the promotion is refused without a passing run.
* In the release request (F8), add evidence (test summary, scenario acceptance) – TESTER is an evidence role.
* Weekly: **Overview** – coverage, executed coverage in dev, contract violations per release, escaped defects, security findings. Bring them to the quality review.

---

## 2. API developer (DEVELOPER)

You keep the generated tests green and fix defects.

1. **Before you submit** a development request: open **Testing & Quality → APIs → Tests** for the API. Every test you see runs after the dev deployment.
2. **After the dev deployment**, the pipeline runs the suite (stage *API tests*). The build description has a second line `apim-tests … result=pass|fail …`; the build archives `api-tests-report.json`. You can run the suite yourself:

   ```
   node ci/scripts/api-tests.js run --suite tests/api/<proxy>.json --env eval --base-url https://<host> --profile full
   ```

   With a test credential: `APIM_TEST_CREDENTIALS='{"clientId":…}'` in your shell, never in a file in the repo.
3. A **failed** run notifies you. Typical causes:
   * a 5xx or missing error fields → the error framework is not used on that path (FaultRule / `sf-error-handler-v1`);
   * wrong field type or a missing required field → the implementation drifted from the contract; fix the API (or ask the designer for a new version if the contract is wrong);
   * 200 instead of 401 / 403 → authentication or scope check missing – treat this as a security defect;
   * 200 instead of 400 / 413 → validation or threat protection missing.
4. Fix, redeploy, and check the new run in **Runs**. With the gate *block*, a failed run fails the build and the revision cannot be promoted.
5. **Defects** assigned to your APIs: **Mark fixed** with the revision and a resolution. The tester verifies; a reopened defect comes back to you.
6. You may also write scenarios (section 1.2) and report defects. JavaScript unit tests stay in the repo (F8 gate *unit tests*).

---

## 3. API designer (DESIGNER)

Your examples become the positive tests. Missing examples mean missing tests.

1. In the contract, give **every operation** an example for each path parameter, the request body and the success response.
2. Use example ids that exist in the test environments (agree them with the tester), and example values that match the schema (pattern, `maxLength`, enum).
3. Declare `maxLength` on strings and `required` on body fields – the over-long and invalid-body tests are generated from them.
4. Document the error responses with the standard error model (`$ref` to the standards library, F1).
5. Check **Testing & Quality → APIs → Missing examples** for your APIs after approval.

---

## 4. Security (SECURITY)

1. The generated security tests are *missing auth* (401, or 401 / 403 with mTLS) and *wrong scope* (403, needs a **limited** test credential). Check that OPS created the limited credential for sensitive APIs.
2. You are notified of every defect in the category SECURITY. Review it, set the severity with the tester and follow the fix.
3. **Runs** shows *Security* failures per run; **Overview** shows security findings by severity. A security failure in production (smoke profile) is an incident: follow the incident process.
4. For sensitive APIs, ask the architect to set **Passing API tests** on the stages before production (Releases → Policy).
5. ZAP scans and the auth matrix (BOLA, another customer's token, mTLS without a certificate) are F9 Advanced: until then, add them as scenarios with the tester.

---

## 5. Operations (OPS)

1. **Pipelines**: the stage *API tests* comes with the APIM repo bootstrap (`ci/scripts/api-tests.js` and the Jenkinsfiles). Nothing to configure per API: the stage runs when `tests/api/<proxy>.json` exists.
2. **Host**: the script takes the first hostname of the environment group of the environment. If the deployer service account may not read environment groups, or the first hostname is not the right one, commit `ci/test-hosts.json`:

   ```json
   { "eval": "api-eval.example.com", "uat": "api-uat.example.com" }
   ```
3. **Test credentials** (with the owner's OK): for each API, register a **test app** in each non-production environment (its own small product limits). Create a Jenkins *secret text* credential `apim-test-<proxy>` holding JSON:

   ```json
   { "clientId": "…", "clientSecret": "…", "tokenUrl": "https://<host>/oauth/token", "scope": "…",
     "limited": { "clientId": "…", "clientSecret": "…", "tokenUrl": "https://<host>/oauth/token" } }
   ```

   or `{"apiKey": "…"}` for API-key APIs. For production, `apim-test-<proxy>-prod` with a production test app (smoke profile only). Enter the values only in Jenkins – never in the repo, the portal, a ticket or a chat. Without a credential the tests that need one are **skipped**, not failed.
4. An *unstable* build with *API tests could not run*: no host for the environment, invalid credentials JSON, or the script is missing. The deployment itself is kept.
5. You may sync runs and report defects (PERFORMANCE, MEDIATION, environment issues).

---

## 6. Product owner (PRODUCT_OWNER)

1. The dashboard lists *Scenario to accept: <title>*. Open it (**Scenarios**, filter SUBMITTED).
2. Read the steps. Do they describe how the business uses the API?
3. **Accept** or **Reject** with a comment (at least a few words). Only the product owner of the API decides; you cannot accept a scenario you wrote yourself.
4. In **Overview**, follow escaped defects of your APIs.

---

## 7. Other roles

* **ARCHITECT** owns the release policy (F8): the **API tests** gate (off / warn / block) and the **Passing API tests** stage rule in *Releases → Policy*. Start with *warn*; switch to *block* after two weeks of green runs.
* **REVIEWER**: in the development review, open the suite of the API – a missing positive test means a missing example; ask the designer before approving.
* **APPROVER**, **DATA**: read-only. DATA checks that defect descriptions and scenarios hold no personal data.

---

## 8. Portal administrator (ADMIN)

1. Migration 019 runs with `npm run seed` or at API start (`test_runs`, `test_scenarios`, `defects`).
2. Give the testers the role **TESTER** in *Admin → Users* (demo: `tester@example.com`).
3. Run `npm run bootstrap:apim` with OPS (Guide 27 §6). **Changes to the APIM repo, Jenkins credentials and IAM need the owner's explicit OK.**
4. Check after go-live:
   * **Testing & Quality → APIs** lists the APIs with their tests;
   * after a dev deployment, **Sync runs** shows a run;
   * `npm test` is green.

---

## 9. Common scenarios

| Situation | What to do |
|---|---|
| The positive test of `GET /accounts/{id}` is skipped | The designer adds an example for `id` that exists in the test environment |
| Positive test gets 404 in uat | The example id does not exist in uat test data – tester and backend team add it |
| *wrong scope* tests are all skipped | No `limited` credential in `apim-test-<proxy>` – OPS adds one |
| All tests skipped except *missing auth* | No Jenkins credential `apim-test-<proxy>` |
| A failed run blocks the promotion | Fix and redeploy in the source environment; the new revision is tested; promote that revision |
| The contract is wrong, not the API | New design version → new development request → the suite is regenerated |
| A bug is found by a consumer in production | Report it with **Found in** = production; it counts as escaped |
| A business rule is not covered by generated tests | Tester writes a scenario; the product owner accepts it |

---

## 10. First pilot (end to end)

1. ADMIN / OPS: migration 019; bootstrap merged; `ci/test-hosts.json` or envgroup read access; Jenkins credential `apim-test-<proxy>` for one API.
2. DESIGNER: complete examples for that API. TESTER: check **Missing examples** = 0.
3. DEVELOPER: submit the development request; after provisioning, the dev build has the stage *API tests*.
4. TESTER: **Sync runs**, read the result, report defects for failures; DEVELOPER fixes; TESTER verifies.
5. TESTER: one scenario submitted; PRODUCT_OWNER accepts it.
6. ARCHITECT: set **Passing API tests** on the next stage; RELEASE roles promote the revision and see the *API tests* check in the request.

---

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| No runs in the portal | Mock mode (no Jenkins), the sync has not run yet (click **Sync runs**), or the build has no `apim-tests` line (stage skipped: no `tests/api/<proxy>.json` – regenerate through a development request) |
| *no host for <env>* | Commit `ci/test-hosts.json`, or give the deployer read access to environment groups (owner's OK) |
| *APIM_TEST_CREDENTIALS is not valid JSON* | Fix the Jenkins credential (the value is never printed) |
| Every test fails with 401 | The test credential is for another environment, or its app has no product with the API |
| `result=none` | Every test was skipped – add examples and credentials |
| `result=off` | The gate is off in the release policy |
| *Promotion needs passing API tests …* | The stage rule requires a passing run of this revision in the source environment |
| *Segregation of duties …* | Someone else must decide (the product owner / another tester) |
| *The development request of <proxy> is not complete yet* | The suite is generated from a complete request and the approved contract |
