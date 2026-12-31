# Guide 21 – Data governance & privacy framework (F3): what changed and how it works

This guide describes how framework **F3 Data Governance & Privacy** (Apigee X Platform Frameworks v1.1) is built into the portal, the governance rules, the YAML generator, the APIM repository, the logging shared flow and the Jenkins pipelines. It is for the people who run, maintain and roll out the portal: platform engineers, architects, data governance (DATA), security, operations (OPS) and developers of the portal. The step-by-step manual for each role is [Guide 22](22-data-governance-user-guide.md).

```
 OpenAPI design (DESIGNER)                              Portal: Data Governance (DATA owns)
   info.x-api-metadata.dataClassification (API)           field catalogue: term → class, personal data, purposes,
   per field: x-data-term / x-data-classification / x-pii   retention, owner, aliases            (data_terms)
        │ lint DATA-001…004 (errors block the upload)      class policies: log retention, DATA review, caching
        ▼                                                                                      (data_class_policies)
 Design review: Security (F2 rule) + DATA (class policy)  ── both must clear before the APPROVER can approve
        │
        ▼ mask set per API = JSON paths / headers / query params of the sensitive fields
 Development request ── cache rule (RESTRICTED: no response-cache shared flow)
   GIT_COMMIT  data/registrations/<dev>/<proxy>.json     APIM repo                          Apigee X (per environment)
   DATA_REGISTER (adds to the live mask) ───────────────▶  data/environments/<env>.json ──▶  debug mask (baseline + every API)
 Data Governance → Deployments → Deploy to <env> ───────▶  data/logging/retention.json      KVM "data-governance"  A.<proxy> =
   (replaces the mask, prunes A.* keys)                     apigee-datagov-platform           {class, retentionDays, masked, version}
                                                                                                      │
 every call: Post-proxy flow hook → sf-logging-v1 → KVM-DataGetClass → log entry "dataClass": "CONFIDENTIAL"
 OPS: Cloud Logging bucket + sink per class from retention.json (30 / 90 / 365 days)
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Data classes | Four classes, in order: **PUBLIC < INTERNAL < CONFIDENTIAL < RESTRICTED**. The API's class (`info.x-api-metadata.dataClassification`, already required by rule INFO-002) is the most sensitive data it exposes. |
| Field classification | Per property / parameter: `x-data-term` (a catalogue term – gives the class), `x-data-classification` (explicit class), `x-pii: true` (personal data: at least CONFIDENTIAL). A field without a marker inherits the API class. |
| Field catalogue | New page. Business terms (`customer.email`, `customer.nationalId`, `payment.cardNumber`, …) with class, personal-data flag, category, allowed purposes, record retention, owner team and **aliases** (property names the portal suggests the term for). 15 terms seeded; DATA adds and edits them, every change versioned with history. |
| Class policies | Per class: **log retention** (days), **DATA review** required, **caching** (allowed / private only / never). RESTRICTED always needs the review and is never cached; CONFIDENTIAL is never in shared caches. DATA edits them; versioned. |
| Lint rules | **DATA-001** (error) invalid class value or term name · **DATA-002** (error) field above the API class · **DATA-003** (error) personal data below CONFIDENTIAL · **DATA-004** (warning) a field named like personal data (email, phone, iban, dateOfBirth, …) without a marker. |
| YAML generator | When the generated YAML marks personal data (`x-pii`) and the API is classified below CONFIDENTIAL, the generator raises the API to CONFIDENTIAL and says so in the header comment. |
| DATA review | New design review by the new portal role **DATA** (`DATA_OK` / `DATA_CONCERNS`), required when the class policy of the API's class says so (default CONFIDENTIAL and RESTRICTED) or when any field is RESTRICTED. Snapshotted at submit; approval is blocked until it is cleared (like the Security review). |
| Debug masks | Apigee **debug mask per environment** = a credentials baseline + the masked fields of every registered API. Masked fields: `x-pii`, or classified CONFIDENTIAL / RESTRICTED **explicitly or by their term** (inherited classes are not masked – the mask is shared by every proxy of the environment). |
| KVM + log | KVM `data-governance`, key `A.<proxy>` = `{schema, class, retentionDays, masked, version}`. `sf-logging-v1` reads it and writes **`dataClass`** into every structured log entry, so Cloud Logging can route entries to the retention of the class. |
| Retention | `data/logging/retention.json` – one bucket (`apim-logs-<class>`) and sink filter per class. OPS applies it (buckets and sinks are not created by the portal in this version). |
| Cache rule | A development request of an API whose data class policy says **never cached** (RESTRICTED) cannot use a shared flow whose name contains `cache`. Every generated proxy already answers `Cache-Control: no-store` (`AM-SecurityHeaders`). |
| Exposures | "Which APIs expose national ids?" – search by term or class over submitted / approved / deprecated APIs; unmarked fields named like an alias are shown as *name only*. |
| Coverage KPIs | % of APIs classified, % of fields classified explicitly, suspected unmarked personal data, restricted APIs without DATA approval, debug-mask coverage per environment, PII in log scans (not measured – DLP scan is Advanced). |

What did **not** change: the API classification itself and the F2 Security review rule (CONFIDENTIAL / RESTRICTED / partner APIs) stay as they were – the DATA review is an additional review, not a replacement. F5 never logs payloads; F3 adds the class, not payload logging. No secret is read, stored or committed by F3.

---

## 2. Classes and policies

| Class | Meaning | Log retention | DATA review | Caching |
|---|---|---|---|---|
| PUBLIC | may be published without restriction | 365 days | no | shared caches allowed |
| INTERNAL | company and contracted partners; no personal data | 90 days | no | shared caches allowed |
| CONFIDENTIAL | personal or commercially sensitive data; need to know | 30 days | **yes** | private caches only |
| RESTRICTED | special categories, national ids, card data, credentials; DPO agreement + DATA approval | 30 days | **always** | **never** |

Rules on edits (`policyProblems`): retention 1–3650 days; RESTRICTED keeps the review and `NEVER`; CONFIDENTIAL cannot be `ALLOWED`. Changes need a comment, use optimistic locking (`version`) and are kept in `data_history`.

**Effective class of a field** (`effectiveClass`): explicit `x-data-classification` › class of the `x-data-term` › CONFIDENTIAL when `x-pii` and nothing above › the API class.

---

## 3. Field catalogue

| Column | Meaning |
|---|---|
| name | lower-case dotted, 2–4 parts: `customer.email`, `payment.cardNumber` |
| class, pii | class of the data; personal data must be at least CONFIDENTIAL |
| category | identity, contact, financial, credential, location, device, business, other |
| purposes | allowed purposes of processing (`service-delivery`, `payments`, `fraud-prevention`, …) |
| retentionDays | record retention of the business data (null = as long as the relationship) – informative, not enforced at the gateway |
| ownerTeam | business owner |
| aliases | property names the portal suggests the term for (case-insensitive) |
| status | ACTIVE / DEPRECATED |

Seeded terms (migration 016, kept in step with `DEFAULT_TERMS` by a test): customer.id (INTERNAL), customer.name, customer.email, customer.phone, customer.address, customer.dateOfBirth, device.ipAddress, location.geo, account.iban, account.balance (CONFIDENTIAL), customer.nationalId, customer.passportNumber, payment.cardNumber, payment.cardSecurityCode, auth.password (RESTRICTED).

A term name that is valid but not in the catalogue is not a lint error (the lint does not read the database); the design's **Data** tab and the coverage page show it as *unknown term*, and its field is classified by its other markers.

---

## 4. Fields and mask sets

`operationFields(doc)` walks every operation: parameters (query, header, path, cookie), JSON request bodies, JSON response bodies per status and response headers. `$ref` is resolved, recursion is cut, depth ≤ 10. Body fields get the JSONPath Apigee debug masks expect: `$.customer.email`, `$.items[*].iban`, `$['home-address']`.

`maskSetOf(doc, terms)` → the API's mask set:

| Field | Masked as |
|---|---|
| request body field | `requestJSONPaths` |
| response body field | `responseJSONPaths` |
| header | variable `request.header.<name>` / `response.header.<name>` (lower case) |
| query parameter | variable `request.queryparam.<name>` |
| path parameter | not maskable by name – keep personal data out of paths (rule SEC-005) |

The **baseline** is always in every environment's mask: request `$.password`, `$.client_secret`, `$.refresh_token`, `$.code_verifier`; response `$.access_token`, `$.refresh_token`, `$.id_token`, `$.client_secret`; variables `authorization`, `proxy-authorization`, `x-api-key`, `cookie`, `set-cookie`, `apikey` query parameter and the OAuth form parameters.

Why only explicit sensitive fields: the debug mask is one per environment and applies to **every** proxy. Masking `$.name` because one CONFIDENTIAL API inherits its class would hide `name` in every other API's trace. Mark what is sensitive.

---

## 5. Runtime

### 5.1 Debug mask

`PATCH organizations/{org}/environments/{env}/debugmask?replaceRepeatedFields=true` with `requestJSONPaths`, `responseJSONPaths`, `faultJSONPaths`, `variables`. An environment deployment **replaces** the mask with the file (stale paths of retired APIs disappear). A registration by a development request **adds** to the live mask (GET, union, PATCH) – nothing is removed.

### 5.2 KVM `data-governance` (environment scope)

| Key | Value |
|---|---|
| `A.<proxy>` | `{"schema":"apim-data v1","class":"CONFIDENTIAL","retentionDays":30,"masked":6,"version":"1.2.0","maskFields":["email","iban","x-customer-email"]}` – `maskFields` (names only, at most 200) is read by the F5 target / callout logging to mask logged payloads and headers ([Guide 35](35-target-callout-logging-framework.md)); entries written before it show as outdated until the next data deployment |

Only public facts – no field values, no secrets. The environment deployment deletes `A.*` keys that are not in the file; other keys are never touched.

### 5.3 `sf-logging-v1`

Before `JS-ObsBuildLog` (only when the entry is not logged yet):

1. `AM-DataKey` – `data.kvm.key = A.{apiproxy.name}`
2. `KVM-DataGetClass` – `Get` from `data-governance` into `data.kvm.api` (cached 300 s)

Both `continueOnError="true"`: a missing KVM or key never fails a call. `obs-build-log.js` adds `dataClass` (a valid class name or `null`) as the last field of the log entry; `LOG_SCHEMA` in `observability.standard.ts` has the same field (tested).

### 5.4 Log retention

`data/logging/retention.json`:

```json
{ "schema": "apim-data v1", "logId": "apigee-api-transactions",
  "classes": [ { "class": "CONFIDENTIAL", "retentionDays": 30, "bucket": "apim-logs-confidential",
                 "filter": "logName=\"projects/${PROJECT}/logs/apigee-api-transactions\" AND jsonPayload.dataClass=\"CONFIDENTIAL\"" }, … ] }
