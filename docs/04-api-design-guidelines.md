# 04 – API Design Guidelines (Apigee X)
**Owner:** Design Governance · Version 1.0

These guidelines apply to every API published through Apigee X. Rules marked with an id (e.g. `PATH-001`) are
**enforced automatically** by the portal; `error` rules block upload and submission. Rules can be tuned by design
governance in *Admin → Governance Rulesets*.

---

## 1. Principles
1. **API first** – the OpenAPI contract is designed, reviewed and approved *before* implementation. Proxies are generated from it.
2. **Consumer centric** – model resources around consumer needs, not backend structure; hide backend details.
3. **Consistency** – one naming style, one error model, one pagination style across the enterprise.
4. **Secure by default** – every operation authenticated; least privilege scopes; minimal data.
5. **Evolvable** – additive change within a major version; breaking change ⇒ new major version.

## 2. Specification format

### 2.1 OpenAPI version — `OAS-001`, `OAS-SCHEMA`
* OpenAPI **3.0.x** (preferred, required for Apigee OASValidation) or 3.1.x; YAML, 2-space indent, UTF-8.
* Spec must be valid against the OpenAPI meta-schema; external `$ref`s (web addresses, other files) are not allowed: bundle the specification into one file first.
  The portal reports each one as `OAS-SCHEMA` and never opens it. References to the standards library (12.1) are the only exception.

### 2.2 Info object — `INFO-001`
| Field | Rule |
|---|---|
| `info.title` | Human readable, Title Case, no "API" duplication (e.g. *Customer Accounts API*) |
| `info.description` | ≥ 20 chars, purpose, audience, key concepts (Markdown allowed) |
| `info.version` | Semantic version `MAJOR.MINOR.PATCH` |
| `info.contact` | `name` + `email` of the owning team (distribution list) |

### 2.3 Governance metadata — `INFO-002`
```yaml
info:
  x-api-metadata:
    apiName: customer-accounts        # kebab-case, unique, used for proxy/product names
    domain: customer                  # business domain (catalog filter)
    ownerTeam: payments
    consumerType: PARTNER             # INTERNAL | EXTERNAL | PARTNER | BROWSER_APP
    dataClassification: CONFIDENTIAL  # PUBLIC | INTERNAL | CONFIDENTIAL | RESTRICTED
x-mtls-required: true                 # mandatory for EXTERNAL/PARTNER (SEC-003)
x-backend:                            # optional – pre-fills the Southbound page and target server
  name: customer-core-backend
  host: customer-core.internal.example.com
  basePath: /core/customers
```

### 2.4 Servers — `SRV-001`, `SRV-002`
* HTTPS only. URL = gateway host + base path ending in the **major version**: `https://api.example.com/customer-accounts/v1`.
* The base path becomes the Apigee proxy base path: `/{api-name}/v{major}`.

## 3. Resources & URIs

### 3.1 Naming — `PATH-001`, `PATH-002`
| Rule | Good | Bad |
|---|---|---|
| lowercase kebab-case segments | `/payment-orders` | `/paymentOrders`, `/Payment_Orders` |
| camelCase path parameters | `/accounts/{accountId}` | `/accounts/{account_id}` |
| no trailing slash | `/accounts` | `/accounts/` |
| version not in resource path | server `/v1` + `/accounts` | `/v1/accounts` in paths |
| plural nouns for collections | `/accounts`, `/accounts/{accountId}` | `/account` |
| max depth 3 levels of nesting | `/customers/{customerId}/accounts` | `/a/{a}/b/{b}/c/{c}/d` |

### 3.2 Nouns, not verbs — `PATH-003`
Use HTTP methods for actions. For non-CRUD operations use a sub-resource noun or the `:action` style under governance approval
(`POST /payments/{paymentId}/cancellation`). Forbidden segments: `get`, `create`, `update`, `delete`, `list`, `fetch`, …

### 3.3 Query parameters
camelCase; filtering by field name (`?status=ACTIVE`), sorting `?sort=-createdAt,name`, field selection `?fields=id,name`.

### 3.4 Versioning — `SRV-002`
* Major version in the URL only (`/v1`). Minor/patch in `info.version`.
* Breaking changes (removing fields/resources, changing types, making optional → required, changing semantics) require a new major version
  and a new design. Old versions are deprecated with `Deprecation` and `Sunset` headers and at least 6 months' notice (external).

