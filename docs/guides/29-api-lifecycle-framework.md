# Guide 29 – API lifecycle, versioning & deprecation framework (F10): what changed and how it works

This guide explains how framework **F10 API Lifecycle, Versioning & Deprecation** (Apigee X Platform Frameworks v1.1) is built into the portal. It covers:

* breaking-change detection and its single source, `ci/scripts/oas-diff.js`;
* the version check at design upload and submission (VER-001…003);
* the `compat` quality gate in the proxy pipeline and the committed contract `contracts/<proxy>.json`;
* lifecycle states, the planned-API register and the **API Inventory & Versions** page;
* the consumer impact view (apps, products and Apigee traffic for 30 / 90 days);
* retirement tasks for OPS and DATA, and the KPIs.

It is for the people who run, maintain and roll out the portal: platform engineers, architects, OPS and developers of the portal. The step-by-step manual for each role is [Guide 30](30-api-lifecycle-user-guide.md).

Before F10, this was the **MVP**:

* design status with DEPRECATED / RETIRED, a sunset date and a replacement (migration 006);
* the notice rule: at least 3 months (6 months for partner or public APIs), consumers notified, reminders;
* name + version uniqueness;
* the catalogue tab **Versions & changes** with added, removed and changed operations.

This version adds the **Next** stage of the framework: an OAS diff with breaking-change classification (US-1204), lifecycle states in one inventory, and the consumer impact view.

```
 Designer uploads order-management 1.2.0
        │ portal: baseline = highest APPROVED / DEPRECATED / RETIRED version below 1.2.0 (here 1.1.0)
        │ oas-diff.js compare(1.1.0, 1.2.0) → findings BREAKING / WARNING / COMPATIBLE / INFO
        │ version check: breaking without a new major → VER-001 → 422, upload refused (audit DESIGN_BREAKING_BLOCKED)
        ▼
 Design stored with compat (shown on the design page, in the catalogue and in the inventory)
        │ submit → checked again; reviewer sees the findings and decides on WARNINGs
        ▼
 Development request → generator commits contracts/<proxy>.json next to the proxy
        │
 Jenkinsfile.proxy  stage "Quality gates"
   git fetch origin <default branch>  → --base-ref FETCH_HEAD
   gate compat: contracts/<proxy>.json on the branch vs on the default branch   (off / warn / block)
        ▼
 Published → product owner deprecates (sunset date, replacement) → consumers notified
        → retired (sunset reached or no consumer left) → tasks: OPS undeploy / revoke products, DATA retention / registrations
```

## 1. What changed at a glance

| Area | Change |
|---|---|
| APIM repo | New `ci/scripts/oas-diff.js` (classification, version check, CLI). `quality-gates.js` has the gate **compat** and the option `--base-ref`; `ci/quality-gates.json` has `"breakingChanges": "warn"`. `Jenkinsfile.proxy` fetches the default branch and passes it to the gates. Every generated proxy commit carries `contracts/<proxy>.json`. |
| Design upload / submit | Every new version is compared with its baseline. VER-001 and VER-003 refuse it (422, same shape as a lint report); VER-002 is a warning. The result is stored in `api_designs.compat`. |
| Portal page | **API Inventory & Versions** (`/inventory`, group *Discover*): tabs Inventory, Planned, Deprecations, Retirement tasks, Overview (KPIs), Versioning policy; a drawer per API with versions, compare, consumer impact and tasks. |
| Design page | Item **Compatibility (F10)** with the findings and a link to the inventory. |
| Catalogue | **Versions & changes** shows the F10 breaking and warning findings for each version. |
| Release policy | Setting **Breaking contract changes (F10)** off / warn / block, published with the gates PR (F8). |
| Retirement | Retiring a version opens one OPS and one DATA task; both roles see them on the dashboard. |
| Planning | The product owner registers planned APIs; the first design with that name starts the plan. |
| Apigee | `appTraffic()` reads the stats API (`developer_app`, `sum(message_count)`) for the impact view. |
| Database | Migration `020_api_lifecycle.sql`. |

