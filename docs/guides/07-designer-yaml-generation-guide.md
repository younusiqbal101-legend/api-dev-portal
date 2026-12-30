# Designer YAML Generation Guide

**Generate governed OpenAPI YAML from requirement documents and target specifications**

Portal role: **DESIGNER** (only designers can use this feature) · Version 2.0

---

## 1. What the YAML Generator does

The YAML Generator turns your project documents and the specifications of the target systems into **API-first contracts**:

```
 BRD · user stories · solution design · target design      target specification
        (what the business needs)                      (OpenAPI, Swagger, API document)
                    │                                              │
                    └──────────────┬───────────────────────────────┘
                                   ▼   + your choices: pass-through or standard, consumer, classification
  1 Extract text ─▶ 2 Read targets ─▶ 3 Analyse requirements
                                   ▼
        target specification shared?  ── no ──▶  you confirm the resources
                                   ▼
  4 Build OpenAPI ─▶ 5 Governance check  ─▶  one YAML per integration point (= one Apigee proxy each)
                                   ▼
  You review / edit / download  ─▶  "Create design draft"  ─▶  normal design review & approval
```

You make three decisions; the portal does the rest:

| Your decision | Effect |
|---|---|
| **Standard or pass-through API** | Standard: names and payloads follow the portal's standard, not the target. Pass-through: the target's resources and success payloads are used as they are (section 2) |
| **Who consumes the API**: internal, partner or public | All security measures and the data governance checks (sections 8 and 9) |
| **Which resources are built** | The target specification decides. Without one, you confirm the list before any YAML is written (section 6.6) |

What you get:

| Output | Description |
|---|---|
| **One OpenAPI 3.0.3 YAML per integration point** | Each target specification, and each integration point in your documents, becomes its own API and later its own Apigee proxy |
| **The same number of resources as the target** | Every method + path of the target specification is in the YAML; the *Target resources* tab proves it |
| **Security and data governance built in** | Derived from the consumer you choose |
| **Governance checked** | Checked against the active governance ruleset |
| **Traceability** | Operations list the requirement or user-story IDs they implement |
| **Open questions** | What you must clarify with the target team or the business before you submit |

The generated YAML is a **draft for you, the designer**. You stay responsible for the contract, and it still goes through design governance approval.

### When to use which option
| Situation | Use |
|---|---|
| You have requirement or design documents, or the specification of the target | **YAML Generator** (this guide) |
| You want to write the contract yourself from a skeleton | API Designs → New design → **Load blank template** |
| You want to see a complete compliant example | API Designs → New design → **Load reference sample** |

---

## 2. Standard or pass-through

The wizard asks this first.

| | **Standard API** (default) | **Pass-through API** |
|---|---|---|
| Choose it when | Consumers should get a clean, stable contract that does not depend on the target | Consumers already know the target's payload, or a mapping brings no value |
| Target specification | Recommended | **Required** |
| Resources | The same number as in the target. Without a target specification: the resources you confirm | Exactly the target's |
| Paths | Guideline names: `/getOrderMilestones/{order_id}` becomes `/order-milestones/{orderId}` | The target's own path is kept |
| Success payload | **Standard payload of the portal**: no envelope, `{ items, total }` for lists, standard names (`cust_nm` becomes `customerName`), `Money` and `Address`. Fields the target does not describe are entered by you (section 7.1a) | **As is**: field names, structure and types of the target |
| Failure payload | **APIM standard error** | **APIM standard error**. The target's own error payload is never published |
| Standard headers | `X-Client-Identifier`, `X-Client-CorrelationId`, `X-APIMsgRefId` | The same |
| Security, data governance, metadata | Applied | Applied, exactly the same |
| Work in the proxy | The developer builds the mapping. The YAML keeps where each field comes from in `x-target-…` markers | None for the payload |

**In both types** a version in the target's path (`/api/v1/…`) moves to the backend base path, because the gateway has its own version. The names of path parameters become camelCase; they are not part of what is sent.

**Pass-through and the naming rules.** The names of a target can break the rules `PATH-001`, `PATH-002`, `PATH-003` and `SCHEMA-001`. In a pass-through API these findings are **warnings instead of errors**, but only for paths and schemas that come from the target. The reviewer sees them. All other rules stay as strict as for every API.

---

## 3. How the analysis works

