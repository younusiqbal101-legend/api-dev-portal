# Guide 13 – Observability & logging framework (F5): what changed and how it works

This guide describes how framework **F5 Observability & Logging** (Apigee X Platform Frameworks v1.1) is built into the portal, the generated proxies, the APIM repository and the pipelines. It is for the people who run, maintain and roll out the portal: platform engineers, architects, operations (OPS / SRE), DevOps and developers of the portal. The step-by-step manual for each role is [Guide 14](14-observability-framework-user-guide.md).

> **Update – target and service callout logging:** the Pre- and Post-target flow hooks (`sf-hook-pretarget-v1`,
> `sf-hook-posttarget-v1`) now write one `apim-target v1` entry per backend call, and `sf-callout-log-v1` one
> `apim-callout v1` entry per ServiceCallout, with the same correlation id. Payloads are logged per environment
> (SECURITY / DATA), masked and capped, never for RESTRICTED APIs. Gate `calloutLogging`. See
> [Guide 35](35-target-callout-logging-framework.md) / [Guide 36](36-target-callout-logging-user-guide.md); the
> "never logged" list below is superseded by Guide 35, section 4 for target and callout entries.

```
 Consumer ──traceparent / X-Correlation-ID──▶ Apigee X (each environment)                                  ──▶ Backend
                                              PreProxyFlowHook  ─▶ sf-hook-preproxy-v1 ─▶ sf-trace-context-v1   (same correlation id,
                                              proxy (generated): AM-Op-<operationId> marks the operation         traceparent with a
                                              PostProxyFlowHook ─▶ sf-hook-postproxy-v1 ─▶ sf-analytics-dimensions-v1 ─▶ Apigee Analytics (dc_apim_*)
                                                                                       ─▶ sf-logging-v1 ─────────────▶ Cloud Logging (apigee-api-transactions)
                                              DefaultFaultRule ─▶ FC-sf-hook-postproxy-v1 (errors; once per call)          │
                                                                                                                         log metric apim_error_calls
 Portal  Observability → Settings (OPS/ARCH) ─▶ Deployments ─▶ APIM repo observability/ ─▶ apigee-observability-platform  │
                                                                                         ─▶ flow hooks, data collectors,  ▼
                                                                                            trace config, IP-hash salt,  Cloud Monitoring:
          Development request (DEV) ─▶ observability/monitoring/proxies/<proxy>/ ─────────▶ dashboard + alerts per proxy ─▶ OPS
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Runtime | **`sf-logging-v1` is extended, not duplicated**: same name, new revision. It now writes **one structured JSON entry per call** (log schema `apim-log v1`, 27 fixed fields, allow list) and never logs the API key / client id, tokens, raw paths, query strings or raw IPs. New platform shared flows: **`sf-trace-context-v1`** (W3C `traceparent` + `X-Correlation-ID`), **`sf-analytics-dimensions-v1`** (DataCapture: tenant, tier, consumer, operation, error code / system / source, latency bucket, F4 limit level / source) and the flow-hook wrappers **`sf-hook-preproxy-v1`** and **`sf-hook-postproxy-v1`**. |
| Flow hooks | Pre-proxy and post-proxy **flow hooks** apply trace context, dimensions and logging to **every proxy** in the environment, including proxies the portal did not generate. Developers write no logging code. |
| Generator | Every operation flow starts with **`AM-Op-<operationId>`** (operation id + path template for logs and analytics). The `DefaultFaultRule` ends with **`FC-sf-hook-postproxy-v1`** so failed calls are logged too (flow hooks do not run on the fault path), guarded so a call is logged once. `sf-logging-v1` is no longer offered as a per-proxy shared flow. Every proxy gets a **dashboard** and **alerts** as code. |
| Monitoring as code | `observability/` in the APIM repo: data collectors, a log-based metric (`apim_error_calls`), platform alerts (AUTH failures, 429 rejections), per proxy a golden-signal dashboard (traffic, errors, p95/p99, backend latency, saturation, error codes) and alerts (5xx ratio, p95), and per environment the settings. |
| Portal | New menu group **Observability**: What is live, Settings, Deployments, Log standard, Find a call. **Monitoring (F5)** links on the API page. A **runbook link** per error code in the Error Catalogue. |
| Roles | New portal role **OPS** (operations / SRE). OPS and ARCHITECT change settings and deploy; every staff role can read the standard, check what is live and find a call. |
| Pipelines | New `ci/Jenkinsfile.observability` and Jenkins job `apigee-observability-platform` (non-production), kind `observability` in the manual release jobs (`release-prod/apigee-observability-platform` / `release-nonprod`), `deploy_observability` in `ci/scripts/apigee-deploy.sh`. |
| Existing flows | Development requests commit the proxy's dashboard and alerts and apply them after the deploy to dev (non-blocking step). New apps get the attribute **`tenant`** (consumer organisation). `bootstrap:apim` commits the data collectors file, creates the observability jobs and, with `--deploy`, creates the data collectors before deploying the shared flows. Deploying `sf-analytics-dimensions-v1` is refused while its data collectors are missing. |
| Database | Migration `012_observability.sql` (forward-only): `observability_settings`, `observability_deployments`, `error_definitions.runbook_url`. |

**Compatibility.** Proxies that already call `sf-logging-v1` from their PostFlow keep working: the new revision logs a call only once, whether the flow hook, the proxy or the fault rule calls it first. Their entries change to the new format (see 3.3).

---

## 2. Runtime

### 2.1 Where it runs

| Point | Shared flow | Steps | Why there |
|---|---|---|---|
| **PreProxyFlowHook** (every proxy, before the proxy's PreFlow) | `sf-hook-preproxy-v1` → `sf-trace-context-v1` | `FC-TraceContext` | Correlation and trace ids exist before anything can fail, and the error framework puts them in error bodies. |
| Operation flow (generated proxies) | – | `AM-Op-<operationId>` (first step) | Sets `obs.input.operation` and `obs.input.pathTemplate`. |
| **PostProxyFlowHook** (every proxy, after the proxy's PostFlow, success path) | `sf-hook-postproxy-v1` | `AM-ObsResponseHeaders` (X-Correlation-ID on the response), `AM-MessageReferenceHeader` (X-APIMsgRefId = message id, also in the log entry), `AM-ClientIdentifierHeader` / `AM-ClientCorrelationHeader` (the client's own headers back), `FC-AnalyticsDimensions` → `sf-analytics-dimensions-v1`, `FC-Logging` → `sf-logging-v1` | One place for all post-proxy work. |
| **DefaultFaultRule** (generated proxies, error path) | `FC-sf-hook-postproxy-v1` (condition `obs.logged != "true"`) | same as the post-proxy hook | Apigee does not run post-proxy flow hooks when a call ends in a fault. |

Apigee allows **one shared flow per flow hook**. The hook wrappers hold the F5 steps; F2 (security baseline) adds its steps to `sf-hook-preproxy-v1` later instead of replacing it. Every F5 policy and every hook has `continueOnError="true"`: **observability never breaks a call**.

### 2.2 Trace context (`sf-trace-context-v1`, `trace-context.js`)

| Inbound | Result |
|---|---|
| valid `traceparent` (`00-<32 hex>-<16 hex>-<2 hex>`, ids not all zero) | trace id and flags kept; new span id for the backend; `tracestate` kept |
| missing or invalid `traceparent` | new trace (flags `00`); an invalid one also drops `tracestate`; `obs.trace.invalidInbound = true` |
| valid `X-Correlation-ID` (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`) | reused |
| missing or invalid `X-Correlation-ID` (too long, spaces, quotes …) | replaced by the trace id (`obs.correlation.replaced = true`) – stops log injection |
| valid `X-Client-Identifier` / `X-Client-CorrelationId` (same pattern) | kept (`obs.client.identifier` / `obs.client.correlationId`), sent to the backend and returned in the response |
| invalid `X-Client-Identifier` / `X-Client-CorrelationId` | removed: not sent to the backend and not returned |

