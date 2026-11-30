# Designer YAML Generation Guide

**Generate governed OpenAPI YAML from business requirements, user stories, solution design and target design documents**

Portal role: **DESIGNER** (only designers can use this feature) · Version 1.1

---

## 1. What the YAML Generator does

The YAML Generator turns your project documents into **API-first contracts**:

```
 BRD · user stories · solution design · target design
                    │  upload + API context (consumer type, classification …)
                    ▼
  1 Extract text ─▶ 2 Analyse requirements ─▶ 3 Build OpenAPI ─▶ 4 Governance check
                     (AI or rule-based)        (guidelines and       (active ruleset)
                                                security enforced)
                    ▼
  One YAML per integration point (= one Apigee proxy each)
                    ▼
  You review / edit / download  ─▶  "Create design draft"  ─▶  normal design review & approval
```

What you get:

| Output | Description |
|---|---|
| **One OpenAPI 3.0.3 YAML per integration point** | Each system of record or bounded context in your documents becomes its own API and, later, its own Apigee proxy |
| **Security built in** | Derived from the consumer type you choose (see section 7) |
| **Guideline compliant** | Naming, versioning, error model, pagination, examples, limits; checked against the active governance ruleset |
| **Traceability** | Every operation lists the requirement or user-story IDs it implements |
| **Analysis** | The APIs identified, plus the assumptions made and the open questions you must resolve |

The generated YAML is a **draft for you, the designer**. You stay responsible for the contract, and it still goes through design governance approval.

### When to use which option
| Situation | Use |
|---|---|
| You have requirement or design documents | **YAML Generator** (this guide) |
| You want to write the contract yourself from a skeleton | API Designs → New design → **Load blank template** |
| You want to see a complete compliant example | API Designs → New design → **Load reference sample** |

---

## 2. How the analysis works

The portal has two analyzers. The list and wizard pages tell you which one is active.

| Analyzer | When active | Strengths | Notes |
|---|---|---|---|
| **AI (Claude)** | When the administrator has configured an Anthropic API key (`SPEC_AI_PROVIDER=auto` or `anthropic`) | Understands free-form documents, infers entities, fields, relationships and integration points from prose and diagrams described in text | Documents are sent to the configured AI provider. Follow your data-handling policy. |
| **Rule-based** | When no AI key is configured, or forced with `SPEC_AI_PROVIDER=heuristic` | Fully on-premise; predictable | Needs the document conventions in section 4 for good results |

**Important design principle:** the analyzer only *proposes* the business model: which APIs, resources, fields and operations. The portal then builds the YAML with **deterministic code** that applies every design and security rule. The AI therefore cannot weaken security, break naming rules or skip error handling.

---

## 3. Before you start

* You need the **DESIGNER** role. The menu item **Design governance → YAML Generator** is visible only to designers.
* Collect your documents:

| Document type (tag in the wizard) | What the generator uses from it |
|---|---|
| **BRD**: business requirements | Purpose, scope, business rules (e.g. "cancel only while NEW"), volumes, data sensitivity |
| **User stories** | Operations: who does what on which business object; requirement IDs for traceability |
| **Solution design** | **Integration points**, systems of record, entities and fields, relationships, backend hosts and base paths |
| **Target design** | Target-state systems and interfaces (use it when it differs from the current solution design) |
| **Other** | Anything else relevant: data dictionaries, interface specifications |

* Formats: **PDF, DOCX, TXT, MD, CSV**. At most **10 files**, **10 MB each**. Scanned image PDFs have no text; export them as text-based PDF or DOCX first.

---

## 4. Preparing documents for the best results

Both analyzers work better with clearly structured documents. The rule-based analyzer **depends** on these conventions; the AI analyzer simply produces more accurate results with them.

### 4.1 Integration points (one API each)
Start a section for each backend system or bounded context:

```
## Integration point: Order Management (SAP S/4HANA)
host: sap-orders.internal.company.com
base path: /sap/opu/odata/orders
SAP is the system of record for orders and order lines.
```
Recognised labels: *Integration point*, *Integration*, *Interface*, *System of record*, *Backend system*, *Source system*, *Target system*, *Downstream system*, *Provider system*.

Each distinct integration point becomes **a separate YAML and a separate proxy**. The `host` and `base path` fill the `x-backend` block, which the developer form and the Southbound Confluence page use.

### 4.2 Entities and fields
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

### 4.3 User stories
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

---

## 5. Step by step in the portal

### 5.1 Open the generator
**Design governance → YAML Generator → New generation.** To try it out, click **Load sample documents**: it loads a three-document example (partner order fulfilment) and fills in the context.