The portal has two analyzers. The list and wizard pages tell you which one is active.

| Analyzer | When active | Strengths | Notes |
|---|---|---|---|
| **AI (Claude)** | When the administrator has configured an Anthropic API key (`SPEC_AI_PROVIDER=auto` or `anthropic`) | Understands free-form documents, infers entities, fields, relationships and integration points from prose and diagrams described in text | Documents are sent to the configured AI provider. Follow your data-handling policy. |
| **Rule-based** | When no AI key is configured, or forced with `SPEC_AI_PROVIDER=heuristic` | Runs inside the portal; predictable | Needs the document conventions in section 5 for good results |

OpenAPI and Swagger files are always read by the portal itself, never by the AI. API specification *documents* (PDF, Word, text) are read by the active analyzer.

**Important design principle:** the analyzer only *proposes* the business model: which APIs, resources, fields and operations. The portal then builds the YAML with **deterministic code** that applies every design and security rule. The AI therefore cannot weaken security, break naming rules or skip error handling.

---

## 4. Before you start

* You need the **DESIGNER** role. The menu item **Design governance → YAML Generator** is visible only to designers.
* Collect your documents:

| Document type (tag in the wizard) | What the generator uses from it |
|---|---|
| **BRD**: business requirements | Purpose, scope, business rules (e.g. "cancel only while NEW"), volumes, data sensitivity |
| **User stories** | Operations: who does what on which business object; requirement IDs for traceability |
| **Solution design** | **Integration points**, systems of record, entities and fields, relationships, backend hosts and base paths |
| **Target design** | Target-state systems and interfaces (use it when it differs from the current solution design) |
| **Target specification** | The resources, payloads, host and authentication of the target API. One file per target system |
| **Other** | Anything else relevant: data dictionaries, interface specifications |

* Requirement and design documents: **PDF, DOCX, TXT, MD, CSV**.
* Target specifications: **OpenAPI 3.0 / 3.1 or Swagger 2.0** as `.yaml`, `.yml` or `.json`, or an API specification document in one of the document formats.
* At most **10 files** in total, **10 MB each**. Scanned image PDFs have no text; export them as text-based PDF or DOCX first.
* A target specification must be **one self-contained file**. References to other files are refused; bundle them first (for example with `redocly bundle`).

---

## 5. Preparing documents for the best results

Both analyzers work better with clearly structured documents. The rule-based analyzer **depends** on these conventions; the AI analyzer simply produces more accurate results with them.

### 5.1 Integration points (one API each)
Start a section for each backend system or bounded context:

```
## Integration point: Order Management (SAP S/4HANA)
host: sap-orders.internal.company.com
base path: /sap/opu/odata/orders
SAP is the system of record for orders and order lines.
```
Recognised labels: *Integration point*, *Integration*, *Interface*, *System of record*, *Backend system*, *Source system*, *Target system*, *Downstream system*, *Provider system*.

Each distinct integration point becomes **a separate YAML and a separate proxy**. The `host` and `base path` fill the `x-backend` block, which the developer form and the Southbound Confluence page use.

### 5.2 Entities and fields
Inside the integration point section:

```
Entity: Order
- orderNumber (string, required): business order number
- status (enum, read-only): one of NEW, CONFIRMED, SHIPPED, CANCELLED
- orderDate (date, required): date the order was placed
- totalAmount (decimal): total order value
- deliveryAddress (object, required): street, city, postal code, country
- contactEmail (email): partner contact

Entity: Order Line
- parent: Order
- productCode (string, required): product SKU
- quantity (integer, required): ordered quantity
```

| Element | Convention |
|---|---|
| Entity header | `Entity: <Name>` (also *Resource:*, *Business object:*, *Data object:*) |
| Field line | `- <name> (<type>, required, read-only): <description>` |
| Types | string/text · integer/int/count · decimal/number/amount · boolean/flag · date · datetime/timestamp · email · uuid · list/array · object/json |
| Enumerations | `one of A, B, C` in the description, with type `enum` |
| Nesting | `- parent: <Entity>`: the resource becomes `/parents/{parentId}/children` |
| Personal data | Names, emails, phones, addresses and dates of birth are flagged automatically with `x-pii: true` |

Don't list `id`, `createdAt` or `updatedAt`. The generator adds `<entity>Id`, `createdAt` and `updatedAt` itself.

