# Guide 14 – Observability & logging: what each role does

This is the hands-on manual for the observability framework (F5): one correlation id end to end, one structured log entry per call, the same dashboards and alerts on every API. Find your role in the table, then follow your section. How it works inside is in [Guide 13](13-observability-framework.md).

> **Update:** backend calls and service callouts now have their own log entries (same correlation id), developers add
> `sf-callout-log-v1` after every ServiceCallout, and SECURITY / DATA decide payload logging per environment. Steps per
> role: [Guide 36](36-target-callout-logging-user-guide.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Architect | ARCHITECT | [1](#1-architect-architect) | own the log standard, the shared flows and the flow hooks |
| Operations / SRE | OPS | [2](#2-operations--sre-ops) | settings, deployments, dashboards, alerts, runbooks, incidents |
| API developer | DEVELOPER | [3](#3-api-developer-developer) | pass the correlation id to the backend, check your API's dashboard, write runbooks |
| Development reviewer | REVIEWER | [4](#4-development-reviewer-reviewer) | check observability at G2 |
| Security | SECURITY | [5](#5-security-security) | security monitoring: auth failures, abuse, IP hashing |
| Data protection | – (no portal role) | [6](#6-data-protection-data) | approve the logged fields and retention |
| API product owner | PRODUCT_OWNER | [7](#7-api-product-owner-product_owner) | business KPIs per API and consumer |
| API designer / design reviewer | DESIGNER / APPROVER | [8](#8-api-designer-and-design-reviewer-designer-approver) | document the correlation headers |
| Tester | – | [9](#9-tester) | prove ids, logs and dashboards in non-production |
| DevOps / release manager | Jenkins (+ OPS or ARCHITECT) | [10](#10-devops-and-release-manager) | shared flows, jobs, production runs |
| Portal administrator | ADMIN | [11](#11-portal-administrator-admin) | roles, setup |

**Words used in this guide**

* **Correlation id**: the `X-Correlation-ID` header. The consumer may send one (1–64 characters: letters, digits, `.` `_` `:` `-`); otherwise the gateway creates one. It is sent to the backend and returned to the consumer on every response, errors included. Quote it in every incident.
* **Trace id**: the 32-character id inside the W3C `traceparent` header. The backend receives a `traceparent` that continues the consumer's trace.
* **Flow hook**: an Apigee setting per environment that runs a shared flow for **every** proxy. F5 uses the pre-proxy hook (trace context) and the post-proxy hook (dimensions and logging). Nobody writes logging code in a proxy.
* **Log standard (`apim-log v1`)**: the fixed list of fields in each log entry. Anything not on the list is never logged.
* **Dimensions**: extra columns in Apigee Analytics (`dc_apim_tenant`, `dc_apim_error_code` …) for custom reports.
* **Observability deployment**: what writes the settings, dashboards and alerts to an environment. Nothing changes in an environment before its deployment.

Everything is in the menu group **Observability**: **What is live**, **Settings**, **Deployments**, **Log standard**, **Find a call**. Pick the environment at the top right.

---

## 1. Architect (ARCHITECT)

You are accountable for the log standard, the F5 shared flows and the flow-hook configuration.

### 1.1 Roll out to an environment

1. Check the setup is done (Guide 13, section 8) with the administrator and OPS.
2. With ADMIN, deploy the F5 shared flows to the environment: **Admin → Integration Health → Platform artifacts**, in this order: `sf-trace-context-v1`, `sf-analytics-dimensions-v1`, `sf-logging-v1`, `sf-hook-preproxy-v1`, `sf-hook-postproxy-v1`. If `sf-analytics-dimensions-v1` is refused, the data collectors are missing: ask OPS for a deployment with scope `collectors` first (section 10.1).
3. Agree the **hook mode** with OPS: **LEAVE** for a dry run (dashboards and alerts only), then **ATTACH**. Remember that ATTACH applies to **every proxy** in the environment, also `oauth-token-v1` and proxies the portal did not build.
4. After the deployment, open **What is live**: all checks green, both hooks show the F5 shared flow.

### 1.2 Change the log standard or add a dimension

1. Read **Observability → Log standard**: fields, data class, never-logged list, dimensions.
2. Write the change (field, source variable, data class, why) and consult **DATA** (fields, retention) and **SEC**.
3. The portal developers change `LOG_SCHEMA` / `DATA_COLLECTORS` and the shared flow together (the tests fail if they differ); a breaking change gets a new schema version.
4. Review the PR, then roll out as in 1.1 (a new revision of the shared flow; new collectors first).

Developers never add their own logging or dimensions in a proxy: they ask you.

### 1.3 Roll back

**Settings → Flow hooks: DETACH → Save settings → Deployments → Deploy**. Only the F5 shared flows are removed from the hooks. Or redeploy the previous `sf-logging-v1` revision. Calls keep working either way.

### 1.4 Settings, deployments and runbooks

You can do everything OPS does (section 2). Leave day-to-day settings to OPS; keep the approval of the standard with you.

---

## 2. Operations / SRE (OPS)

You run dashboards, alerts, alert routing and retention, and you are first in line for incidents.

### 2.1 Prepare the environment (once)

1. Create the **IP-hash salt** in Secret Manager with SEC (Guide 13, 8, step 5). Note its reference `projects/<project>/secrets/<name>/versions/<n>`; you never type the value into the portal.
2. Create the **notification channels** (e-mail, chat, paging) in Cloud Monitoring; note their names `projects/<project>/notificationChannels/<id>`.
3. Set the **retention** of the Cloud Logging bucket that receives `apigee-api-transactions`, as agreed with DATA.

### 2.2 Settings

1. **Observability → Settings**, choose the environment.
2. **Runtime (Apigee)**
   * **Flow hooks**: ATTACH (normal), DETACH (rollback), LEAVE (do not touch).
   * **Cloud Trace sampling (%)**: empty = leave as it is, 0 = off. Production at most 20 %; 1–10 % is usually enough.
   * **Client IP hash salt – Secret Manager reference**: the reference from 2.1. Empty = no IP in the logs.
3. **Monitoring (dashboards and alerts)**
   * **Monitoring project**: where dashboards, alerts and the log metric live (default: the Apigee project).
   * **Notification channels**: one or more.
   * Thresholds: **5xx error rate alert (%)**, **p95 latency alert (ms)**, **AUTH failures alert (per min)**, **429 rejections alert (per min)**.
4. **Save settings**. If someone saved in the meantime you get a message: reload and redo your change.

### 2.3 Deploy

1. **Observability → Deployments**: the preview lists the files (environment settings, data collectors, log metric, platform alerts, a dashboard and alerts per known API).
2. Add a comment → **Deploy to <env>**.
3. The detail page shows the steps: commit and PR → Jenkins jobs → pipeline → read-back from Apigee. **Retry** if a step failed (it resumes where it stopped).
4. Check **What is live**.
5. Production: choose `prod` → **Prepare production deployment**. The release manager merges the PR and runs `release-prod/apigee-observability-platform` (section 10.2).

Deploy again whenever you change settings. New APIs get their dashboard and alerts with their development request; a deployment also refreshes them.

### 2.4 Handle an alert

1. The alert text names the API and environment and links to the portal.
2. Open the API's dashboard **`APIM – <api>`** (API page → **Monitoring (F5)**, or Cloud Monitoring → Dashboards): is it traffic, errors, total latency or backend latency? The **Error codes** tile shows which codes rise.
3. **Failed calls** (API page → Monitoring) opens the API's error entries in Logs Explorer. Each entry has `correlationId`, `errorCode`, `errorSystem`, `errorSource`, `app`, `tenant`, `latencyTargetMs`, `backendCalled`.
4. Open the error code in the **Error Catalogue** → **Runbook** link.
5. `backendCalled = true` and a backend error code → hand over to the API team (DEV) with a few correlation ids. `errorSystem = AUTH` spikes → SEC. `TRAFFIC` 429s → the API's product owner / DEV (F4 limits).

### 2.5 Find one call

A consumer gives you the `APIMsgRefId` of an error body (or the header `X-APIMsgRefId`), a backend team a correlation id or trace id:

1. **Observability → Find a call** → paste the id → optionally choose the environment → **Find**.
2. **Logs** opens Logs Explorer with the query; **Trace** opens Cloud Trace (when sampling caught the call). The query is shown so you can copy it.
3. An id that is refused (*Not a valid correlation id*) never reached the logs: the gateway replaced it. Ask for the `APIMsgRefId` or the `X-Correlation-ID` the consumer **got back**.

### 2.6 Runbooks

**Error Catalogue → error → Runbook → Add / Change** → link (http/https) → **Save**. Start with the errors that page people (AUTH, TRAFFIC, backend timeouts). The link is in the error's history.

---

## 3. API developer (DEVELOPER)

You write no logging code. Your job is to keep the correlation id flowing and to look after your API's signals.

### 3.1 Development request

Nothing to switch on. Generation adds:

* `AM-Op-<operationId>` at the start of each operation flow (logs show the operation and the path **template**, never the raw path);
* `FC-sf-hook-postproxy-v1` at the end of the `DefaultFaultRule` (failed calls are logged once);
* the dashboard and alerts of your API (`observability/monitoring/proxies/<proxy>/`) and a README section *Observability (F5)*.

`sf-logging-v1` is no longer in the list of shared flows to add: the flow hook does it. Provisioning applies the dashboard and alerts after the deploy to dev. If that fails, the run shows a **warning** (not an error); OPS applies them with the next observability deployment.

### 3.2 Backend

* Read `X-Correlation-ID` and `traceparent` on every request; put the correlation id in your own logs and pass both on to the systems you call.
* Do not log secrets or personal data in your own logs either.

### 3.3 After deployment

1. API page (Catalogue) → **Monitoring (F5)**: **Dashboard**, **Logs**, **Failed calls**, **Find a call**.
2. Check that calls appear with your `operation` names and the error codes you expect.
3. Add **runbook** links for your API's error codes (Error Catalogue, section 2.6).

### 3.4 Existing APIs

APIs built before F5 are logged by the flow hook as soon as OPS attaches it, but failed calls and the operation fields need the regenerated proxy: change the development request and provision again. If your proxy called `sf-logging-v1` itself, that step disappears when it is regenerated (until then it does no harm: a call is logged once).

### 3.5 Need another field or dimension?

Ask the architect (section 1.2). Do not add `MessageLogging` or `DataCapture` policies to a proxy.

---

## 4. Development reviewer (REVIEWER)

At G2, in the generated files or the Confluence mediation page:

* every operation flow starts with `AM-Op-<operationId>`;
* the `DefaultFaultRule` ends with `FC-sf-hook-postproxy-v1`;
* no `MessageLogging`, `DataCapture` or `FC-sf-logging-v1` added by hand;
* `observability/monitoring/proxies/<proxy>/dashboard.json` and `alerts.json` are in the commit;
* the backend README / design says how the backend uses `X-Correlation-ID`.

---

## 5. Security (SECURITY)

* **Auth failures and abuse**: the platform alert *authentication / authorisation failures* (per environment) fires on `AUTH.*` errors. In Logs Explorer filter `jsonPayload.errorSystem="AUTH"` and group by `app`, `tenant` or `clientIpHash`.
* **IP hashing**: own the salt with OPS (Secret Manager, access only for the Jenkins deployer). Rotating the salt changes all hashes from then on.
* **What is never logged**: **Observability → Log standard → Never logged**. The old `sf-logging-v1` logged the client id, which for API-key APIs is the key itself; the new revision does not. Ask OPS to delete or restrict old entries if needed.
* **SIEM export** is not built yet: agree a log sink on `apigee-api-transactions` (e.g. `errorSystem="AUTH"`) with OPS.
* Consulted on every change of the log standard (section 1.2).

---

## 6. Data protection (DATA)

You have no portal role; the architect sends you the changes.

1. Review the field list and data classes (**Log standard** page, or Guide 13, section 3). Only `clientIpHash` is Confidential; it is a salted hash, never the IP.
2. Agree the **retention** of the log bucket with OPS (2.1) and of Analytics data.
3. Approve schema changes before they are built (1.2).

---

## 7. API product owner (PRODUCT_OWNER)

* Read-only access to **Observability**, the API dashboards and **Find a call**.
* Business KPIs per API and consumer: Apigee **Analytics → Custom reports** with the dimensions `dc_apim_tenant`, `dc_apim_consumer`, `dc_apim_tier`, `dc_apim_operation`, `dc_apim_error_code`, e.g. *calls and errors per partner and operation last week*, *which error codes did partner X get yesterday*.
* Consumers created before F5 have no `tenant`; ask the API team to add the app attribute `tenant` if you need them in reports.

---

## 8. API designer and design reviewer (DESIGNER, APPROVER)

* Document the request header `X-Correlation-ID` (optional, format above) and the response header `X-Correlation-ID` on every operation, and mention `traceparent` support. Error responses carry the correlation id in the body (error framework).
* Designers can add runbook links to error codes (2.6).

---

## 9. Tester

In a non-production environment with the hooks attached:

| Test | Expect |
|---|---|
| Call without headers | Response has `X-Correlation-ID`; Find a call shows one entry |
| Call with `X-Correlation-ID: test-123` | Same value back; the backend receives it |
| Call with `X-Correlation-ID: "bad value"` | A new id back (the trace id); the bad value is nowhere in the logs |
| Call with a valid `traceparent` | Backend `traceparent` has the same trace id and a new span id; the log `traceId` matches |
| Call that fails (wrong key, 404, backend 500) | Exactly **one** log entry with `errorCode`, `errorSystem`, `errorSource` |
| Call with a key, token, query string and personal data in the path | None of them in the entry; `pathTemplate` instead of the path |
| Dashboard `APIM – <api>` | Shows the calls within a few minutes; the error-code tile after an error |
| Analytics custom report | `dc_apim_*` dimensions filled after ~30 minutes |

---

## 10. DevOps and release manager

### 10.1 One-time setup

1. `npm run bootstrap:apim` → merge the PR (it brings the shared flows, `ci/Jenkinsfile.observability`, `observability/datacollectors.json`, the release Jenkinsfiles) and creates the jobs `apigee-observability-platform`, `release-prod`, `release-nonprod`.
2. `npm run bootstrap:apim -- --deploy` creates the data collectors per environment before it deploys the shared flows. Without it: run `apigee-observability-platform` with `OBS_SCOPE=collectors`.
3. IAM for the Jenkins deployer and the portal service account: Guide 13, 8.1.

### 10.2 Production run

1. OPS prepares the production deployment (2.3) → PR on `portal/observability-prod`.
2. Production shared flows first, through their `release-prod/apigee-sharedflow-<name>` jobs (same order as 1.1).
3. Merge the PR, then run **`release-prod/apigee-observability-platform`** (default branch, approval step). The build log lists the collectors, salt, trace, metrics, alerts, dashboards and hooks it set.

---

## 11. Portal administrator (ADMIN)

* Give the **OPS** role to operations staff (Admin → Users & Roles). Architects already have ARCHITECT.
* Run the setup checklist (Guide 13, section 8) with the architect and OPS.
* **Admin → Integration Health → Observability (F5)** warns about a missing runtime service account, missing data collectors or hooks that are not attached.

Administrators pass every role check; still follow segregation of duties.

---

## 12. Common scenarios

| Scenario | Who | Steps |
|---|---|---|
| Consumer reports a failed call | Consumer → OPS → DEV | Find a call with their correlation id (2.5) · error code → runbook (2.6) · backend error → DEV with the ids |
| 5xx alert on one API | OPS → DEV | dashboard → failed calls → error codes (2.4) · hand over |
| Spike in auth failures | OPS / SEC | platform AUTH alert · group by `app` / `clientIpHash` (5) · F4 suspension if abuse (Guide 12, 7.1) |
| New API goes live | DEV → OPS | development request as usual (3.1) · check the dashboard (3.3) · runbooks |
| Tune an alert | OPS | Settings thresholds / channels (2.2) · Deploy (2.3) |
| Add a log field | ARCH → DATA / SEC → portal developers | 1.2 |
| Something breaks after attaching the hooks | ARCH / OPS | DETACH + Deploy (1.3) |
| Promote to production | OPS → release manager | Prepare production (2.3) · shared flows `release-prod` · merge · `release-prod` job (10.2) |

## 13. First pilot (end to end)

1. ADMIN: OPS role assigned; setup steps 1–7 done (Guide 13, 8).
2. OPS: eval settings with hook mode **LEAVE** → Deploy → What is live (collectors, shared flows green).
3. ARCH + OPS: hook mode **ATTACH** → Deploy → both hooks attached.
4. TEST: section 9 on one API; DEV and OPS check the dashboard and Find a call.
5. ARCH: work through Guide 13, 2.6 (fault path, DataCapture in the hook, `app.tenant`, metric names, trace ids) and note the results.
6. DEV: regenerate one existing API (3.4) and repeat the failed-call tests.
7. OPS: runbooks for the top error codes; alerts routed to the right channel.
8. Production (10.2).

## 14. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| What is live: *APIGEE_PROXY_SERVICE_ACCOUNT is not set* | Logging cannot write. Set it in the portal `.env` (the SA needs `roles/logging.logWriter`) and redeploy the shared flows. |
| *Not deployed: sf-…* | Deploy the listed shared flows (1.1), then Deploy again. |
| What is live / Integration Health: *cannot read flow hooks (HTTP 403)*, trace config *HTTP 403* | The `portal-api` service account cannot read flow hooks or the trace config. Grant it read access (e.g. `roles/apigee.readOnlyAdmin`, Guide 13, 8.1); nothing else is affected. |
| *Missing data collectors* | Deployment with scope `collectors` (10.1) or a normal deployment. Then deploy `sf-analytics-dimensions-v1`. |
| Platform artifact deployment refused for `sf-analytics-dimensions-v1` | Same: collectors first. |
| Pipeline: *… is not deployed in <env>: deploy the F5 shared flows first* | ATTACH checks the hook wrappers are deployed. Deploy them, then Retry. |
| Pipeline: HTTP 403 on dashboards, alerts or log metrics | The Jenkins deployer lacks a Monitoring / Logging role on the monitoring project (Guide 13, 8.1). |
| Pipeline: *the IP hash salt secret must be at least 16 characters* | Add a longer secret version and update the reference. |
| No log entries | Hooks attached (What is live)? Proxy and shared flows deployed with the runtime SA? Runtime SA has `logging.logWriter`? The Apigee service agent `service-<PROJECT_NUMBER>@gcp-sa-apigee.iam.gserviceaccount.com` has `roles/iam.serviceAccountTokenCreator` on the runtime SA (Guide 13, 8.1)? Without it writes fail silently – Debug still shows the logging policies as successful. Look in Logs Explorer of the Apigee org's project, log `apigee-api-transactions`. |
| Failed calls missing from the logs | The proxy predates F5: regenerate it (3.4). |
| `operation` / `pathTemplate` empty | Same, or the call failed before the operation flow (e.g. invalid key) – expected. |
| `tenant` empty | App created before F5: add the app attribute `tenant`. |
| `clientIpHash` always null | No salt reference in the settings, or the deployment has not run since. |
| Find a call: *Not a valid correlation id or APIMsgRefId* | The id has characters the gateway does not accept; use the id returned in the response. |
| Development run: *monitoringWarning* | Dashboard / alerts not applied for the new API; the next observability deployment applies them. Fix the cause shown (Jenkinsfile missing → bootstrap; 403 → IAM). |
| Settings: *changed by someone else* | Reload the page and make your change again. |