### 5.2 Wizard step 1: API context
| Field | Guidance |
|---|---|
| Project / capability title | Name of the initiative, e.g. *Partner Order Fulfilment* |
| Business domain | lowercase kebab-case, e.g. `order`, `customer`, `logistics` |
| Version | `1.0.0` for a new API; becomes the `/v1` in the server URL |
| **Who will consume the API?** | **Internal**, **Partner (B2B)**, **External third party** or **Web / mobile app**. This decides all security measures (section 7). |
| Internal authentication | Internal only: OAuth 2.0 client credentials (default), corporate JWT, or API key in a header |
| IdP authorization / token URL | Web / mobile app only: your identity provider endpoints for Authorization Code + PKCE |
| Data classification | PUBLIC, INTERNAL, CONFIDENTIAL or RESTRICTED |
| Owner team, contact name, contact email | Written to `info.contact` and `x-api-metadata` |
| Gateway host | e.g. `api.company.com`; server URL `https://<host>/<api-name>/v<major>` |
| Additional instructions (optional) | Guidance for the analysis, e.g. *"Treat order lines as a sub-resource. Do not expose delete."* The AI analyzer uses this; the rule-based analyzer ignores it. |

### 5.3 Wizard step 2: Documents
Drag and drop your files. The portal guesses each **document type** from the file name. Correct it in the table if needed, and **Remove** files you don't want.

### 5.4 Wizard step 3: Review & generate
Check the summary, including the **security that will be applied**, then click **Generate YAML**. The job page opens.

### 5.5 Progress
The **Progress** tab shows four steps:
1. *Extract text from the uploaded documents*
2. *Analyse requirements and identify APIs (integration points, resources, operations)*
3. *Generate OpenAPI 3 YAML per API applying design & security guidelines*
4. *Validate each YAML against the active governance ruleset*

You get a notification **"YAML generated: <title>"** when it finishes. If a step fails, the error is shown; fix the cause (e.g. a scanned PDF) and click **Retry**.

---

## 6. Reviewing the results

### 6.1 Generated YAML tab
There is one panel per API, labelled with its **integration point**. Each panel has:

| Tab / button | Use |
|---|---|
| **YAML** | Editable specification (Monaco editor) |
| **Governance report** | Result of the active ruleset. It should show *"Fully compliant"*. |
| **Preview** | Swagger UI rendering, the way consumers will read it |
| **Traceability** | Requirement ID → method, path, operation |
| **Re-check** | Lint your edits without saving |
| **Save changes** | Store your edits (re-checked automatically); the panel shows the *edited* tag |
| **Download YAML** | File `<api-name>-v<major>.yaml` for use elsewhere (IDE, repository, reviews) |
| **Create design draft** | Creates a DRAFT design in **API Designs** through the normal governed upload. Enabled only when the YAML has no blocking violations. |

### 6.2 Analysis tab
* **APIs identified**: API name, integration point, backend host, resources (nested ones show "in <parent>"), number of operations.
* **Assumptions**: decisions the analyzer made for you, e.g. default operations or an added GET.
* **Open questions: resolve these before submitting**, e.g. entities without field lists (placeholder fields used), a backend host not found, or an entity not linked to an integration point.

