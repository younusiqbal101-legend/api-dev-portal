# Guide 15 – Configuration, environments & secrets framework (F7): what changed and how it works

This guide describes how framework **F7 Configuration, Environments & Secrets** (Apigee X Platform Frameworks v1.1) is built into the portal, the generated artifacts, the APIM repository and the pipelines. It is for the people who run, maintain and roll out the portal: platform engineers, architects, operations (OPS), security and developers of the portal. The step-by-step manual for each role is [Guide 16](16-config-environments-user-guide.md).

```
 APIM repo (git = the truth)                         Portal                                       Apigee X (each environment)
 targetservers/<env>/<name>.json   ◀── commit + PR ── Configuration → API configuration (DEV)
 kvms/<env>/<name>.json  (secrets: Secret Manager reference only)   │
 propertysets/<env>/<name>.properties   (new)                       └─ non-prod: apigee-config-platform ──▶ target servers, KVMs, property sets
                                                                       prod: release-prod/apigee-<kind>-<name> ─────▶ (after merge + approval)
 proxies/<p>/apiproxy ──▶ ci/scripts/config-check.js ── every proxy deploy: is everything the proxy uses there? ──▶ deploy or stop
                               ▲ same file
 Portal: API configuration (completeness per environment)
 Portal: Drift check (daily + on demand)  ◀── reads git + reads live ──────────────────────────────── target servers, KVMs, property sets,
          findings → revert (re-apply git) | bring into git (PR) | accept (reason)                       flow hooks, Secret Manager metadata
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Standard | One folder per environment in the APIM repo for **everything that differs between environments**: `targetservers/<env>/`, `kvms/<env>/` and, new, `propertysets/<env>/`. Production uses the folder `prod`. Secrets only as Secret Manager references (`valueFrom.secretManager`); the rule *what goes where* is in [05 – Development guidelines](../05-development-guidelines.md) (§ Configuration per environment). |
| Property sets (new) | Non-secret settings (timeouts, feature switches, URLs) that a proxy reads as `propertyset.<name>.<key>`, without a KVM lookup. Captured in the development request, generated for dev with `CHANGE-ME` placeholders for the other environments, deployed by the new pipeline kind `propertyset` (`apigee-propertyset-<name>` + `release-prod` / `release-nonprod`). Keys that look like secrets are refused in the portal and in the pipeline. |
| Pre-deploy completeness check | `ci/scripts/config-check.js` reads the proxy bundle and lists every **target server**, **environment KVM (with the literal keys the proxy reads)** and **property set** it uses. Before a proxy is deployed, each must exist for the environment: as a file without `CHANGE-ME` and live in Apigee. Runs in `Jenkinsfile.proxy` (dev), in `apigee-deploy.sh` before every `release-prod` / `release-nonprod` proxy release, and in the portal (same file). |
| API configuration (portal) | **Configuration → API configuration**: per API and environment, what it needs, whether it is complete, and an editor for the values. Saving commits the files with a PR; non-production is then applied (`apigee-config-platform`) and read back; production waits for the `release-prod` jobs. |
| Drift check (portal) | **Configuration → Drift check**: compares git with what is live (target servers, KVM keys and plain values, property sets, F5 flow hooks, age of the Secret Manager versions). Daily by the scheduler, or on demand. Each finding is **reverted** (git re-applied), **brought into git** (PR) or **accepted** with a reason. |
| Environment matrix | **Configuration → Environments**: environments, stage, org, Apigee environment, environment groups and hostnames (read live), region, owner, daily drift check on/off, **secret rotation policy** (Security). |
| Secrets | **Configuration → Secrets**: every Secret Manager reference an environment uses, which KVM entries use it, whether it exists and how old it is. Only metadata is read, never a value. |
| Roles | No new portal role. **SECURITY** is accountable (rotation policy, secret findings, informed of every new secret reference); **OPS** and **DEVELOPER** are responsible; **ARCHITECT** consulted (and can do what OPS does). |
| Pipelines | New `ci/Jenkinsfile.config` (job `apigee-config-platform`, non-production only), `ci/Jenkinsfile.propertyset`, kinds `propertyset` and `config` in `ci/scripts/apigee-deploy.sh`, `propertyset` in the release jobs, the configuration check in `Jenkinsfile.proxy` and before every proxy import. |
| Existing flows | Development requests check that reused (not new) target servers and KVMs exist in dev, deploy property sets before the proxy and create their jobs. The README of each proxy gets *Configuration per environment (F7)*. |
| Database | Migration `013_config_environments.sql` (forward-only): `environment_settings`, `config_changes`, `config_drift_runs`, `config_drift_findings`. |

**Compatibility.** Nothing changes for proxies whose files are complete. A proxy that reuses a target server or KVM configured outside git (no file) is **not** blocked: the check reports `NOT_IN_GIT` as a warning when the item is live. It is blocked when an item is missing everywhere, when a file still has `CHANGE-ME`, or when a KVM file lacks a key the proxy reads.

---

## 2. The standard

### 2.1 What goes where (architect's decision)

| Kind of setting | Where | Why |
|---|---|---|
| Backend host, port, TLS, client certificate | **Target server** `targetservers/<env>/<name>.json` | Load balancing, health monitors, TLS config per environment |
| Secret (password, API key, client secret, private key) | **Encrypted KVM**, git holds only `{"valueFrom":{"secretManager":"projects/<p>/secrets/<s>/versions/<n>"}}` | The pipeline resolves the value at deploy time; it never touches git, the portal database or a build log |
| Non-secret setting that changes per environment (timeouts, feature switches, URLs, limits that are not F4 limits) | **Property set** `propertysets/<env>/<name>.properties` | Read as `propertyset.<name>.<key>`: no KVM policy, no cache, no runtime call |
| Value that must change without redeploying, or is shared by several APIs | **KVM** (plain entry) | Read at runtime with a KVM policy |
| Per product / per consumer setting | **Product or app attribute** | Travels with the product (tier, `security.profile`, `traffic.spike`) |
| Traffic limits, error catalogue, observability settings | Their frameworks' KVMs (`traffic-limits`, `error-catalog`, `observability-config`) | Managed by F4, the error framework and F5, **not** part of an API's configuration |

### 2.2 Names and rules

* Property set name: `^[A-Za-z][A-Za-z0-9_]{1,62}$` (letters, digits, `_`); key: letters, digits, `_` and `.`, starting with a letter. No line breaks or backslashes in values.
* A key that looks like a secret (`password`, `secret`, `token`, `apiKey`, `private_key`, `credential` …) is refused in property sets and as a plain KVM value.
* Secret reference: `projects/<project>/secrets/<name>/versions/<number|latest>`. The owning team creates the secret; the portal checks it exists before it commits the reference.
* `CHANGE-ME` = not filled yet. The pipeline refuses to deploy a file that still contains it.
* Production values are reviewed in a pull request and deployed only from the default branch with the `release-prod` jobs. Nobody changes production in the Apigee console; deploy rights belong to the pipeline service account (see 10.1).

---

## 3. Pre-deploy completeness check (`ci/scripts/config-check.js`)

One Node script without dependencies, used by Jenkins and loaded by the portal (`config.standard.ts#configCheck`), so the rules exist once.