## 4. Operations

### 4.1 Documentation — `OP-001`, `OP-002`, `OP-003`
* Unique **camelCase `operationId`** (verbNoun: `listAccounts`, `getAccount`, `createAccount`) – used as Apigee flow name.
* `summary` (≤ 60 chars) and `description` mandatory; at least one tag declared in global `tags`.

### 4.2 Methods — `OP-004`
| Method | Use | Body | Idempotent | Success |
|---|---|---|---|---|
| GET | read | no | yes | 200 |
| POST | create / action | yes | no (use `Idempotency-Key`) | 201 + `Location` / 200 / 202 |
| PUT | full replace | yes | yes | 200 / 204 |
| PATCH | partial update (`application/merge-patch+json`) | yes | no | 200 |
| DELETE | remove | no | yes | 204 |

### 4.3 Headers — `HDR-001`, `HDR-002`
| Header | Direction | Rule |
|---|---|---|
| `X-Client-Identifier` | req/resp | **declared in every operation and every response**; calling application or channel, returned unchanged |
| `X-Client-CorrelationId` | req/resp | **declared in every operation and every response**; the consumer's own id of the call, returned unchanged |
| `X-APIMsgRefId` | resp | **declared in every response**, errors included; the gateway's reference of the call for support |
| `X-Correlation-ID` | req/resp | optional on request; gateway generates if absent and always returns it |
| `Idempotency-Key` | req | recommended for POST that creates resources/payments |
| `Location` | resp | for 201 |
| `Retry-After` | resp | with 429/503 |
| Custom headers | – | no `X-` prefix for new business headers; prefer body fields (the standard headers above are the exception) |

The standard headers are never defined by hand. Take them from the library, or click **Add standard headers** in the design editor:

```yaml
parameters:
  - $ref: 'api-standards/v1/common.yaml#/components/parameters/clientIdentifier'
  - $ref: 'api-standards/v1/common.yaml#/components/parameters/clientCorrelationId'
responses:
  '200':
    headers:
      X-Client-Identifier:    { $ref: 'api-standards/v1/common.yaml#/components/headers/XClientIdentifier' }
      X-Client-CorrelationId: { $ref: 'api-standards/v1/common.yaml#/components/headers/XClientCorrelationId' }
      X-APIMsgRefId:          { $ref: 'api-standards/v1/common.yaml#/components/headers/XAPIMsgRefId' }
```

* The request headers are optional for the consumer (`required: false`). A path-level parameter counts for all its operations.
* The library's error responses already contain the response headers.
* `HDR-001` and `HDR-002` apply to pass-through APIs too.

## 5. Responses & errors

### 5.1 Success — `RESP-001`
Every operation defines a 2xx response with a schema (except 204).

### 5.2 Mandatory error responses — `RESP-002`
| Code | When required |
|---|---|
| 400 | operation has parameters or a request body |
| 401, 403 | operation is secured |
| 404 | path contains parameters |
| 429 | always (rate limiting) |
| 500 | always |

Other codes when applicable: 409 conflict, 412 precondition, 415 media type, 422 business validation, 502/503/504 gateway/backend.

### 5.3 Standard error model — `RESP-003`
```yaml
Error:
  type: object
  required: [code, message, reason, APIMsgRefId, timestamp]
  properties:
    code:        { type: string, maxLength: 64 }      # error code, e.g. E1001
    message:     { type: string, maxLength: 1000 }    # text that explains the error
    reason:      { type: string, maxLength: 100 }     # short reason in capitals, e.g. NOT_FOUND
    APIMsgRefId: { type: string, maxLength: 128 }     # reference of the call, same value as the header X-APIMsgRefId
    timestamp:   { type: string, format: date-time }  # time of the error, UTC
```
The object has exactly these fields. `RESP-003` refuses a specification whose `Error` misses one, leaves one optional or adds another. Take it from the library (`$ref: 'api-standards/v1/common.yaml#/components/schemas/Error'`), or click **Update error object** in the design editor. Details: [Guide 43](guides/43-error-object-framework.md).

