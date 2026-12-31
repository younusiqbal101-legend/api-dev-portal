# Guide 35 – Target and service callout logging (F5): what changed and how it works

The observability framework (F5, [Guide 13](13-observability-framework.md)) wrote **one log entry per call**: the
transaction entry `apim-log v1`. That entry is still written. This change adds two entry kinds, with the same
correlation id:

1. **One target entry per backend call** (`apim-target v1`). It holds the TargetEndpoint, the target server, the
   backend URL (no query string), the request and response headers (redacted), the status, the latency, the gateway fault
   and, when payload logging is on, the masked request and response bodies. Two new flow hooks write it: **Pre-target**
   and **Post-target**.
2. **One callout entry per ServiceCallout** (`apim-callout v1`). It holds the same details for every service callout.
   The developer adds a FlowCallout to the new shared flow `sf-callout-log-v1` right after each ServiceCallout. A new
   quality gate, `calloutLogging`, blocks a bundle that misses one.

Search a correlation id (portal **Observability → Find a call**, or `jsonPayload.correlationId="…"` in Logs Explorer) to
see the call, each backend call and each service callout together.

**Payloads** are logged only when SECURITY or DATA switch payload logging on for the environment. It is on by default
outside production and off in production. Logged payloads are always masked (credentials baseline plus the API's F3
mask set) and capped (8 KB by default). They are never logged for RESTRICTED APIs.

What each role does is in [Guide 36](36-target-callout-logging-user-guide.md).

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| New shared flows (`templates/apim-repo/sharedflows`) | `sf-target-logging-v1` (target entry), `sf-callout-log-v1` (callout entry), `sf-hook-pretarget-v1` (Pre-target hook wrapper), `sf-hook-posttarget-v1` (Post-target hook wrapper). |
| Shared JavaScript | `obs-payload.js`: header redaction, payload masking, cap and the payload decision. It is **the same file** in `sf-target-logging-v1` and `sf-callout-log-v1` (tested), included before `obs-target-log.js` / `obs-callout-log.js`. |
| `sf-hook-postproxy-v1` | New last step `FC-TargetLogFallback`. In the proxy fault path of proxies generated before this change, it writes a reduced target entry (endpoint, latency, fault; the backend messages are gone there). |
| `sf-target-auth-v1` | Its token call `SC-TaToken` is logged (`FC-TaCalloutLog`). The Basic client credentials are redacted and the tokens are masked by the baseline. |
| Flow hooks (`observability.standard.ts` `FLOW_HOOKS`) | `PreTargetFlowHook → sf-hook-pretarget-v1`, `PostTargetFlowHook → sf-hook-posttarget-v1`, both continueOnError. Only the Pre-proxy hook stays fail-closed (F2). The environment file, the pipeline (`obs_flow_hooks`), *What is live*, the F7 drift check and Integration Health take the four hooks from `FLOW_HOOKS`. |
| Log standard | `TARGET_LOG_SCHEMA`, `CALLOUT_LOG_SCHEMA` (allow lists, in step with the JS entry literals – tested), `LOG_LABELS`, `ALWAYS_REDACTED`, `PAYLOAD_MAX_BYTES`. `NEVER_LOGGED` was rewritten for payloads. |
| Generator | Every generated TargetEndpoint starts its DefaultFaultRule with `FC-TargetLogFault` (→ `sf-target-logging-v1`, condition `obs.target.logged != "true"`), because the Post-target hook does not run on the fault path. README rows for the target hooks and the callout rule. |
| F3 (`data.standard.ts`, `data.files.ts`) | The `A.<proxy>` entry of KVM `data-governance` gains `maskFields`: the **names** (never values) masked in logged payloads and headers. These are the last segment of each JSON path plus the header and query names of the API's mask set (at most 200). |
| Settings | Migration `022_observability_payload_logging.sql`: `payload_logging` (NULL = environment default), `payload_max_bytes`, `payload_reason`, `payload_updated_by/at`. New endpoint `PUT /observability/settings/:env/payload-logging`, SECURITY or DATA only (audited `OBSERVABILITY_PAYLOAD_LOGGING_UPDATED`). Switching it on in production needs a reason. DATA can now open the Observability page. |
| Pipeline (`ci/scripts/apigee-deploy.sh`) | `obs_payload_logging` writes the KVM `observability-config` entry `payloadLogging` = `{"enabled":…,"maxBytes":…}` from `observability/environments/<env>.json` (`payloadLogging`; `null` = leave unchanged). |
| Quality gate (`ci/scripts/quality-gates.js`) | Gate `callout`, setting `calloutLogging: off | warn | block` (default **block**). Every ServiceCallout step must be followed, later in the same step list, by a FlowCallout to `sf-callout-log-v1` whose `callout.input.name` is that policy. It applies to proxies and shared flows. Wired through the release policy page, `ci/quality-gates.json`, the portal types and the policy pull request text. |
| Error metric | `apim_error_calls` now counts `jsonPayload.logType="apim.transaction"` only (target and callout entries carry a status too). |
| Catalogue (F6) | `sf-target-logging-v1` and `sf-callout-log-v1` as PLATFORM entries (inputs, how to use). |
| Platform artifacts | Deploy order: `sf-callout-log-v1` after `sf-error-handler-v1` and before `sf-target-auth-v1`; `sf-target-logging-v1` after `sf-logging-v1`; then the hook wrappers, `sf-hook-pretarget-v1` and `sf-hook-posttarget-v1` last. |
| Portal web | Observability → **Log standard**: tabs for the three entry kinds, the service callout snippet and the always-redacted list. **Settings**: card *Target and service callout logging – payloads* (SECURITY / DATA). Release policy: *Service callout logging (F5)*. |