## 2. Breaking-change detection (`oas-diff.js`)

`templates/apim-repo/ci/scripts/oas-diff.js` is the only implementation. The portal loads the same file (`lifecycle.standard.ts#oasDiff`) and the pipeline runs it through `quality-gates.js`. **Never copy its rules into the portal.** Node 18+, no dependencies.

### 2.1 What is compared

* **Operations** are keyed by method plus the templated path with the parameter names removed (`GET /orders/{}`). Renaming a path parameter is therefore not a change.
* **Parameters** are compared by `in` + `name`. Path parameters are compared by position.
* The **request body** (required or not, media types, schema).
* **Responses** per status code (schema per media type).
* **Security**: an operation that becomes secured, and added or removed OAuth scopes.
* The **base path** from `servers[0]`.

Schemas are compared after `$ref` resolution and `allOf` merging. A recursive schema is followed only while it is not already on the current path (ancestor stack), so `Category.children: Category[]` gives one finding, not one per level.

Findings hold the rule, the operation and a JSON path. They never hold a value. Contracts are not secret, but values are never needed.

### 2.2 Levels

| Level | Meaning | Needs |
|---|---|---|
| BREAKING | An existing consumer can fail | a new **major** version |
| WARNING | May break strict consumers | at least a **minor** version; the design reviewer decides |
| COMPATIBLE | Additive change | at least a **minor** version |
| INFO | Documentation only | a **patch** |

### 2.3 Rules (selection, all in `RULES`)

| Breaking | Warning | Compatible | Info |
|---|---|---|---|
| `OP_REMOVED`, `BASE_PATH_CHANGED`, `SECURITY_ADDED`, `SCOPE_ADDED` | `PARAM_REMOVED`, `BODY_REMOVED` | `OP_ADDED`, `SCOPE_REMOVED` | `OP_DEPRECATED` |
| `PARAM_REQUIRED_ADDED`, `PARAM_REQUIRED_NOW` | `REQ_FIELD_REMOVED`, `REQ_PATTERN_CHANGED` | `PARAM_OPTIONAL_ADDED`, `REQ_FIELD_OPTIONAL_ADDED` | `RESP_ERROR_ADDED`, `RESP_ERROR_REMOVED` |
| `BODY_REQUIRED_ADDED`, `BODY_REQUIRED_NOW`, `MEDIA_REMOVED` | `RESP_SUCCESS_ADDED` | `REQ_TYPE_WIDENED` (integer → number), `REQ_ENUM_WIDENED` | `DOCS_CHANGED` |
| `REQ_FIELD_REQUIRED_ADDED`, `REQ_FIELD_REQUIRED_NOW`, `REQ_TYPE_CHANGED`, `REQ_ENUM_NARROWED`, `REQ_CONSTRAINT_TIGHTENED`, `REQ_NULLABLE_REMOVED` | `RESP_ENUM_WIDENED` | `RESP_FIELD_ADDED`, `RESP_ENUM_NARROWED` | |
| `RESP_SUCCESS_REMOVED`, `RESP_FIELD_REMOVED`, `RESP_FIELD_OPTIONAL_NOW`, `RESP_TYPE_CHANGED`, `RESP_NULLABLE_ADDED` | `COMPOSITION_CHANGED`, `RESP_ERROR_MODEL` | | |

The full list with texts is in the portal under **API Inventory & Versions → Versioning policy**.

Two rules point in opposite directions on purpose, because the request and the response are seen from opposite sides:

* a new enum value in a **request** is compatible, while a removed one is breaking;
* in a **response** it is the other way round: a new value is a warning, because strict consumers may fail on an unknown value.

### 2.4 Version check

`checkVersion(oldVersion, newVersion, findings)`:

| Rule | Severity | When |
|---|---|---|
| VER-003 | error | The new version is not higher than the baseline (same or lower). |
| VER-001 | error | There is a BREAKING finding and the new version is not a new major. The message names the rules and the version to use (`2.0.0`, base path `/v2`). |
| VER-002 | warn | There is a COMPATIBLE or WARNING finding and only the patch number went up. |

`requiredBump` is major, minor, patch or none. `actualBump` is major, minor, patch, none, lower or unknown (unknown means not SemVer; VER-001 is not raised then, and the lint's version rule reports it).

`RESP_ERROR_MODEL` is the change from the old standard error object (`code`, `message`, `correlationId`, `details`) to the current one. The gateway changed it for every API at once, so it is one warning per operation (minor version), not a breaking change. Every other change of an error response is compared as usual ([Guide 43](43-error-object-framework.md)).

### 2.5 Command line

```
node ci/scripts/oas-diff.js --old contracts-old.json --new contracts/orders-v1.json [--report oas-diff.json]
```

It prints the findings and the version check. Exit code 0 means OK, 1 means a version problem (error), 2 means the files could not be read.

## 3. In the portal: design upload and submission

`designs.service.ts` calls `lifecycleService` at three points:

| When | What |
|---|---|
| `create` (upload of a new version) | `compatFor(name, version, spec)` → `enforceCompat` → insert → `storeCompat`. Then `linkPlan` (section 6). |
| `updateSpec` | Same check; the design's own row is excluded from the baseline. |
| `submit` | Checked again after the lint, because a baseline may have been approved in the meantime. |

* **Baseline**: the highest version of the same API name that is strictly lower than the new one and has status APPROVED, DEPRECATED or RETIRED (`selectBaseline`). Consumers had those versions. Drafts and rejected versions are not baselines. The first version of an API has no baseline, so nothing is compared.
* **Refusal**: `GovernanceViolation` (422) with a report in the lint-report shape (`compatReport`). VER-001 / VER-003 are `error`, VER-002 is `warn`, and up to 20 breaking findings are added as `info`. The upload page shows them like rule violations. The audit entry `DESIGN_BREAKING_BLOCKED` (entity `name@version`) counts as "caught at design" in the KPIs.
* **Stored result**: `api_designs.compat` (jsonb) holds the baseline, counts, bumps, problems, up to 200 findings (`truncated` when more) and `checkedAt`.

VER-001 cannot be waived. A breaking change is either made compatible or released as a new major version. Because a new major version is its own proxy (`<api>-v2`) and the major is in the base path, v1 and v2 run side by side.

## 4. In the pipeline: gate `compat`

### 4.1 The committed contract

With every development request, the generator (`generator/index.ts`) adds `contracts/<proxy>.json` to the commit (`contractFile`). This is the approved OAS (bundled, JSON) the proxy was generated from. It is the contract the pipeline compares, and the archive of every version, retired ones included. Never edit it by hand.

### 4.2 The gate

`quality-gates.js` → `compatGate()` runs for kind `proxy`:

| Situation | Result |
|---|---|
| `breakingChanges: off` | SKIP |
| Not a proxy, no `contracts/<proxy>.json` (proxies generated before F10), no `--base-ref`, or no contract on the default branch (a new API) | SKIP with the reason |
| Contract is not valid JSON | FAIL (block) / WARN |
| No finding | PASS "contract unchanged" |
| Major version changed inside one proxy | WARN: a new major is a new proxy `-vN` |
| VER-001 / VER-003 | FAIL (block) / WARN (warn) |
| VER-002 | WARN |
| Otherwise | PASS "compatible (n additive, n to review)" |

Up to 20 breaking and warning findings are printed in the gate's lines. The setting is in `ci/quality-gates.json` (`breakingChanges`, default `warn`) and is edited in the portal under **Releases → Release policy** (F8). Only the published gate settings count.

### 4.3 Jenkinsfile.proxy

The quality-gates step finds the default branch (`git ls-remote --symref origin HEAD`), runs `git fetch --quiet --depth=1 origin <branch>`, and passes `--base-ref FETCH_HEAD`. The gate then reads `git show FETCH_HEAD:contracts/<proxy>.json`.

* On a feature branch, it compares with what is merged.
* On the default branch itself, base and current are the same, so the gate passes "contract unchanged". The comparison that matters happened on the PR branch and at design time.
* If the fetch fails, `--base-ref` is left out and the gate is skipped. It never blocks because of the network.

Promotion and production jobs deploy the existing revision (build once, F8). They do not run the gate again.

## 5. Lifecycle states

| State | Owner | Entry | Exit |
|---|---|---|---|
| Planned | Product owner | Registered in the planned-API register | First design uploaded with the name (→ Design) or plan cancelled |
| Design | Designer | Design uploaded (lint and compatibility pass) | Approved with the checklist after the security / data reviews (→ Build) |
| Build | Developer | Design approved | Deployed and published in the catalogue (→ Published) |
| Published | Product owner | Deployed and in the catalogue | Deprecated with a sunset date (→ Deprecated) |
| Deprecated | Product owner | Sunset date set (≥ 3 months, 6 for partner / public), consumers notified, catalogue warns new integrations off | Retired on or after the sunset date, or earlier with no consumer left |
| Retired | OPS | Hidden from the catalogue; OPS and DATA tasks opened | — (contract archived in `contracts/<proxy>.json`) |

The state is **derived**, never stored. `stateOfPhase()` maps the journey phase (`modules/journey`, the one definition of where a design stands, also used by the **API Lifecycle** page) to the F10 state (`LIVE` → `PUBLISHED`). The two pages can therefore never disagree. A rejected design shows as REJECTED. Planned APIs come from `api_plans`.

The states, their owners and criteria are the `STATES` list in `lifecycle.standard.ts`, shown in **Versioning policy**.

## 6. Planned APIs

* Only a **PRODUCT_OWNER** registers a plan: kebab-case name, title, purpose (≥ 10 characters), domain, consumer type, target date. The plan's product owner is the user themself; an ADMIN can name another active product owner.
* Refused when an API with the name already exists (a new major version is a new design of that API, not a plan) or when the name is already planned. One open plan per name (unique partial index).
* When a designer uploads the first design with the planned name, `linkPlan` sets the plan to STARTED with the design id. It sets the design's product owner to the plan's owner if none is set, and notifies the product owner.
* The plan's product owner (or ADMIN) can cancel it with a reason.

## 7. Inventory and consumer impact

**Inventory** (`GET /lifecycle/inventory`) lists one row per design version: name, version, title, state, status, consumer type, data class, product owner, designer, consumer apps, environments and proxies, sunset date, days to sunset, past sunset, replacement and compat summary. Planned APIs are listed too. Filters on the page: state, search, and *Attention* (no owner / past sunset).

**API drawer** (`GET /lifecycle/apis/:designId`):

* every version of the API with state and compatibility;
* **Compare** between any two versions (`GET /lifecycle/compare?from&to`, runs `oas-diff.js`);
* **Consumer impact**;
* the retirement tasks.

**Consumer impact** (`GET /lifecycle/apis/:designId/impact`):

* Apps are the active consumer credentials whose API products belong to the version's deployments, with the owner and onboarding date.
* Traffic is per app for 30 and 90 days, from the Apigee stats API (`apigeeClient.appTraffic`, dimension `developer_app`, `sum(message_count)`, filter `apiproxy eq '<proxy>'`).
* Apps with traffic that the portal does not know (created outside the portal) are listed separately.
* In mock mode the traffic is "not available".
* In live mode the portal's service account needs `apigee.environments.getStats` (role `roles/apigee.analyticsViewer`). Without it the view still lists the apps and explains the missing permission.

## 8. Deprecation and retirement

Deprecation and retirement work as before (RG01, `designs.service.ts`, `lifecycle.rules.ts`):

* the API's product owner, a design reviewer (APPROVER) or ADMIN deprecates with a sunset date, a reason and optionally an approved replacement;
* consumers are notified and can be reminded;
* retirement is allowed on or after the sunset date, or earlier when no consumer app is left.

F10 adds:

* **Retirement tasks** (`lifecycle_tasks`, one per kind and version, idempotent). They are created by `onRetired()` when a version is retired and notified to the role:
  * **OPS_RETIRE** (OPS): undeploy every recorded proxy deployment (production through the `release-prod` job), remove the API products from the remaining apps and delete them, and check the remaining traffic is zero.
  * **DATA_RETIRE** (DATA): check the retention of logs and data for the data class, and remove the registration from `data/registrations/<env>/<proxy>.json` with the next data deployment.
* Only the task's role (or ADMIN) marks it done, with a note (≥ 5 characters). A done task cannot be completed again. The product owner is notified. The tasks show in the inventory, in the API drawer and on the OPS / DATA dashboards.
* The dashboard shows the product owner their own APIs that are **past the sunset date**, so they retire them or chase the remaining consumers.

## 9. KPIs (Overview tab, `GET /lifecycle/kpis?days=365`)

| KPI | How |
|---|---|
| Breaking changes caught before release | `DESIGN_BREAKING_BLOCKED` audit entries ÷ (those + approved versions with breaking findings and no new major) in the period. Target 100 %. |
| New major versions | Approved versions with `actualBump = major` |
| APIs past their sunset date | Deprecated versions whose sunset date has passed, with consumer counts |
| Migration time | Median days from deprecation to retirement of the versions retired in the period |
| % of APIs with an owner | Versions that are not retired or rejected and have a product owner, with the list of those without |
| By state | Count per state, planned included |
| Open retirement tasks | Per role |

## 10. Data model (`020_api_lifecycle.sql`)

| Table / column | Content |
|---|---|
| `api_designs.compat` | Compatibility result of the version against its baseline (jsonb) |
| `api_plans` | name (kebab-case), title, purpose, domain, consumer_type, target_date, product_owner_id, status PLANNED / STARTED / CANCELLED, design_id, cancel_reason, created_by, timestamps; one PLANNED row per name |
| `lifecycle_tasks` | design_id, kind OPS_RETIRE / DATA_RETIRE (unique per design), role, title, detail, status OPEN / DONE, note, done_by, done_at |

## 11. API (`/api/v1/lifecycle`)

The whole router is for `LIFECYCLE_STAFF`: PRODUCT_OWNER, DESIGNER, APPROVER, ARCHITECT, DEVELOPER, REVIEWER, OPS, DATA, SECURITY, TESTER, PUBLISHER (and ADMIN). Consumers get 403.

| Method | Path | Who |
|---|---|---|
| GET | `/standard` (states, policy, rules, levels) | staff |
| GET | `/inventory`, `/kpis?days`, `/apis/:designId`, `/apis/:designId/impact`, `/compare?from&to`, `/plans?status`, `/tasks?status` | staff |
| POST | `/plans`, `/plans/:id/cancel` | PRODUCT_OWNER (own plan) / ADMIN |
| POST | `/tasks/:id/done` | the task's role / ADMIN |

Deprecate, remind and retire stay on `/api/v1/designs/:id/…` (PRODUCT_OWNER of the API, APPROVER, ADMIN).

## 12. Setup checklist (go-live)

1. Run the migration: `npm run seed` (applies `020_api_lifecycle.sql`; seeding is idempotent).
2. **With the user's OK**: `npm run bootstrap:apim` commits `ci/scripts/oas-diff.js`, the new `quality-gates.js`, `ci/quality-gates.json` and `Jenkinsfile.proxy` to a branch and opens a PR. Merge it. **Integration health** (row *Releases (F8)*) warns until `ci/scripts/oas-diff.js` is on the base branch.
3. **With the user's OK**: grant the portal's service account `roles/apigee.analyticsViewer` (or a custom role with `apigee.environments.getStats`) for the consumer impact traffic. Without it, F10 works but shows no traffic.
4. Keep `breakingChanges` on **warn** for the pilot. Switch it to **block** in **Release policy** and publish the gate settings once the existing proxies carry `contracts/<proxy>.json` (re-run their development request or wait for their next change).
5. Ask product owners to check **Overview → % with an owner** and to register their planned APIs.

### 12.1 Rollback of F10 itself

* Gate: set `breakingChanges` to **off** and publish. The pipeline skips the gate.
* Design check: there is no switch. VER-001 is the policy. To undo it, revert the calls in `designs.service.ts` (create / updateSpec / submit). The stored `compat` column is harmless.
* The migration is forward-only. The new tables are not read by anything else.
* `contracts/<proxy>.json` files in the APIM repo can stay. Nothing deploys them.

## 13. Tests

`tests/versioning.test.ts` (15 tests) covers:

* classification per level, including recursive schemas, path-parameter renames, scopes and base path;
* the version check (VER-001 / 002 / 003);
* the CLI exit codes;
* the compat gate in all its branches, the settings and the Jenkinsfile fetch;
* baseline selection and the compat report;
* states and `stateOfPhase`;
* retirement tasks;
* the contract file and the README section in the generated commit;
* migration 020.

`tests/lifecycle.test.ts` keeps the RG01 deprecation rules.

## 14. Not built (F10 Advanced and limits of this version)

| Item | Backlog |
|---|---|
| `sf-deprecation` shared flow: `Deprecation` and `Sunset` (RFC 8594) headers and a `Link` to the migration guide, deployed automatically when a version is deprecated | US-2813 |
| Notification schedule at announcement, 90 / 30 / 7 days before sunset, with consumer acknowledgement | US-2814 |
| Retirement runbook pipeline (revoke products, undeploy, archive the spec, close catalogue and data entries) instead of tasks | US-2815 (US-1203) |
| Per-operation traffic in the impact view; zero-traffic alert to the product owner | US-2816 |
| Sync of the inventory and lifecycle states with Apigee API hub | US-2512 / US-1505 |
| The gate compares with the default branch, not with the revision deployed in the target environment | US-2211 |

## 15. Files

| File | Role |
|---|---|
| `templates/apim-repo/ci/scripts/oas-diff.js` | Classification, version check, CLI (single source) |
| `templates/apim-repo/ci/scripts/quality-gates.js`, `ci/quality-gates.json`, `ci/Jenkinsfile.proxy` | Gate `compat`, `--base-ref`, default-branch fetch |
| `services/portal-api/src/db/migrations/020_api_lifecycle.sql` | compat column, plans, tasks |
| `services/portal-api/src/modules/lifecycle/lifecycle.standard.ts` | Loader, states, policy, baseline, report, tasks, contract file |
| `…/lifecycle/lifecycle.service.ts`, `lifecycle.routes.ts`, `lifecycle.schema.ts` | Inventory, compare, impact, plans, tasks, KPIs |
| `…/designs/designs.service.ts` | Check at create / updateSpec / submit; tasks on retire |
| `…/generator/index.ts`, `generator/readmeGenerator.ts` | `contracts/<proxy>.json`, README section |
| `…/integrations/apigee/apigee.client.ts` | `appTraffic()` |
| `…/catalog/catalog.routes.ts` | F10 findings per version |
| `…/releases/release.standard.ts`, `release.schema.ts` | Setting `breakingChanges` |
| `apps/portal-web/src/pages/inventory/InventoryPage.tsx`, `components/lifecycle/CompatView.tsx` | Page and findings view |
| `apps/portal-web/src/pages/designs/DesignDetailPage.tsx`, `catalog/VersionsPanel.tsx`, `releases/ReleasePolicyPage.tsx`, `DashboardPage.tsx` | Compatibility item, catalogue findings, gate setting, tasks |
| `services/portal-api/tests/versioning.test.ts` | Tests |