The backend receives `traceparent` and `X-Correlation-ID`; the consumer gets `X-Correlation-ID` back on every response, including errors. The existing `AM-CorrelationId` policy in generated proxies stays as a fallback for environments without the hook (it keeps a value that is already set).

Variables: `obs.trace.traceId|parentId|spanId|flags|inbound|invalidInbound`, `obs.correlationId`, `obs.correlation.inbound|replaced`.

### 2.3 Collection (`obs-collect.js`, in `sf-logging-v1` and `sf-analytics-dimensions-v1`)

One script fills `obs.result.*` once per call (`obs.result.collected`), whichever shared flow runs first. The two copies are identical (tested).

* **Error code / system / source:** from the error framework (`errfw.result.code|system|source`) when it ran; otherwise `fault.name` with system `GATEWAY` and source `NOT_CATALOGUED`; otherwise for a status ≥ 400 `HTTP_<status>` with system `BACKEND` (backend called) or `GATEWAY`.
* **Operation:** `obs.input.operation` (AM-Op marker) or `traffic.input.operation` (F4).
* **Tenant:** `obs.input.tenant`, else app attribute `tenant` (`app.tenant`, or the Verify API Key variable).
* **Tier:** API product attribute `tier` (F4).
* **Latency:** total = time in Apigee until the entry is written; target = backend time; bucket `none | lt100ms | 100-499ms | 500-999ms | 1-3s | gt3s` (same thresholds as the portal, tested).

