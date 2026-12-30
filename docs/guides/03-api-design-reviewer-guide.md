# API Design Reviewer Guide

**Review, approve and assign API designs, and run design governance in the API Developer Portal**

Portal role: **APPROVER** (design governance team) · Version 1.0

---

## 1. Your role

You are the quality gate between design and development. You:
1. **review** submitted designs: approve, request changes or reject
2. **assign** approved designs to a developer, which creates a development request
3. **maintain governance**: rule severities (rulesets) and the standard Confluence templates

```
Designer submits ─▶ YOU review ─┬─ Approve ─▶ YOU assign developer ─▶ Development request
                                ├─ Request changes ─▶ back to designer
                                └─ Reject
```

**Segregation of duties:** the portal will not let you review a design you own. Review buttons are hidden on your own designs, and the server refuses the action.

---

## 2. Find designs waiting for review

* **Dashboard** → *My work queue*: "Review design: <title> v<version>" items, linked straight to the design.
* **Discover → API Lifecycle** shows every API as a graph from the first draft to its consumers: where it is stopped, who has to act (with how long it has been waiting) and where the work goes back to if it is rejected. **Waiting on me** lists the designs waiting for your approval (or security review) and APIs waiting for a developer to be assigned. The same graph is the **Journey** tab on each design.
* **Bell icon**: a notification for every new submission (also sent by email).
* **Design governance → API Designs** → status filter **SUBMITTED**.

---

## 3. Review a design: step by step

Open the design. The header shows title, version, status and owner. Work through the tabs:

| Tab | What to review |
|---|---|
| **Overview** | Consumer type, data classification, domain, description. **Resources** table: is the resource model consumer-centric, complete and consistent with the domain? |
| **Specification** | Read it as a consumer would: naming, payloads, examples, error responses, pagination |
| **YAML** | Detail checks: schemas, constraints, extensions |
| **Governance report** | The design passed all *error* rules or it could not have been saved. Check every **warning** and decide whether it is acceptable. |
| **Confluence pages** | A rendered preview of the design pages: Northbound, each Mediation page and Southbound (real pages are created only when the designer publishes the approved API to Confluence). Is the documentation complete and correct? |
| Side panel **Review history** | Earlier decisions and comments, so you can check that requested changes were made |

### 3.1 Review checklist
The automated rules cover syntax and conventions. Your review covers what a tool cannot judge. The **Review design** dialog
shows the portal's 9-item checklist (F1): consumer need and product fit · resource model · naming and versioning · error model ·
limits, pagination, idempotency · security scheme and scopes · data classification · library reuse · examples. **Every item
must be ticked to approve**; it is stored with your review. The points below explain what to look for:

- [ ] **Business fit**: resources model the consumer's needs, not the backend's tables
- [ ] **No leakage**: no backend system names, database IDs or technology terms in paths or fields
- [ ] **Consistency** with existing APIs in the same domain (check the **API Catalog** and **Design Standards & Waivers → Naming registry**; NAME-001/002 warnings)
- [ ] **Data classification** is right, and sensitive fields are minimised (do consumers really need them?)
- [ ] **Security** matches the consumer type and classification:
  * EXTERNAL/PARTNER: OAuth2 client credentials + `x-mtls-required: true`
  * BROWSER_APP: authorization code + PKCE or OIDC
  * RESTRICTED data: escalate to security governance
