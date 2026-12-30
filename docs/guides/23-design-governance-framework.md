# Guide 23 – API design governance framework (F1): what changed and how it works

This guide describes how framework **F1 API Design Governance** (Apigee X Platform Frameworks v1.1) is built into the portal: the shared standards library, the lint, rule waivers, the naming registry, the review checklist and the design KPIs. It is for the people who run, maintain and roll out the portal: platform engineers, architects (ARCHITECT), design reviewers, security, data governance and developers of the portal. The step-by-step manual for each role is [Guide 24](24-design-governance-user-guide.md).

The MVP of F1 was already in the portal: the rule engine, blocking upload, design review, templates, the YAML generator and the Spectral export (US-209). This version adds the **Next** stage of the framework.

```
 templates/api-standards/v1/common.yaml (ARCHITECT owns, changed by PR)
   Error · ProblemDetails · Money · Address · Pagination · limit/offset/idempotencyKey/correlationId · 9 responses · 5 headers
        │  $ref: 'api-standards/v1/common.yaml#/components/schemas/Money'
        ▼
 DESIGNER: editor / upload / YAML generator ──▶ lint (governance.service → ruleEngine.lintSpec)
                                                  1 bundle library refs → components, marked x-standard (LIB-003 = error)
                                                  2 OpenAPI validation + 37 rules (LIB-001/002, IDEM-001 new)
                                                  3 + naming registry (NAME-001/002, from the database)
                                                  4 approved rule waivers mark findings "waived" (not counted)
                                                  report: rulesetVersion, waivedCount, standards
        │ errors block the upload; the bundled spec is stored
        ▼
 Rule waiver register (rule_waivers)            Design review (APPROVER)
   DESIGNER asks: rule, API, path, ≤180 days       9-item checklist, all required to approve
   ARCHITECT / SECURITY / DATA decides (rule owner, never the requester) – shorten only
   scheduler: rule-waiver-expiry (6 h)          KPIs: first-time-right, lead time, findings / spec, library use, waivers
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Shared standards library | New folder `templates/api-standards/v1/common.yaml`: `Error`, `ProblemDetails`, `Money`, `Address`, `Pagination`; parameters `limit`, `offset`, `idempotencyKey`, `correlationId` (since 1.1.0 also `clientIdentifier`, `clientCorrelationId`, the matching headers, `XAPIMsgRefId` and the schema `OperationResult`: [Guide 41](41-confluence-pages-standard-contract-framework.md)); responses `BadRequest`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `UnprocessableEntity`, `TooManyRequests`, `TooManyRequestsWithLimits`, `ServerError`; headers `XCorrelationId`, `RetryAfter`, `XRateLimit*`. Owned by ARCHITECT, changed by pull request; a breaking change is a new folder `v2`. |
| `$ref` resolution | Specs refer to it with `$ref: 'api-standards/v1/common.yaml#/components/<kind>/<Name>'` (any path prefix before `api-standards/` is accepted, so `../api-standards/...` from an IDE works). The lint **bundles** the components into `components`, marked `x-standard: <canonical ref>`, together with the components they refer to (`Error` for `BadRequest`). The stored spec is the bundled one. |
| New lint rules | **LIB-001** (warn) a schema looks like `Money` / `Address` / `ProblemDetails` · **LIB-002** (warn) a library copy was changed or names an unknown component · **LIB-003** (error, not waivable) unresolvable library ref or a name clash · **IDEM-001** (warn) a POST answering 201 without `Idempotency-Key`. |
| Naming registry | New tab listing every API (latest version, not rejected / retired) by domain with base path and resources. The lint adds **NAME-001** (warn: similar name – word overlap ≥ 0.6 – or same title) and **NAME-002** (warn: base path already used). |
| Rule waivers | New exceptions register: one rule on one API (all versions), optionally below a location, justification, compensating controls, end date ≤ 180 days. Decided by the rule owner (DATA for `DATA-*`, SECURITY for the other security rules, ARCHITECT for the rest), never by the requester; the end date can only be shortened. Waived findings are shown, not counted. Revocable; expired by the scheduler. `PARSE`, `OAS-SCHEMA`, `LIB-003` are never waivable. |
| Review checklist | The design review requires all 9 checklist items to **approve** (consumer fit, resource model, naming & versioning, error model, limits / pagination / idempotency, security scheme & scopes, data classification, library reuse, examples). Stored with the review (`design_reviews.checklist`). |
| Ruleset ownership | ARCHITECT can now view and publish ruleset versions (with APPROVER and SECURITY). The lint report names the ruleset version used. |
| KPIs | First-time-right rate, median review lead time (submit → decision), open findings per spec (waived not counted), % of APIs using the library, waivers requested / active / ending in 14 days / past expiry, most frequent findings. |
| YAML generator | `specBuilder` takes `Error`, `limit`, `offset`, `idempotencyKey` and the error responses from the library (marked `x-standard`), so generated specs pass LIB-002. |
| Samples | The reference spec (`customer-accounts-v1.yaml`) carries the bundled library components and an `Idempotency-Key` on create; the blank template refers to the library with `$ref`. The copies served by the editor (`apps/portal-web/public/samples`) are identical (tested). |
| F3 interplay | DATA-004 (unmarked personal-looking field) skips fields inside library components; the field catalogue treats fields of a marked parent or of an `x-standard` schema as covered. `Address` has no markers itself – mark the property that uses it. |

What did **not** change: existing rules and their severities, the upload gate (errors block), the Security and Data reviews, Confluence pages. No cloud resources, no secrets, no Jenkins jobs.

---

## 2. The standards library

* **Location**: `<TEMPLATES_DIR>/api-standards/<version>/<file>.yaml` (`TEMPLATES_DIR` defaults to `../../templates`; the Docker image mounts `./templates` at `/templates`). Every `vN/*.yaml` file is loaded once and cached (`standards.ts#loadLibrary`).
* **Format**: a valid OpenAPI 3.0.3 document with `paths: {}` and components only. Components may refer to each other with local refs (`#/components/schemas/Error`); the bundler copies these dependencies too.
* **Canonical ref**: `api-standards/v1/common.yaml#/components/schemas/Money` – this is what `x-standard` holds and what usage is counted by.
* **Download**: `GET /api/v1/design-governance/standards/v1/common.yaml` (any signed-in user, like the Spectral export); the portal's *Standards library* tab and the editor drawer offer **Download** and **Copy $ref**.
* **Changing it**: pull request to the portal repository by an architect. A non-breaking change (new component, looser description) stays in `v1`; changing an existing component's shape is breaking – create `v2/common.yaml` and let APIs move with their next version. After a change, APIs that carry the old copy get **LIB-002** at their next upload until they take the new one.

### 2.1 Bundling rules (`bundleStandards`)

1. A component entry that is itself a library ref (`components.schemas.Error: {$ref: 'api-standards/…/Error'}`) is replaced in place by the library content. An alias name (`Amount: {$ref: …/Money}`) keeps the local name and points to the bundled `Money`.
2. Every other library ref in the document becomes a local ref; the component is copied into `components`.
3. A local component with the same name: if it is the library copy (same `x-standard` or the same content), it is kept (and marked); otherwise **LIB-003** (rename yours or use the library one).
4. Unknown component, wrong kind (a response used as a schema) → **LIB-003**.
5. `example` / `examples` are not walked. The input is not changed; bundling a bundled document changes nothing.

At **upload / edit** (`designs.service#governSpec`) the bundled document is stored as `spec_json`, and – when something was bundled – `spec_yaml` is the bundled YAML with a two-line header comment. Consumers of the stored spec (Confluence, artifacts, catalog, publications) therefore never see an unresolved library ref.

---

## 3. Lint changes

`lintWithActiveRuleset(doc, {registry?})` (governance.service) now:

1. loads the approved, unexpired waivers of `x-api-metadata.apiName` and computes the registry findings (both from the database);
2. calls `lintSpec(doc, overrides, rulesetId, {waivers, extra, rulesetVersion})`, which bundles, validates, runs the rules, appends the registry findings and marks waived findings.

The report gets `rulesetVersion`, `waivedCount` and `standards` (canonical refs in the spec). A waived finding has `waived: {id, validTo}`; counts and `valid` use unwaived findings only. Registry findings are always `warn` (ruleset overrides do not apply to them). The editor, upload, submit (re-lint) and publications all use the same function. **Submit** now stores the re-lint report, so the reviewer sees waivers decided after the upload.

| Rule | Default | What | Waiver owner |
|---|---|---|---|
| LIB-001 | warn | `components.schemas.X` without `x-standard` looks like `Money` (amount + currency, ≤ 4 props), `Address` (city + postcode + street line) or `ProblemDetails` (type + title + status + detail/instance) | ARCHITECT |
| LIB-002 | warn | a component marked `x-standard` differs from the library (marker ignored) or names an unknown component | ARCHITECT |
| LIB-003 | error | from the bundler; never waivable | – |
| IDEM-001 | warn | POST with a 201 response and no header parameter `Idempotency-Key` (path or operation level, refs resolved) | ARCHITECT |
| NAME-001 | warn | registry: other API (not the same `apiName`) with token similarity ≥ 0.6 or the same title; at most 3 reported | ARCHITECT |
| NAME-002 | warn | registry: other API with the same base path (server URL path) | ARCHITECT |

The Spectral export lists LIB-001, LIB-002 and IDEM-001 as portal-only (their logic is not expressible with Spectral core functions); NAME-* need the database and are not in the export; designers who download the library next to their spec still get the OpenAPI validation in the IDE.

---

## 4. Rule waivers

| Field | Meaning |
|---|---|
| `api_name` | `x-api-metadata.apiName` – a waiver covers every version of the API |
| `rule_id` | any rule except `PARSE`, `OAS-SCHEMA`, `LIB-003` |
| `path_prefix` | optional; covers only findings whose location starts with it (e.g. `paths./orders.post`) |
| `justification` (≥ 20 chars), `compensating_controls` | why, and what limits the risk / the plan to fix |
| `owner_role` | computed: `DATA` for `DATA-*`, `SECURITY` for other rules of category *security*, otherwise `ARCHITECT` |
| `valid_to` | after today, at most 180 days ahead |
| `status` | `REQUESTED` → `APPROVED` / `REJECTED`; `APPROVED` → `REVOKED` / `EXPIRED` |

* **Request**: DESIGNER, ARCHITECT, SECURITY, DATA. Only one open (requested or approved) waiver per API + rule + prefix (partial unique index). The owner role is notified.
* **Decide**: a user with the owner role (ADMIN passes), not the requester; comment required; the end date may be shortened, never extended; an end date already past cannot be approved. Concurrent decisions are refused (`WHERE status='REQUESTED'`).
* **Revoke**: the owner role, with a comment.
* **Expire**: scheduler job `rule-waiver-expiry` (every 6 hours) sets approved waivers past `valid_to` to `EXPIRED` and notifies the requester. The lint already ignores them from the day after the end date.
* **Audit**: `RULE_WAIVER_REQUESTED`, `RULE_WAIVER_APPROVED`, `RULE_WAIVER_REJECTED`, `RULE_WAIVER_REVOKED`, `RULE_WAIVER_EXPIRED`.

A waiver does not change a stored lint report by itself: it shows at the next lint of the API (edit, submit, publication).

---

## 5. Naming registry

`registryEntries()` = the latest version of every API name whose status is not `REJECTED` / `RETIRED`, with domain, owner, consumer type, all version numbers, base path (`servers[0].url` path) and first path segments as resources. The **Naming registry** tab groups them by domain and searches name, title, domain, base path and resources.

Similarity: names are split into words, words like *api, service, svc, management, mgmt, the, and, of, for* are dropped, a trailing *s* is removed, then the Jaccard overlap is computed (`customer-accounts` vs `customer-account-service` = 1.0).

---

## 6. Design review checklist

`REVIEW_CHECKLIST` (designgov.standard.ts, version 1) – the same 9 items as the design guidelines §11. `POST /designs/:id/review` accepts `checklist: string[]`; for `APPROVED` every item id is required (`checklistProblems`), otherwise 400 with the missing items. The items and version are stored in `design_reviews.checklist` and shown in the review history. Request changes / reject need no checklist.

---

## 7. Portal

### 7.1 Pages (menu group *Design governance*)

| Page | Route | Contents |
|---|---|---|
| Design Standards & Waivers | `/design-governance` | tabs **Overview** (KPIs, waivers, top findings, period), **Rule waivers** (filter, **Request waiver**, detail drawer with **Approve / Reject** and **Revoke**), **Standards library** (files with **Download**, components with description, usage and **Copy $ref**), **Naming registry** (search, by domain), **Standard** (checklist, rules with waiver owner) |
| Design editor | `/designs/new`, `/designs/:id/edit` | **Standards library** button: drawer with the components and **Copy $ref** |
| Governance report (design, editor) | – | ruleset version, *n waived*, library component count; waived findings greyed with the end date; **Request waiver** link (design owner, ARCHITECT, SECURITY, DATA) prefilled with API, rule and location |
| Design review modal | design detail | the 9 checklist items (all required to approve) |
| Dashboard | `/` | task per waiver waiting for your role; ARCHITECT quick action |

Links like `/design-governance?tab=waivers&request=1&api=…&rule=…&path=…` open the request drawer prefilled; `?waiver=<id>` opens a waiver.

### 7.2 Roles (F1 RACI → portal roles)

| Framework role | Portal role | In the portal |
|---|---|---|
| ARCH – owns the style guide and the ruleset; approves exceptions | ARCHITECT | rulesets, library (PR), decides design-rule waivers, KPIs |
| DES – designs, fixes violations, reuses the library | DESIGNER | library `$ref`, registry search, requests waivers |
| Design reviewer – checklist, approves or requests changes | APPROVER | checklist in the review; rulesets (as before) |
| SEC / DATA – own the security and data rules | SECURITY / DATA | decide waivers of their rules; SECURITY keeps ruleset rights |
| PO – consumer need and product fit | PRODUCT_OWNER | reads; the reviewer confirms *consumer fit* with them |
| DEV – early feasibility feedback | DEVELOPER | reads the library, registry and waivers |
| – | REVIEWER, PUBLISHER, OPS | read |
| – | ADMIN | everything |

Server-side lists: `DG_STAFF` (read), `WAIVER_REQUESTERS = [DESIGNER, ARCHITECT, SECURITY, DATA]`, deciders by rule (`waiverOwner`), `RULESET_OWNERS = [ARCHITECT, APPROVER, SECURITY]`.

### 7.3 Data model (`017_design_governance.sql`)

`rule_waivers` (see section 4; indexes `rule_waivers_open` – unique per API + rule + prefix while requested / approved – and `rule_waivers_api`); `design_reviews.checklist jsonb` (`{version, items}`).

### 7.4 API (`/api/v1/design-governance`)

`GET standards/:version/:file.yaml` (any signed-in user), `GET standard`, `GET kpis?days`, `GET library`, `GET registry?q`, `GET waivers?status&api`, `GET waivers/:id`, `POST waivers`, `POST waivers/:id/decision`, `POST waivers/:id/revoke`; `POST /designs/:id/review` accepts `checklist`.

---

## 8. Integration with existing portal flows

| Flow | Change |
|---|---|
| Governance lint (`/governance/lint`, editor) | bundling, waivers, registry findings, ruleset version |
| Design upload / edit | stores the bundled spec; header comment in `spec_yaml` when components were bundled |
| Submit | stores the re-lint report (waivers since the upload) |
| Design review | checklist required to approve |
| YAML generator | library components in generated specs |
| F3 data governance | DATA-004 and the field extraction skip library components |
| Rulesets | ARCHITECT may view and publish |
| Scheduler | job `rule-waiver-expiry` |
| Lifecycle page | DATA can open it (the journey already showed the data review) |

---

## 9. Setup checklist (go-live)

F1 needs **no cloud, Jenkins or Secret Manager change**.

1. **Migrate**: `npm run seed` (or `npm run migrate`) applies `017_design_governance.sql`.
2. **Roles**: give ARCHITECT to the architects who own the style guide (**Admin → Users & Roles**). SECURITY and DATA decide waivers of their rules.
3. **Library**: check `templates/api-standards/v1/common.yaml` with the architects; it is shipped with the portal (`TEMPLATES_DIR`). In Docker the `templates` folder is mounted read-only – no extra step.
4. **Ruleset**: an architect reviews the new rules' severities (**Governance Rulesets**) – LIB-001, LIB-002, IDEM-001 start as warnings.
5. **Existing APIs**: they keep their stored spec. At their next version, designers replace local `Error` / error responses with library refs (LIB-002 shows modified copies) and add `Idempotency-Key` to creates, or request a waiver.
6. **Check**: open **Design Standards & Waivers**; upload the blank template – the report shows *11 library component(s)*.

### 9.1 Rollback of F1 itself

* Rules: disable LIB-001 / LIB-002 / IDEM-001 in a new ruleset version (LIB-003 is part of the bundler; specs without library refs never hit it).
* Waivers: revoke them; the lint ignores revoked and expired waivers.
* The migration is forward-only; its table and column are read only by F1.

---

## 10. Tests

`services/portal-api/tests/designgov.test.ts` (33 tests): library content and validity; `findComponent`; bundling (transitive `Error`, in-place and alias entries, idempotence, identical local copy, unknown / wrong kind / clash, examples skipped); LIB-003 blocks and is never waived; LIB-001 look-alikes; LIB-002 modified / unknown; IDEM-001 with and without the header; DATA-004 skips library components; waivers in the lint (count, prefix, registry findings); `waiverProblems` (dates, 180 days, unwaivable rules, names); `waiverOwner`; name tokens, similarity, NAME-001 / NAME-002; the checklist; samples clean with library components and identical web copies; `standardCopy`; specgen; migration 017.

---

## 11. Not built (F1 Advanced and limits of this version)

* **Apigee API hub registration / sync** of approved specs and versions.
* **Nightly re-lint** of all approved specs against the newest ruleset ("debt" report).
* **Rule impact simulation** before publishing a ruleset (how many APIs would fail).
* **Pipeline re-lint** with the same ruleset version (the report now records the version; the Jenkins step is not built).
* A separate `api-standards` Git repository with its own releases (the library ships with the portal for now).
* Ruleset severities for the registry rules (NAME-* are always warnings).

Backlog: epic E25 in [03 – Product backlog](../03-product-backlog.md).

---

## 12. Files

| File | Purpose |
|---|---|
| `templates/api-standards/v1/common.yaml` | the shared standards library |
| `services/portal-api/src/modules/governance/standards.ts` | load, find, bundle, usage, modified copies, look-alikes, `standardCopy` |
| `services/portal-api/src/modules/governance/rules.ts` | LIB-001, LIB-002, IDEM-001 |
| `services/portal-api/src/modules/governance/ruleEngine.ts` | bundling, waivers, `NOT_WAIVABLE`, report fields |
| `services/portal-api/src/modules/governance/governance.service.ts` | waivers + registry into the lint |
| `services/portal-api/src/modules/designgov/designgov.standard.ts` | roles, checklist, waiver rules and owners, registry similarity |
| `services/portal-api/src/modules/designgov/designgov.{schema,service,routes}.ts` | API, KPIs, expiry |
| `services/portal-api/src/modules/designs/designs.{service,routes,repository}.ts` | bundled spec, submit report, checklist |
| `services/portal-api/src/modules/specgen/specBuilder.ts` | library components in generated specs |
| `services/portal-api/src/db/migrations/017_design_governance.sql` | waivers, checklist |
| `apps/portal-web/src/pages/designgov/DesignGovernancePage.tsx` | page, `LibraryBrowser` |
| `apps/portal-web/src/components/common.tsx` | `LintReportView` (waived, request link) |
| `docs/04-api-design-guidelines.md` §11–13 | checklist, library, idempotency, registry, waivers, rule index |