## 2. How a call is logged

```
Pre-proxy hook   sf-hook-preproxy-v1    trace context (X-Correlation-ID, traceparent) + F2 baseline
  ProxyEndpoint flows …  ServiceCallout SC-X → FC-CalloutLog-SC-X → sf-callout-log-v1   → apim.callout entry
Pre-target hook  sf-hook-pretarget-v1   obs.target.attempted, obs.target.name; X-Correlation-ID / traceparent on the request
  TargetEndpoint PreFlow (sf-target-auth-v1: SC-TaToken → FC-TaCalloutLog → apim.callout entry) … backend call …
  TargetEndpoint PostFlow
Post-target hook sf-hook-posttarget-v1  → sf-target-logging-v1                            → apim.target entry
Post-proxy hook  sf-hook-postproxy-v1   response header, dimensions, sf-logging-v1        → apim.transaction entry
```

Failed backend calls do not run the Post-target hook. Since [Guide 39](39-target-response-framework.md), an answer that is an error is logged by
`sf-target-response-v1` before it raises the error (field `errorCode` = the backend's code); a call without an answer (timeout, connection
failure) is logged by the fault rule:

| Where the failure ends | Who writes the target entry |
|---|---|
| TargetEndpoint fault rules of a proxy generated **after** this change | `FC-TargetLogFault` (full entry: the target request and response are still there) |
| Proxy fault path of an **older** proxy | `FC-TargetLogFallback` in `sf-hook-postproxy-v1` with `obs.target.input.scope = proxyFault`: endpoint, server, latency and fault only (`payloadNote` says why) |

`obs.target.logged` makes sure one backend call gives one entry. `obs.logged` keeps doing the same for the transaction
entry.

## 3. The entries

Field lists with types, sources and classes are on the portal page **Observability → Log standard**
(`TARGET_LOG_SCHEMA`, `CALLOUT_LOG_SCHEMA`). Both start with the same ten fields as the transaction entry (`schemaVersion`,
`logType`, `timestamp`, `correlationId`, `traceId`, `messageId`, `apiName`, `proxyRevision`, `env`, `operation`). They
end with the message fields: `requestHeaders`, `responseHeaders`, `requestBody`, `requestBodyBytes`,
`requestBodyTruncated`, `responseBody`, `responseBodyBytes`, `responseBodyTruncated`, `payloadLogged`, `payloadNote`,
`dataClass`.

| Kind | Own fields |
|---|---|
| `apim.target` | `targetEndpoint` (`target.name`), `targetServer` (`loadbalancing.targetserver`), `targetUrl` (origin + `target.basepath`; the real backend path `request.path` only with payload logging on; never a query string), `verb`, `status` (null if the backend did not answer), `latencyMs` (`target.received.end − target.sent.start`), `faultName` |
| `apim.callout` | `calloutName`, `endpoint` (`callout.input.endpoint`, else `servicecallout.<name>.target.url`, else `<request>.url`; no query, no user info), `verb`, `status`, `failed` (no response, or `servicecallout.<name>.failed`) |

Cloud Logging label `schema`: `apim-log-v1`, `apim-target-v1`, `apim-callout-v1`. All entries carry `dataClass`, so the
F3 retention sinks (filter `jsonPayload.dataClass=…`) route target and callout entries to the class's bucket too.

## 4. Redaction and masking (`obs-payload.js`)