### 5.3 User stories
```
US-101: As a partner, I want to create an order so that I can buy products.
US-102: As a partner, I want to view all my orders by status so that I can follow up.
US-104: As a partner, I want to cancel an order so that I do not receive goods I no longer need.
```
* Format: `<ID>: As a <role>, I want to <verb> <business object> …`
* The ID (e.g. `US-101`, `JIRA-2231`, `REQ-7`) becomes the traceability reference.
* `by <field>` becomes a list filter (`?status=`).

| Story verb (examples) | Operation generated | HTTP |
|---|---|---|
| view all, list, search, browse, find (plural object) | LIST | `GET /orders` (paginated, filters) |
| view, see, get, check, track (single object) | GET | `GET /orders/{orderId}` |
| create, add, register, submit, place, book, raise, request | CREATE | `POST /orders` (Idempotency-Key, 201 + Location) |
| update, edit, change, modify, amend | UPDATE | `PATCH /orders/{orderId}` (merge-patch) |
| replace | REPLACE | `PUT /orders/{orderId}` |
| delete, remove | DELETE | `DELETE /orders/{orderId}` (204) |
| cancel, approve, reject, confirm, close, assign, refund, ship, suspend, activate … | ACTION | `POST /orders/{orderId}/cancellation` (noun sub-resource) |

An entity that no story mentions gets standard list / create / get / update operations, and this is recorded as an **assumption**. When a create, update, action or delete exists, a GET by id is always added.

### 5.4 Target specification as a document
Ask the target team for the OpenAPI or Swagger file first: it holds types, limits and required fields. If there is only a document, the portal reads:

* **Operations**: method and path on one line (`GET /customers/{customerId}`) or in table cells, in either order.
* **Payloads**: JSON samples below an operation. Only the structure is used; the sample values are never copied, because they can be personal data.

Where a success payload is missing: a standard API takes it from the same business object elsewhere in the API, or you enter its fields (section 7.1a); in a pass-through API the schema accepts any object and an open question tells you.

### 5.5 How documents and target specifications are matched
An integration point in the documents belongs to a target specification when the host is the same, or when the name shares a word with the specification's title or file name. The matched documents add requirement IDs and field descriptions to the YAML.

* A requirement the target does not offer is **not generated**. It becomes an open question.
* An integration point **without** a target specification: for a standard API you confirm its resources; for a pass-through API it is not generated and becomes an open question.

---

## 6. Step by step in the portal

### 6.1 Open the generator
**Design governance → YAML Generator → New generation.** To try it out, click **Load sample documents**: it loads three requirement documents and two target specifications (partner order fulfilment) and fills in part of the context.

### 6.2 Wizard step 1: API context
| Field | Guidance |
|---|---|
| Project / capability title | Name of the initiative, e.g. *Partner Order Fulfilment* |
| Business domain | lowercase kebab-case, e.g. `order`, `customer`, `logistics` |
| Version | `1.0.0` for a new API; becomes the `/v1` in the server URL |
| **What do you want to build?** | **Standard API** or **Pass-through API** (section 2) |
| **Who will consume the API?** | **Internal**, **Partner (B2B)** or **Public**. This decides security (section 8) and data governance (section 9) |
| Which public consumers? | Public only: **web or mobile app**, or **third-party systems** |
| Internal authentication | Internal only: OAuth 2.0 client credentials (default), corporate JWT, or API key in a header |
| IdP authorization / token URL | Public web or mobile app only: your identity provider endpoints for Authorization Code + PKCE |
| Data classification | PUBLIC, INTERNAL, CONFIDENTIAL or RESTRICTED. The portal raises it when the fields are more sensitive; it never lowers it |
| Owner team, contact name, contact email | Written to `info.contact` and `x-api-metadata` |
| Gateway host | e.g. `api.company.com`; server URL `https://<host>/<api-name>/v<major>` |
| Additional instructions (optional) | Guidance for the analysis, e.g. *"Treat order lines as a sub-resource. Do not expose delete."* The AI analyzer uses this; the rule-based analyzer ignores it. |

### 6.3 Wizard step 2: Documents & target
There are two upload areas:

1. **Target specification.** The portal reads each file at once and shows the target's title, host and **number of resources**. Expand the row to see every resource. A file that cannot be read shows the reason; replace or remove it before you go on.
2. **Requirement and design documents.** The portal guesses each **document type** from the file name; correct it in the table if needed. YAML and JSON files are always treated as target specifications.

A target specification alone is enough. So are requirement documents alone, for a standard API.

### 6.4 Wizard step 3: Review & generate
Check the build type, the consumers, the **security** and **data governance** that will be applied, the number of resources and the payloads. Then click **Generate YAML**. The job page opens.

### 6.5 Progress
The **Progress** tab shows the steps:
1. *Extract text from the uploaded documents*
2. *Read the target specifications* (skipped when there are none)
3. *Analyse requirements and identify APIs*
4. *Generate OpenAPI 3 YAML per API*
5. *Validate each YAML against the active governance ruleset*

You get a notification **"YAML generated: …"** when it finishes. If a step fails, the error is shown; fix the cause and click **Retry**.

### 6.6 Confirm the resources (no target specification)
Without a target specification the job stops after the analysis with the status **AWAITING CONFIRMATION**, and you get the notification **"Confirm the resources: …"**. The tab **Resources to confirm** lists, per API, every resource found in the documents with its address and requirement IDs.

* **Remove** what should not be exposed. A requirement you leave out is recorded as an assumption.
* **Add resource**: type a plural noun, choose the operation, and if needed the resource it belongs to. The portal shows the address it will get. For an action, enter its name, for example `cancel`.
* **Confirm and generate YAML**: only now is the YAML written.

A resource you add has no business fields yet. Complete them in the tab **Standard payloads** (section 7.1a).

---

## 7. Reviewing the results

### 7.1 Generated YAML tab
There is one panel per API, labelled with its **integration point**. Each panel has:

| Tab / button | Use |
|---|---|
| **YAML** | Editable specification (Monaco editor) |
| **Standard payloads** | Standard API only: the fields of every request and response object (section 7.1a) |
| **Governance report** | Result of the active ruleset. Errors block the design draft; read the warnings. |
| **Preview** | Swagger UI rendering, the way consumers will read it |
| **Target resources (n of n)** | Every resource of the target next to the generated one. Missing or extra resources are listed; the comparison is repeated when you save an edit |
| **Open questions (n)** | What to resolve before submitting, and the assumptions made for this API |
| **Traceability** | Requirement ID → method, path, operation |
| **Re-check** | Lint your edits without saving |
| **Save changes** | Store your edits (re-checked automatically); the panel shows the *edited* tag |
| **Download YAML** | File `<api-name>-v<major>.yaml` for use elsewhere (IDE, repository, reviews) |
| **Create design draft** | Creates a DRAFT design in **API Designs** through the normal governed upload. Enabled only when the YAML has no blocking violations. |

### 7.1a Standard payloads tab
A standard API never publishes the target's payload. The portal derives a standard payload from the target; here you check and complete it.

1. Open an object. The tags show the resources that use it.
2. Change names, types, *List*, *Required*, *Read only*; open a row with **+** for description, length and allowed values.
3. **Field of the target** is the mapping for the developer; leave it empty when the name is the same.
4. An object marked **fields needed** could not be derived. Enter its fields; until then `SCHEMA-003` blocks the design draft.
5. **Save payloads** updates the YAML, its examples and the governance report.

