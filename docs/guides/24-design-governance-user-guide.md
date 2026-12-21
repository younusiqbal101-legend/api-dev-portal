# Guide 24 – API design governance: what each role does

This is the hands-on manual for framework F1. Every API contract follows one style guide that the portal checks at upload. It reuses shared building blocks from the **standards library** and is checked against the **naming registry** for duplicates. It is reviewed with a mandatory **checklist**. A rule that cannot be met now is accepted only through a time-boxed **rule waiver** decided by the rule's owner. Find your role in the table and follow your section. How it works inside is in [Guide 23](23-design-governance-framework.md); the rules themselves are in the [API design guidelines](../04-api-design-guidelines.md) (§11 checklist, §12 library / idempotency / registry / waivers, §13 rule index).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Architect | **ARCHITECT** | [1](#1-architect-architect) | **accountable**: style guide, ruleset versions, standards library, design-rule waivers, KPIs |
| API designer | DESIGNER | [2](#2-api-designer-designer) | reuse the library, search the registry, fix findings or request a waiver |
| Design reviewer | APPROVER | [3](#3-design-reviewer-approver) | review with the checklist; approve or request changes |
| Security | SECURITY | [4](#4-security-and-data-governance-security-data) | decide waivers of security rules; ruleset |
| Data governance | DATA | [4](#4-security-and-data-governance-security-data) | decide waivers of `DATA-*` rules |
| API product owner | PRODUCT_OWNER | [5](#5-api-product-owner-product_owner) | confirm consumer need and product fit |
| API developer | DEVELOPER | [6](#6-api-developer-developer) | early feasibility feedback; implement idempotent create |
| Reviewers, publishers, operations | REVIEWER, PUBLISHER, OPS | [7](#7-other-roles) | read |
| Portal administrator | ADMIN | [8](#8-portal-administrator-admin) | roles, migration, checks |

**Words used in this guide**

* **Finding**: one lint result (rule, severity, message, location). **Errors block** the upload; warnings are shown to the reviewer.
* **Standards library**: `api-standards/v1/common.yaml` – `Error`, `ProblemDetails`, `Money`, `Address`, `Pagination`, the paging, idempotency and correlation parameters, the standard error responses and rate-limit headers.
* **`$ref` to the library**: `$ref: 'api-standards/v1/common.yaml#/components/schemas/Money'`. At upload the portal copies the component into your spec and marks it `x-standard` (**bundling**).
* **Naming registry**: every API by domain, with its base path and resources.
* **Rule waiver**: an accepted finding – one rule, one API, optionally one location, until an end date (≤ 180 days).
* **Rule owner**: who decides a waiver – DATA for `DATA-*`, SECURITY for the security rules, ARCHITECT for the rest.
* **Checklist**: 9 items the design reviewer confirms to approve.

Everything is on **Design governance → Design Standards & Waivers** (`/design-governance`).

---

## 1. Architect (ARCHITECT)

You are **accountable** for F1: the style guide, the ruleset, the standards library and the waivers of design rules.

### 1.1 Ruleset (on change)

1. **Administration → Governance Rulesets**: open the active ruleset, change severities or switch rules off, publish a new version with a comment.
2. Before you raise a rule to *error*, check its impact. **Design Standards & Waivers → Overview → Most frequent findings** shows how often it is found in submitted / approved APIs. (An automatic impact simulation is planned – backlog E25.)
3. Every lint report shows the ruleset version (`ruleset vN` tag), so a reviewer knows which rules were applied.

### 1.2 Standards library (on change)

1. **Standards library** tab: see the components, their description and which APIs use them.
2. To change the library, open a pull request on the portal repository for `templates/api-standards/v1/common.yaml`.
   * Adding a component or clarifying a description is non-breaking. Keep it in `v1`.
   * Changing an existing component's shape is **breaking**. Create `v2/common.yaml` instead, and let APIs move with their next major version.
3. After the merge and portal deployment, APIs that hold an older copy get **LIB-002** at their next upload. Tell the designers.

### 1.3 Waivers of design rules (daily, from the dashboard)

1. The dashboard lists *Rule waiver: <rule> on <api>* for waivers you decide. Open one, or go to **Rule waivers** and filter *REQUESTED*.
2. Read the justification and compensating controls. Check the finding in the API's governance report: the link in the waiver goes to the API by name.
3. **Approve** with a comment. You may **shorten** the end date (never extend it). Or **Reject** with the reason.
4. You cannot decide your own request: another architect, or ADMIN, decides it.
5. **Revoke** an approved waiver when the reason is gone. The finding counts again at the next lint.

### 1.4 Watch (weekly)

**Overview** tab, period 30 / 90 / 180 / 365 days:

| KPI | Meaning | Act when |
|---|---|---|
| First-time-right | designs approved at their first review | falls: improve templates, rules or designer onboarding |
| Review lead time | median hours from submit to decision | grows: more reviewers |
| Open findings per spec | unwaived findings in the latest version of submitted / approved APIs | grows: guidance or rule severities |
| Library use | APIs with at least one library component | low: promote the library |
| Waivers | requested / active / ending in 14 days / past end date | past end date > 0: the expiry job has not run yet (runs every 6 h) |

---

## 2. API designer (DESIGNER)

### 2.1 Before you design

1. **Naming registry** tab: search for the business object (e.g. *order*). If an API already covers it, extend it (a new version) instead of creating a duplicate.
2. The lint warns too: **NAME-001** (similar API) and **NAME-002** (base path already used).

### 2.2 Use the library

1. In the editor click **Standards library**, pick a component and click **$ref** to copy it. Or start from **Load blank template**: it already refers to the library for the error responses, parameters and `Error`.
2. Paste the `$ref` where you need it:
   ```yaml
   parameters:
     - $ref: 'api-standards/v1/common.yaml#/components/parameters/idempotencyKey'
   responses:
     '400': { $ref: 'api-standards/v1/common.yaml#/components/responses/BadRequest' }
   properties:
     price: { $ref: 'api-standards/v1/common.yaml#/components/schemas/Money' }
     billingAddress:
       $ref: 'api-standards/v1/common.yaml#/components/schemas/Address'
       # Address has no markers itself – mark the property: x-pii / x-data-term (F3)
   ```
3. Working in your IDE? **Download** `common.yaml` and save it as `api-standards/v1/common.yaml` next to your spec, so the refs resolve locally.
4. When you save, the portal copies the components into the spec (marked `x-standard`). The stored YAML starts with a comment that says so. When you edit later, leave the copies unchanged (**LIB-002**). If the library is wrong, ask an architect.

### 2.3 Rules added by F1

| Rule | Severity | Fix |
|---|---|---|
| LIB-001 | warning | your schema looks like `Money` / `Address` / `ProblemDetails`: replace it with the library `$ref` |
| LIB-002 | warning | a library copy was edited or names an unknown component: restore it (delete it and use the `$ref`) |
| LIB-003 | **error** | a library `$ref` does not exist, or your own component has the same name as a different library one: fix the name / ref (no waiver possible) |
| IDEM-001 | warning | a create (`POST` → `201`) without `Idempotency-Key`: add the `idempotencyKey` parameter |
| NAME-001 / NAME-002 | warning | similar API or same base path: reuse / version the existing API, or explain to the reviewer |

### 2.4 Request a waiver (only when a finding cannot be fixed now)

1. In the governance report of your design (or in the editor), click **Request waiver** under the finding. The form opens with the API, the rule and the location filled in.
2. Keep the **location** to limit the waiver to that place, or clear it for the whole API.
3. Write **why** it cannot be met now (at least 20 characters) and the **compensating controls** or the plan to fix.
4. Choose the **end date**: as short as possible, at most 180 days.
5. **Request waiver**. The rule owner is notified (shown in the form: ARCHITECT, SECURITY or DATA). You get a notification when it is decided, revoked or expired.
6. Once it is approved, the finding shows *waived* with its end date and no longer counts. Submit re-checks the spec, so the reviewer sees it.
7. Before the end date, fix the finding in the next version of the API. An expired waiver is not renewed automatically; request a new one if you really must.

---

## 3. Design reviewer (APPROVER)

1. Open the submitted design and click **Review design**.
2. The governance report shows the ruleset version, the waived findings (greyed, with their end date) and the number of library components.
3. Go through the **checklist**. Every item is needed to **Approve**:
   consumer need and product fit · resource model · naming and versioning · error model · limits, pagination, idempotency ·
   security scheme and scopes · data classification · library reuse · examples.
   The hint next to each item says what to look at; details are in design guidelines §11.
4. For *consumer fit*, check the naming registry for duplicates and confirm the scope with the product owner.
5. If something is wrong, choose **Request changes** (or **Reject**) with comments; no checklist is needed. Do not approve "around" a finding. If the team must live with it for a while, the designer requests a waiver.
6. The review history shows *Checklist v1: 9 item(s) confirmed* for every approval.

The Security and Data reviews (F2 / F3) still block approval as before.

---

## 4. Security and data governance (SECURITY, DATA)

* You **own your rules**: SECURITY decides waivers of the security rules (category *security*, e.g. `SEC-*`, `SRV-001`). DATA decides waivers of `DATA-*`. The **Standard** tab shows the owner of every rule.
* Waiting waivers appear on your dashboard. Decide them as in [1.3](#13-waivers-of-design-rules-daily-from-the-dashboard): approve with a comment, possibly shorter; reject; revoke. Never decide your own request.
* Be strict on security and data rules. Approve only with real compensating controls, for the shortest time.
* SECURITY keeps the right to publish ruleset versions (with ARCHITECT and APPROVER).
* You may request waivers too (e.g. SECURITY for a design rule). The owner decides them.

---

## 5. API product owner (PRODUCT_OWNER)

* The reviewer's first checklist item is **consumer need and product fit**. Expect the question *"who consumes this, and does an existing API already cover it?"* and answer it in the design's comments or directly.
* Use **Naming registry** to see the APIs of your domain.

---

## 6. API developer (DEVELOPER)

* Give feasibility feedback early (comments on the design).
* **Idempotent create**: when the spec has `Idempotency-Key`, the backend must store the key with the result (at least 24 hours) and answer a repeated request with the first result, without creating a second resource (design guidelines §12.2).
* The library components you see in a spec (`x-standard`) are the enterprise standards – the error body is always the library `Error`.

---

## 7. Other roles

REVIEWER, PUBLISHER and OPS can read the page (library, registry, waivers, KPIs). An approved waiver is part of the API's record. Use it when you assess a release or a publication.

---

## 8. Portal administrator (ADMIN)

1. Run the migration (`npm run seed` applies `017_design_governance.sql`). No cloud, Jenkins or secret change is needed.
2. Give **ARCHITECT** to the architects (Admin → Users & Roles).
3. ADMIN passes every role check, but follow the segregation of duties: do not decide waivers you requested.
4. The library ships with the portal (`templates/api-standards`). If **Standards library** shows no files, check `TEMPLATES_DIR`.

---

## 9. Common scenarios

| Situation | What to do |
|---|---|
| A legacy backend cannot dedupe creates yet | designer requests an IDEM-001 waiver for `paths./orders.post` for 90 days with the plan; ARCHITECT approves |
| A team keeps its own `Money` with a different shape | LIB-001 warning; if the shape is really needed, rename it (no clash) and get a LIB-001 waiver; better, propose a library change |
| A spec copied an old `Error` | LIB-002: delete the copy and use `$ref: 'api-standards/v1/common.yaml#/components/schemas/Error'` |
| Upload fails with LIB-003 "already exists and differs" | your component has a library name: rename yours or use the library one |
| NAME-001 on a genuinely different API | explain it to the reviewer; if it recurs, request a NAME-001 waiver |
| A waiver is about to end | the dashboard / Overview shows *ending in 14 days*; fix it in the next version or request a new waiver |
| A waiver was approved but the report still counts the finding | the report updates at the next lint: edit and save, or submit |

---

## 10. First pilot (end to end)

1. ADMIN runs the migration and gives ARCHITECT to one architect.
2. Designer: **Load blank template**, adapt it, add a `POST` create without `Idempotency-Key`, save. The report shows *11 library component(s)* and IDEM-001.
3. Designer: **Request waiver** under IDEM-001, 30 days.
4. Architect: dashboard → the waiver → **Approve** with a shorter date.
5. Designer: submit. The report shows *1 waived*.
6. Reviewer: **Review design**, tick the 9 items, **Approve**.
7. Architect: **Overview** shows first-time-right 100 %, library use and 1 active waiver.

---

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "…is not in the API standards library" (LIB-003) | typo in the ref, or the component is in a newer library version than the portal has |
| "Confirm every checklist item before approving" | tick all 9 items, or choose Request changes |
| "Waivers of X are decided by SECURITY" | only the rule owner decides; ask that role |
| "There is already an open request or an approved waiver…" | one open waiver per API + rule + location; open the existing one |
| "The end date can only be shortened" | the decider cannot extend a request; ask for a new request |
| "X cannot be waived" | PARSE, OAS-SCHEMA and LIB-003 must be fixed |
| IDE shows unresolved `$ref` | save the library as `api-standards/v1/common.yaml` relative to the spec |