**Headers** – names are always logged (at most 50; values cut at 512 characters):

- The value is always `***` for Authorization, Proxy-Authorization, Cookie, Set-Cookie, X-API-Key and apikey, and for
  every name matching `passw|secret|token|api[-_]?key|authori[sz]ation|cookie|credential|session|signature|private[-_]?key|assertion`
  or listed in the API's `maskFields`.
- The value is always `***` for client IP headers (`CLIENT_IP_HEADERS`: X-Forwarded-For, Forwarded, X-Real-IP,
  True-Client-IP, X-Client-IP, X-Cluster-Client-IP, CF-Connecting-IP, Fastly-Client-IP, X-Original-Forwarded-For,
  X-Envoy-External-Address), also with payload logging on. A raw client IP is never logged; the transaction entry keeps
  only the salted hash (`clientIpHash`).
- **Without payload logging**, only *technical* header values are logged: content type and length, accept, caching,
  date, host, user agent, correlation and trace ids, rate limits and similar. Any other value is `[not logged]`, because
  a custom header can hold personal data the API did not classify.

**Payloads** – only when `decide()` allows it:

| Condition | Result |
|---|---|
| `payloadLogging` missing, invalid or `enabled: false` | not logged – `payloadNote` "payload logging is off in this environment" |
| data class RESTRICTED | not logged, ever |
| CONFIDENTIAL and the `A.<proxy>` entry has no `maskFields` (registered before this change) | not logged until the next data governance deployment |
| not registered (class null) | logged with the credentials baseline only |
| otherwise | logged, masked |

The body is masked by content type:

- **JSON:** every key (at any depth) that is in the baseline, in `maskFields` or looks like a credential becomes `***`.
  The JSON is then re-serialised.
- **Form (`x-www-form-urlencoded`):** the same, by parameter name.
- **XML:** the same, by element and attribute local name.
- **Anything else:** `[not logged: content type …]`. Invalid JSON gives `[not logged: invalid JSON]`.

Masking runs **before** the cap (`maxBytes`, 256–32768, default 8192 characters), so a cut never exposes a masked
value. `…BodyBytes` is the size of the original body.

Baseline names (tested against F3 `BASELINE_MASK`): `access_token`, `apikey`, `authorization`, `client_secret`,
`code_verifier`, `cookie`, `id_token`, `password`, `proxy-authorization`, `refresh_token`, `set-cookie`, `x-api-key`.

`sf-callout-log-v1` refuses message variables starting with `private.`: they are never read for logging.

## 5. Settings and roles

| Setting | Who | Where it goes |
|---|---|---|
| Payload logging on / off, limit per body, reason | SECURITY, DATA (ADMIN) – own endpoint, audited; production on needs a reason of 10+ characters | `observability/environments/<env>.json` `payloadLogging` → KVM `observability-config` / `payloadLogging` with the next observability deployment |
| Flow hooks ATTACH / DETACH / LEAVE (now four hooks) | OPS, ARCHITECT | as before |
| Gate `calloutLogging` | ARCHITECT (Release policy) | `ci/quality-gates.json` |
| `maskFields` | DATA (data governance deployment) | KVM `data-governance` `A.<proxy>` |

OPS and ARCHITECT cannot change payload logging. SECURITY and DATA cannot change the other settings. Both share the
settings version (optimistic locking). The change takes effect only after OPS / ARCHITECT run an observability
deployment of the environment.

## 6. Rollout (non-production first)

Every step that changes Apigee, the APIM repository or Jenkins needs the usual explicit OK.

0. Prerequisite (once per Apigee org, Guide 13 section 8.1): the proxy runtime SA has `roles/logging.logWriter`, and the
   Apigee service agent `service-<PROJECT_NUMBER>@gcp-sa-apigee.iam.gserviceaccount.com` has
   `roles/iam.serviceAccountTokenCreator` on the proxy runtime SA. Without the second grant **no** F5 entry reaches Cloud
   Logging and nothing reports it (eval, 2026-12-22).

1. Merge the portal change and restart the portal API. Migration 022 runs; eval reads "payloads logged" (environment default).
2. `npm run bootstrap:apim` (or Admin → Integration Health) commits the four new bundles and the changed
   `sf-hook-postproxy-v1` / `sf-target-auth-v1` / `ci/scripts/*` / `ci/quality-gates.json` to the APIM repository.
   Merge the pull request.
3. Deploy the platform artifacts in the order of `PLATFORM_ARTIFACTS`: `sf-callout-log-v1`, `sf-target-auth-v1` (new
   revision), `sf-target-logging-v1`, `sf-hook-postproxy-v1` (new revision), `sf-hook-pretarget-v1`, `sf-hook-posttarget-v1`.
