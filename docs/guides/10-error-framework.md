# Guide 10 – Error framework (shared flow, error catalogue, deployments)

The error framework gives every proxy the same, localised error response. Error definitions are managed in the portal, reviewed, tracked per APIM task and deployed into an environment **KVM** by a Jenkins pipeline. At runtime, the shared flow **`sf-error-handler-v1`** reads that KVM.

```
 Portal (designer / developer)            APIM repo + Jenkins                  Apigee X (each environment)
 ─────────────────────────────            ───────────────────                  ───────────────────────────
 Error Systems ─┐                         errors/sets/<set>.json               KVM "error-catalog"
 Error Catalogue├─▶ review ─▶ Deploy ─▶   apigee-errors-<set>  ───────────▶   PAYMENTS.E1001 = {json}
 Task Tracking ─┘   (APPROVED)            release-prod/apigee-errors-<set> (manual)    PAYMENTS.DEFAULT, GLOBAL.DEFAULT
                                                                                       ▲
                                                           proxy FaultRule ─▶ sf-error-handler-v1
```

---

## 1. Runtime: the shared flow `sf-error-handler-v1`

### 1.1 Inputs

Set the inputs with FlowCallout `<Parameters>`. All inputs use the `errfw.` prefix, because `error.` is reserved by Apigee.

| Variable | Required | Meaning |
|---|---|---|
| `errfw.input.system` | yes | Error system, e.g. `PAYMENTS` |
| `errfw.input.code` | yes | Error code, e.g. `E1001`, or the backend's own error code |
| `errfw.input.httpStatus` | no | HTTP status to use when overriding the default |
| `errfw.input.message` | no | Error description, e.g. the backend's description. Used when overriding, or returned as is when the error has *Return actual error description* on |
| `errfw.input.reason` | no | Error reason to use when overriding |
| `errfw.input.language` | no | `en`, `hi`, … If empty, the first language of the `Accept-Language` header is used |
| `errfw.input.override` | no | `true`: when the code is **not** in the catalogue, the input values replace the default error's values |
| `errfw.input.raise` | no | `true` when called from a request or response flow (raises a fault). Leave it empty when called from a FaultRule (sets the response). |

### 1.2 Lookup and result

1. **`<SYSTEM>.<CODE>`** is found: that error is returned with its own HTTP status. A catalogue error is **never** overridden.
2. Otherwise **`<SYSTEM>.DEFAULT`**, then **`GLOBAL.DEFAULT`**. If `errfw.input.override = true`, any input code, status, message and reason that was supplied replaces the default's value.
3. If the KVM is missing or unreadable, a built-in `500 INTERNAL_ERROR` is returned. Error handling itself never fails.

**Language selection:** the input language, then its base language (`hi-IN` → `hi`), then the error's default language, then `en`, then the first available language.

**Returning the backend's code and description.** Two settings per error (Error editor → *Backend error details for the API consumer*), stored in the KVM value as `returnActualCode` / `returnActualMessage`:

| Setting | Effect on the response |
|---|---|
| *Return actual error code* | `code` is `errfw.input.code` exactly as passed (not upper-cased), instead of the catalogue code |
| *Return actual error description* | `message` is `errfw.input.message` (max. 1000 characters), instead of the catalogue message. If no description was passed, the catalogue message is used |

HTTP status and `reason` always come from the catalogue, and so does the error system in the logs. The settings belong to the error that was resolved, so they also work on `SYSTEM.DEFAULT` and `GLOBAL.DEFAULT` (e.g. `CORE.DEFAULT` with *Return actual error code* on returns every unknown core-banking code as passed). They never apply to the built-in 500. Entries deployed before these settings existed behave as if both were off.

```xml
<!-- backend failed: map it to CORE.BACKEND_FAILURE (502), show the consumer the backend's code and text -->
<FlowCallout name="FC-ErrorBackend">
  <SharedFlowBundle>sf-error-handler-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="errfw.input.system">CORE</Parameter>
    <Parameter name="errfw.input.code" ref="backend.error.code"/>
    <Parameter name="errfw.input.message" ref="backend.error.description"/>
  </Parameters>
</FlowCallout>
```

KVM entries are cached for 5 minutes (`ExpiryTimeInSecs`), so a newly deployed catalogue is live within 5 minutes.

**Response:**

```json
HTTP/1.1 404 Not Found
Content-Language: en
X-Correlation-ID: 3f6c…

{"code":"E1001","message":"The payment does not exist.","reason":"PAYMENT_NOT_FOUND","APIMsgRefId":"8b1f…","timestamp":"2026-12-30T10:05:07.089Z"}
```

The body always has exactly these five fields. `APIMsgRefId` is the message id of the call, the same value as the header `X-APIMsgRefId`. `timestamp` is the time of the error in UTC. The error system and the correlation id are not in the body: they are in the output variables, the logs and the header `X-Correlation-ID`. Since when and why: [Guide 43](43-error-object-framework.md).

**Output variables:**