All 4xx/5xx responses `$ref: '#/components/schemas/Error'`. Gateway-generated errors (Apigee faults) use the same shape. Never return stack traces or backend error bodies: errors of the backend reach the consumer in this shape too, through `sf-target-response-v1` ([Guide 39](guides/39-target-response-framework.md)).

### 5.4 Examples — `RESP-004`
Provide `example`/`examples` for successful responses – used by the catalog, sandbox mocks and contract tests.

### 5.5 Traffic class and rate-limit responses — `TRF-001`, `TRF-002`
Mark expensive operations (search, export, reports, bulk) with `x-traffic-class: heavy` on the operation; other values
are not allowed (`standard` is the default). Heavy operations get a **resource-level quota default** from the developer
before their proxy limits can be approved (F4 Traffic & Consumption framework, Guide 11).

Document the 429 response of heavy operations with the headers the gateway returns:

```yaml
x-traffic-class: heavy
responses:
  '429':
    description: Quota or spike arrest limit reached (TRAFFIC.QUOTA_* / TRAFFIC.SPIKE)
    headers:
      Retry-After:           { schema: { type: integer }, description: Seconds until the limit resets }
      X-RateLimit-Limit:     { schema: { type: integer } }
      X-RateLimit-Remaining: { schema: { type: integer } }
      X-RateLimit-Reset:     { schema: { type: integer }, description: Seconds until the quota window resets }
    content:
      application/json: { schema: { $ref: '#/components/schemas/Error' } }
```

A suspended consumer gets 403 `TRAFFIC.SUSPENDED` (already covered by the mandatory 403 response of secured operations).

## 6. Data & schemas
### 6.1 Naming — `SCHEMA-001`
camelCase property names (only exception: `APIMsgRefId` of the standard error object); enums UPPER_SNAKE_CASE; booleans as `isX`/`hasX` where natural.
### 6.2 Reuse — `SCHEMA-002`
Reusable schemas under `components/schemas`; request/response bodies reference them via `$ref`.
### 6.3 Types & formats
| Data | Format |
|---|---|
| Date / date-time | ISO-8601 `format: date` / `date-time` (UTC, `Z`) |
| Money | `{ amount: string (decimal), currency: ISO-4217 }` – never float |
| Country / language | ISO-3166 alpha-2 / BCP-47 |
| Identifiers | strings (opaque), `maxLength` set |
| Phone | E.164 |
### 6.4 Constraints — `SEC-006`
Every string has `maxLength` (or `enum`/`format`), every array `maxItems`, numbers `minimum`/`maximum` where meaningful – used by OASValidation and threat protection.

### 6.5 Standard payloads — `SCHEMA-003`
A standard API publishes a **business payload**, never the payload of its target:

* the business object itself, without an envelope such as `status` / `message` / `data`; collections as `{ items, total }`
* object names after the business entity: `Order`, `OrderCreate`, `OrderUpdate`, `OrderList`
* identifiers as strings named `<entity>Id`; `createdAt`, `updatedAt`, `createdBy`, `updatedBy` for creation and change
* no abbreviations of the target (`cust_nm` → `customerName`); `Money` and `Address` from the library
* an operation without business data answers with the library schema `OperationResult`

The YAML generator writes payloads this way and keeps the source of each field in `x-target-*` markers for the developer. A payload it
cannot derive is marked `x-fields-required: true`. `SCHEMA-003` blocks the upload until the designer has entered its fields.
Only a pass-through API (12.5) publishes the target's payload.

## 7. Collections
### 7.1 Pagination — `PAG-001`
Offset style: `limit` (default 20, max 100) + `offset`; response `{ items: [...], total }`.
Cursor style for large/volatile sets: `pageSize` + `pageToken`; response `{ items, nextPageToken }`.
### 7.2 Filtering & sorting
Simple equality filters as query params; ranges `createdFrom`/`createdTo`; sorting `sort=-field`.

## 8. Asynchronous & long-running operations
Return **202 Accepted** with `Location: /operations/{operationId}`; poll the operation resource or use webhooks (signed with HMAC, retried with backoff).

## 9. Caching
`Cache-Control` and `ETag` for cacheable GETs; Apigee ResponseCache shared flow only for non-personalised data. Personal/confidential data: `Cache-Control: no-store` (default added by gateway).