4. DATA: run a data governance deployment per environment, so every `A.<proxy>` entry gets `maskFields` (the drift check
   shows the entries as outdated until then).
5. SECURITY / DATA: confirm or change payload logging per environment (Observability → Settings → payloads card).
6. OPS: observability deployment per environment. It writes `payloadLogging` and attaches the Pre- and Post-target hooks.
   *What is live* must show four hooks attached and all nine F5 shared flows deployed.
7. ARCHITECT: Release policy → *Service callout logging* (block by default) → Save → Publish gate settings. Merge the
   pull request into the base and the default branch.
8. Verify: call an API in eval, then Find a call. Expect one `apim.transaction`, one `apim.target` and, for an API with
   backend authentication, one `apim.callout` entry for the token call (token `***`).
9. Proxies get `FC-TargetLogFault` with their next development request (regeneration). Until then their failed backend
   calls are logged by the fallback (reduced entry).

Production: the same with the `release-prod` jobs. Payload logging stays off unless SECURITY / DATA record a reason.

## 7. Rollback

| Problem | Action |
|---|---|
| Payloads must stop now | SECURITY / DATA switch payload logging off → OPS observability deployment (KVM entry `enabled:false`). Entries continue without bodies. Existing entries: delete them in Cloud Logging or let the class retention expire them. |
| Target entries must stop | OPS detaches `PreTargetFlowHook` / `PostTargetFlowHook` in Apigee (environment → Flow hooks), or sets the flow hook mode to LEAVE and removes them by hand. DETACH in the portal removes **all** F5 hooks, including the Pre-proxy hook with the F2 baseline: do not use it for this. Generated fault rules keep logging failed backend calls; that is harmless, or redeploy the previous proxy revision. |
| A team cannot deliver because of the gate | ARCHITECT sets `calloutLogging` to `warn` and publishes the gate settings. |
| `sf-target-auth-v1` misbehaves | Redeploy its previous revision (the callout log is the only change). |

Every F5 policy is continueOnError. A failure in the logging flows (KVM, JavaScript, Cloud Logging) never fails a call.

## 8. Limits and things to verify in the pilot

- The Post-target hook runs **after** the TargetEndpoint PostFlow. Response mediation in the target PostFlow is
  therefore visible in the logged response.
- `target.name`, `loadbalancing.targetserver`, `request.path` in the target response flow, `servicecallout.<name>.failed`
  and `<message>.headers.names` were chosen from the Apigee X flow variable reference. Check them in the first eval call
  (fields null where a variable is missing).
- Service callouts carry no latency field: Apigee gives no per-callout timing variable.
- Header values with several occurrences use `<message>.header.<name>.values.string`.
- One Cloud Logging entry is at most 256 KB. Two bodies at the 32 KB maximum plus headers stay well below.
- `bytes` counts characters (JavaScript string length), not UTF-8 bytes.
- Cloud Logging writes are asynchronous: a refused write (missing permission) is not visible in Debug, in fault
  variables or in the response. If Debug shows `ML-TargetLog` / `ML-CloudLogging` executed but Logs Explorer stays empty,
  check the IAM prerequisite in section 6, step 0.

## 9. Files

`templates/apim-repo/sharedflows/sf-target-logging-v1/**`, `sf-callout-log-v1/**`, `sf-hook-pretarget-v1/**`,
`sf-hook-posttarget-v1/**`, `sf-hook-postproxy-v1/sharedflowbundle/{sharedflows/default.xml,policies/FC-TargetLogFallback.xml}`,
`sf-target-auth-v1/sharedflowbundle/{sharedflows/default.xml,policies/FC-TaCalloutLog.xml}`, `ci/scripts/quality-gates.js`,
`ci/quality-gates.json`, `ci/scripts/apigee-deploy.sh` · `services/portal-api/src/modules/observability/*`,
`generator/{flowPlan,proxyGenerator,readmeGenerator}.ts`, `data/{data.standard,data.files}.ts`, `releases/*`,
`patterns/patterns.standard.ts`, `platform/platform.artifacts.ts`, `db/migrations/022_observability_payload_logging.sql` ·
`tests/targetCalloutLogging.test.ts` · `apps/portal-web/src/pages/observability/ObservabilityPage.tsx`,
`pages/releases/ReleasePolicyPage.tsx`, `types.ts`, `api/index.ts`, `App.tsx`, `layout/AppLayout.tsx`.