### 2.4 Logging (`sf-logging-v1`)

| Step | Condition | What |
|---|---|---|
| `JS-ObsCollect` | `obs.logged != "true"` | 2.3 |
| `KVM-ObsGetConfig` | `obs.logged != "true"` | reads `ipHashSalt` from the encrypted KVM `observability-config` (environment scope, 5 min cache) into `private.obs.ipSalt` |
| `JS-ObsBuildLog` | `obs.logged != "true"` | builds the JSON entry in schema order into `obs.log.message`; client IP = first 32 hex of SHA-256(`salt|ip`) using the first `X-Forwarded-For` entry or `proxy.client.ip`; **no salt → no IP** |
| `ML-CloudLogging` | `obs.logged != "true" and obs.log.message != null` | MessageLogging to Cloud Logging, log `apigee-api-transactions`, `ResourceType global`, labels `apiName`, `env`, `schema=apim-log-v1`; the message is **only** `{obs.log.message}` |
| `AM-ObsMarkLogged` | always | `obs.logged = true` |

Writing to Cloud Logging needs the proxy runtime service account (`APIGEE_PROXY_SERVICE_ACCOUNT`) with `roles/logging.logWriter`, as before, and every proxy and F5 shared flow deployed **with** that service account. Apigee writes these entries by having its service agent `service-<PROJECT_NUMBER>@gcp-sa-apigee.iam.gserviceaccount.com` act as the proxy service account, so that agent needs `roles/iam.serviceAccountTokenCreator` **on** `apigee-proxy-runtime` (Apigee Google authentication, step 3). Orgs created with the newer `roles/apigee.coreServiceAgent` have no impersonation right of their own. Without the grant every Cloud Logging write fails **silently**: Debug shows the logging policies as successful and calls work, but no entry appears. See section 8.1.

### 2.5 Analytics dimensions (`sf-analytics-dimensions-v1`)

`DC-ObsDimensions` (DataCapture, condition `obs.captured != "true"`) captures 10 org-level data collectors: `dc_apim_tenant`, `dc_apim_tier`, `dc_apim_consumer`, `dc_apim_operation`, `dc_apim_error_code`, `dc_apim_error_system`, `dc_apim_error_source`, `dc_apim_latency_bucket`, `dc_apim_traffic_level`, `dc_apim_limit_source`. They are available as dimensions in Apigee Analytics custom reports, e.g. *which error codes did partner X get yesterday* = dimension `dc_apim_tenant` + `dc_apim_error_code`, filter on the tenant. Data collectors must exist **before** the shared flow is deployed (Apigee rejects the deployment otherwise), so the pipeline has a `collectors` scope and the platform deployment checks it.