## 10. Apigee X specifics
| Topic | Guideline |
|---|---|
| Proxy name | `{apiName}-v{major}` (e.g. `customer-accounts-v1`) |
| Base path | `/{apiName}/v{major}` |
| Product | `{apiName}-v{major}-product`; operations limited to designed resources and methods |
| One proxy per API major version | multiple versions run side by side |
| OASValidation | the approved spec is embedded in the proxy (`resources/oas/spec.yaml`) to validate requests |
| Environments | dev → test → prod; sandbox for consumer testing |

## 11. Review checklist (design governance)
The design reviewer (APPROVER) confirms **every** item in the portal before approving (the review is refused otherwise);
request changes or reject needs no checklist. The confirmed items are stored with the review (checklist version 1).

| Item | What the reviewer checks |
|---|---|
| Consumer need and product fit | the product owner confirmed the consumers and the scope; no duplicate API in the naming registry (§12.3) |
| Resource model | consumer-centric nouns, sensible granularity, no backend or table names, no technology leakage |
| Naming and versioning | kebab-case plural paths, camelCase fields, major version only in the server URL, breaking-change assessment for new versions |
| Error model | standard error responses and the library `Error` schema on every operation (§5) |
| Limits, pagination, idempotency | `maxLength` / `maxItems` everywhere, pagination on collections, `Idempotency-Key` on create (§12.2) |
| Security scheme and scopes | scheme fits the consumer type (06-security-guidelines §2), least-privilege scopes per operation |
| Data classification | API class plausible, personal and sensitive fields marked (`x-pii`, `x-data-term`) – 06-security-guidelines §11 |
| Library reuse | `Error`, `Money`, `Address`, pagination and headers from `api-standards`, used unchanged (§12.1) |
| Examples | realistic examples on every response, no real personal data |

Findings the team accepts for a while are not "approved around": they need a **rule waiver** (§12.4).

## 12. Shared standards, idempotency, naming registry and waivers (F1)

### 12.1 Shared standards library — `LIB-001`, `LIB-002`, `LIB-003`
Common building blocks live once, in `templates/api-standards/v1/common.yaml` (owned by the architects, changed only by
pull request; a breaking change is a new folder `v2`. The `Error` of release 1.2.0 was the agreed exception, see 5.3). Download it from **Design Standards & Waivers → Standards library**
and keep it next to your spec as `api-standards/v1/common.yaml` so your IDE and Spectral resolve it.

| Kind | Components |
|---|---|
| schemas | `Error`, `ProblemDetails`, `Money` (decimal string + ISO 4217 currency), `Address` (ISO 3166 country), `Pagination`, `OperationResult` |
| parameters | `limit`, `offset`, `idempotencyKey` (header `Idempotency-Key`), `correlationId` (header `X-Correlation-ID`), `clientIdentifier` (header `X-Client-Identifier`), `clientCorrelationId` (header `X-Client-CorrelationId`) |
| responses | `BadRequest`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `UnprocessableEntity`, `TooManyRequests`, `TooManyRequestsWithLimits`, `ServerError` |
| headers | `XClientIdentifier`, `XClientCorrelationId`, `XAPIMsgRefId`, `XCorrelationId`, `RetryAfter`, `XRateLimitLimit`, `XRateLimitRemaining`, `XRateLimitReset` |

Refer to a component wherever a `$ref` is allowed, or as a component entry:
```yaml
responses:
  '400': { $ref: 'api-standards/v1/common.yaml#/components/responses/BadRequest' }
components:
  schemas:
    Error: { $ref: 'api-standards/v1/common.yaml#/components/schemas/Error' }
```
At lint and upload the portal **bundles** every referenced component (and the components it refers to, e.g. `Error` for
`BadRequest`) into `components`, marked `x-standard: <ref>`. The stored spec is self-contained.

* `LIB-001` (warn) – a schema re-invents a library schema (looks like `Money`, `Address` or `ProblemDetails`): use the `$ref`.
* `LIB-002` (warn) – a component marked `x-standard` differs from the library or names an unknown component: keep copies
  unchanged; propose changes to the library instead.
* `LIB-003` (error, **not waivable**) – a library `$ref` that does not resolve, or a local component with the same name
  and different content.

