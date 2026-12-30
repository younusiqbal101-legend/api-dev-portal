# API Designer Guide

**Design an API, pass the governance checks and submit it for approval in the API Developer Portal**

Portal role: **DESIGNER** · Version 1.0

---

## 1. Your role in the lifecycle

```
DESIGNER (you)             DESIGN REVIEWER (APPROVER)          DEVELOPER / DEV REVIEWER
write OpenAPI YAML  ─▶  review → approve / changes / reject  ─▶  build & deploy on Apigee X
fix violations           assign to a developer
submit
```

You own the **API contract**: an OpenAPI 3 specification that follows the enterprise API design guidelines. The portal:
* checks your YAML live and **blocks saving while any error-level violation exists**
* lets you **publish** the approved API to the developer portal (API Catalog, after a publisher approves), to Confluence (design pages that you complete there), or both
* notifies the design governance team that your design is ready for review

| Design status | Meaning | Who acts |
|---|---|---|
| DRAFT | Saved, editable, not yet submitted | You |
| SUBMITTED | Waiting for design review; not editable | Design reviewer |
| CHANGES_REQUESTED | Reviewer asked for changes; editable again | You |
| APPROVED | Contract accepted; can be assigned for development | Design reviewer |
| REJECTED | Not accepted | – (create a new design if needed) |

---

## 2. Sign in and find your work

1. Sign in to the portal (single sign-on or email and password).
2. The **Dashboard** work queue shows your designs that need rework (status CHANGES_REQUESTED).
3. **Discover → API Lifecycle** shows every API as a graph from the first draft to its consumers: where it is stopped, who has to act (with how long it has been waiting) and where the work goes back to if it is rejected. **Waiting on me** lists the APIs waiting on you – rework asked by a reviewer, a design to submit, or publishing to request. The same graph is the **Journey** tab on each design.
4. Menu **Design governance → API Designs** lists designs. Filter by status, search by name, and toggle **Mine / All**.
5. Menu **Discover → Guidelines & Rules** shows every active rule, its category and its severity. Read it before you start. **Download Spectral ruleset** gives you the same rules as a `.spectral.yaml` file: use it with the Spectral extension in VS Code (or `npx @stoplight/spectral-cli lint your-api.yaml --ruleset .spectral.yaml`) to see problems while you type. A few rules can only be checked by the portal (they are listed at the top of the file), so the portal check on upload stays the deciding one.

---

## 3. What a compliant specification contains

Start from the reference sample: in the editor, click **Load reference sample** (`customer-accounts-v1.yaml`). It passes every rule.

### 3.1 Mandatory header
```yaml
openapi: 3.0.3                         # OAS-001: 3.0.x or 3.1.x
info:
  title: Customer Accounts API          # INFO-001
  version: 1.0.0                         # INFO-001: semantic version
  description: Manage customer accounts and contact details for partner channels.   # >= 20 chars
  contact: { name: Payments API Team, email: payments-api@example.com }
  x-api-metadata:                        # INFO-002
    apiName: customer-accounts           # kebab-case – becomes proxy / product name
    domain: customer
    ownerTeam: payments
    consumerType: PARTNER                # INTERNAL | EXTERNAL | PARTNER | BROWSER_APP
    dataClassification: CONFIDENTIAL     # PUBLIC | INTERNAL | CONFIDENTIAL | RESTRICTED
x-mtls-required: true                    # SEC-003: required for EXTERNAL / PARTNER
x-backend:                               # optional – pre-fills the Southbound page and the developer form
  name: customer-core-backend
  host: customer-core.internal.example.com
  basePath: /core/customers
servers:
  - url: https://api.example.com/customer-accounts/v1   # SRV-001 https, SRV-002 ends with /v{major}
tags:
  - name: accounts
security:
  - oauth2: [accounts.read]              # SEC-001: every operation secured
```