### 2.6 Known runtime limits (verify in the eval pilot)

| Item | What to check |
|---|---|
| Post-proxy hook on the fault path | Expected: not run. If it does run, the `obs.logged` / `obs.captured` guards still give one entry per call. |
| DataCapture inside a flow-hook shared flow | Captured values appear in Analytics after ~10–30 min (custom report with `dc_apim_*`). |
| `app.tenant` | The app attribute is readable as `app.tenant` after VerifyAPIKey / VerifyAccessToken. Apps created before F5 have no `tenant` (empty dimension) until the attribute is added. |
| Latency | `latencyTotalMs` excludes sending the response; use the Apigee metrics for exact p95/p99. |
| Apigee distributed trace | Apigee's own Cloud Trace spans (trace config) are separate from our `traceparent` handling; check that the trace id in the log matches the one in Cloud Trace when sampling is on. |
| Cloud Monitoring metric names | `apigee.googleapis.com/proxyv2/*` and `targetv2/*` and the `percentile` label (Metrics Explorer, Apigee project). Names live in one place: `APIGEE_METRICS` in `observability.standard.ts`. |

---

## 3. Log standard (`apim-log v1`)

### 3.1 Fields

`schemaVersion`, `logType`, `timestamp`, `correlationId`, `traceId`, `messageId`, `apiName`, `proxyRevision`, `env`, `operation`, `pathTemplate`, `verb`, `status`, `app`, `product`, `tier`, `tenant`, `errorCode`, `errorSystem`, `errorSource`, `trafficLevel`, `limitSource`, `latencyTotalMs`, `latencyTargetMs`, `latencyBucket`, `backendCalled`, `clientIpHash`, `dataClass` (F3), `sqlInjection` (SQL injection protection, `<action>:<pattern>:<place>`, [Guide 37](37-sql-injection-framework.md)).

Source, type, description and data class of each field: portal **Observability → Log standard**, or `LOG_SCHEMA` in `services/portal-api/src/modules/observability/observability.standard.ts`. That list is the single source; the shared-flow test fails when `obs-build-log.js` writes anything else or in another order.

### 3.2 Never logged

Payloads, query strings, raw paths, headers other than the two ids, API keys / client ids, tokens, raw client IPs. The requirements mention F3 mask sets: F5 uses an **allow list** instead (only the fields above can be written), so no masking is needed for the standard log. When F3 is built, its mask sets apply to anything a proxy logs on top.

### 3.3 Changes for people who read the old `sf-logging-v1` entries

| Before | Now |
|---|---|
| free-form fields, including `client_id` (= the API key for API-key APIs) | `app` (app name); the key is never logged |
| raw path | `pathTemplate` + `operation` |
| `ResourceType api` | `ResourceType global`, labels `apiName`, `env`, `schema` |

Saved Logs Explorer queries or log sinks that use the old fields must be changed (OPS).

### 3.4 Changing the schema

Changing the field list is an architect decision with DATA (fields, retention) and SEC consulted. Add the field to `LOG_SCHEMA` and `obs-build-log.js` together; a breaking change raises `LOG_SCHEMA_VERSION` and the `schema` label. Custom dimensions follow the same path (a new `dc_apim_*` collector in `DATA_COLLECTORS` and `DC-ObsDimensions.xml`); proxies do not add their own.

---

## 4. Monitoring as code (`observability/` in the APIM repo)

| File | Content | Written by |
|---|---|---|
| `observability/environments/<env|prod>.json` | flow-hook mode (`ATTACH` / `DETACH` / `LEAVE`), trace sampling, IP-salt **Secret Manager reference** (never the value), monitoring project, notification channels, thresholds | Observability deployment |
| `observability/datacollectors.json` | the 10 data collectors | `bootstrap:apim`, Observability deployment |
| `observability/logging/metrics.json` | log-based metric `apim_error_calls` (status ≥ 400, labels `apiName`, `env`, `errorCode`, `errorSystem`, `errorSource`) | Observability deployment |
| `observability/monitoring/alerts/platform.json` | per environment: AUTH failures per minute, 429 rejections per minute (from the log metric) | Observability deployment |
| `observability/monitoring/proxies/<proxy>/dashboard.json` | dashboard **`APIM – <proxy>`** (environment filter): traffic, errors by status, latency p95/p99, backend latency p95, backend 5xx, error codes | development request, Observability deployment |
| `observability/monitoring/proxies/<proxy>/alerts.json` | per environment: 5xx ratio, p95 latency | development request, Observability deployment |

