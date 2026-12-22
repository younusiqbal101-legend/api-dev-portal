# Guide 36 – Target and service callout logging: what each role does

Every API call now leaves up to three kinds of log entries, all with the same **correlation id**:

| Entry | One per | Holds |
|---|---|---|
| Transaction (`apim.transaction`) | call | as before: status, app, error code, latencies … |
| Backend call (`apim.target`) | call to the backend | target endpoint, target server, backend URL, headers, status, latency, fault, bodies when payload logging is on |
| Service callout (`apim.callout`) | ServiceCallout | callout name, endpoint, headers, status, failed, bodies when payload logging is on |

Credentials (Authorization, cookies, API keys, tokens, secrets, passwords) are always `***`. Bodies are logged only when
payload logging is on for the environment. They are always masked with the API's data governance mask set and cut at
the limit. They are never logged for RESTRICTED APIs. How it works: [Guide 35](35-target-callout-logging-framework.md).

---

## 1. API developer (DEVELOPER)

**Backend calls** are logged without any work from you: the Pre- and Post-target flow hooks do it for every proxy.
Proxies generated from now on also log failed backend calls from their TargetEndpoint fault rules.

**Service callouts** need one step from you. Right after every ServiceCallout, in the same flow, add a FlowCallout to
`sf-callout-log-v1`. Copy it from **Observability → Log standard → Service callouts – add the log step**:

```xml
<FlowCallout continueOnError="true" enabled="true" name="FC-CalloutLog-SC-GetCustomer">
  <SharedFlowBundle>sf-callout-log-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="callout.input.name">SC-GetCustomer</Parameter>          <!-- the ServiceCallout's name -->
    <Parameter name="callout.input.request">customerRequest</Parameter>      <!-- its <Request variable="…"> -->
    <Parameter name="callout.input.response">customerResponse</Parameter>    <!-- its <Response> -->
  </Parameters>
</FlowCallout>
```

```xml
<Step><Name>SC-GetCustomer</Name></Step>
<Step><Name>FC-CalloutLog-SC-GetCustomer</Name></Step>
```

- Keep the same condition on both steps.
- Optional `callout.input.endpoint`: the URL to log when the ServiceCallout sets it some other way than in
  `<URL>` / `servicecallout.<name>.target.url`.
- Never pass a `private.*` variable: it is refused, so nothing would be logged.
- The pipeline's quality gate **callout** fails the build when a ServiceCallout has no such step after it (setting
  `calloutLogging`, block by default). The message names the file and the policy.
- Pass `X-Correlation-ID` on to the service you call (`{obs.correlationId}`), so its logs can be joined too.
- Do not write MessageLogging or JavaScript logging of requests, responses or callouts yourself. The reviewer refuses it.

**Reading the logs:** Observability → Find a call → correlation id → *Open in Logs Explorer*. Filter one kind with
`jsonPayload.logType="apim.target"` (or `apim.callout`). `payloadNote` tells you why a body is missing.

## 2. Development reviewer (REVIEWER)

- Every ServiceCallout in the bundle is followed by `FC-CalloutLog-…` with the right `callout.input.name`. The gate
  checks it too.
- No hand-written MessageLogging, DataCapture or logging JavaScript (the F6 catalogue lists `sf-target-logging-v1` and
  `sf-callout-log-v1` as what replaces them).
- Generated TargetEndpoints contain `FC-TargetLogFault` first in their fault rules: do not remove it.

## 3. Security (SECURITY) and data governance (DATA)

You decide **payload logging** per environment: Observability → **Settings** → card *Target and service callout logging –
payloads*.

| | Default | Recommendation |
|---|---|---|
| Non-production | on, 8,192 characters per body | keep on for the pilot and integration testing; switch off when the environment holds real personal data |
| Production | off | switch on only for a time-boxed investigation; a reason (incident, agreed pilot) is required and audited; switch it off afterwards |

- The change takes effect with the next observability deployment (ask OPS / the architects). The card shows who
  changed it last.