- [ ] **Scopes** are least privilege; read and write are separated
- [ ] **Errors and edge cases**: 404, 409, 422 where meaningful; `Idempotency-Key` on create and payment operations (IDEM-001)
- [ ] **Library reuse**: `Error`, `Money`, `Address`, pagination and headers from the standards library, unchanged (the report shows *n library component(s)*; LIB-001/002)
- [ ] **Versioning**: for a new version, check *Compatibility (F10)* on the design – the portal already refused breaking changes without a new major (VER-001); you decide the **WARNING** findings (new response enum value, new success code, removed request field) after looking at the **Consumer impact** in API Inventory & Versions ([Guide 30](30-api-lifecycle-user-guide.md), section 4)
- [ ] **Examples** are realistic and contain no real personal data
- [ ] **Warnings** are fixed or covered by an approved **rule waiver** (shown as *waived* with its end date). Do not approve around a finding: the designer requests a waiver from the rule owner ([Guide 24](24-design-governance-user-guide.md#3-design-reviewer-approver))

### 3.2 Record your decision
1. Click **Review design**.
2. In the **Design governance review** dialog choose a **Decision** (and, to approve, tick every checklist item):
   * **Approve**: the contract is accepted.
   * **Request changes**: the designer must fix and resubmit (the design becomes editable again).
   * **Reject**: the design is not accepted.
3. **Comments** are mandatory for Request changes and Reject, and recommended for Approve. Be specific: name the path, field or rule and say what to change.
4. Click **Submit review**.

The designer is notified immediately and the decision is written to the audit log.

**Approve** is disabled while a required Security review or **Data review** (F3: CONFIDENTIAL / RESTRICTED designs and designs with a RESTRICTED field) is open or has concerns. The Overview shows both states; the **Data** tab shows the class and masking of every field ([Guide 22, section 3](22-data-governance-user-guide.md#3-design-reviewer-approver)).

---

## 4. Assign an approved design to a developer

1. Open the **APPROVED** design and click **Assign to developer**.
2. Fill in the **Assign development request** dialog:

| Field | Guidance |
|---|---|
| Developer | Pick from users with the DEVELOPER role (searchable, shows the team) |
| Due date | Optional target date |
| Notes for the developer | Anything not in the spec: backend contacts, environments, known consumers, performance expectations |

3. Click **Assign**. The portal creates a development request (status **ASSIGNED**), notifies the developer and opens the request page.

You can assign the same design more than once if needed. Every request is listed on the design page under **Development requests**.

---

## 5. Follow up

* **Development governance → Development Requests** shows the status of everything you assigned: ASSIGNED, IN_PROGRESS, SUBMITTED, CHANGES_REQUESTED, PROVISIONING, DEPLOYED_DEV or FAILED.
* After approval the designer **publishes** the API: to the developer portal (API Catalog), Confluence, or both.
* After the development reviewer approves, the portal deploys automatically to dev and, if the API was published to Confluence, publishes the **developer pages** in their own folder (policies, shared flows, target servers, limits). The design pages stay as the designer completed them.
* The API appears in the **API Catalog** with its deployment and becomes available for consumer onboarding.

---

## 6. Governance administration

### 6.1 Rulesets (Administration → Governance Rulesets)
Architects (ARCHITECT) own the style guide and publish ruleset versions together with APPROVER and SECURITY (F1); every lint report shows the ruleset version it used.
Every rule (`OAS-001`, `PATH-003`, `SEC-003`, …) can be enabled or disabled and given a severity:

| Severity | Effect |
|---|---|
| **error** | Blocks upload, save and submission |
| **warn** | Shown to designers and reviewers; does not block |
| **info** | Informational only |

Steps:
1. Change the **Enabled** switch or the **Severity** for the rules you want to change.
2. Click **Publish new version**.
3. The new version becomes **active** immediately. **Version history** keeps every earlier version for audit.

Impact:
* new uploads and every **re-submission** are checked against the active version
* existing designs are not re-checked until they are submitted again
* announce severity increases to designers in advance

### 6.2 Documentation templates (Administration → Doc Templates)
Two sets of Confluence templates. **Design pages**: overview, northbound, mediation, mediation of a resource (rendered once per resource), southbound. **Developer pages**: the same and *shared flows and configuration*.

* Written in Confluence storage format with Handlebars placeholders, for example `{{spec.title}}`, `{{#each spec.resources}}…{{/each}}`, `{{#if spec.mtlsRequired}}…{{/if}}`.
* The variables of each set are listed above the editor.
* Helpers: `fill` (a place people complete), `valueOr`, `code`, `yesNo`, `eq`, `join`, `inc`, `or`.

To change a template: edit it in the editor → **Save template**. A template that does not give a valid page is refused. The next publish uses it; what people wrote on published pages stays. Keep headings and the first column of tables stable, because the merge recognises its content by them. Check the result in any design's **Confluence pages** preview. Details: [Guide 41, section 4](41-confluence-pages-standard-contract-framework.md#4-templates).

### 6.3 Guidelines page
**Discover → Guidelines & Rules** shows designers the active ruleset. Keep the guideline documents (`docs/04-api-design-guidelines.md`, `docs/06-security-guidelines.md`) in step with rule changes.

---

## 7. Writing good review comments

| Instead of | Write |
|---|---|
| "Naming is wrong" | "`/accountDetails` → use `/accounts/{accountId}`; details belong in the resource (guideline §3.1)" |
| "Security issue" | "Consumer type PARTNER but the scheme is apiKey. Use oauth2 clientCredentials and add x-mtls-required: true (SEC-003)" |
| "Too much data" | "Remove `dateOfBirth` and `nationalId` from `Account`: not needed by partners, classification CONFIDENTIAL" |

## 7a. Deprecating and retiring an API (role guide RG01)

The API's **product owner** decides deprecation; you (a design reviewer) can do the same steps on their behalf.

| Step | Where | What happens |
|---|---|---|
| Deprecate | Approved design → **Deprecate** | Choose the **sunset date** (at least **6 months** away for partner / external APIs and APIs published for public developers, **3 months** for internal ones), the **replacement API** and the **reason**. Status → **DEPRECATED**. Every consumer with an app on the API gets a notification and an e-mail. The catalog shows *Deprecated – switched off <date>* and the replacement. |
| Remind | Deprecated design → **Remind consumers** | Sends the reminder again. Use it at about 50 % and 90 % of the notice period. |
| Retire | Deprecated design → **Retire** | Allowed on or after the sunset date, or earlier when no consumer app is left. Status → **RETIRED**. The API disappears from the API Catalog and from consumer onboarding; remaining consumers are told. |
| After retiring | Release manager / Confluence | The portal lists the proxy deployments: ask the release manager to undeploy them from Apigee (RG09) and archive the Confluence pages. |

---

## 8. Quick reference

| Action | Where | Button |
|---|---|---|
| See pending reviews | Dashboard / API Designs (SUBMITTED) | – |
| Review | Design page | **Review design** → decision → **Submit review** |
| Assign | Approved design page | **Assign to developer** → **Assign** |
| Tune rules | Administration → Governance Rulesets | **Publish new version** |
| Edit templates | Administration → Doc Templates | **Save template** |
| Approve consumer onboarding (if you also hold this duty) | Onboarding → request | **Security approval** panel |