Shared files contain placeholders (`${ORG}`, `${ENV}`, `${PROJECT}`, `${ERROR_RATE_RATIO}`, `${LATENCY_P95_MS}`, `${AUTH_FAILURES_PER_SEC}`, `${TRAFFIC_429_PER_SEC}`, `${NOTIFICATION_CHANNELS}`) that the pipeline fills from the environment file, so one template serves every environment. Alert documentation links to the portal (Find a call, error catalogue with runbooks).

---

## 5. Pipeline (`deploy_observability`, kind `observability`, artifact `platform`)

`OBS_SCOPE`:

| Scope | Steps | Used by |
|---|---|---|
| `collectors` | data collectors (POST, 409 = exists) | `bootstrap:apim --deploy`, before the shared flows |
| `proxy:<name>` | dashboard + alerts of one proxy | development request (step *OBSERVABILITY_MONITORING*) |
| `all` (default) | collectors → IP salt (Secret Manager → encrypted KVM `observability-config`, value never printed or put on a command line; ≥ 16 characters) → trace config (only when set) → log metrics → platform alerts → every proxy's dashboard + alerts → flow hooks | Observability deployment |

Every step is idempotent: GET then create or update; alerts and dashboards are matched by display name. Flow hooks: **ATTACH** checks that the wrapper shared flow is deployed first, then sets the hook (`continueOnError`); **DETACH** removes only our own shared flow; **LEAVE** does nothing. Without an environment file the pipeline uses defaults and leaves hooks and trace untouched.

Jobs: `apigee-observability-platform` (non-production, refuses production) and the manual `release-prod/apigee-observability-platform` / `release-nonprod` (Guide 09). Production is applied only by the `release-prod` job, from the default branch, with its approval step.

---

## 6. Portal

### 6.1 Pages

| Page | Who | What |
|---|---|---|
| **Observability → What is live** | all staff | per environment: checks (runtime SA, shared flows deployed, data collectors, flow hooks), each hook (expected vs live), deployed revisions, trace config, last deployment – read back from Apigee |
| **Observability → Settings** | OPS, ARCHITECT edit; others read | hook mode, trace sampling (production max 20 %), IP-salt Secret Manager reference, monitoring project, notification channels, thresholds. Optimistic locking (version). |
| **Observability → Deployments** | OPS, ARCHITECT deploy; others read | preview of the files, deploy, history, retry; detail page with steps, PR, build and read-back |
| **Observability → Log standard** | all staff | fields, never-logged list, dimensions, latency buckets, runtime facts |
| **Observability → Find a call** | all staff | `APIMsgRefId`, correlation id or trace id → Logs Explorer and Cloud Trace links and the query; the portal never reads logs itself |
| API page → **Monitoring (F5)** | staff | dashboard, API logs, API error logs |
| Error Catalogue → error → **Runbook** | OPS, ARCHITECT, DEVELOPER, DESIGNER edit | link (http/https) per error code; history and audit |

### 6.2 Roles (F5 RACI → portal roles)

| F5 role | Portal role | In the portal |
|---|---|---|
| ARCH (A: log schema, shared flows, flow hooks) | ARCHITECT | settings, deployments, runbooks; deploys the shared flows with ADMIN (Platform artifacts) |
| OPS / SRE (R: dashboards, SLOs, alert routing, retention) | **OPS** (new) | settings, deployments, runbooks, What is live, Find a call; error catalogue read |
| DEV (R: correlation ids in backend calls, dimensions only through the standard) | DEVELOPER | development request (dashboard + alerts come with it), runbooks, Find a call |
| SEC (C: security monitoring) | SECURITY | read; AUTH alert; asks for SIEM export (not built) |
| DATA (C: fields and retention) | – (no portal role) | reviews the Log standard page and the schema change in a PR |
| PO (I: business KPIs) | PRODUCT_OWNER | read; Analytics custom reports with the `dc_apim_*` dimensions |
| DES, TEST (I) | DESIGNER, – | read; designers document `X-Correlation-ID` / `traceparent` |