- What is masked does not depend on this switch. Credentials are always `***`; payload fields marked `x-pii` or
  classified CONFIDENTIAL / RESTRICTED are `***`; RESTRICTED APIs never log bodies.
- **DATA:** after this change, run a **data governance deployment** in every environment. It adds `maskFields` (field
  names only) to each API's `A.<proxy>` entry. Until then CONFIDENTIAL APIs log no bodies, and the drift check shows
  their entries as outdated.
- **DATA:** target and callout entries carry `dataClass`, so they go to the same retention bucket as the API's
  transaction entries.
- **SECURITY:** the token call of `sf-target-auth-v1` is now logged. The client credentials header is `***` and the
  tokens in the response are `***`. Check one entry in eval.

## 4. Architect (ARCHITECT)

- **Release policy → Service callout logging (F5):** block (default), warn or off. Save, then *Publish gate settings*,
  and merge the pull request into the base and the default branch.
- Own the four new shared flows (catalogue entries `sf-target-logging-v1`, `sf-callout-log-v1`). Changing a log schema
  is a new version (`apim-target v2` …), decided with SECURITY and DATA.
- During the rollout, deploy the platform artifacts in the documented order ([Guide 35, section 6](35-target-callout-logging-framework.md#6-rollout-non-production-first)).

## 5. Operations (OPS)

0. Once per Apigee org: check the logging prerequisite – the Apigee service agent has `roles/iam.serviceAccountTokenCreator`
   on the proxy runtime SA ([Guide 35, section 6](35-target-callout-logging-framework.md#6-rollout-non-production-first), step 0).
   Without it no entry reaches Cloud Logging and nothing reports an error.
1. Deploy the platform artifacts: `sf-callout-log-v1`, `sf-target-auth-v1`, `sf-target-logging-v1`,
   `sf-hook-postproxy-v1`, `sf-hook-pretarget-v1`, `sf-hook-posttarget-v1` (Admin → Integration Health → Platform artifacts).
2. Run an **observability deployment** per environment (Observability → Deployments). It attaches the Pre- and Post-target
   hooks and writes the payload logging setting.
3. **What is live** shows four flow hooks and nine F5 shared flows. All must be green.
4. Troubleshooting a backend problem: Find a call → the `apim.target` entry shows the target server, the URL, the status,
   the latency and the fault (`GatewayTimeout`, `ErrorResponseCode` …). With payload logging on, it also shows the
   masked bodies.
5. Rollback of target logging only: detach the two target hooks in Apigee. Do **not** use DETACH in the portal, which
   also removes the Pre-proxy hook with the security baseline ([Guide 35, section 7](35-target-callout-logging-framework.md#7-rollback)).

## 6. Tester (TESTER) and product owner (PRODUCT_OWNER)

- With payload logging on in a test environment, the `apim.target` entry of a failed test shows what the gateway sent
  and what the backend answered (masked). Attach the correlation id to the defect, never the body.
- Nothing changes in your journeys.

## 7. Pilot checklist (eval)

- [ ] IAM prerequisite: runtime SA has `roles/logging.logWriter`; Apigee service agent has `roles/iam.serviceAccountTokenCreator` on the runtime SA
- [ ] Portal restarted (migration 022), Observability → Log standard shows three entry tabs
- [ ] Platform artifacts deployed in order; *What is live*: four hooks, nine shared flows
- [ ] Data governance deployment run (`maskFields` in `A.<proxy>`)
- [ ] Payload logging confirmed by SECURITY / DATA for eval
- [ ] One call: `apim.transaction` + `apim.target` with the same correlation id; Authorization and X-Forwarded-For `***`
- [ ] An API with backend authentication: `apim.callout` for `SC-TaToken`, `access_token` `***`
- [ ] A CONFIDENTIAL API: its `x-pii` fields `***` in `requestBody` / `responseBody`
- [ ] A backend timeout: `apim.target` with `status` null and `faultName`
- [ ] A bundle with an unlogged ServiceCallout fails the gate **callout**
- [ ] Variables checked in the first entries ([Guide 35, section 8](35-target-callout-logging-framework.md#8-limits-and-things-to-verify-in-the-pilot))