**What a proxy uses** (`bundleReferences`):

| Reference | Found in |
|---|---|
| Target server | `<Server name="…"/>` in target endpoints |
| Environment KVM + keys | `KeyValueMapOperations mapIdentifier="…"` with scope `environment` (the default); literal `<Parameter>key</Parameter>` keys are checked, keys taken from variables are reported as *computed at runtime* |
| Property set + keys | `propertyset.<name>.<key>` in any XML or JavaScript file; property sets shipped inside the bundle (`resources/properties/`) are proxy-scoped and skipped |

KVMs filled by platform pipelines (`error-catalog`, `traffic-limits`, `observability-config`, override with `PLATFORM_KVMS`) are skipped. Framework KVM files `kvms/<env>/framework/<proxy>/<KVM>.json` count for their KVM.

**Verdicts per item** (`combine`):

| Status | Meaning | Blocks the deploy |
|---|---|---|
| `OK` | file complete (and live, when checked) | no |
| `PLATFORM` | managed by a platform framework | no |
| `NOT_IN_GIT` | no file, but the item exists in the environment (configured outside git – see the drift check) | no (warning) |
| `NOT_LIVE` | the file is fine, the item is not deployed yet | **yes** |
| `MISSING` | no file and not live (or the live check could not run) | **yes** |
| `PLACEHOLDER` | the file still contains `CHANGE-ME` | **yes** |
| `MISSING_KEYS` | the KVM / property set file lacks a key the proxy reads | **yes** |

**Where it runs**