### 6.3 Lifecycle of an observability deployment

`PENDING → RUNNING → SUCCEEDED | AWAITING_MANUAL | FAILED`. Steps (workflow `OBSERVABILITY_DEPLOYMENT`, resumable): **GIT_COMMIT** (branch `portal/observability-<env>`, PR) → **JENKINS_JOBS** → **RUN_PIPELINE** (non-production) → **VERIFY** (read back hooks, collectors, trace). Production stops after the commit with `AWAITING_MANUAL`: run `release-prod/apigee-observability-platform` after the merge. Settings are frozen into the deployment, so later edits do not change a running deployment. One running deployment per environment.

### 6.4 Data model (`012_observability.sql`)

* `observability_settings` – one row per environment (or `prod`), with `version`, `updated_by`.
* `observability_deployments` – environment, frozen settings, proxies, status, branch, PR, build, result, requester.
* `error_definitions.runbook_url` – optional, http/https only.

### 6.5 API (`/api/v1/observability`)

`GET /standard`, `GET /settings`, `GET|PUT /settings/:env`, `GET /status/:env`, `POST /find`, `GET /apis/:proxy/links`, `GET|POST /deployments`, `GET /deployments/preview/:env`, `GET /deployments/:id`, `POST /deployments/:id/retry`; `PUT /errors/:id/runbook`.

---

## 7. Integration with existing portal flows

| Flow | What happens now |
|---|---|
| Development request (generation) | `AM-Op-<op>` per operation, fault-path callout, dashboard + alerts files, README section *Observability (F5)*, Confluence mediation page shows the hook steps and the fault path. The pre-deploy check requires `sf-analytics-dimensions-v1`, `sf-logging-v1` and `sf-hook-postproxy-v1` in the environment (the fault path calls them). |
| Development request (provisioning) | Jenkins job `apigee-observability-platform` is created with the other jobs; after the deploy to dev, **OBSERVABILITY_MONITORING** applies the proxy's dashboard and alerts. It never blocks the API: problems become a warning in the run. |
| Apps (development request, onboarding) | New apps get the attribute `tenant` = consumer / organisation name. |
| Platform artifacts | The 5 F5 shared flows are platform artifacts (after `sf-traffic-policy-v1`). `sf-analytics-dimensions-v1` is refused while data collectors are missing. |
| `bootstrap:apim` | commits `observability/datacollectors.json`, creates `apigee-observability-platform` (+ `release-prod`, `release-nonprod`); `--deploy` creates the collectors per environment first. |
| Integration Health | New check **Observability (F5)** (warning only): runtime service account, data collectors and flow hooks of the non-production environments. |

---

## 8. Setup checklist (go-live)

Do these once per installation, in order. Steps marked **cloud** change cloud resources and need the usual explicit approval.