| Variable | Values |
|---|---|
| `errfw.result.source` | `CATALOG`, `SYSTEM_DEFAULT`, `GLOBAL_DEFAULT` or `BUILT_IN` |
| `errfw.result.overridden` | `true` / `false` |
| `errfw.result.actualCode` / `errfw.result.actualMessage` | `true` when the passed code / description was returned |
| `errfw.result.code` | The returned error code |
| `errfw.result.language` | The language used |
| `errfw.result.version` | The catalogue version of the entry |

### 1.3 Using it in a proxy

**In a FaultRule**, mapping an Apigee fault to a catalogue error:

```xml
<!-- proxies/default.xml -->
<FaultRules>
  <FaultRule name="invalid-token">
    <Condition>fault.name = "InvalidAccessToken" or fault.name = "access_token_expired"</Condition>
    <Step><Name>FC-ErrorAuth</Name></Step>
  </FaultRule>
</FaultRules>
<DefaultFaultRule name="all">
  <AlwaysEnforce>true</AlwaysEnforce>
  <Step><Name>FC-ErrorDefault</Name></Step>
</DefaultFaultRule>
```

```xml
<!-- policies/FC-ErrorAuth.xml -->
<FlowCallout name="FC-ErrorAuth">
  <SharedFlowBundle>sf-error-handler-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="errfw.input.system">AUTH</Parameter>
    <Parameter name="errfw.input.code">A0001</Parameter>
  </Parameters>
</FlowCallout>
```

**In a request flow**, for a business check that should stop processing:

```xml
<Step>
  <Name>FC-ErrorAmountInvalid</Name>
  <Condition>request.formparam.amount LesserThanOrEquals 0</Condition>
</Step>
```

```xml
<FlowCallout name="FC-ErrorAmountInvalid">
  <SharedFlowBundle>sf-error-handler-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="errfw.input.system">PAYMENTS</Parameter>
    <Parameter name="errfw.input.code">E1002</Parameter>
    <Parameter name="errfw.input.raise">true</Parameter>
    <!-- used only if PAYMENTS.E1002 is not deployed yet -->
    <Parameter name="errfw.input.override">true</Parameter>
    <Parameter name="errfw.input.httpStatus">422</Parameter>
    <Parameter name="errfw.input.reason">AMOUNT_INVALID</Parameter>
    <Parameter name="errfw.input.message">The payment amount must be positive.</Parameter>
  </Parameters>
</FlowCallout>
```

**Backend error codes:** extract the backend's code (ExtractVariables) into a variable, then use `<Parameter name="errfw.input.code" ref="backend.error.code"/>` so each backend code maps to its own catalogue entry.

### 1.4 KVM format

* KVM: **`error-catalog`**, environment scope (portal setting `ERROR_KVM_NAME`; it must match `mapIdentifier` in the shared flow).
* Key: `SYSTEM.CODE` in upper case.
* Value: a JSON string, at most 8 KB.

```json
{"errorSystem":"PAYMENTS","errorCode":"E1001","httpStatusCode":404,"defaultLanguage":"en",
 "messages":{"en":{"reason":"PAYMENT_NOT_FOUND","message":"The payment does not exist."},
             "hi":{"reason":"PAYMENT_NOT_FOUND","message":"भुगतान मौजूद नहीं है।"}},
 "returnActualCode":false,"returnActualMessage":false,"version":3}
```

---

## 2. Portal pages

All pages are under the menu group **Error framework**.

| Page | Who | What |
|---|---|---|
| **Error Systems** | Designer, developer (view: reviewers, security) | Add, edit, deactivate or delete error systems such as `PAYMENTS`. The system is picked from this list in the editor, never typed in. `GLOBAL` is built in. |
| **Error Catalogue** | All of the above | Search by text (description, reason, key, notes) and by system, code, status, HTTP status, proxy, APIM task, tag and language, in any combination |
| **New / Edit error** | Designer, developer | System, code, HTTP status, messages per language (reason + message), default language, return actual error code / description, proxies (several), tags, APIM task, notes |
| **Error detail** | All | Messages, KVM entry, which version is live in each environment, full history. Reviewer actions: approve, request changes, deprecate. |
| **Task Tracking** | All | Per APIM task: which errors it **introduced** and which it **modified or deprecated**, with field-level changes |
| **Error Deployments** | Designer, developer deploy; reviewers view | Select errors, preview, choose the environment, deploy, follow progress; check what is live in an environment |

### 2.1 No duplicates

* The key `SYSTEM.CODE` is **unique**, enforced by the database. Saving a duplicate fails with `409 DUPLICATE_ERROR_KEY`.
* While you type, the editor:
  * shows whether the key is **available**,
  * lists **similar existing errors** (matching words in message, reason and key),
  * warns if the **same reason** is already used in that system.
* Search the catalogue first. If an error with the same meaning exists, reuse it and add your proxy to its **Proxies** list instead of creating a new one.

### 2.2 Lifecycle and review

```
DRAFT ─submit─▶ SUBMITTED ─approve─▶ APPROVED ─edit─▶ DRAFT (version+1)
                     └─request changes─▶ REJECTED ─edit─▶ DRAFT
any ─deprecate (reviewer)─▶ DEPRECATED
```