| Place | Live check | On failure |
|---|---|---|
| `ci/Jenkinsfile.proxy` (portal dev deploys), stage *Configuration check* | yes (deployer SA token) | build fails before import |
| `ci/scripts/apigee-deploy.sh` → `config_check` before every proxy import (`release-prod`, `release-nonprod`) | yes | `Nothing was deployed` |
| Portal → API configuration | non-production (and production in the same org with `APIGEE_PROD_ENV`) | shown per environment |
| Development request, step VALIDATE | reused target server / KVMs in dev | run fails with a clear message |

Emergency bypass: `SKIP_CONFIG_CHECK=true` on the agent skips the check and logs a warning. Use it only with a change ticket.

---

## 4. Property sets

* **Development request** (Target & KVM tab → *Property sets (F7)*): name and keys with the **dev** values. Validation: names, keys, no secrets, no duplicates.
* **Generator**: `propertysets/dev/<name>.properties` with the values; `propertysets/<other env>/<name>.properties` and `propertysets/prod/<name>.properties` with `CHANGE-ME` (write-once, never overwrite filled values). README lists the `propertyset.<name>.<key>` references.
* **Provisioning**: job `apigee-propertyset-<name>` (+ `release-prod`, `release-nonprod`), new step **DEPLOY_PROPERTY_SETS** before the shared flows and the proxy.
* **Pipeline** (`deploy_propertyset`): creates or updates the environment resource file of type `properties` (`POST …/resourcefiles?type=properties&name=<name>` / `PUT …/resourcefiles/properties/<name>`). Refuses secret-looking keys.
* **Using it in a proxy**: `<AssignVariable><Name>backend.timeout</Name><Ref>propertyset.customer_core.timeout.ms</Ref></AssignVariable>` or `context.getVariable('propertyset.customer_core.timeout.ms')`. A change of a value takes effect without redeploying the proxy.

---

## 5. Configuration changes (API configuration editor)