### 6.3 Your review checklist
- [ ] The **API split** is right: one API per system of record or capability, nothing mixed or missing
- [ ] **API names** describe business capabilities (vendor and tech words are removed automatically; rename if needed)
- [ ] **Resources and operations** match the user stories, with nothing extra exposed (remove operations you don't want)
- [ ] **Fields**: names, types, required flags, enums and lengths are correct; placeholder fields replaced
- [ ] **Personal data** flagged (`x-pii`) and minimised
- [ ] **Examples** contain no real personal data
- [ ] **Open questions** resolved
- [ ] **Governance report** fully compliant

---

## 7. Security applied automatically

| Consumer type | What is written into the YAML |
|---|---|
| **PARTNER / EXTERNAL** | `x-mtls-required: true`; `oauth2` **client credentials** (token URL `https://<gateway>/oauth/v1/token`) described as certificate-bound; `<resource>.read` / `<resource>.write` scopes; read operations require `.read`, changing operations require `.write` |
| **BROWSER_APP** | `oauth2` **authorization code** flow with your IdP URLs, described as PKCE for public clients (no client secret); read/write scopes |
| **INTERNAL – OAuth 2.0 CC** | `oauth2` client credentials with read/write scopes |
| **INTERNAL – JWT** | `http` `bearer` (JWT) scheme |
| **INTERNAL – API key** | `apiKey` in header `x-api-key` (never in the query string) |

Applied for every consumer type:
* every operation is secured (`SEC-001`)
* sensitive names (password, token, card number…) are never generated as query filters (`SEC-005`)
* every string has `maxLength`, `enum` or `format`, and every array has `maxItems` (`SEC-006`)
* personal data is marked with `x-pii: true`
* for **RESTRICTED** data, `x-generation.securityReviewRequired: true` is added, so involve security governance

---

## 8. Design guidelines applied automatically

| Guideline | How the generator applies it |
|---|---|
| OpenAPI 3.0.3, metadata (`OAS-001`, `INFO-001/002`) | `info` with title, semantic version, description, contact; `x-api-metadata` (apiName, domain, ownerTeam, consumerType, dataClassification) |
| Server URL (`SRV-001/002`) | `https://<gateway>/<api-name>/v<major>` |
| Naming (`PATH-001..003`, `SCHEMA-001`) | Plural kebab-case resources, camelCase path params and properties, PascalCase schemas, UPPER_SNAKE enum values, verbs turned into noun sub-resources (`cancel` → `/cancellation`) |
| Operations (`OP-001..004`) | Unique camelCase `operationId` (`listOrders`, `cancelOrder`), summary, description (with the quoted user story), tags |
| Responses (`RESP-001..004`) | 2xx with schema and example; 400/401/403/(404)/(409)/429/500 referencing the standard `Error` schema |
| Schemas (`SCHEMA-002`) | `<Entity>`, `<Entity>Create`, `<Entity>Update`, `<Entity>List`, all via `$ref` |
| Pagination (`PAG-001`) | `limit` / `offset` on every collection GET |
| Idempotency | `Idempotency-Key` header on create and action operations; `Location` header on 201 |
| Backend | `x-backend` from the integration point (host, base path) |
| Provenance | `x-generation` (job, analyzer, documents, requirement refs, timestamp) and `x-source-refs` per operation |

---

## 9. Worked example: the sample documents

Input: three documents covering order creation, order status, order updates and order location:
* a BRD with business rules BR-01…BR-08
* user stories US-101…US-403
* a solution design with two integration points and their integration details (host, base path, backend authentication, timeouts, data mapping)

Consumer type **PARTNER**, classification **CONFIDENTIAL**.

**Result: 2 specifications, both fully compliant**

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

Both YAMLs contain `x-mtls-required: true`, OAuth 2.0 client credentials with read/write scopes per resource, and the `x-backend` details from the solution design. The sample documents and these outputs are in the repository under `templates/samples/spec-generation/`; in the portal, click **Load sample documents**.

## 10. From generated YAML to a deployed API
1. **Create design draft** on each panel. The design appears in **API Designs** with status DRAFT.
2. On the design page, check the **Confluence pages** preview, then **Submit for review** (see the API Designer Guide).
3. Design governance approves and assigns a developer. The developer form is **pre-filled** from the YAML, including the backend from `x-backend`.
4. The development reviewer approves and the portal deploys to dev.

---

## 11. Troubleshooting

| Problem | Cause | What to do |
|---|---|---|
| "character with byte sequence … has no equivalent in encoding \"WIN1252\"" | The portal **database** is not UTF8 (Windows PostgreSQL default); the file itself is fine | Administrator re-creates the database as UTF8 (README → *Database encoding*), then **Retry** |
| "No readable text found in <file>" | Scanned image PDF | Export a text-based PDF or DOCX, or paste the content into a .txt or .md file |
| "No entities or user stories could be recognised" | Rule-based analyzer could not find the structures | Add `Entity:` sections and `As a …, I want to …` stories (section 4), or ask an administrator to enable the AI analyzer |
| Only one API generated, but you expected several | No `Integration point:` sections, or entities not linked to them | Add one integration point section per system and place its entities inside it |
| Placeholder fields (name, description, status) | No field list for an entity | Add a field list, or edit the YAML |
| Wrong resource name (e.g. a phrase fragment) | Ambiguous story wording | Rephrase the story as "I want to <verb> <object>", or rename in the YAML |
| "Create design draft" disabled | Governance errors after your edits | Open the **Governance report** tab, fix, **Re-check** |
| "API … version … already exists" | A design with the same name and version exists | Change `info.version` or `x-api-metadata.apiName` |
| "The AI analyzer did not return a blueprint" | AI provider error or timeout | **Retry**; for very large documents, split or trim them |

---

## 12. FAQ

**Can developers or reviewers use the generator?** No. It is limited to the DESIGNER role. Administrators can also open it.

**Is the generated YAML approved automatically?** No. It becomes a DRAFT design that you submit, and design governance reviews it as usual.

**Can I change the security later?** Yes, by editing the YAML. The governance rules still enforce the consumer-type requirements (e.g. partner APIs must keep mTLS and client credentials).

**Are my documents stored?** Yes. Originals, their SHA-256 and the extracted text are stored with the generation job for traceability, and are visible only to you (and administrators).

**What is sent to the AI provider?** Only when the AI analyzer is active: the extracted document text (up to the configured character limit) and the API context. No credentials are sent.

---

## Appendix: administrator configuration

| Variable | Default | Meaning |
|---|---|---|
| `SPEC_AI_PROVIDER` | `auto` | `auto` = Claude if `ANTHROPIC_API_KEY` is set, otherwise rule-based; `anthropic`; `heuristic` |
| `ANTHROPIC_API_KEY` | – | API key for the Anthropic API (store it in Secret Manager) |
| `SPEC_AI_MODEL` | `claude-sonnet-5-5` | Model used for the analysis |
| `SPEC_AI_MAX_INPUT_CHARS` | `400000` | Total document characters sent for analysis (split evenly across documents) |
