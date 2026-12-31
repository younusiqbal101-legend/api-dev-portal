# Guide 17 – CI/CD & release management framework (F8): what changed and how it works

This guide describes how framework **F8 CI/CD & Release Management** (Apigee X Platform Frameworks v1.1) is built into the portal, the APIM repository and the Jenkins pipelines. It is for the people who run, maintain and roll out the portal: platform engineers, architects, operations (OPS), security and developers of the portal. The step-by-step manual for each role is [Guide 18](18-cicd-release-user-guide.md).

```
 APIM repo                                     Jenkins                                         Apigee X
 proxies/<p>/apiproxy ──▶ apigee-proxy-<p> (dev) ── quality gates ─ import ─ deploy ─ release record ──▶ dev:  revision N
 ci/quality-gates.json        ▲ ci/scripts/quality-gates.js (golden pipeline gates, one file)
 (published by the portal)    │
                              │      Portal: Releases → API → "Promote"  (approvals, change ticket, test evidence)
                              │        non-prod: apigee-promote-platform  ── deploy the SAME revision N ─────────▶ sit / uat: revision N
                              │        prod:     release-prod/apigee-proxy-<p> (default branch, approval in Jenkins) ────▶ prod (bundle hash compared
                              │                  then "Check production run" in the portal                              with the tested one)
                              │      Portal: Releases → API → "Roll back"
                              │        non-prod: apigee-rollback-platform       ── deploy an earlier revision ─▶
                              │        prod:     release-prod/apigee-rollback-platform  (approval + change ticket)
 Every deploying pipeline writes ONE line into the build description:
   apim-release kind=proxy artifact=orders-v1 env=uat rev=7 bundle=sha256:… commit=… action=promote gates=pass
 Portal: release record (sync every scheduler tick) + live revisions (what was deployed outside the pipelines) + DORA metrics
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Golden pipeline gates | `ci/scripts/quality-gates.js` (new, no dependencies) is the one gate stage of every proxy and shared flow pipeline: **spec** (OpenAPI in the bundle), **apigeelint** (always blocks), **secret scan**, **JavaScript unit tests** (`tests/unit/<artifact>/*.test.js`), **Spectral** on the spec. It replaces the separate lint stage in `Jenkinsfile.proxy`, `Jenkinsfile.sharedflow` and in `apigee-deploy.sh` (`release-prod` / `release-nonprod` jobs). Settings in `ci/quality-gates.json`. |
| Secret scan | Proxies, shared flows and the configuration files (`targetservers/`, `kvms/`, `propertysets/`) are scanned before anything is deployed: private keys, service-account keys, Google / AWS / GitHub / Slack tokens, JWTs, credentials in URLs, literal credentials in policies, hard-coded secrets in code, plain secret values in KVM files. Findings show file, line and rule – **never the matched text**. The portal scans the files it generates before it commits them. |
| Bundle hash = release identity | sha256 over the bundle's files (sorted path + sha256 of each file). The same bundle gives the same hash anywhere: in the pipeline, in the portal, after a re-build. A **release** in the portal is one bundle hash of one API. |
| Release record | Every deploying pipeline writes one `apim-release …` line into the Jenkins build description (and archives `gates-report.json`). The portal reads it after its own runs and on every scheduler tick (`release-sync`), so deployments by the manual `release-prod` / `release-nonprod` jobs are recorded too. |
| Promotion | **Releases → API → Promote from …** asks for the next environment of the **promotion path**. Non-production: `apigee-promote-platform` deploys the **existing revision** (build once, deploy many – nothing is rebuilt). Production: the request is approved in the portal, then the existing `release-prod/apigee-proxy-<p>` job deploys from the default branch, and the portal compares its bundle hash with the tested one. |
| Rollback | **Releases → API → Roll back** to an earlier revision. Non-production in one action (`apigee-rollback-platform`), production with `release-prod/apigee-rollback-platform` (approval in Jenkins, change / incident ticket required). |
| Release policy | **Releases → Release policy** (ARCHITECT; SECURITY owns the security settings): promotion path, per environment the approvals, change ticket, test evidence and Security approval for sensitive APIs, approvals for production rollbacks, same-bundle rule, gate settings (published to the APIM repo with a PR). Gate settings include `calloutLogging` (F5: every ServiceCallout followed by `sf-callout-log-v1`, default block – [Guide 35](35-target-callout-logging-framework.md)). |
| Segregation of duties | The requester never approves their own request; a PRODUCT_OWNER approval comes from the API's named product owner; a rejection needs a reason. |
| DORA metrics | Deployment frequency, lead time, change failure rate, time to restore and % through the pipeline, per environment, on **Releases**. |
| Deployments outside the pipeline | A revision live in Apigee that no pipeline recorded is shown as **OUTSIDE_PIPELINE** (console import, manual `apigee` call) and lowers *% through the pipeline*. |

What did **not** change: the development request still deploys the first environment (dev / eval); the manual `release-prod` and `release-nonprod` jobs and their approval stay; production is still deployed only from the default branch.

---

## 2. Quality gates (`ci/scripts/quality-gates.js`)

### 2.1 The gates

| Gate | What it does | Result |
|---|---|---|
| `spec` | an OpenAPI document in `apiproxy/resources/oas/` | PASS / WARN (shared flows: SKIP) |
| `lint` | `apigeelint@2 --profile apigeex`, excluded rules from `apigeelintExcluded` (default `BN003`) | PASS / FAIL – always blocks |
| `secrets` | the secret scan (section 3) over the bundle | FAIL (`secretScan: block`) or WARN (`warn`) |
| `unit` | `node --test tests/unit/<artifact>/` when the folder has `*.test.js` | `off` SKIP · `when-present` FAIL if tests fail, WARN if the bundle has code and no tests · `required` FAIL without tests |
| `spectral` | `@stoplight/spectral-cli@6` on the proxy's OpenAPI with `.spectral.yaml` from the repository root | `off` SKIP · `warn` · `block` |

The overall result is `FAIL` (any FAIL – the pipeline stops before the import, nothing is deployed), `WARN` or `PASS`. The report is written to `gates-report.json` (archived by every job) and summarised as `gates=pass|warn` in the release record.

`.spectral.yaml` is the portal's governance ruleset: **Governance Rulesets → Export for Spectral / API hub**, committed to the repository root.

### 2.2 Settings (`ci/quality-gates.json`)

```json
{ "schema": "apim-quality-gates v1", "unitTests": "when-present", "secretScan": "block", "spectral": "off", "apigeelintExcluded": "BN003" }
```

The file is written by the portal (**Release policy → Publish gate settings**: commit to `portal/release-policy` + PR). Every pipeline reads the file from the branch it builds, so a change is effective after the merge into the base branch (dev) and the default branch (production). Unknown or invalid values fall back to the defaults above.

### 2.3 Command line

```
node ci/scripts/quality-gates.js gates --kind proxy --artifact orders-v1 --bundle proxies/orders-v1/apiproxy --report gates-report.json
node ci/scripts/quality-gates.js scan kvms/uat targetservers/uat          # exit 1 on a finding
node ci/scripts/quality-gates.js hash --bundle proxies/orders-v1/apiproxy  # sha256:…
```

Exit code 1 = gate failed, 2 = usage error. A developer runs the same command locally before pushing (needs Node 18+ and network for `npx`).

### 2.4 Where the gates run

| Pipeline | Gate stage |
|---|---|
| `Jenkinsfile.proxy` (dev, run by the portal) | `Quality gates` stage before the import |
| `Jenkinsfile.sharedflow` | `Quality gates` stage before the import |
| `apigee-deploy.sh` (`release-prod` / `release-nonprod` jobs, kinds `proxy` / `sharedflow`) | before the import; falls back to apigeelint alone if the branch has no `quality-gates.js` yet |
| `apigee-deploy.sh` (kinds `targetserver`, `kvm`, `propertyset`, `config`) | secret scan of the configuration file |
| Portal – development request `GIT_COMMIT` step | secret scan of the generated files before they are committed |
| `apigee-promote-platform` / `apigee-rollback-platform` | no gates: the revision was gated when it was built; the F7 configuration check of the target environment runs |

---

## 3. Secret scan

| Rule | Finds |
|---|---|
| `private-key` | `-----BEGIN … PRIVATE KEY-----` |
| `gcp-service-account-key` | `"private_key_id"` / `"type": "service_account"` with a key |
| `google-api-key`, `aws-access-key`, `github-token`, `slack-token` | the provider's token formats |
| `jwt` | a signed JWT literal |
| `credentials-in-url` | `scheme://user:password@host` (flow-variable templates such as `{private.pw}` are allowed) |
| `literal-credential-in-policy` | a literal password / secret / client secret value in a policy XML |
| `hard-coded-secret` | in JavaScript / Python / Java / Groovy / properties: a secret-like name assigned a literal of 12+ characters with letters and digits (flow variables excluded) |
| `kvm-plain-secret` | an entry in `kvms/**/*.json` with a secret-like name and a plain `value` instead of `valueFrom.secretManager` |

Findings contain `path`, `line` and `rule` only. Neither the pipeline log nor the portal ever shows the matched text. The fix is always the same: move the value to Secret Manager and reference it (F7, [Guide 15](15-config-environments-framework.md) section 7).

---

## 4. Release record

### 4.1 Format

One line, written by `apigee-deploy.sh` to `$WORKSPACE/.release-record`; the Jenkinsfile copies it into the build description (`currentBuild.description`):

```
apim-release kind=proxy artifact=orders-v1 env=uat rev=7 bundle=sha256:3f… commit=1a2b3c4d5e6f action=deploy gates=pass
```

| Field | Meaning |
|---|---|
| `kind` | proxy / sharedflow |
| `artifact`, `env`, `rev` | what was deployed where (Apigee environment) |
| `bundle` | bundle hash – only on a build (`action=deploy`); a promotion or rollback deploys an existing revision and the portal maps it to the release recorded for that revision in the same org |
| `commit` | git commit of the checkout |
| `action` | `deploy` (built and imported), `promote` (existing revision to the next environment), `rollback` (existing earlier revision) |
| `gates` | `pass` / `warn` (a failed gate never deploys) |

`formatRecord` / `parseRecord` in `quality-gates.js` are used by both the scripts and the portal. In `Jenkinsfile.proxy` the record is set **before** the smoke test, and in the release jobs in `post { always }`: a revision that was deployed but failed its smoke test is still recorded, because it is live.

### 4.2 How the portal records deployments

| Source | When | Recorded as |
|---|---|---|
| Development request | `RECORD_DEPLOYMENT` step reads the description of the dev build (falls back to the hash of the generated files) | `PROVISIONING` |
| Promotion / rollback request | the run reads its build's record | `PROMOTION` / `ROLLBACK` |
| Manual `release-prod` / `release-nonprod` builds | `release-sync` scheduler job and **Releases → API → Check what is live** read the last 30 builds of `apigee-proxy-<p>`, `release-prod`, `release-nonprod`, promote and rollback jobs | `PIPELINE` (or by `action`) |
| Live in Apigee, no record | the same sync lists the deployed revisions per readable environment | `OUTSIDE_PIPELINE` |

Each Jenkins build URL is recorded once (`record_key`). Per API and environment exactly one row is `LIVE`; the one it replaced becomes `REPLACED`, or `ROLLED_BACK` when the replacement was a rollback (this drives the change failure rate). The existing `api_deployments` table (catalog, sandbox, F7) is kept in step.

---

## 5. Promotion

### 5.1 Path and rules

The **promotion path** is an ordered list of portal environments (F7 environment matrix). The first is deployed by the development request; production, if in the path, is last; sandbox environments are left out by default. For each environment after the first the policy says what a promotion **into** it needs:

| Rule | Default uat | Default preprod | Default prod |
|---|---|---|---|
| approvals (one per role) | REVIEWER | OPS | PRODUCT_OWNER |
| change ticket | – | yes | yes |
| test evidence (label + link) | yes | yes | yes |
| Security approval for sensitive APIs | – | – | yes |

Environments of other stages (e.g. `sit`) have no rule by default: the promotion runs as soon as it is requested. A **sensitive API** is one with consumer type PARTNER or EXTERNAL, or data classification CONFIDENTIAL or RESTRICTED (the same rule as the design security review).

### 5.2 Checks when a promotion is requested

* the target is the next environment after one where the API has a recorded `LIVE` revision;
* non-production source and target are in the same Apigee org (a revision cannot cross orgs; production may be another org and is built from git);
* change ticket present when required;
* **F7 configuration of the target environment** is complete (`configService.apiConfig`, same rule as `config-check.js`) – an incomplete configuration refuses the request;
* production with `requireSameBundle`: the bundle on the **default branch** is hashed and compared with the tested release; a difference is shown on the request (it does not block it – merging the release branch is the normal last step before production);
* one open request per API and target environment.

### 5.3 Approval and run

1. The request is `PENDING_APPROVAL` while an approval or the required evidence is missing. Approvers are notified (the product owner personally, other roles as a group).
2. Each required role approves once. The requester cannot approve. A rejection needs a reason and ends the request.
3. When all approvals are in (and evidence is attached), a `RELEASE_REQUEST` run starts (Activity → Runs, resumable):

| Step | Non-production | Production |
|---|---|---|
| `PRECHECK` | revision still exists; `ci/Jenkinsfile.promote` on the base branch | skipped checks |
| `JENKINS_JOBS` | create / update `apigee-promote-platform` | create / update `release-prod/apigee-proxy-<p>` (from the default branch) |
| `RUN_PIPELINE` | run the job: `apigee-deploy.sh` kind `revision` (`ACTION=promote`) – revision exists, F7 configuration check, deploy with `override=true`, wait until READY, release record, smoke test | skipped |
| `VERIFY` | read the live revisions from Apigee | skipped |

4. Non-production ends `DEPLOYED`; the requester is told which environment is next. Production ends `AWAITING_MANUAL`: OPS and the requester are told to merge, run the `release-prod` job (approval in Jenkins) and press **Check production run**. That reads the job's builds since the approval, records the deployment, compares the bundle hash with the tested release (a mismatch notifies OPS and ARCHITECT) and sets `DEPLOYED`, or `FAILED` if the build failed after deploying.

---

## 6. Rollback

| | Non-production | Production |
|---|---|---|
| Who requests | DEVELOPER, OPS, ARCHITECT | same |
| Target revision | any existing revision of the proxy | a revision recorded before in production |
| Ticket | optional | change / incident ticket required |
| Approval in the portal | none (fastest restore) | `rollbackApprovals` of the policy (default none) |
| Job | `apigee-rollback-platform` run by the portal | `release-prod/apigee-rollback-platform` run by a person: approval stage (`APIGEE_PROD_APPROVERS`) and `CHANGE_TICKET` parameter required |
| Recorded | after the run | **Check production run** |

`ci/Jenkinsfile.rollback` serves both jobs: a job name ending in `release-prod` switches it to production mode (production globals, approval, ticket). OPS is notified of every rollback request.

---

## 7. DORA metrics

Per environment and window (30, 90 or 180 days on the page; the API accepts 1–365), on **Releases**:

| Metric | Calculation |
|---|---|
| Deployment frequency | deployments (not rollbacks) per week |
| Lead time for changes | median hours from the release's first recorded deployment to this environment |
| Change failure rate | share of deployments that were later rolled back |
| Time to restore | median hours from a rollback request to the rollback being live |
| Through the pipeline | share of deployments made by a pipeline (target 100 %) – OUTSIDE_PIPELINE rows lower it |

The formulas are in `doraMetrics()` (`release.standard.ts`) and tested. Deployments made before F8 have no release record: the matrix shows them as *not recorded* until a pipeline deploys the API again.

---

## 8. Portal

### 8.1 Pages (menu group *Releases*)

| Page | Route | Contents |
|---|---|---|
| Releases | `/releases` | DORA cards (environment, window) and the API × promotion-path matrix: revision, release (short hash), source per environment, open requests |
| API releases | `/releases/apis/:proxy` | per environment the live revision, "in step with Apigee", required approvals, **Promote from …** and **Roll back**; tabs deployments, releases (gate results) and requests; **Check what is live** (sync) |
| Release requests | `/releases/requests` | open / deployed / all requests and *Waiting for me* |
| Release request | `/releases/requests/:id` | approvals (approve / reject), evidence, checks (configuration, default branch), run steps, production check, cancel / retry |
| Release policy | `/releases/policy` | path, stage rules, rollback approvals, same-bundle rule, gate settings, **Save**, **Publish gate settings** |

### 8.2 Roles (F8 RACI → portal roles)

| Framework role | Portal role | In the portal |
|---|---|---|
| OPS – owns pipelines, agents, credentials, gates | OPS | requests promotions / rollbacks, approves where the policy says, runs the `release-prod` jobs, checks production runs, watches OUTSIDE_PIPELINE |
| ARCH – defines gates and promotion policy | ARCHITECT | edits the release policy, publishes gate settings, requests and approves |
| DEV – keeps the build green | DEVELOPER | fixes gate failures, requests promotions and non-production rollbacks, attaches evidence |
| TEST – test suites and evidence | TESTER (F9; REVIEWER before F9) | attaches test evidence; REVIEWER approves uat by default |
| SEC – security gates, approves sensitive production | SECURITY | secret-scan setting and *Security for sensitive APIs* (only Security relaxes them), approves production of sensitive APIs |
| PO / release manager – approves production | PRODUCT_OWNER | approves production of the APIs they own |
| – | ADMIN | everything (passes every role check) |

Security settings: an architect may make the secret scan or the Security approval stricter; relaxing either (block → warn, Security approval off) needs SECURITY. The API and the page enforce this.

### 8.3 Data model (`014_releases.sql`)

`release_policy` (one row, optimistic version, published version / PR), `releases` (one per API and bundle hash), `release_deployments` (one per pipeline build or outside-pipeline sighting, status LIVE / REPLACED / ROLLED_BACK), `release_requests` (promotion / rollback, evidence, required approvals, checks, jobs, readback), `release_approvals` (one per request and role).

### 8.4 API (`/api/v1/releases`)

`GET overview`, `GET dora/:env`, `GET|PUT policy`, `POST policy/publish`, `GET apis/:proxy`, `POST apis/:proxy/sync`, `GET requests`, `GET requests/:id`, `POST promotions`, `POST rollbacks`, `POST requests/:id/decision|evidence|cancel|retry|check-production`. Every action is audited (`RELEASE_*`).

---

## 9. Integration with existing portal flows

| Flow | Change |
|---|---|
| Development request | `GIT_COMMIT` secret-scans the generated files and records their bundle hash; `DEPLOY_PROXY` keeps the dev build's release record; `RECORD_DEPLOYMENT` creates the first release and deployment |
| F7 configuration | a promotion is refused while the target environment's configuration is incomplete; `apigee-deploy.sh` runs `config-check.js` before deploying a promoted or rolled-back revision |
| F4 / F5 | unchanged: traffic limits and observability are platform pipelines; a promoted revision uses the target environment's KVMs and flow hooks |
| Manual release pipelines ([Guide 09](09-manual-release-pipelines.md)) | same jobs, now with the gate stage and the release record |
| Health (Admin → Health) | new WARN-only check *Releases (F8)*: repo files, promote / rollback jobs, unpublished gate settings, outside-pipeline deployments |

---

## 10. Setup checklist (go-live)

Do this after F7 (Guide 15, section 10). Cloud and Jenkins changes need the platform owner's OK.

1. **Migrate**: `npm run seed` (applies `014_releases.sql`; demo data unchanged).
2. **Jenkins agents** (label `apigee`): Node.js 18+ (`node --test`, `npx`), `unzip`, `jq`, `curl`, `git`; outbound access to the npm registry for `apigeelint` and Spectral (or a mirror).
3. **APIM repo**: `npm run bootstrap:apim` – commits `ci/scripts/quality-gates.js`, `ci/quality-gates.json`, `ci/Jenkinsfile.promote`, `ci/Jenkinsfile.rollback` and the updated Jenkinsfiles / `apigee-deploy.sh`; creates `apigee-promote-platform`, `apigee-rollback-platform` and (with manual pipelines on) `release-prod/apigee-rollback-platform`. Merge the PR into the base branch **and** promote it to the default branch (production jobs read the default branch).
4. **Secret scan the repository once**: `node ci/scripts/quality-gates.js scan proxies sharedflows kvms targetservers propertysets` – fix every finding before the first gated build (otherwise the next deployment of that API stops).
5. **Release policy**: ARCHITECT opens **Releases → Release policy**, checks the path and the rules, **Save**; SECURITY checks the secret scan and *Security for sensitive APIs*; then **Publish gate settings** and merge that PR.
6. **Spectral** (optional): export the ruleset (Governance Rulesets → Export for Spectral), commit `.spectral.yaml` to the repo root, set `spectral` to `warn` first.
7. **Existing APIs**: **Releases → API → Check what is live** (or wait for the scheduler) – records the last builds and shows anything deployed outside the pipelines.
8. Admin → Health: *Releases (F8)* is OK (or only lists what you knowingly left open).

### 10.1 IAM

Nothing new. The portal's service account already reads deployments (step 2 of the go-live guide); reading revisions and bundles uses the same permission. The promote / rollback jobs use the existing Jenkins credentials (`apigee-deployer-sa`; production `APIGEE_PROD_CREDENTIALS_ID`).

### 10.2 Rollback of F8 itself

Set `unitTests: off`, `secretScan: warn`, `spectral: off` and publish (lint still blocks, as before F8). The promote / rollback jobs are additive – leaving them unused changes nothing. The migration is forward-only; its tables are not read by other features.

---

## 11. Tests

`services/portal-api/tests/releases.test.ts`: the portal loads the same `quality-gates.js` as the pipelines; gate settings and defaults; bundle hash (order and location independent, same hash on disk and from git); secret scan (no findings in the templates and generated artifacts, every rule detected, matched text never returned); the gate CLI on fixture bundles (clean, lint error, secret with block / warn, unit tests present / required / failing, usage errors); release record format, parse and environment mapping; release policy defaults, completion and problems; security vs other fields and *only Security relaxes*; sensitive APIs and required approvals; DORA formulas; pipeline files (gates before import, record, promotion refuses production, production rollback needs approval and ticket, job definitions).

---

## 12. Not built (F8 Advanced and limits of this version)

* Breaking-change gate (spec diff against the live version) – with F10.
* Contract test gate: built with F9 (gate `apiTests`, stage rule *Passing API tests*, Guide 27). Functional (scenario) suites as a gate are still F9 Advanced.
* Automated release notes (spec diff + error catalogue changes + task IDs).
* Canary releases through weighted target routing.
* A separate Jenkins shared library repository `apim-pipeline-lib`: the gate stage is one script in the APIM repo instead, used by every Jenkinsfile – same effect, no second repository to version.
* Promotion of shared flows from the portal (the jobs and the script support `ARTIFACT_KIND=sharedflow`; the portal promotes proxies).
* A pushed bundle hash for promotions: the record of a promotion carries the revision; the portal maps it to the release of that revision in the same org.

Backlog: epic E22 in [03 – Product backlog](../03-product-backlog.md).

---

## 13. Files

| File | Purpose |
|---|---|
| `templates/apim-repo/ci/scripts/quality-gates.js` | gates, secret scan, bundle hash, release record (pipeline + portal) |
| `templates/apim-repo/ci/quality-gates.json` | gate settings (published by the portal) |
| `templates/apim-repo/ci/Jenkinsfile.promote` / `Jenkinsfile.rollback` | promote and rollback jobs |
| `templates/apim-repo/ci/scripts/apigee-deploy.sh` | kind `revision`, gates before import, config secret scan, release record |
| `templates/apim-repo/ci/Jenkinsfile.{proxy,sharedflow,release-prod,release-branch}` | gate stage, release record, `gates-report.json` |
| `services/portal-api/src/db/migrations/014_releases.sql` | tables |
| `services/portal-api/src/modules/releases/` | standard, schema, service, routes |
| `services/portal-api/src/modules/provisioning/releaseRequest.workflow.ts` | `RELEASE_REQUEST` run |
| `apps/portal-web/src/pages/releases/` | pages |