1. The page reads the API's latest development request (what it needs) and the environment files from the base branch (`GITHUB_APIM_BASE_BRANCH`).
2. The developer edits the values of one environment: target server (host, port, TLS, client certificate), KVM entries (plain value, or **secret = Secret Manager reference**), property set keys and values, plus an APIM task and a comment.
3. The portal validates (no `CHANGE-ME`, TLS, host name only, no localhost / example.com in production, references well formed and existing, no secret-looking plain values, only the API's own items) and records a **configuration change**. Security is notified of every Secret Manager reference in it.
4. Workflow `CONFIG_CHANGE` (resumable):

| Step | What |
|---|---|
| GIT_COMMIT | branch `portal/config-<proxy>-<env>`, one commit, pull request |
| JENKINS_JOBS | `apigee-config-platform` and the `release-prod` / `release-nonprod` jobs of every item |
| RUN_PIPELINE (non-production) | `apigee-config-platform` with `CONFIG_SCOPE=targetserver:<n>,kvm:<n>,propertyset:<n>` from the branch |
| VERIFY (non-production) | reads the items back and compares them with the committed files |

Status: `PENDING → RUNNING → SUCCEEDED | AWAITING_MANUAL | FAILED`. Production ends with `AWAITING_MANUAL`: merge the PR, then run the listed `release-prod/apigee-<kind>-<name>` jobs (target server → KVMs → property sets → proxy). One running change per API and environment.

---

## 6. Drift check

### 6.1 What is compared

| Item | Git side | Live side | Findings |
|---|---|---|---|
| Target servers | `targetservers/<env>/*.json` | all target servers of the environment | `MISSING_LIVE`, `EXTRA_LIVE`, `DIFFERENT` (fields: host, port, enabled, protocol, TLS settings, keystore / alias / truststore), `PLACEHOLDER` |
| KVMs | `kvms/<env>/*.json` + framework files, grouped by KVM | KVM names; entries of the KVMs that are in git | KVM `MISSING_LIVE` / `EXTRA_LIVE` / `PLACEHOLDER`; entries `MISSING_LIVE` / `EXTRA_LIVE` / `DIFFERENT` – **plain values only**; secret entries are checked for presence, never by value |
| Property sets | `propertysets/<env>/*.properties` | resource files of type `properties` | `MISSING_LIVE`, `EXTRA_LIVE`, `DIFFERENT` (keys), `PLACEHOLDER` |
| Flow hooks | F5 observability settings of the environment (ATTACH / DETACH; LEAVE = not compared) | the four flow hooks | `DIFFERENT` |
| Secrets | every Secret Manager reference in the KVM files | version metadata (exists, state, created) | `SECRET_MISSING` (missing or not enabled), `SECRET_OLD` (older than the rotation policy) |

Platform KVMs are skipped (their frameworks read them back). Findings hold **names only** (items, fields, keys), never values. Severity: HIGH for anything that breaks or changes behaviour (missing, different, missing secret), MEDIUM for extra items, placeholders and old secrets, LOW for extra KVMs and entries.

### 6.2 Resolution

| Action | Possible for | What happens |
|---|---|---|
| **Revert** | target server / KVM / KVM entries / property set that is missing or different; extra KVM entries (they are pruned); **not in production** | configuration change `DRIFT_REVERT`: `apigee-config-platform` re-applies the file from the base branch (no commit), then VERIFY |
| **Bring into git** | target server or property set that is different or extra | configuration change `DRIFT_TO_GIT`: the live definition is committed to `portal/config-drift-<env>` with a PR; nothing is applied. KVMs are never copied into git (they may hold secrets). |
| **Accept** | everything | needs a reason; stays accepted in the following runs while the same finding (kind, name, issue) appears |

The finding is `RESOLVING` while its change runs, `RESOLVED` when it succeeded, and `OPEN` again when it failed. Only the latest run of an environment can be resolved.

### 6.3 When it runs and who hears about it

* Daily: the scheduler starts a check for every readable environment with *daily drift check* on, at most once in 20 hours. On demand: **Run drift check** (OPS, ARCHITECT, SECURITY, DEVELOPER).
* New HIGH findings notify **OPS**; new secret findings notify **SECURITY**.
* A git ref other than the base branch can be compared through the API (`gitRef`), e.g. a release branch.

### 6.4 Limits

* Production is checked only when it is in the same org and `APIGEE_PROD_ENV` is set (and the portal service account may read it). Otherwise the production pipeline's configuration check is the safeguard.
* The comparison is with the **base branch**: a portal branch that is deployed to dev but not merged yet shows up as drift. Merge portal PRs promptly, or accept with a reason.
* KVM secret values are not compared (the portal would have to read every secret). A secret changed in the console is found by the next deploy, which writes the value from Secret Manager again.

---

## 7. Secrets

* **Rotation policy** per environment (default 180 days), set by **SECURITY** in the environment matrix.
* **Configuration → Secrets**: references, the KVM entries using them, exists / state, created, age, *rotate* when older than the policy. The portal calls `GET projects/…/secrets/…/versions/…` (metadata) only.
* **Rotation**: the owning team adds a new version in Secret Manager. With `versions/latest` the next KVM deploy picks it up; with a fixed version the developer changes the reference (configuration change) and the KVM is applied again.
* Every configuration change with secret references informs Security (notification + PR text).

---

## 8. Portal

### 8.1 Pages (menu group *Configuration & environments*)

| Page | Who | What |
|---|---|---|
| **Environments** | staff read; OPS / ARCHITECT edit; SECURITY sets the rotation policy | matrix: stage, org / Apigee environment (exists?), config folders, environment groups and hostnames, region, owner, secret policy, last drift check and open findings |
| **API configuration** | staff read; DEVELOPER / OPS / ARCHITECT change | APIs → per environment: completeness (same verdicts as the pipeline), live check, values editor, history of changes |
| Configuration change | staff | steps, PR, build, files, read-back, production jobs |
| **Drift check** | staff read; OPS / ARCHITECT / SECURITY / DEVELOPER run; OPS / ARCHITECT resolve (SECURITY also secret findings) | runs per environment, findings with revert / bring into git / accept |
| **Secrets** | staff | references, use, existence, age against the policy |

Staff = OPS, ARCHITECT, DEVELOPER, REVIEWER, SECURITY, PRODUCT_OWNER (ADMIN passes every check).

### 8.2 Roles (F7 RACI → portal roles)

| F7 role | Portal role | In the portal |
|---|---|---|
| SEC (**A**: secret handling, rotation; reviews secret access) | SECURITY | rotation policy, secret findings, notified of every new secret reference; runs drift checks |
| OPS (**R**: environment matrix, flow hooks, drift check, pipelines) | OPS | environment matrix, drift checks and their resolution, configuration changes |
| DEV (**R**: configuration per environment, property sets / target servers) | DEVELOPER | property sets in the development request, API configuration per environment, drift checks |
| ARCH (C: property sets vs KVMs vs product attributes) | ARCHITECT | the guideline (2.1); same rights as OPS |
| TEST (I) | – | reads through another staff role, or asks OPS |
| Development reviewer | REVIEWER | reads; checks configuration at G2 (Guide 16) |

### 8.3 Data model (`013_config_environments.sql`)

* `environment_settings` – one row per environment (stage, region, owner, description, drift check on/off, secret max age, version).
* `config_changes` – environment, API, source (EDITOR / DRIFT_REVERT / DRIFT_TO_GIT), files (secrets as references only), items, secret references, prune, apply, status, branch, PR, job, build, production jobs, read-back, task, requester.
* `config_drift_runs` – environment, trigger, git ref, status, summary.
* `config_drift_findings` – kind, name, issue, severity, detail, field / key names, fingerprint, status, resolution, note, change.

### 8.4 API (`/api/v1/config`)

`GET /standard`, `GET /environments`, `PUT /environments/:env`, `GET /apis`, `GET /apis/:proxy`, `GET|POST /changes`, `GET /changes/:id`, `POST /changes/:id/retry`, `GET|POST /drift`, `GET /drift/:id`, `POST /drift/findings/:id/resolve`, `GET /secrets/:env`.

---

## 9. Integration with existing portal flows

| Flow | What happens now |
|---|---|
| Development request (form) | New section *Property sets (F7)* on the Target & KVM tab. |
| Development request (generation) | `propertysets/<env>/` files and placeholders; README section *Configuration per environment (F7)*. |
| Development request (provisioning) | VALIDATE checks reused target servers / KVMs exist in dev; `apigee-propertyset-<name>` jobs; DEPLOY_PROPERTY_SETS before the proxy; the proxy job runs the configuration check. |
| Manual release jobs | Kind `propertyset`; every proxy release checks the environment's configuration first. |
| F5 Observability | The drift check compares the flow hooks with the observability settings. |
| Integration Health | New check **Configuration (F7)** (warning only): read access for the drift check and the result of the last drift checks. |
| `bootstrap:apim` | Commits the new Jenkinsfiles and `config-check.js`, creates `apigee-config-platform`. |
| Scheduler | Daily drift check. |

---

## 10. Setup checklist (go-live)

Steps marked **cloud** change cloud resources and need the usual explicit approval.

| # | Item | Where |
|---|---|---|
| 1 | Back up the database, then start the API: migration `013_config_environments.sql` runs on start (or `npm run migrate`). | portal server |
| 2 | `npm run bootstrap:apim` and merge its PR: `ci/Jenkinsfile.config`, `ci/Jenkinsfile.propertyset`, `ci/scripts/config-check.js`, the updated `apigee-deploy.sh`, `Jenkinsfile.proxy` and release Jenkinsfiles; creates `apigee-config-platform`. | portal server, GitHub, Jenkins |
| 3 | Check the Jenkins agent has **Node 18+** (the check uses `fetch`; apigeelint already needs Node). | Jenkins |
| 4 | **cloud** – IAM, see 10.1. | GCP |
| 5 | OPS: Configuration → Environments – stage, region, owner per environment. SECURITY: rotation policy. | portal |
| 6 | OPS: Configuration → Drift check → run for each non-production environment. Expect findings on the first run (items created in the console before F7, unmerged portal branches). Resolve or accept each. | portal |
| 7 | DEV: Configuration → API configuration – fill the `CHANGE-ME` placeholders of every environment the API goes to (secrets: references created by the owning team). | portal |
| 8 | Production: after the PRs are merged, run the `release-prod` jobs of the items, then the proxy's `release-prod` job (it checks the configuration first). | Jenkins |

### 10.1 IAM

| Who | Needs | For |
|---|---|---|
| `portal-api` SA – Apigee org | read target servers, KVMs and entries, resource files, environment groups (`roles/apigee.readOnlyAdmin` covers them) | API configuration live check, drift check, VERIFY |
| `portal-api` SA – Secret Manager | `secretmanager.versions.get` (metadata; `roles/secretmanager.viewer`) on the projects holding referenced secrets | Secrets page, drift check, existence check before commit |
| Jenkins deployer SA | already has target server / KVM rights; property sets need `apigee.resourcefiles.create` / `update` (in `roles/apigee.environmentAdmin`) | `apigee-propertyset-*`, `apigee-config-platform` |
| People | Apigee console: read-only in production (e.g. `roles/apigee.readOnlyAdmin`); deploy / write rights only for the pipeline SA | "no console changes in production" |

### 10.2 Rollback

The portal changes nothing in Apigee by itself. To stop the pipeline check in an emergency set `SKIP_CONFIG_CHECK=true` on the agent (logged). To undo a configuration change, revert its commit (or make another change) and apply again. Turning off the daily drift check: Environments → *Daily drift check* off.

---

## 11. Tests

`npm test` in `services/portal-api` – `tests/config.test.ts`:

| Area | Covers |
|---|---|
| Standard | the shared script loads; environments; default stages; platform KVMs; `.properties` parsing |
| Completeness check | references of a generated proxy = what the portal derives from the request; property sets in XML / JS, proxy-scoped skipped; environment-scope KVMs only, computed keys; missing files, placeholders, missing keys, framework files, platform KVMs; verdicts with and without the live check; the CLI exit codes (blocked / complete / usage) |
| Drift | target servers with Apigee defaults, differences, extras, missing, placeholders; live → git round trip; KVMs: secret values never compared and never in findings, plain values, missing / extra entries, platform KVMs ignored; property sets; flow hooks; secrets missing / disabled / old / unknown; resolution matrix (no production revert, no KVM to git) |
| Editor | files, items, references, round trip of the values; placeholders, secret values, secret-looking keys, bad references, non-TLS, production host rules |
| Development request | property set validation; generation for dev and placeholders for the other folders; README; requests without property sets unchanged |
| Pipeline files | `apigee-deploy.sh` syntax, kinds, check before import; release jobs know `propertyset`; config jobs refuse production; proxy Jenkinsfile runs the check |

The deploy script was also run against stubbed `gcloud` / `curl`: property set create / update, refusing secret-looking keys, `config` check and item apply, invalid scopes, and a proxy blocked before import. The API was run against a throwaway database in mock mode (roles, optimistic locking, audit, drift runs, configuration changes for non-production and production, Security notification).

---

## 12. Not built (F7 Advanced and limits of this version)

| Item | Status |
|---|---|
| Feature flags page | **Not built** (backlog). Property sets carry feature switches today. |
| Automatic secret rotation with KVM refresh | **Not built** (backlog). The rotation policy and the Secrets page show what is due. |
| Terraform for environments, environment groups and flow hooks | **Not built** (backlog). Environments come from `APIGEE_NONPROD_ENVS` / `APIGEE_PROD_ENV`. |
| Production drift from the portal when production is in another org | Not possible; the production configuration check runs in the `release-prod` pipeline. |
| Proxy-scoped KVMs / organisation KVMs | Not checked (only environment KVMs are environment configuration). |
| Comparing secret values | By design not done. |

---

## 13. Files

| Area | Files |
|---|---|
| Backend module | `services/portal-api/src/modules/config/` – `config.standard.ts` (environments, rules, shared check), `config.drift.ts` (comparisons), `config.files.ts` (property sets, editor files), `config.schema.ts`, `config.service.ts`, `config.routes.ts` |
| Workflow | `src/modules/provisioning/configChange.workflow.ts`, `engine.ts` (run kind `CONFIG_CHANGE`), `devRequest.workflow.ts` |
| Migration | `src/db/migrations/013_config_environments.sql` |
| Other backend | `devrequests/devRequest.schema.ts`, `generator/index.ts`, `generator/readmeGenerator.ts`, `admin/health.service.ts`, `scheduler.ts`, `integrations/apigee/apigee.client.ts`, `integrations/github/github.client.ts`, `integrations/jenkins/jenkins.client.ts`, `integrations/secrets/secret.service.ts`, `scripts/bootstrap-apim.ts`, `app.ts` |
| Frontend | `apps/portal-web/src/pages/config/` (`EnvironmentsPage.tsx`, `ApiConfigPage.tsx`, `DriftPage.tsx`, `configCommon.tsx`), `App.tsx`, `layout/AppLayout.tsx`, `api/index.ts`, `types.ts`, `pages/devrequests/DevRequestFormPage.tsx` |
| APIM repo templates | `ci/scripts/config-check.js` (new), `ci/scripts/apigee-deploy.sh`, `ci/Jenkinsfile.config` (new), `ci/Jenkinsfile.propertyset` (new), `ci/Jenkinsfile.proxy`, `ci/Jenkinsfile.release-prod`, `ci/Jenkinsfile.release-branch`, `README.md` |
| Docs | this guide, [Guide 16](16-config-environments-user-guide.md), role guides RG00–RG10, backlog epic E21, [05](../05-development-guidelines.md), [08](08-go-live-guide.md), [09](09-manual-release-pipelines.md), [04](04-api-developer-guide.md) |
