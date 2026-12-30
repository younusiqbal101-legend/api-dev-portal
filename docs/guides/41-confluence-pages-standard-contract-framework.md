# Guide 41 – Confluence design and developer pages, standard headers and payloads: what changed and how it works

Three changes belong together, because each one feeds the next:

1. **Standard headers.** Every operation of every specification declares the same client and reference headers. The lint refuses a
   specification without them.
2. **Standard payloads.** The YAML generator no longer copies the target's payload into a standard API. It writes a payload in the
   portal's standard, and asks the designer for the fields it cannot derive.
3. **Two sets of Confluence pages.** The designer's pages say *what was agreed*, the developer's pages say *what was built*. They
   are in two folders. What people write on a page stays when the portal publishes again.

Steps per role are in [Guide 42](42-confluence-pages-standard-contract-user-guide.md).

---

## 1. What changed at a glance

| Area | Before | Now |
|---|---|---|
| Confluence pages | One page tree per API, overwritten at every publish | Design pages and developer pages in two folders, merged with people's changes |
| Design pages | – | Prepared from the approved specification; the designer completes them in Confluence |
| Developer pages | The same pages with some development details | Own pages, read from the generated proxy: steps, policies, shared flows, configuration |
| Headers | `X-Correlation-ID` recommended | Client and reference headers required in every operation (`HDR-001`, `HDR-002`) |
| Standard API from a target specification | The target's payload with renamed fields | Payload in the portal's standard; missing fields are entered by the designer (`SCHEMA-003`) |
| Pass-through API | The target's payload | Unchanged: the target's payload, plus the standard headers |
| Gateway | Returns `X-Correlation-ID` | Also returns `X-APIMsgRefId` and the client's own headers |
| Roles | – | No new role |

## 2. Confluence: two folders

```
<parent page CONFLUENCE_PARENT_PAGE_ID>
├── API Design Pages                      what was agreed    (designer)
│   └── Orders API v1 (1.0.0) - Design
│       ├── … - Northbound
│       ├── … - Mediation
│       │   └── … - Mediation - GET /orders        one page per resource
│       └── … - Southbound
└── API Developer Pages                   what was built     (developer)
    └── Orders API v1 (1.0.0) - Development
        ├── … - Northbound
        ├── … - Mediation
        │   └── … - Mediation - GET /orders        one page per resource
        ├── … - Southbound
        └── … - Shared flows and configuration
```

A "folder" is a normal Confluence page that lists its child pages. That works the same on Cloud and Data Center. The names come
from `CONFLUENCE_DESIGN_FOLDER` and `CONFLUENCE_DEVELOPER_FOLDER`. The portal creates both when it needs them and never changes
their text again.

| | Design pages | Developer pages |
|---|---|---|
| Published by | the designer who owns the API, or ADMIN | the provisioning run; later the assigned developer, or ADMIN |
| When | the design is **APPROVED**, so the Security and Data reviews are done where they are required | the API is deployed to development |
| Again | button **Update design pages** | every deployment run, or button **Update developer pages** |
| Source | approved specification, `x-backend`, mapping markers of the YAML generator | approved development request and the generated proxy bundle |
| People add | agreements, target samples, transformation logic, limits, error mapping | differences from the design, notes, how the transformation is built |

The provisioning step publishes developer pages only when the designer has published the API to Confluence. Otherwise the step is
skipped, and the developer can publish later from the request.

The developer pages name KVMs, keys and Secret Manager use. They never contain values or secrets. In the portal their preview is
open to staff roles only, not to consumers.

## 3. Merging with people's changes

The portal stores what it wrote on each page (`confluence_pages.base_body`). At the next publish it compares three versions:

* **base** – what the portal wrote last time
* **portal** – what the portal would write now
* **page** – what is in Confluence now