Names are camelCase, allowed values UPPER_SNAKE_CASE. What the portal changes automatically: [Guide 41, section 6](41-confluence-pages-standard-contract-framework.md#6-standard-payloads).

### 7.2 Analysis tab
* **Target specifications**: title, host, authentication and number of resources.
* **APIs identified** from documents: API name, integration point, backend host, resources (nested ones show "in `parent`"), number of operations.
* **Assumptions**: decisions the analyzer made for you, e.g. default operations or an added GET.
* **Open questions: resolve these before submitting**, e.g. entities without field lists (placeholder fields used), a backend host not found, or an entity not linked to an integration point.

### 7.3 Your review checklist
- [ ] **Target resources** shows all resources of the target, and you want to expose each of them
- [ ] The **API split** is right: one API per system of record or capability, nothing mixed or missing
- [ ] **API names** describe business capabilities (vendor and tech words are removed automatically; rename if needed)
- [ ] **Resources and operations** match the user stories, with nothing extra exposed (remove operations you don't want)
- [ ] **Standard payloads**: every object holds business fields, not a copy of the target; no object is marked *fields needed*
- [ ] **Fields**: names, types, required flags, enums and lengths are correct; placeholder fields replaced
- [ ] **Personal data** flagged (`x-pii`) and minimised
- [ ] **Examples** contain no real personal data
- [ ] **Open questions** resolved
- [ ] **Governance report** without errors; warnings understood

---

## 8. Security applied automatically

| Consumer (`consumerType` in the YAML) | What is written into the YAML |
|---|---|
| **Partner** (`PARTNER`) and **Public – third-party systems** (`EXTERNAL`) | `x-mtls-required: true`; `oauth2` **client credentials** (token URL `https://<gateway>/oauth/v1/token`) described as certificate-bound; `<resource>.read` / `<resource>.write` scopes; read operations require `.read`, changing operations require `.write` |
| **Public – web or mobile app** (`BROWSER_APP`) | `oauth2` **authorization code** flow with your IdP URLs, described as PKCE for public clients (no client secret); read/write scopes |
| **Internal – OAuth 2.0 CC** | `oauth2` client credentials with read/write scopes |
| **Internal – JWT** | `http` `bearer` (JWT) scheme |
| **Internal – API key** | `apiKey` in header `x-api-key` (never in the query string) |

Applied for every consumer:
* every operation is secured (`SEC-001`)
* the **target's own authentication is never part of the contract**. Consumers authenticate at the gateway; the gateway authenticates at the target. The target's method is listed as an assumption for the developer
* sensitive names (password, token, card number…) are never generated as query filters. If the target requires one in the URL, `SEC-005` blocks the YAML and an open question tells you
* for a standard API every string has `maxLength`, `enum` or `format`, and every array has `maxItems` (`SEC-006`)
* `x-generation.securityReviewRequired: true` is added when the consumer and the data classification require a security review

---

## 9. Data governance applied automatically

| Check | What the generator does |
|---|---|
| Personal and sensitive fields | Compares each field name with the **field catalogue** (Data governance → Field Catalogue). Matches get `x-pii: true` and `x-data-term` |
| Classification | Raised to the class of the most sensitive field, for example INTERNAL to CONFIDENTIAL when an e-mail address is returned. The YAML header says so |
| Partner and public consumers | An open question lists every personal field that leaves the company. Confirm that each one is needed, or remove it |
| Payload | Not changed by data governance. The markers are annotations, also in a pass-through API |

The markers feed the debug masks, the payload logging rules and the data review. A name the catalogue does not know is not marked: check the fields yourself, and ask the DATA role to add missing names to the catalogue.

---

## 10. Design guidelines applied automatically

This table describes a **standard API**. A pass-through API gets the metadata, server URL, headers, error responses, security and backend rows; its names and success payloads stay as in the target.

| Guideline | How the generator applies it |
|---|---|
| OpenAPI 3.0.3, metadata (`OAS-001`, `INFO-001/002`) | `info` with title, semantic version, description, contact; `x-api-metadata` (apiName, domain, ownerTeam, consumerType, dataClassification, buildMode) |
| Server URL (`SRV-001/002`) | `https://<gateway>/<api-name>/v<major>` |
| Naming (`PATH-001..003`, `SCHEMA-001`) | Plural kebab-case resources, camelCase path params and properties, PascalCase schemas, UPPER_SNAKE enum values, verbs turned into noun sub-resources (`cancel` → `/cancellation`) |
| Operations (`OP-001..004`) | Unique camelCase `operationId` (`listOrders`, `cancelOrder`), summary, description (with the quoted user story), tags |
| Headers (`HDR-001`, `HDR-002`) | `X-Client-Identifier` and `X-Client-CorrelationId` on every request; both and `X-APIMsgRefId` on every response |
| Responses (`RESP-001..004`) | 2xx with schema and example; 400/401/403/(404)/(409)/429/500 referencing the standard `Error` schema |
| Schemas (`SCHEMA-002`) | `<Entity>`, `<Entity>Create`, `<Entity>Update`, `<Entity>List`, all via `$ref` |
| Pagination (`PAG-001`) | `limit` / `offset` on every collection GET |
| Idempotency | `Idempotency-Key` header on create and action operations; `Location` header on 201 |
| Backend | `x-backend` from the target specification or the integration point (host, base path) |
| Target | `x-target-operation` (method and path) and `x-target-payload` (place of the business object) per operation; `x-target-name`, `x-target-fields`, `x-target-type`, `x-target-values` per field. The design pages in Confluence show them as the mapping table |
| Provenance | `x-generation` (job, analyzer, documents, requirement refs, timestamp) and `x-source-refs` per operation |

---

## 11. Worked example: the samples

### 11.1 Documents and target specifications

Input: a BRD, user stories US-101…US-403, a solution design with two integration points, and two target specifications: `order-management-target.yaml` (Swagger 2.0, 7 resources) and `shipment-tracking-target.yaml` (OpenAPI 3.0, 3 resources). Consumer **Partner**.

**Result: 2 specifications without governance errors, with all 7 and 3 resources of the targets**

| Target | Standard API | Pass-through API |
|---|---|---|
| `GET /api/v1/orders` | `GET /orders` | `GET /orders` |
| `POST /api/v1/orders` | `POST /orders` | `POST /orders` |
| `GET /api/v1/orders/{order_id}` | `GET /orders/{orderId}` | `GET /orders/{orderId}` |
| `PUT /api/v1/orders/{order_id}` | `PUT /orders/{orderId}` | `PUT /orders/{orderId}` |
| `POST /api/v1/orders/{order_id}/cancelOrder` | `POST /orders/{orderId}/cancel-order` | `POST /orders/{orderId}/cancelOrder` |
| `POST /api/v1/orders/{order_id}/lines` | `POST /orders/{orderId}/lines` | `POST /orders/{orderId}/lines` |
| `GET /api/v1/getOrderMilestones/{order_id}` | `GET /order-milestones/{orderId}` | `GET /getOrderMilestones/{orderId}` |
| Field `order_number` | `orderNumber` | `order_number` |
| Error payload of the target | APIM standard error | APIM standard error |

The stories US-304 (confirm order) and US-302 (update order line) are listed as an open question: the target has no such resource, so nothing was generated for them.

### 11.2 Documents only

The same three documents without target specifications. After the analysis you confirm 10 and 3 resources.

**Result: 2 specifications without governance errors**

| API (proxy) | Integration point | Paths |
|---|---|---|
| `order-management` | Order Management (SAP S/4HANA) | `GET/POST /orders` · `GET/PATCH /orders/{orderId}` · `POST /orders/{orderId}/cancellation` · `POST /orders/{orderId}/confirmation` · `POST /orders/{orderId}/order-lines` · `GET/PATCH /orders/{orderId}/order-lines/{orderLineId}` · `GET /orders/{orderId}/order-milestones` |
| `shipment-tracking` | Shipment Tracking (Carrier Hub) | `GET /shipments` (filter `orderNumber`) · `GET /shipments/{shipmentId}` (current location) · `GET /shipments/{shipmentId}/location-updates` |

| Capability | User stories | Generated operations |
|---|---|---|
| Order creation | US-101, US-102 | `createOrder`, `createOrderLine` |
| Order status | US-201, US-202, US-203 | `getOrder`, `listOrders` (filter `status`), `listOrderMilestones` |
| Order updates | US-301, US-302, US-303, US-304 | `updateOrder`, `updateOrderLine`, `cancelOrder`, `confirmOrder` |
| Order location | US-401, US-402, US-403 | `getShipment`, `listShipments`, `listShipmentLocationUpdates` |

All YAMLs contain `x-mtls-required: true` and OAuth 2.0 client credentials with read/write scopes per resource. The samples and all outputs are in the repository under `templates/samples/spec-generation/`: `expected-output/` (documents only), `expected-output/standard-from-target/` and `expected-output/pass-through/`.

---


## 12. From generated YAML to a deployed API
1. **Create design draft** on each panel. The design appears in **API Designs** with status DRAFT.
2. On the design page, check the **Confluence pages** preview, then **Submit for review** (see the API Designer Guide). After the approval you publish the design pages and complete them.
3. Design governance approves and assigns a developer. The developer form is **pre-filled** from the YAML, including the backend from `x-backend`.
4. **Standard API:** the generated proxy sends the path and payload of the API to the target. The developer builds the mapping of paths and fields from the `x-target-…` markers and the design pages. The open question on the job page lists how many paths are affected.
5. The development reviewer approves and the portal deploys to dev.

---

## 13. Troubleshooting

| Problem | Cause | What to do |
|---|---|---|
| "character with byte sequence … has no equivalent in encoding \"WIN1252\"" | The portal **database** is not UTF8 (Windows PostgreSQL default); the file itself is fine | Administrator re-creates the database as UTF8 (README → *Database encoding*), then **Retry** |
| "No readable text found in <file>" | Scanned image PDF | Export a text-based PDF or DOCX, or paste the content into a .txt or .md file |
| "No entities or user stories could be recognised" | Rule-based analyzer could not find the structures | Add `Entity:` sections and `As a …, I want to …` stories (section 5), or ask an administrator to enable the AI analyzer |
| Only one API generated, but you expected several | No `Integration point:` sections, or entities not linked to them | Add one integration point section per system and place its entities inside it |
| "Order" has no fields yet (`SCHEMA-003`) | The target or the documents do not describe the payload | Enter the fields in the tab **Standard payloads** |
| Placeholder fields (name, description, status) | No field list for an entity | Add a field list, or edit the YAML |
| Wrong resource name (e.g. a phrase fragment) | Ambiguous story wording | Rephrase the story as "I want to `<verb> <object>`", or rename in the YAML |
| "Create design draft" disabled | Governance errors after your edits | Open the **Governance report** tab, fix, **Re-check** |
| "API … version … already exists" | A design with the same name and version exists | Change `info.version` or `x-api-metadata.apiName` |
| "A pass-through API needs the target specification" | No target specification uploaded | Upload it, or go back and choose **Standard API** |
| "not an OpenAPI 3.x or Swagger 2.0 document" | Another YAML / JSON file, or an old Swagger 1.x file | Export the specification again, or upload the API document as PDF, Word or text |
| "refers to other files" | The specification uses external `$ref`s | Bundle it into one file |
| "no operations found" | The API document has no recognisable method and path | Write each operation as `GET /customers/{customerId}` |
| Warnings `PATH-001` or `SCHEMA-001` in a pass-through API | The target's names differ from the guidelines | Expected. The reviewer decides; choose a standard API if the names must change |
| Error `SEC-005` on a harmless parameter, e.g. `companyId` | The rule also matches parts of words ("pan" in "company") | Request a rule waiver for this API (Design Standards) |
| The number of resources is not what you expected | Requirements are not in the target, or the target offers more | Check the tabs *Target resources* and *Open questions*; remove operations you do not want from the YAML |
| "The AI analyzer did not return a blueprint" | AI provider error or timeout | **Retry**; for very large documents, split or trim them |

---

## 14. FAQ

**Can developers or reviewers use the generator?** No. It is limited to the DESIGNER role. Administrators can also open it.

**Can I use the generator without a target specification?** Yes, for a standard API. You confirm the resources first.

**Can one generation mix pass-through and standard?** No. Start one generation per build type.

**Does the portal call the target system?** No. It only reads the files you upload, and never follows links or references in them.

**Is the generated YAML approved automatically?** No. It becomes a DRAFT design that you submit, and design governance reviews it as usual.

**Can I change the security later?** Yes, by editing the YAML. The governance rules still enforce the consumer-type requirements (e.g. partner APIs must keep mTLS and client credentials).

**Are my documents stored?** Yes. Originals, their SHA-256 and the extracted text are stored with the generation job for traceability, and are visible only to you (and administrators).

**What is sent to the AI provider?** Only when the AI analyzer is active: the extracted document text (up to the configured character limit), the resource list of the target specifications and the API context. OpenAPI and Swagger files themselves are not sent.

---

## Appendix: administrator configuration

| Variable | Default | Meaning |
|---|---|---|
| `SPEC_AI_PROVIDER` | `auto` | `auto` = Claude if `ANTHROPIC_API_KEY` is set, otherwise rule-based; `anthropic`; `heuristic` |
| `ANTHROPIC_API_KEY` | – | API key for the Anthropic API (store it in Secret Manager) |
| `SPEC_AI_MODEL` | `claude-sonnet-5-5` | Model used for the analysis |
| `SPEC_AI_MAX_INPUT_CHARS` | `400000` | Total document characters sent for analysis (split evenly across documents) |