```

OPS creates one log bucket per class with that retention and a sink with that filter (and excludes the routed entries from `_Default`). Entries without a class (`dataClass: null` – proxy not registered) stay in `_Default`. Changing a retention in the portal changes the file at the next deployment; OPS updates the bucket.

### 5.5 Cache

Generated proxies answer `Cache-Control: no-store` for every response. The development request refuses a shared flow whose name contains `cache` (pre / post / target flows) when the class policy of the API's highest field class is `NEVER` (`cacheIssues`, tested). Response caching with per-class behaviour is part of F6.

---

## 6. Files and the `datagov` deploy kind

| File | Written by | Applied |
|---|---|---|
| `data/environments/<env>.json` | Data Governance → Deployments | `prune: true` – replaces the mask, upserts `A.*`, deletes other `A.*` keys |
| `data/registrations/<env>/<proxy>.json` | development request (`GIT_COMMIT`) | `prune: false` – adds to the mask, upserts one key |
| `data/logging/retention.json` | every environment deployment | by OPS (buckets / sinks) |

`ci/scripts/apigee-deploy.sh`, kind `datagov` (`ci/Jenkinsfile.datagov`, job `apigee-datagov-platform`, parameter `DATA_FILE`):

1. artifact must be `platform`; path must match `^data/(environments/[a-z0-9-]+|registrations/[a-z0-9-]+/[a-z][a-z0-9-]+)\.json$`;
2. structure checked with `jq`; `environment` in the file must equal the job's config folder;
3. every JSON path must start with `$`, every variable must be a valid Apigee variable name;
4. `prune: false` → GET the live mask and union it with the file's mask;
5. `PATCH …/debugmask?replaceRepeatedFields=true`;
6. create the KVM (409 = exists), upsert keys matching `^A\.[a-z][a-z0-9-]{2,62}$`;
7. `prune: true` → page through the KVM and delete `A.*` keys not in the file.

`Jenkinsfile.datagov` refuses production; production runs through `release-prod/apigee-datagov-platform` (`Jenkinsfile.release-prod`, approval in Jenkins). `Jenkinsfile.release-prod` / `release-nonprod` accept the kind `datagov`.

---

## 7. Design review

| Step | Rule |
|---|---|
| Draft | the **Data** tab shows the live classification; the review state says *Needed after submit* if the class policy requires it |
| Submit | `data_review_required` = `dataReviewRequired(apiClass, highestFieldClass, policies)` snapshotted on the design; DATA users are notified; audit `DESIGN_SUBMITTED` carries the flag |
| Review | **Data review** button (role DATA, not the design owner): *Cleared* (`DATA_OK`) or *Concerns* (`DATA_CONCERNS`, comment required); the APPROVER and the owner are notified |
| Approval | `review()` refuses APPROVED while the data review is PENDING or CONCERNS (after the Security check). Request changes / reject stay possible. |
| Resubmit | the state is computed from reviews after the latest `submitted_at`, so a resubmitted design needs a new data review |

The journey shows **Data review** next to **Security review** (both can be current at once), waiting on the DATA role holders. The dashboard shows *Data review: &lt;API&gt;* tasks to DATA.

---

## 8. Portal

### 8.1 Pages (menu group *Data governance*)

| Page | Route | Contents |
|---|---|---|
| Data Governance | `/data` | tabs **Coverage** (KPIs, approved APIs with class / fields / suspects / DATA review, debug mask per environment), **Field catalogue**, **Classes & retention**, **Exposures** (by term or class), **Deployments** (**Deploy to &lt;env&gt;** / **Prepare production deployment**, preview of files, APIs, mask and retention, *What is live*), **Standard** (markers, rules, baseline mask, runtime) |
| Field Catalogue | `/data/catalogue` | same page, Field catalogue tab: search, term details (exposures, history), **Add term**, **Edit** |
| Data deployment | `/data/deployments/:id` | file, branch, commit, PR, build, steps, mask, KVM entries, read-back, **Retry** |
| Design → **Data** tab | `/designs/:id?tab=data` | API class, every field with class / markers / masked, *looks personal* and *suggest x-data-term* hints, the API's mask set; **Data review** button and row on the Overview |

### 8.2 Roles (F3 RACI → portal roles)

| Framework role | Portal role | In the portal |
|---|---|---|
| DATA – owns the catalogue, classes, purposes, retention; approves restricted exposure | **DATA** (new) | edits terms and class policies, does the data review, deploys |
| DES – classifies fields in the spec | DESIGNER | markers in the YAML, fixes DATA-00x findings, reads the catalogue |
| SEC – masking and encryption controls | SECURITY | reads; Security review (F2 rule) stays |
| DEV – filter and cache patterns, never logs payloads | DEVELOPER | development request (cache rule), registration step |
| OPS – deploys mask sets, log retention and access | OPS | deploys, applies `retention.json`, watches *What is live* |
| PO – which consumers get which data | PRODUCT_OWNER | reads (entitlement filtering is Advanced) |
| – | ARCHITECT | deploys, bootstrap, health |
| – | APPROVER, REVIEWER, PUBLISHER | read |
| – | ADMIN | everything |

Server-side lists: `DATA_STAFF` (read), `DATA_OWNERS = [DATA]` (catalogue, policies), `DATA_DEPLOYERS = [DATA, OPS, ARCHITECT]`; the data review endpoint requires DATA.

### 8.3 Data model (`016_data_governance.sql`)

`api_designs.data_review_required`; `data_class_policies` (4 rows); `data_terms` (15 rows); `data_history` (kind TERM | POLICY, version, content, comment); `data_deployments` (scope `all` or `proxy:<name>`, file, content, apis, masked, branch / commit / PR, job / build, read-back). Design reviews reuse `design_reviews` with decisions `DATA_OK` / `DATA_CONCERNS`.

### 8.4 API (`/api/v1/data`)

`GET standard`, `GET policies`, `PUT policies/:class`, `GET terms?q`, `GET terms/:name`, `POST terms`, `PUT terms/:name`, `GET coverage`, `GET exposures?term|class`, `GET designs/:id`, `GET status/:env`, `GET deployments`, `GET deployments/preview/:env`, `GET deployments/:id`, `POST deployments`, `POST deployments/:id/retry`; `POST /designs/:id/data-review`. Every change is audited (`DATA_*`; the data review as `DESIGN_DATA_OK` / `DESIGN_DATA_CONCERNS`).

---

## 9. Integration with existing portal flows

| Flow | Change |
|---|---|
| Governance lint | rules DATA-001…004 (portal-only; not in the Spectral export) |
| YAML generator (specgen) | `raiseForPersonalData` before the header |
| Samples | the reference spec's e-mail fields carry `x-pii` + `x-data-term: customer.email`; the blank template shows the markers |
| Design review | DATA review, approval block, notifications, journey step, dashboard task |
| Development request | `dataIssues` (cache rule) in validation; `GIT_COMMIT` adds `data/registrations/<dev>/<proxy>.json` **once dev has a successful data deployment**; `JENKINS_PIPELINES` creates `apigee-datagov-platform`; new step **DATA_REGISTER** before `DEPLOY_PROXY` (skipped until then) – runs the job with `DATA_FILE`, reads back, records the registration |
| F5 observability | `sf-logging-v1` reads the class; `LOG_SCHEMA.dataClass` |
| F8 releases | release jobs accept `datagov` |
| Platform artifacts / bootstrap | `Jenkinsfile.datagov`, updated `apigee-deploy.sh`, `sf-logging-v1` with the two new policies; `apigee-datagov-platform` (+ `release-prod` / `release-nonprod`) |
| Health (Admin → Health) | new check *Data governance (F3)* (OK / WARN, never FAIL): KVM exists, debug mask readable and hiding `authorization`, a successful deployment per environment |

---

## 10. Setup checklist (go-live)

Do this after F2 (Guide 19, section 10). Cloud and Jenkins changes need the platform owner's OK.

1. **Migrate**: `npm run seed` (applies `016_data_governance.sql`; adds the demo user `data@example.com`). Give the DATA role to the data governance team (**Admin → Users & Roles**).
2. **APIM repo and jobs**: `npm run bootstrap:apim` – commits `ci/Jenkinsfile.datagov`, the updated `apigee-deploy.sh`, release Jenkinsfiles and `sf-logging-v1`; creates `apigee-datagov-platform` (and `release-prod` / `release-nonprod`). Merge the PR.
3. **Redeploy `sf-logging-v1`** (`npm run bootstrap:apim -- --deploy`, or Admin → Platform artifacts) so log entries carry `dataClass`.
4. **Catalogue and policies**: DATA checks the seeded terms and the class policies (retention per class with Legal / the DPO).
5. **First deployment per environment**: **Data Governance → Deployments → Deploy to &lt;env&gt;** (eval / dev first). Production: **Prepare production deployment**, merge the PR, run `release-prod/apigee-datagov-platform`. From now on development requests register their APIs in dev automatically.
6. **Log retention** (OPS, once per project, then on change): from `data/logging/retention.json` create the buckets and sinks, e.g.
   ```
   gcloud logging buckets create apim-logs-confidential --location=global --retention-days=30
   gcloud logging sinks create apim-logs-confidential \
     logging.googleapis.com/projects/$PROJECT/locations/global/buckets/apim-logs-confidential \
     --log-filter='logName="projects/'$PROJECT'/logs/apigee-api-transactions" AND jsonPayload.dataClass="CONFIDENTIAL"'
   ```
   and add an exclusion for the routed classes to the `_Default` sink. Grant read access on the CONFIDENTIAL / RESTRICTED buckets only to the on-call group.
7. **Check**: Deployments → *What is live* (mask covers every path, KVM matches) and Admin → Health *Data governance (F3)* OK.
8. **Existing APIs**: DATA opens Coverage → suspects; designers mark fields in the next version (DATA-004 warnings); redeploy data governance after approvals.

### 10.1 IAM

| Who | Needs | Why |
|---|---|---|
| Jenkins deployer SA (prod credentials for `release-prod`) | `apigee.environments.getDebugmask`, `apigee.environments.updateDebugmask` (in *Apigee Environment Admin*); `apigee.keyvaluemaps.create/list`, `apigee.keyvaluemapentries.create/get/list/update/delete` | set the mask, write and prune the KVM |
| Portal SA | `apigee.environments.getDebugmask`, `apigee.keyvaluemapentries.list` on non-production environments (*Apigee Read-only Admin*) | read-back, *What is live*, health |
| OPS (person) | `logging.buckets.create/update`, `logging.sinks.create/update` (*Logs Configuration Writer*) | retention buckets and sinks |

No new secrets. The data files contain class names, JSON paths, variable names and API names only.

### 10.2 Rollback of F3 itself

* Mask: an environment deployment replaces the mask; to go back to the baseline only, retire the APIs from the file (or set the mask in Apigee to the baseline). Never clear the mask entirely – the baseline hides credentials.
* Log class: redeploy the previous `sf-logging-v1` revision – entries lose `dataClass` and fall back to `_Default`.
* Review: set *DATA review* off for CONFIDENTIAL (RESTRICTED cannot be switched off).
* The migration is forward-only; its tables are read only by F3.

---

## 11. Tests

`services/portal-api/tests/data.test.ts` (36 tests): class policies and terms = migration 016; term / policy rules; class order; personal-name pattern; the review rule; DATA-001…004 through the lint engine (examples / enums ignored); `markedNodes` (a field called "properties"), `jsonSeg`, `operationFields` ($ref, arrays, recursion), effective class and masking, `maskSetOf`, `classifyApi`, `raiseForPersonalData`, mask merge / missing, the baseline; environment / registration / retention files (no secret values); `entryDiff`; the cache rule; the journey step; `sf-logging-v1` policy order and continueOnError; `Jenkinsfile.datagov`, the `datagov` kind and the release jobs. `observabilitySharedFlow.test.ts` runs `obs-build-log.js` with and without a class.

---

## 12. Not built (F3 Advanced and limits of this version)

* **Response filtering by entitlement** (`sf-response-filter`, product attribute `data.entitlements`) and consumer field groups at onboarding.
* **Full data flow register** with consumers per field (the Exposures tab lists APIs and proxies, not consumer apps).
* **Scheduled DLP scan** of log samples (the *PII in log scans* KPI shows *not measured*).
* **Residency** (restricted data only from approved regions / environment groups).
* **Automated log buckets and sinks** (OPS applies `retention.json` by hand).
* Closing field entries when an API is retired (retired APIs simply leave the next environment file).

Backlog: epic E24 in [03 – Product backlog](../03-product-backlog.md).

---

## 13. Files

| File | Purpose |
|---|---|
| `services/portal-api/src/modules/data/data.standard.ts` | classes, policies, terms, markers, field extraction, masks, review rule, cache rule |
| `services/portal-api/src/modules/data/data.files.ts` | environment, registration and retention files |
| `services/portal-api/src/modules/data/data.{schema,service,routes}.ts` | API |
| `services/portal-api/src/modules/provisioning/dataDeployment.workflow.ts` | `DATA_DEPLOYMENT` run |
| `services/portal-api/src/modules/governance/rules.ts` | DATA-001…004 |
| `services/portal-api/src/db/migrations/016_data_governance.sql` | tables, seed |
| `templates/apim-repo/sharedflows/sf-logging-v1/` | `AM-DataKey`, `KVM-DataGetClass`, `dataClass` in `obs-build-log.js` |
| `templates/apim-repo/ci/Jenkinsfile.datagov`, `ci/scripts/apigee-deploy.sh` | kind `datagov` |
| `apps/portal-web/src/pages/data/DataGovernancePage.tsx`, `DesignDataTab.tsx` | pages |
