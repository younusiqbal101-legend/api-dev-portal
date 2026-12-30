# Guide 43 – Standard error object: what changed and how it works

Every error of every API now has the same five fields:

```json
{
  "code": "E1001",
  "message": "The payment does not exist.",
  "reason": "PAYMENT_NOT_FOUND",
  "APIMsgRefId": "8b1f…",
  "timestamp": "2026-12-30T10:05:07.089Z"
}
```

Steps per role are in [Guide 44](44-error-object-user-guide.md).

---

## 1. What changed at a glance

| Field | Before | Now |
|---|---|---|
| `code` | error code | unchanged |
| `message` | text, at most 512 characters in the contract | text, at most 1000 (what the error framework really allows) |
| `reason` | returned by the error framework, missing in the contract | always present |
| `APIMsgRefId` | – | message id of the call, same value as the response header `X-APIMsgRefId` |
| `timestamp` | – | time of the error, ISO 8601, UTC |
| `correlationId` | in the body | no longer in the body; still in the header `X-Correlation-ID` and in the logs |
| `system` | returned by the error framework | no longer in the body; still in the logs (`errorSystem`) |
| `details` | optional | removed, together with the input `errfw.input.details` (nothing used it) |

HTTP status codes, response headers, the error catalogue and its KVM entries did not change.

## 2. Where the object comes from

```
templates/api-standards/v1/common.yaml   schema Error (library 1.2.0) = the only definition
   ├─▶ YAML generator, samples            copy it into every contract
   ├─▶ lint RESP-003                      refuses a contract with other fields
   └─▶ checked by a test against
         sf-error-handler-v1              errors of the catalogue, security, traffic, SQL injection, backend answers
         sf-mtls-cert-binding-v1          RF-CertMismatch
         generated proxies                RF-NotFound, RF-PayloadTooLarge, RF-mTLS-Required, AM-Error-Default
         ci/scripts/api-tests.js          error model of the API tests
         ci/scripts/oas-diff.js           version check
```

**Library version.** A breaking change of a library component is normally a new folder `v2`. Here `Error` changed inside `v1`: the
gateway returns one error object for all APIs, so two versions side by side would leave half of the contracts wrong.

## 3. Lint and design editor

`RESP-003` reads the field names from the library. It reports, as an error, an `Error` (or `ErrorResponse`) schema that

* misses a field,
* has a field that is not required,
* has a field the gateway does not return, for example `correlationId`.

`SCHEMA-001` (camelCase) accepts `APIMsgRefId` in the error object only. The Spectral export accepts the name everywhere.

The design editor shows **Update error object** when the schema is outdated. If headers are missing too, the button is **Add standard
headers** and does both. It replaces `components.schemas.Error` and keeps the rest of the text, comments included
(`POST /governance/standard-headers`).

## 4. Runtime

| Built by | `code` | `reason` | `timestamp` |
|---|---|---|---|
| `sf-error-handler-v1` | catalogue, or the code passed in | catalogue, or the reason passed in | when the error is built |
| Policies of the proxy | fixed, for example `RESOURCE_NOT_FOUND` | fixed, for example `NOT_FOUND` | when the policy runs |
| `AM-Error-Default` (no framework answered) | name of the Apigee fault, else `GATEWAY_ERROR` | `GATEWAY_ERROR` | when the policy runs |

Two rules of Apigee message templates matter for anyone who writes such a policy:

* A time format with colons cannot be written into the template. It is put into the variable `apierror.timeFormat` first.
* Functions cannot be nested. The old `AM-Error-Default` did that; code and message now come from variables with default values.

## 5. Versions of existing APIs

A field removed from a response is a breaking change (`VER-001`). The error object is an exception, because the platform changed it for
every API at once: `oas-diff.js` reports `RESP_ERROR_MODEL`, a warning that asks for a new **minor** version. The exception applies only to
the step from the old standard object to the new one.

## 6. API tests

Error answers are checked against the model in `api-tests.js`, exactly the five fields. The model stored in an older suite and the error
schema of an older contract are not used, so suites do not have to be generated again.

## 7. Find a call

The logs already hold the message id (`messageId`). **Observability → Find a call** now searches the correlation id and the message id, so
support can use the `APIMsgRefId` from the consumer's error body.

## 8. Rollout

1. Tell the consumers (text in [Guide 44, section 6](44-error-object-user-guide.md#6-product-owner-product_owner)).
2. Merge the portal change and update the portal. From then on uploads need the new object.
3. Run the bootstrap with a new branch and merge its pull request: shared flows and pipeline scripts.
4. Deploy `sf-error-handler-v1` and, where it is used, `sf-mtls-cert-binding-v1`. **Errors of all proxies in the environment change at this
   moment**, without a deployment of the proxies.
5. Check one error answer in the environment.
6. Generate existing proxies again when it suits. Until then their own four policies (section 2) still return the old object. API tests
   that hit one of them report a contract violation.

Do steps 3 and 4 close together: the new test script expects the new object.

**Rollback:** deploy the previous revision of the two shared flows. The contracts can stay as they are until the next change.

## 9. Files

| File | What |
|---|---|
| `templates/api-standards/v1/common.yaml` | schema `Error` |
| `services/portal-api/src/modules/governance/standardError.ts` | field list and comparison |
| `…/governance/rules.ts`, `spectralExport.ts`, `standardHeaders.ts` | lint, IDE rules, editor button |
| `…/generator/policies.ts` | errors of the generated proxy |
| `templates/apim-repo/sharedflows/sf-error-handler-v1`, `sf-mtls-cert-binding-v1` | errors of the shared flows |
| `templates/apim-repo/ci/scripts/api-tests.js`, `oas-diff.js` | tests, version check |
| `services/portal-api/tests/standardError.test.ts` | keeps all of them in step |
