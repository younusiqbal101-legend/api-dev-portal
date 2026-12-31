# Guide 39 – Target response handling: what changed and how it works

What happens after a backend has answered is now decided in one place, for every target endpoint of every generated proxy:

1. **Captured in the portal.** With the target details, the development request records the format of the backend's answers
   (JSON, XML, SOAP or other), the HTTP status codes that mean success, for XML and SOAP the error object or status field of the
   payload, and where the error code, description and system stand.
2. **Checked by a shared flow.** `sf-target-response-v1` reads these rules from the KVM `target-responses` and decides *success* or
   *error*. A success goes back to the consumer as it is: status, headers and payload untouched.
3. **Errors through the error framework.** An error is raised through `sf-error-handler-v1`. The consumer always gets the standard
   error object, with the backend's code and description, and never the backend's own error body.

Steps per role are in [Guide 40](40-target-response-user-guide.md). The error framework is described in
[Guide 10](10-error-framework.md), target endpoints per resource in [Guide 33](33-resource-targets-traffic-framework.md).

---

## 1. What consumers will notice

This changes the answers of a proxy **when it is generated again**. Proxies that are already deployed stay as they are until then.

| Backend answers | Before | Now |
|---|---|---|
| success status, normal payload | returned as it is | the same |
| 400, 403, 404, 409, 422 … | the backend's own error body was passed through | same status, **standard error object** |
| 401 or 407 | passed through | status for backend failures (502): the backend refused the gateway's credentials, not the consumer's |
| 500, 503 … | 502 with a generic text | 502 (or the configured status) with the backend's code and description |
| 200 with a SOAP Fault, a filled error object or a failed status field | returned as a success | standard error object, 502 unless the catalogue says otherwise |

Tell the consumers of an existing API before its proxy is generated again if they read the backend's 4xx error bodies.

## 2. What changed at a glance

| Area | Change |
|---|---|
| Development request | `target.response`, `targetServers[].response`, `resources[].target.response` (section 3). All optional: older requests stay valid and get the defaults |
| New module `modules/targetresponse` | The standard (defaults, field syntax, checks, KVM value), the schema, and the check that the error system exists and is active |
| Portal web | Step **Targets**: section *Backend response*; *Own rules* per additional target server and per resource. Request details show the rules; one new item in the review checklist |
| New shared flow | `sf-target-response-v1` (`tresp-check.js` is the only implementation of the decision) |
| Generator | `FC-TargetResponse-<endpoint>` as the first response step of **every** TargetEndpoint, `default` included. `success.codes` lets every status reach it. The FaultRule `backend-error` and the policy `AM-Error-Backend` are gone |
| Generic fault handling | `AM-Error-Default` runs only when no framework has built an answer yet (`errfw.result.source = null`), so it never replaces the error object of a shared flow |
| KVM files | `kvms/<env>/framework/<proxy>/target-responses.json` for dev and every release environment, always with the same content |
| Pipelines | `config-check.js` refuses a proxy release when its entry is missing for the environment. `apigee-deploy.sh` (`release-prod` / `release-nonprod` jobs) now also applies the KVM files under `framework/` (section 6) |
| Target log (F5) | New field `errorCode`: the backend's code when the answer was an error |
| Error catalogue | Migration `026_target_response.sql`: error system `BACKEND` with `DEFAULT` and `UNEXPECTED_RESPONSE` |
| Documentation | Generated README and the Confluence developer pages (Southbound and Mediation) list the rules of every endpoint |
| Roles | No new role |

## 3. The rules

| Field | Used for | Default |
|---|---|---|
| `format` | JSON, XML, SOAP, OTHER | JSON |
| `successCodes` | HTTP status codes that mean success (200–399) | 200, 201, 202, 204 |
| `errorObject` | XML, SOAP: element that is present and filled only when the call failed | – |
| `statusField` + `successValues` | XML, SOAP: element or attribute with the result, and its values that mean success (upper / lower case is ignored) | – |
| `error.code`, `error.message`, `error.system` | where the error's code, description and system stand | – |
| `errorSystem` | error system of the catalogue when the payload names none | `BACKEND` |
| `errorStatus` | status for the consumer when the backend's cannot be passed on | 502 |

**Fields**

| Format | Notation |
|---|---|
| JSON | a name at any depth (`errorCode`, the one nearest to the root counts), or a path from the root: `$.error.code`, `$.errors[0].code` |
| XML, SOAP | an element at any depth (`errorCode`), a path from the root (`/Envelope/Body/result/code`), or an attribute (`@code`, `/result/@code`). Namespace prefixes are allowed and ignored |

**Which rules apply:** those of the resource, else those of its target server, else those of the default target. The nearest level
applies completely; levels are never mixed.

**Checks at submit:** at least one success code; fields in the right notation; a status field needs success values; XML needs an
error object or a status field (SOAP does not, because the Fault is a standard); the error system must be active in the catalogue.

## 4. The decision

```
                       HTTP status in the success list?
                         no │                 │ yes
                            ▼                 ▼
                          ERROR      JSON / OTHER → SUCCESS
                                     XML / SOAP   → no payload                       → SUCCESS
                                                    not XML / no SOAP envelope       → ERROR
                                                    SOAP Fault                       → ERROR
                                                    error object present and filled  → ERROR
                                                    status field: other value, or missing → ERROR
                                                    otherwise                        → SUCCESS
```

What an error contains:

| Part | Value |
|---|---|
| system | the value of the error system field, else the configured error system |
| code | the value of the error code field; SOAP: else the Fault's code (`soap:Server` → `Server`); else `HTTP_<status>`, the status field's value, `BACKEND_ERROR` or `UNEXPECTED_RESPONSE` |
| description | the value of the error description field; SOAP: else the Fault's text. At most 500 characters |
| status | a backend 4xx keeps its status, except 401 and 407; everything else gets `errorStatus` |