* Only **APPROVED** versions are deployed. When an approved error is edited, the approved version stays deployable until the new version is approved; this shows as a *pending change* or *newer draft*.
* Reviewers (REVIEWER, APPROVER) cannot approve their own change.
* Every change needs an **APIM task**. That is how Task Tracking knows what each task introduced or modified.
* System and code cannot change after creation. To rename, deprecate the old error and create a new one.
* `GLOBAL.DEFAULT` is created automatically and cannot be deprecated.

---

## 3. Deployment

### 3.1 Selecting errors

Combine any of these criteria. Different criteria are combined with AND; several values of one criterion with OR.

| Criterion | Example |
|---|---|
| Proxy | `orders-v1` |
| APIM task | `APIM-1234` (errors created or changed in that task) |
| Tag | `payments` |
| Error system | `PAYMENTS` |
| Specific keys | `PAYMENTS.E1001, PAYMENTS.E1002` |
| Text | words in the message or reason |

* **Include default errors** (on by default) adds `SYSTEM.DEFAULT` of every selected system plus `GLOBAL.DEFAULT`.
* Deprecated errors in the selection are **removed** from the KVM.
* Errors that were never approved are listed as *not included*.

### 3.2 Set and pipeline names

The selection gives the set its name, and the files and jobs are named after the set:

| Selection | Set name | Repo file | Jenkins jobs |
|---|---|---|---|
| one proxy | `proxy-orders-v1` | `errors/sets/proxy-orders-v1.json` | `apigee-errors-proxy-orders-v1` (portal), `release-prod`, `release-nonprod` (manual) |
| one APIM task | `task-apim-1234` | `errors/sets/task-apim-1234.json` | `apigee-errors-task-apim-1234`, … |
| one tag | `tag-payments` | … | `apigee-errors-tag-payments`, … |
| one system | `system-payments` | … | `apigee-errors-system-payments`, … |
| specific keys | `codes-<hash>` | … | `apigee-errors-codes-<hash>`, … |
| nothing (full export) | `all` | `errors/sets/all.json` | `apigee-errors-all`, … |
| several criteria | `custom-<hash>` | … | … |

You can type a different set name before deploying. The portal also writes one readable file per error, `errors/catalog/<SYSTEM>/<CODE>.json`, for code review.

### 3.3 Environments

* **Non-production** (`APIGEE_NONPROD_ENVS`, default dev and sandbox). The portal:
  1. commits the set to branch `portal/errors-<set>` and opens a pull request,
  2. creates or updates the jobs,
  3. runs `apigee-errors-<set>` with `APIGEE_ENV=<env>`,
  4. reads the KVM back from Apigee and checks that every entry holds the deployed version,
  5. updates *Live in environments* on each error.
* **Production.** The portal commits the set, creates `release-prod/apigee-errors-<set>` and marks the deployment **AWAITING_MANUAL**. Then:
  1. merge the pull request into the default branch,
  2. run the `release-prod` job in Jenkins (default branch only, with an approval step; see Guide 09),
  3. click **Check what is live → prod**.

  The portal can read production only if `APIGEE_PROD_ENV` is set in the portal and production is in the same Apigee org.
* **Check what is live** reads the KVM of an environment and reports which errors are:
  * in sync with the approved version,
  * outdated,
  * approved but not deployed,
  * in the KVM but unknown to the portal.

The pipeline writes and updates only the entries in the set and deletes only the keys in its `remove` list. Other keys in the KVM are left alone, so sets for different proxies or tasks can share one KVM.

---

## 4. Setup checklist

| Item | Where |
|---|---|
| Migration `009_error_catalog.sql` (runs on start) | portal |
| `npm run bootstrap:apim` again. Merge the PR: it adds `sf-error-handler-v1`, `ci/Jenkinsfile.errors` and the `errors` support in `ci/scripts/apigee-deploy.sh`. | portal server, GitHub |
| Deploy `sf-error-handler-v1` to each non-production environment: **Admin → Integration Health → Platform artifacts** (or `npm run bootstrap:apim -- --deploy`) | portal (admin) |
| Deploy the set `all` once per environment, so `GLOBAL.DEFAULT` exists everywhere | Error Deployments |
| Production: run `release-prod/apigee-sharedflow-sf-error-handler-v1`, then `release-prod/apigee-errors-all` (both manual, default branch, approval step; Guide 09) | Jenkins |
| Test a changed `sf-error-handler-v1` from a feature branch: `release-nonprod/apigee-sharedflow-sf-error-handler-v1` with `BRANCH=<branch>`, `TARGET_ENV=<non-prod env>` | Jenkins |
| `ERROR_KVM_NAME` (default `error-catalog`), optional `APIGEE_PROD_ENV` / `APIGEE_PROD_ORG` for production verification | portal `.env` |
| The Jenkins deployer service account already has `roles/apigee.environmentAdmin`, which covers KVM entries. For **Check what is live**, `portal-api` needs `apigee.keyvaluemapentries.list` (add `roles/apigee.environmentAdmin` or a custom role with that permission). | GCP |