### 3.2 Choosing `consumerType`: security follows from it
| consumerType | Required security scheme (rule) |
|---|---|
| EXTERNAL, PARTNER | `oauth2` with `clientCredentials` flow **and** top-level `x-mtls-required: true` (SEC-003) |
| BROWSER_APP | `oauth2` with `authorizationCode` flow (PKCE) or `openIdConnect` (SEC-004) |
| INTERNAL | `oauth2`, `openIdConnect`, http `bearer` (JWT) or `apiKey` **in header** |
| Never allowed | http `basic`, `apiKey` in query, oauth2 `implicit` or `password` flows (SEC-002) |

### 3.3 Operations: every one needs
* a unique camelCase `operationId` (OP-001), e.g. `listAccounts`, `getAccount`, `createAccount`
* `summary` and `description` (OP-002)
* at least one tag declared in the global `tags` list (OP-003, warning)
* a request body for POST/PUT/PATCH and none for GET/DELETE (OP-004)
* the request headers `X-Client-Identifier` and `X-Client-CorrelationId` (HDR-001); both and `X-APIMsgRefId` on every response, errors included (HDR-002). Click **Add standard headers** in the editor, or use the library components
* a 2xx response with a schema, except 204 (RESP-001), plus examples (RESP-004, warning)
* these error responses (RESP-002):

| Code | Required when |
|---|---|
| 400 | the operation has parameters or a body |
| 401, 403 | the operation is secured |
| 404 | the path has a parameter, e.g. `/accounts/{accountId}` |
| 429, 500 | always |

* every 4xx/5xx response referencing the standard Error schema (RESP-003):

```yaml
components:
  schemas:
    Error:
      type: object
      required: [code, message, reason, APIMsgRefId, timestamp]
      properties:
        code:        { type: string, maxLength: 64 }
        message:     { type: string, maxLength: 1000 }
        reason:      { type: string, maxLength: 100 }
        APIMsgRefId: { type: string, maxLength: 128 }
        timestamp:   { type: string, format: date-time }
```
Exactly these five fields. An older specification still has `correlationId` and `details`: click **Update error object** (or **Add standard headers**, which does both) in the editor.

Tip: define reusable responses (`components/responses/BadRequest` and so on) once and `$ref` them everywhere, as the sample does.

### 3.4 Paths and schemas
| Rule | Do | Don't |
|---|---|---|
| PATH-001 | `/payment-orders/{orderId}` | `/paymentOrders/{order_id}` |
| PATH-002 | `/accounts` (version in the server URL) | `/accounts/`, `/v1/accounts` |
| PATH-003 | `POST /accounts` | `/create-account`, `/getAccounts` |
| SCHEMA-001 | `displayName` | `display_name`, `DisplayName` |
| SCHEMA-002 (warn) | `$ref: '#/components/schemas/AccountCreate'` | inline request schemas |
| SEC-005 | token, password or card number in a header or body | `?password=…`, `/cards/{cardNumber}` |
| SEC-006 (warn) | `maxLength` on strings, `maxItems` on arrays | unbounded strings and arrays |
| PAG-001 (warn) | `limit` + `offset` (or `pageSize` + `pageToken`) on collection GETs | unpaginated lists |

### 3.5 Classify personal and sensitive fields (F3)
The API's `dataClassification` is the most sensitive data it exposes. Mark each personal or sensitive field, preferably with a term from **Data governance → Field Catalogue**:

```yaml
email:
  type: string
  format: email
  maxLength: 254
  x-pii: true
  x-data-term: customer.email      # CONFIDENTIAL, masked in debug sessions
```

| Rule | Meaning |
|---|---|
| DATA-001 | `x-data-classification` must be PUBLIC / INTERNAL / CONFIDENTIAL / RESTRICTED; term names are lower-case and dotted |
| DATA-002 | no field above the API class – raise `dataClassification` |
| DATA-003 | `x-pii` fields are at least CONFIDENTIAL |
| DATA-004 (warn) | a field named like personal data (email, phone, iban, dateOfBirth, …) has no marker |