The error framework then looks up `<SYSTEM>.<CODE>`:

* **In the catalogue:** the entry decides status, reason and message, in the consumer's language.
* **Not in the catalogue:** the values above are returned, with the message of `<SYSTEM>.DEFAULT` when the backend gave no description.

```json
{ "code": "E1001", "message": "No such account", "reason": "NOT_FOUND", "APIMsgRefId": "…", "timestamp": "2026-12-30T10:05:07.089Z" }
```

## 5. Runtime

```
TargetEndpoint response PreFlow
  FC-TargetResponse-<endpoint>   parameters: proxy name, endpoint name
    └ sf-target-response-v1
        KVM-TrespGetRules        KVM target-responses, key = proxy name, cached 2 minutes
        JS-TrespCheck            decision and error values
        FC-TrespLog      on error: sf-target-logging-v1 (the Post-target hook does not run after a fault)
        FC-TrespRaise    on error: sf-error-handler-v1, raises the fault
```

* **No entry in the KVM, or an unreadable one:** the built-in rules (equal to the portal's defaults) apply, so an error status is
  never returned as a success. `tresp.warning` is `NO_RULES` or `INVALID_RULES`.
* **Security.** The payload is only read: it is never copied to a variable or logged. Descriptions that look like a stack trace, a
  database error or a file path are dropped. A DOCTYPE is refused and no external or custom entity is expanded.
* **Limits.** The first 2 million characters of a payload are read. The scan is one forward pass; 2 MB took about 60 ms in Node.js on
  the portal machine. The time on the Apigee runtime has not been measured yet (US-3307).
* **JSON success answers are not read at all.** For XML and SOAP every answer is read, because the payload decides.
* A target without an answer (timeout, connection failure) still runs the DefaultFaultRule as before.

KVM entry (key = proxy name; `endpoints` holds only those that differ from `default`):

```json
{ "default":   { "format": "JSON", "success": [200, 201], "error": { "code": "$.error.code" }, "system": "BACKEND", "errorStatus": 502 },
  "endpoints": { "createAccount": { "format": "SOAP", "success": [200], "status": { "field": "status", "success": ["S"] }, "system": "CORE", "errorStatus": 502 } } }
```

## 6. Pipelines and environments

The rules describe the backend's contract, so they are the same in every environment. Nobody has to fill anything in.

| Environment | How the entry gets there |
|---|---|
| dev | provisioning runs `apigee-kvm-target-responses` |
| production and other release environments | `release-prod/apigee-kvm-target-responses` / `release-nonprod`, before the proxy's job |

**A gap that was closed on the way.** The release jobs only read `kvms/<env>/<kvm>.json`, not the files per API under
`kvms/<env>/framework/<proxy>/`, and no release job was created for those KVMs. Guide 25 describes `release-prod` jobs for `target-auth`,
but they could not apply its file. Now `apigee-deploy.sh` applies the files of all APIs, the shared file wins when both hold a key,
files that still contain `CHANGE-ME` are skipped with a message, and provisioning creates the jobs for `target-responses` and
`target-auth`.

`target-responses` is a platform KVM: `sf-config-lookup-v1` and the KVM Configuration page refuse it.

## 7. Setup checklist (go-live)

1. Back up the database, merge, restart the API: migration `026_target_response.sql`.
2. `npm run bootstrap:apim` with a new branch: `sf-target-response-v1`, the changed `sf-target-logging-v1` and `sf-config-lookup-v1`,
   `config-check.js`, `apigee-deploy.sh`. **Needs an explicit OK.** Merge into `develop` and the default branch.
3. `npm run bootstrap:apim -- --deploy`. **Needs an explicit OK.** Order: `sf-error-handler-v1`, `sf-target-logging-v1`,
   `sf-target-response-v1`. The shared flow must be deployed in an environment **before** any proxy generated after this change.
4. Deploy the two `BACKEND` errors (Error framework → Error Deployments) in every environment.
5. Pilot one JSON and one SOAP or XML backend in dev with the cases of Guide 40, section 5.
6. Generate existing proxies again one by one, after telling their consumers (section 1).

No new role, IAM binding or credential is needed.

## 8. Files

| File | Content |
|---|---|
| `templates/apim-repo/sharedflows/sf-target-response-v1/**` | the shared flow; its `default.xml` documents inputs, outputs and the KVM format |
| `services/portal-api/src/modules/targetresponse/*` | standard, schema, error system check |
| `generator/targets.ts`, `proxyGenerator.ts`, `flowPlan.ts`, `policies.ts`, `frameworks.ts`, `configGenerator.ts` | rules per endpoint, step, KVM files |
| `apps/portal-web/src/pages/devrequests/targetResponse.tsx` | the fields of the form and the read-only text |
| `services/portal-api/tests/targetResponse.test.ts` | decisions per format, error object as the consumer sees it, generated files, completeness check, release script |

**Keep in step (tested):** `BUILT_IN` in `tresp-check.js` = `DEFAULT_RESPONSE` in `targetresponse.standard.ts`; the field notation in both;
the reserved KVM list of `sf-config-lookup-v1`.

## 9. Not built

| Topic | Today |
|---|---|
| Try an example answer against the rules in the portal | the tests of section 5 in Guide 40 |
| A quality gate that refuses a TargetEndpoint without the check | the generator always adds it; the reviewer checks hand-made changes |
| Errors reported in a response header | not captured; status and payload only |
| Changing the rules after go-live on a page of its own | a new development request, like every change of a target |
