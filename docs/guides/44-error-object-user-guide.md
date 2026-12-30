# Guide 44 – Standard error object: what each role does

Every error of every API has exactly these fields:

| Field | Meaning | Example |
|---|---|---|
| `code` | error code | `E1001` |
| `message` | text that explains the error | `The payment does not exist.` |
| `reason` | short reason in capitals | `PAYMENT_NOT_FOUND` |
| `APIMsgRefId` | reference of this call, also in the header `X-APIMsgRefId` | `8b1f…` |
| `timestamp` | time of the error, UTC | `2026-12-30T10:05:07.089Z` |

`correlationId`, `system` and `details` are no longer in the body. How it works inside is in [Guide 43](43-error-object-framework.md).

---

## 1. API designer (DESIGNER)

* **YAML Generator, blank template, reference sample:** nothing to do, the object is there.
* **Existing or own YAML:** open the design → edit. If `RESP-003` is listed, click **Update error object** above the editor. If headers are
  missing too, click **Add standard headers**; it does both. Check the text, then **Save design**.
* **Do not add fields** to `Error`. The gateway would not return them, so the lint refuses them.
* **New version of an existing API:** raise the minor version, for example 1.2.0 → 1.3.0. The comparison shows the warning *Standard error
  object updated*. A new major version is not needed for it.

Approved designs stay valid. The rule applies at the next upload or submission.

## 2. Design reviewer and architect (APPROVER, ARCHITECT)

* The warning `RESP_ERROR_MODEL` in the comparison is expected once per API.
* `RESP-003` is an error. Do not waive it: the contract would describe an answer the gateway does not give.

## 3. API developer (DEVELOPER)

* The generator writes the object into the proxy. Do not build error payloads yourself; call `sf-error-handler-v1`.
* The input `errfw.input.details` no longer exists. Put what the consumer must know into the catalogue message.
* Generate existing proxies again to change the errors they build themselves: unknown path, payload too large, missing client certificate,
  default error.

## 4. Tester (TESTER)

| Call | Expected |
|---|---|
| no or wrong credentials | 401, the five fields, nothing else |
| unknown path | 404, `code` `RESOURCE_NOT_FOUND` |
| unknown id | 404, code and message of the backend or the catalogue |
| any error | `APIMsgRefId` equals the header `X-APIMsgRefId`; `timestamp` ends with `Z` |

The generated API tests check the fields. A violation such as `$.reason required` on an unknown path means that the proxy was generated before
the change: ask the developer to generate it again.

## 5. Operations and support (OPS)

1. Ask the consumer for `APIMsgRefId` and `timestamp` from the error body.
2. **Observability → Find a call** → paste the `APIMsgRefId` → **Find** → **Open in Logs Explorer**.
3. The log entry shows what is no longer in the body: `correlationId`, `errorSystem`, `errorSource`.

For the rollout order see [Guide 43, section 8](43-error-object-framework.md#8-rollout).

## 6. Product owner (PRODUCT_OWNER)

Tell your consumers before the shared flow is deployed in an environment. Text you can use:

> From (date) the error answers of our APIs change. Every error has the fields `code`, `message`, `reason`, `APIMsgRefId` and `timestamp`.
> The fields `correlationId`, `system` and `details` are removed. HTTP status codes do not change. If your application reads `correlationId` from the
> body, use `APIMsgRefId`, or the response header `X-Correlation-ID`.

## 7. Consumer (CONSUMER)

* Decide by HTTP status and `code`. Show or log `message`; it can change and can be translated.
* Log `APIMsgRefId` and `timestamp`, and give both to support.
* Ignore fields you do not know.

## 8. Problems

| What you see | What to do |
|---|---|
| Upload refused: `Schema Error misses …` | **Update error object** in the editor |
| Upload refused: `… has field(s) the gateway does not return` | remove the fields, or click **Update error object** |
| One API returns the old object for an unknown path only | generate and deploy the proxy again |
| All APIs of an environment return the old object | `sf-error-handler-v1` is not deployed there yet |