`Address` carries no data markers: mark the property that uses it (`x-pii: true`, `x-data-term`). Fields inside library
components are not reported by DATA-004.

### 12.2 Idempotent create — `IDEM-001`
Every `POST` that answers `201` accepts the `Idempotency-Key` header
(`$ref: 'api-standards/v1/common.yaml#/components/parameters/idempotencyKey'`). The backend stores the key with the result
for at least 24 hours and answers a repeated request with the same key with the first result, without creating a second
resource. `IDEM-001` (warn) reports create operations without it.

### 12.3 Naming registry — `NAME-001`, `NAME-002`
Before designing a new API, search **Design Standards & Waivers → Naming registry** (every API by domain with base path and
resources). The lint compares a new API with the registry (latest version of every API that is not rejected or retired):
* `NAME-001` (warn) – an API with a similar name (word overlap ≥ 60 %, ignoring words like *api*, *service*, *management*
  and plurals) or the same title exists: extend it or publish a new version of it instead.
* `NAME-002` (warn) – the base path (server URL path) is already used by another API.

### 12.4 Rule waivers (exceptions register)
A finding that cannot be fixed now is accepted only by a **rule waiver**: one rule on one API (all versions), optionally
only at or below a location (`paths./orders.post`), with a justification, compensating controls and an end date
(at most **180 days**). The rule's owner decides: **DATA** for `DATA-*`, **SECURITY** for the other security rules,
**ARCHITECT** for all other rules – never the person who asked; the decider may shorten the end date, never extend it.
A waived finding is still shown (marked *waived*) but neither counts nor blocks. Waivers end automatically (`EXPIRED`) and
can be revoked. `PARSE`, `OAS-SCHEMA` and `LIB-003` can never be waived.

### 12.5 Pass-through APIs
A pass-through API (`x-api-metadata.buildMode: PASS_THROUGH`, written by the YAML generator) publishes the target's resources and
success payloads as they are. Naming rules cannot be met there, so these findings are **warnings** instead of errors:

* `PATH-001`, `PATH-002`, `PATH-003` – only when every operation of the path carries `x-target-operation` and the path is the target's own path;
* `SCHEMA-001` – only inside a component schema copied from the target (`x-target-schema: true`).

Everything else is as strict as for any other API: security, metadata, server URL, standard headers, the standard `Error` for every 4xx / 5xx, data
governance. The design reviewer sees the warnings and decides whether a pass-through contract is acceptable for the consumers.
The exported Spectral ruleset does not know this exception and reports the names as errors.

## 13. Rule index
| Rule | Section | Default |
|---|---|---|
| OAS-001 / OAS-SCHEMA | 2.1 | error |
| INFO-001 | 2.2 | error |
| INFO-002 | 2.3 | error |
| SRV-001 | 2.4 / Security 3.1 | error |
| SRV-002 | 2.4, 3.4 | error |
| PATH-001, PATH-002 | 3.1 | error (warn in pass-through APIs, 12.5) |
| PATH-003 | 3.2 | error (warn in pass-through APIs, 12.5) |
| OP-001, OP-002 | 4.1 | error |
| OP-003 | 4.1 | warn |
| OP-004 | 4.2 | error |
| HDR-001, HDR-002 | 4.3 | error |
| RESP-001, RESP-002, RESP-003 | 5.1–5.3 | error |
| RESP-004 | 5.4 | warn |
| TRF-001 | 5.5 | error |
| TRF-002 | 5.5 | warn |
| SCHEMA-001 | 6.1 | error (warn in pass-through APIs, 12.5) |
| SCHEMA-002 | 6.2 | warn |
| SCHEMA-003 | 6.5 | error |
| PAG-001 | 7.1 | warn |
| SEC-001 … SEC-006 | see 06-security-guidelines | error (SEC-006 warn) |
| DATA-001 … DATA-004 | 06-security-guidelines §11 | error (DATA-004 warn) |
| LIB-001, LIB-002 | 12.1 | warn |
| LIB-003 | 12.1 | error, not waivable |
| IDEM-001 | 12.2 | warn |
| NAME-001, NAME-002 | 12.3 | warn (from the naming registry) |

A complete compliant example: `templates/samples/customer-accounts-v1.yaml`.