Check the design's **Data** tab before you submit. CONFIDENTIAL and RESTRICTED designs also need the **Data review** by Data Governance. Details: [Guide 22, section 2](22-data-governance-user-guide.md#2-api-designer-designer).

### 3.6 Reuse the standards library; avoid duplicates (F1)

Shared building blocks are never redefined: refer to the **standards library** with `$ref`.

```yaml
parameters:
  - $ref: 'api-standards/v1/common.yaml#/components/parameters/idempotencyKey'   # every create (POST → 201)
responses:
  '400': { $ref: 'api-standards/v1/common.yaml#/components/responses/BadRequest' }
properties:
  price: { $ref: 'api-standards/v1/common.yaml#/components/schemas/Money' }
```

* The editor's **Standards library** button lists the components with **Copy $ref**; **Download** the file and keep it as `api-standards/v1/common.yaml` next to your spec when you work in an IDE.
* On save the portal copies the components into your spec (marked `x-standard`) – leave those copies unchanged.
* Search **Design Standards & Waivers → Naming registry** before you start; the lint warns about similar APIs and reused base paths.
* A finding you cannot fix now: **Request waiver** under the finding in the governance report; the rule owner decides (at most 180 days).

| Rule | Severity | Meaning |
|---|---|---|
| LIB-001 | warn | your schema re-invents `Money`, `Address` or `ProblemDetails` |
| LIB-002 | warn | a library copy was changed |
| LIB-003 | error | a library `$ref` does not exist, or your component has a library name with different content |
| IDEM-001 | warn | create operation without `Idempotency-Key` |
| NAME-001 / NAME-002 | warn | similar API exists / base path already used |