| Portal's content | Page | Result |
|---|---|---|
| not changed | changed by a person | the person's text stays |
| changed | not changed | the portal's new content is written |
| changed | changed, says the same | nothing to do |
| changed | changed differently | the person's text **stays**; the portal's content is listed at the end of the page under **Portal updates to check** |
| new row or section | – | added at its place |
| removed | not changed | removed |
| removed | changed by a person | stays |
| not changed | removed by a person | stays removed |

The comparison goes from the section to the paragraph or table, then to the row and the cell. A designer can therefore fill in one
cell of a table while the portal updates the cell next to it. Rows are recognised by their first cell and columns by their name, so
people may move rows and add columns. Formatting alone is not a change.

**Other cases**

| Case | What happens |
|---|---|
| Page renamed or moved in Confluence | the new title and place stay |
| Page deleted in Confluence | created again at the next publish |
| Somebody saves the page while the portal publishes | the portal reads the page again and merges again, up to three attempts |
| Another page already has the title | publishing stops with a message; the other page is not touched |
| Resource removed from the specification | its page is no longer updated and stays in Confluence |

The portal page shows per Confluence page: *new*, *updated*, *merged with changes on the page*, and every place that needs a check.

## 4. Templates

`templates/confluence/design/` and `templates/confluence/developer/` replace the four former templates. An administrator edits them
under **Administration → Doc Templates**.

| Helper | Use |
|---|---|
| `{{fill "hint"}}` | a place people complete, shown as *To complete: hint* |
| `{{valueOr value "hint"}}` | the value, or the place to complete when the portal does not know it |
| `{{code value "json"}}` | code block |
| `{{yesNo value}}`, `{{join list ", "}}`, `{{eq a b}}`, `{{or a b}}`, `{{inc n}}` | small helpers |

A template is rendered with a sample API before it is saved. It is refused when the result is not a valid page.
Keep headings and the first column of tables stable: the merge recognises sections and rows by them.

Copies of the **former** templates that were saved in the portal are no longer used. Transfer the changes you still need.

## 5. Standard headers

| Header | Request | Every response | Value |
|---|---|---|---|
| `X-Client-Identifier` | yes | yes | calling application or channel, returned unchanged |
| `X-Client-CorrelationId` | yes | yes | the consumer's own id of the call, returned unchanged |
| `X-APIMsgRefId` | – | yes | the gateway's reference of the call (Apigee message id, also in the log entry) |

* **Declared, not mandatory for consumers.** The contract declares the request headers with `required: false`, so existing
  consumers keep working.
* **Library.** The definitions are in `api-standards/v1/common.yaml` 1.1.0: parameters `clientIdentifier` and
  `clientCorrelationId`, headers `XClientIdentifier`, `XClientCorrelationId` and `XAPIMsgRefId`. The standard error responses contain them.
* **Lint.** `HDR-001` checks the request headers of each operation, `HDR-002` every documented response including errors. Both are
  errors and block upload and submission.
* **Adding them.** The YAML generator adds them always, also for pass-through APIs. For an existing YAML the design editor has the
  button **Add standard headers** (`POST /governance/standard-headers`); it keeps comments and formatting.
* **Gateway.** `sf-trace-context-v1` accepts a client header of 1 to 64 letters, digits, `.`, `_`, `:` or `-`, starting with a letter
  or digit. Any other value is removed and neither passed on nor returned. `sf-hook-postproxy-v1` sets the response headers, also for errors.

Designs that were approved before are not checked again. They need the headers at their next upload or submission.

## 6. Standard payloads

| Build type | Success payload |
|---|---|
| **Pass-through** | exactly the target's request and response |
| **Standard**, target payload known | rewritten to the portal's standard, see below |
| **Standard**, payload not known | marked `x-fields-required: true`; the designer enters the fields in the tab **Standard payloads** |

What the generator does with a known payload (`standardPayload.ts`):