| # | Item | Where |
|---|---|---|
| 1 | Back up the database, then start the API: migration `012_observability.sql` runs on start (or `npm run migrate`). | portal server |
| 2 | Give operations people the new **OPS** role (Admin → Users & Roles). | portal (admin) |
| 3 | `npm run bootstrap:apim` again and merge the PR: new and changed shared flows, `ci/Jenkinsfile.observability`, `observability/datacollectors.json`, release Jenkinsfiles, `apigee-deploy.sh`; creates the observability Jenkins jobs. | portal server, GitHub, Jenkins |
| 4 | **cloud** – IAM, see 8.1. | GCP |
| 5 | **cloud** – OPS / SEC create the IP-hash salt in Secret Manager (e.g. `openssl rand -hex 32` piped into `gcloud secrets create apim-ip-salt --data-file=-`). The value never goes through the portal. Optional: without it no IP is logged. | GCP |
| 6 | **cloud** – create the data collectors: `npm run bootstrap:apim -- --deploy` (scope `collectors`) or run `apigee-observability-platform` with `OBS_SCOPE=collectors`. | Jenkins |
| 7 | **cloud** – deploy to each non-production environment, in order: `sf-trace-context-v1`, `sf-analytics-dimensions-v1`, **`sf-logging-v1` (new revision)**, `sf-hook-preproxy-v1`, `sf-hook-postproxy-v1` (Admin → Integration Health → Platform artifacts). | portal (admin) |
| 8 | OPS: Observability → Settings for the environment (monitoring project, channels, salt reference, thresholds; hook mode **LEAVE** for a first dry run, then **ATTACH**). | portal |
| 9 | **cloud** – OPS: Observability → Deployments → Deploy. With ATTACH this sets the flow hooks of the **whole environment**: every proxy there, including `oauth-token-v1` and proxies the portal did not generate, gets trace context and logging. | portal |
| 10 | Verify: What is live all green; one call with `X-Correlation-ID`; Find a call shows it; the dashboard `APIM – <proxy>` has data; Analytics custom report with `dc_apim_*` after ~30 min. Work through 2.6. | portal, GCP console |
| 11 | Existing proxies: success calls are logged by the hook at once. For **errors** and the `operation` / `pathTemplate` fields, regenerate them (change the development request and provision again). Proxies that call `sf-logging-v1` themselves can drop that step when regenerated. | DEV |
| 12 | Production, after the pilot: shared flows through their `release-prod` jobs, then OPS saves the **prod** settings and deploys (commit + PR), merge, then run `release-prod/apigee-observability-platform`. | portal, Jenkins |

### 8.1 IAM

| Who | Needs | For |
|---|---|---|
| Proxy runtime SA (`APIGEE_PROXY_SERVICE_ACCOUNT`) | `roles/logging.logWriter` (already needed by the old `sf-logging-v1`) | MessageLogging |
| Apigee service agent `service-<PROJECT_NUMBER>@gcp-sa-apigee.iam.gserviceaccount.com` | `roles/iam.serviceAccountTokenCreator` **on the proxy runtime SA** (not on the project). Missing → every log write fails silently | MessageLogging (Google authentication) |
| Jenkins deployer SA – Apigee org | `apigee.datacollectors.create` – the only one `roles/apigee.environmentAdmin` lacks; add `roles/apigee.analyticsEditor`. Already in `roles/apigee.environmentAdmin`: `apigee.datacollectors.list`, `apigee.flowhooks.attachSharedFlow` / `detachSharedFlow` / `getSharedFlow`, `apigee.traceconfig.update`; KVM create / entry write | collectors, hooks, trace, salt |
| Jenkins deployer SA – monitoring project | `roles/monitoring.dashboardEditor`, `roles/monitoring.alertPolicyEditor`, `roles/logging.configWriter` | dashboards, alerts, log metric |
| Jenkins deployer SA – salt secret | `roles/secretmanager.secretAccessor` on that one secret | IP salt |
| `portal-api` SA | read flow hooks, data collectors and trace config (`apigee.flowhooks.getSharedFlow`, `apigee.datacollectors.list`, `apigee.traceconfig.get`; e.g. `roles/apigee.readOnlyAdmin`) | What is live, VERIFY |

Check which predefined Apigee role holds these permissions in your organisation (`gcloud iam roles describe roles/apigee.environmentAdmin`) before granting a broader one.

### 8.2 Rollback

Set the hook mode to **DETACH** and deploy (removes only our shared flows from the hooks), or redeploy the previous `sf-logging-v1` revision. Proxies keep working either way: every F5 step continues on error.

---

## 9. Tests

`npm test` in `services/portal-api`:

| Test file | Covers |
|---|---|
| `tests/observabilitySharedFlow.test.ts` | runs `trace-context.js`, `obs-collect.js` and `obs-build-log.js` in a simulated message context: valid / invalid / missing traceparent and correlation ids, log injection, log fields = schema in order, nothing secret in the entry (key, token, raw path, query, IP), salted IP hash and no IP without a salt, error classification, F4 fields, early failures, collect once, latency buckets = portal; collectors in `DC-ObsDimensions.xml` = `DATA_COLLECTORS`; guards; `continueOnError` on every F5 policy |
| `tests/observability.test.ts` | schema rules, environment file (salt reference only), environment-neutral dashboard / alerts, files of a deployment, every placeholder is filled by the pipeline, Find a call (queries, rejected ids), API links, generator (AM-Op markers, fault-path callout and condition, no hook-provided flows in the bundle, pre-deploy check, monitoring files), platform artifact order |

All shared-flow bundles pass `apigeelint` without errors or warnings. The deploy script was run against stubbed `curl` / `gcloud` for all scopes, existing collectors, ATTACH, DETACH and a missing environment file.

---

## 10. Not built (F5 Advanced and limits of this version)

| Item | Status |
|---|---|
| SLOs with burn-rate alerts | **Not built.** Threshold alerts only (5xx ratio, p95, AUTH, 429). SLO objects can be added to `observability/monitoring/` later. |
| Error-code analytics page in the portal | **Not built.** Use the dashboard tile *Error codes*, the log metric, or Analytics custom reports with `dc_apim_error_*`. |
| SIEM export of security events | **Not built.** A log sink on `apigee-api-transactions` filtered on `errorSystem="AUTH"` is the expected route (SEC / OPS). |
| Log retention | Not managed by the portal: OPS sets it on the Cloud Logging bucket, agreed with DATA. |
| Alert with the top error codes | Alert documentation links to Find a call and the dashboard; the error-code tile shows the top codes. |
| Portal reading logs | By design: the portal only builds links and queries. |
| F3 mask sets | F3 not built; the allow list makes the standard log safe without them. |

---

## 11. Files

| Area | Files |
|---|---|
| Backend module | `services/portal-api/src/modules/observability/` – `observability.standard.ts` (schema, collectors, metrics, links), `observability.files.ts` (monitoring as code), `observability.schema.ts`, `observability.service.ts`, `observability.routes.ts` |
| Workflow | `src/modules/provisioning/observabilityDeployment.workflow.ts`, `engine.ts` (run kind `OBSERVABILITY_DEPLOYMENT`), `devRequest.workflow.ts`, `onboarding.workflow.ts`, `platformDeployment.workflow.ts` |
| Migration | `src/db/migrations/012_observability.sql`; `db/seed.ts` (ops user) |
| Generator | `generator/flowPlan.ts`, `policies.ts`, `proxyGenerator.ts`, `frameworks.ts`, `index.ts`, `readmeGenerator.ts` |
| Other backend | `errors/errors.service.ts`, `errors.repository.ts`, `errors.routes.ts`, `platform/platform.artifacts.ts`, `admin/health.service.ts`, `integrations/apigee/apigee.client.ts`, `integrations/jenkins/jenkins.client.ts`, `scripts/bootstrap-apim.ts`, `types/domain.ts`, `app.ts` |
| Frontend | `apps/portal-web/src/pages/observability/ObservabilityPage.tsx`, `App.tsx`, `layout/AppLayout.tsx`, `api/index.ts`, `types.ts`, `pages/errors/ErrorDetailPage.tsx`, `pages/catalog/ApiDetailPage.tsx`, `pages/devrequests/DevRequestFormPage.tsx` |
| APIM repo templates | `templates/apim-repo/sharedflows/sf-logging-v1/` (extended), `sf-trace-context-v1/`, `sf-analytics-dimensions-v1/`, `sf-hook-preproxy-v1/`, `sf-hook-postproxy-v1/`, `ci/Jenkinsfile.observability`, `ci/Jenkinsfile.release-prod`, `ci/Jenkinsfile.release-branch`, `ci/scripts/apigee-deploy.sh`, `README.md` |
| Confluence | `templates/confluence/developer/mediation.hbs` |
| Docs | this guide, [Guide 14](14-observability-framework-user-guide.md), role guides RG00–RG10, backlog epic E20 |