Details: [Guide 24, section 2](24-design-governance-user-guide.md#2-api-designer-designer).

---

## 3a. Option: generate the YAML from your documents

If you have a BRD, user stories, a solution design, a target design document or the target's specification (OpenAPI, Swagger, API document), use **Design governance → YAML Generator** instead of writing the YAML by hand. The portal:
* identifies one API per integration point, with the same resources as the target
* builds a **standard** API (payload in the portal's standard; you enter the fields it cannot derive) or a **pass-through** API (the target's success payload as is, APIM standard error for failures)
* applies the security model and data governance for your consumers (internal, partner, public) and the design guidelines
* gives you compliant YAML to review, plus a **Create design draft** button that continues with section 5 below

See the [Designer YAML Generation Guide](07-designer-yaml-generation-guide.md) for details. You can also start from a blank skeleton: in the editor, click **Load blank template**.

## 4. Create a design: step by step

1. Go to **API Designs** and click **New design**.
2. Provide the YAML in one of these ways:
   * click **Upload YAML** and choose a `.yaml`, `.yml` or `.json` file (max 2 MB)
   * paste or type it into the editor on the left
   * click **Load blank template** (a commented skeleton) or **Load reference sample** and adapt it
   * click **Generate from documents** to open the YAML Generator
3. Watch the **Governance check** panel on the right. It re-checks about a second after you stop typing:
   * red alert: *"N blocking violation(s) – the specification cannot be uploaded until fixed"*
   * yellow alert: compliant with warnings (saving is allowed)
   * green alert: fully compliant
   * the table lists **Severity**, **Rule**, **Message** and **Location** (for example `paths./accounts.get.responses`)
4. Fix every **error** row. **Warnings** are allowed but are shown to the reviewer, so fix them where you can.
5. Click **Save design**. The button is disabled while errors exist, and the server checks again on save.
6. You are taken to the design page with status **DRAFT**.

If save fails with *"API … version … already exists"*, raise `info.version` or edit the existing design instead.

---

## 5. Check your design before submitting

The design page has these tabs:

| Tab | Use it to check |
|---|---|
| Overview | consumer type, data classification, domain, description, and the **Resources** table (method, path, operation, summary, scopes) |
| Specification | how consumers will see the API (Swagger UI) |
| YAML | the stored source (read-only) |
| Governance report | all remaining warnings |
| Confluence pages | a **preview** of the design pages: Overview, Northbound, every Mediation page (one per resource) and Southbound. After the approval you publish and update them here |

To change the YAML, click **Edit YAML**, fix it, and **Save design** again. `apiName` and `info.version` cannot change on an existing design.

---

## 6. Submit for review

1. On the design page, click **Submit for review**.
2. The portal:
   * re-checks the spec against the **currently active** ruleset (rules may have changed since you saved)
   * sets status **SUBMITTED** and notifies design governance
   * notifies Security and / or Data Governance (DATA) when their review is required; approval waits for both
3. No Confluence pages are created yet. The reviewer checks the **Confluence pages** tab, which shows a preview of what the pages will contain. Pages are only created when you publish the approved API to Confluence (section 7a).

If submission fails because of a rule change, the governance report shows what to fix. Edit, save and submit again.

---

## 7. Handle review feedback

You are notified (bell icon and email) when the reviewer decides.

| Decision | What you do |
|---|---|
| **Approved** | Publish it (section 7a). Design governance assigns it to a developer; you can follow it under **Development requests** on the design page. |
| **Changes requested** | Read the comments under **Review history** → **Edit YAML** → fix → **Save design** → **Submit for review**. |
| **Rejected** | Discuss with design governance. For a new approach, create a new design. |

### 7a. Publish the approved API

On the approved design's page, click **Publish** (only the designer who owns the API, or an admin) and choose where:

| Choice | Result |
|---|---|
| **Developer portal** | You choose the **audience** (internal developers, public developers, or both). A **publisher** must approve; then the API is listed in the **API Catalog** with all details: overview, resources and the full specification. Only APIs published here appear in the catalog and can be requested in consumer onboarding; consumers see only Public/Both APIs. |
| **Confluence** | The **design pages** are created in the design folder: `<Title> v1 (1.0.0) - Design` → `… - Northbound`, `… - Mediation` (one child page per resource), `… - Southbound`. Complete them in Confluence (section 7b); the developer builds the proxy from them. |
| **Both** | Both of the above. |

The **Overview** tab shows **Published to**, the developer-portal audience, and *waiting for publisher approval* while a request is open. You can publish again later to add the other target. To change the audience or publish a modified spec, use the **API Publishing** page: see [09-api-publishing-guide.md](09-api-publishing-guide.md). When the developer's work is deployed, the **developer pages** are published in their own folder, but only if you published the API to Confluence.

### 7b. Complete the design pages

Replace every *To complete:* with what you agreed with the target team, the consumers and the business: target operation, authentication, limits, field mapping and transformation logic, target samples, target error mapping. Your text stays when the portal publishes again (**Confluence pages → Update design pages**). Where both changed the same place, the portal lists its content at the end of the page under *Portal updates to check*. Never write credentials or real personal data on a page. Steps: [Guide 42, section 1](42-confluence-pages-standard-contract-user-guide.md#1-api-designer-designer).

---

## 8. Versioning your API
* Additive, backward-compatible changes (new optional field, new resource): raise the **minor** version (1.0.0 → 1.1.0) in a **new design**.
* Breaking changes (remove or rename a field or resource, change a type, make an optional field required): raise the **major** version (`2.0.0`) and the server URL becomes `/v2`, which deploys as a new proxy.
* Patch (documentation and examples only): 1.0.0 → 1.0.1.

**The portal checks this for you (F10).** Every new version is compared with the latest approved version of the same API below it.
A breaking change without a new major version is refused at upload and at submission (**VER-001**); an additive change released as a
patch gets the warning **VER-002**; a version that is not higher is refused (**VER-003**). Renaming a path parameter (`{id}` →
`{orderId}`) is not a change. The findings are under *Compatibility (F10)* on the design page, and you can compare any two versions in
**API Inventory & Versions**. Prefer compatible changes: add a field instead of renaming it, make new request fields optional, mark a
response field `deprecated: true` instead of removing it. Steps: [Guide 30](30-api-lifecycle-user-guide.md), section 3.

---

## 9. Common violations and fixes

| Rule | Typical message | Fix |
|---|---|---|
| INFO-002 | `info.x-api-metadata is required` | Add the `x-api-metadata` block (section 3.1) |
| SRV-002 | `Server URL … must end with /v1` | Server URL must end with `/v` plus the major version from `info.version` |
| PATH-003 | `Path segment "get-accounts" looks like a verb` | Use the noun path `/accounts` with GET |
| OP-001 | `operationId "GetAccount" must be camelCase` | `getAccount` |
| RESP-002 | `Missing error responses: 401, 403, 429` | Add `$ref`s to the standard responses |
| RESP-003 | `Response 404 must reference #/components/schemas/Error` | Point the response content schema to `Error` |
| RESP-003 | `Schema Error misses reason, APIMsgRefId, timestamp; …` | Click **Update error object** in the editor |
| HDR-001 / HDR-002 | `Missing request header(s): …` / `Response 200 misses the header(s) …` | Click **Add standard headers** in the editor |
| SCHEMA-003 | `"Order" has no fields yet` | Enter the fields in the YAML generator (tab **Standard payloads**), or define them in the YAML and remove `x-fields-required` |
| SEC-003 | `PARTNER APIs must set top-level x-mtls-required: true` | Add `x-mtls-required: true` and an `oauth2` `clientCredentials` scheme |
| SEC-002 | `HTTP Basic is not allowed` | Use OAuth2 or JWT bearer |
| SCHEMA-001 | `Property "account_id" must be camelCase` | `accountId` |
| OAS-SCHEMA | structural OpenAPI error | Check indentation, required OpenAPI fields and `$ref` targets |
| OAS-SCHEMA | `External reference "…" is not allowed` | Bundle the specification into one file (for example `redocly bundle`), or use a library component |
| DATA-003 | `"email" is personal data (x-pii) but classified INTERNAL` | Raise `dataClassification` to CONFIDENTIAL (section 3.5) |
| DATA-004 | `"phone" looks like personal data` | Add `x-pii: true` and `x-data-term: customer.phone`, or classify the field |
| IDEM-001 | `Create operation without an Idempotency-Key header` | Add `$ref: 'api-standards/v1/common.yaml#/components/parameters/idempotencyKey'` (section 3.6) |
| LIB-001 | `Schema "Price" looks like the library schema Money` | Replace it with the library `$ref` |
| LIB-003 | `components.schemas.Money already exists and differs…` | Rename your schema or use the library one |

---

## 10. Designer checklist before submitting
- [ ] Consumer-centric resource names (nouns, plural, kebab-case) with no backend terms
- [ ] `x-api-metadata` complete; correct `consumerType` and `dataClassification`
- [ ] Security scheme matches the consumer type; least-privilege scopes per operation
- [ ] Standard error responses and Error schema everywhere – from the standards library, unchanged (F1)
- [ ] Standard headers on every operation and response (**Add standard headers**)
- [ ] Standard API: the payload is a business payload, not the target's
- [ ] `Idempotency-Key` on every create; naming registry checked; findings you keep are covered by an approved waiver (F1)
- [ ] Pagination on collections; `maxLength`/`maxItems` on inputs
- [ ] Personal / sensitive fields marked (`x-data-term`, `x-pii`); the **Data** tab shows no *looks personal* hint (F3)
- [ ] Realistic examples with **no real personal data**
- [ ] `x-backend` filled in if the backend is known (helps the developer and the Southbound page)
- [ ] Confluence preview reviewed