| Target | Standard |
|---|---|
| envelope such as `{ status, message, data: { … } }` | the business object itself |
| list in any form | `{ items, total }` |
| `CustomerResponseDTO`, `createOrderRequest` | `Customer`, `OrderCreate`, `OrderUpdate`, `OrderList` |
| `cust_nm`, `ord_dt` | `customerName`, `ordDate`: camelCase, known abbreviations written out |
| `id` | `orderId`, a string |
| creation and change dates and users | `createdAt`, `updatedAt`, `createdBy`, `updatedBy` |
| amount + currency | library schema `Money` |
| postal address | library schema `Address` |
| only an outcome (`success: true`) | library schema `OperationResult` |
| `in-transit` in a list of values | `IN_TRANSIT` |

Where a field comes from stays in the YAML: `x-target-name`, `x-target-fields`, `x-target-type`, `x-target-values`, and
`x-target-payload` on the operation. The design pages show it as the mapping table. Sample values of the target are never copied.

`SCHEMA-003` (error) blocks the upload while a payload has no fields.

**Not generated: the transformation in the proxy.** The generated proxy does not map the standard payload to the target's payload.
The developer builds this from the mapping table (backlog US-1418).

## 7. Setup and rollout

| Step | Who | What |
|---|---|---|
| 1 | Administrator | Optional: set `CONFLUENCE_DESIGN_FOLDER` and `CONFLUENCE_DEVELOPER_FOLDER`. Defaults: *API Design Pages*, *API Developer Pages* |
| 2 | Administrator | Start the API: migration `027_confluence_pages.sql` runs by itself |
| 3 | Administrator | Check **Doc Templates**; transfer changes from former copies |
| 4 | Platform team | Bootstrap and deploy `sf-trace-context-v1` and `sf-hook-postproxy-v1`. Until then the contract declares the new headers but the gateway does not return them |
| 5 | Designers | Publish the design pages of approved APIs once, so that they are created in the new folder |
| 6 | Designers | Delete the former pages when nothing on them is needed any more |

Pages published before stay in Confluence as they are. The portal does not update, move or delete them, and shows a hint on the design.

The technical user needs *View*, *Add page* and *Edit page* in the space, as before.

**Going back:** the former version of the portal ignores the new tables and column. To allow uploads without the headers for a while,
set `HDR-001` and `HDR-002` to *warn* in a new ruleset version, or grant a rule waiver for one API.

## 8. API

| Method and path | Who | Purpose |
|---|---|---|
| `POST /designs/{id}/confluence` `{ "area": "DESIGN" \| "DEVELOPER" }` | owner of the design / assigned developer, ADMIN | publish or update the pages of one area |
| `GET /designs/{id}/confluence-preview` | signed-in users who can open the design | design pages as the portal writes them |
| `GET /designs/{id}/confluence-preview/developer` | staff roles | developer pages, empty before the first deployment |
| `POST /governance/standard-headers` | signed-in users | returns the YAML with the missing headers added |
| `GET` / `PUT /spec-generation/{id}/results/{index}/payloads` | owner of the job | read / save the standard payloads |

## 9. Files

| File (`services/portal-api/src/modules/…`) | Purpose |
|---|---|
| `confluence/confluence.context.ts` | what the templates get |
| `confluence/confluence.templates.ts` | template keys, helpers, preview |
| `confluence/confluence.publish.ts` | folders, page tree, results |
| `confluence/confluence.merge.ts` | the merge |
| `governance/standardHeaders.ts` | the headers: check and add |
| `specgen/standardPayload.ts` | rewrite of a target payload |
| `specgen/payloadFields.ts` | read and write the fields for the editor |

Tests: `confluenceMerge`, `confluencePages`, `standardHeaders`, `standardPayload`, `observabilitySharedFlow`, `specgenTargets`, `specgenSamples`.

## 10. Limits

* A change of the same cell or paragraph on both sides needs a person. The portal keeps the page's text and lists its own.
* A table whose columns the portal renames is not merged; it is listed as one place to check when people changed it.
* Abbreviations the generator does not know stay as they are (`ord_dt` becomes `ordDate`). The designer corrects them in the tab **Standard payloads**.
* Changes on the design pages do not flow back into the specification. A change of the contract is made in the YAML and reviewed again.
