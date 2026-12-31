# Guide 30 – API lifecycle, versioning & deprecation: what each role does

This is the hands-on manual for framework F10:

* Every API version has a visible **lifecycle state**.
* **Breaking changes are found automatically**: at upload, at submission and in the pipeline.
* A breaking change needs a **new major version**.
* Old versions are **deprecated with a sunset date** and then **retired** with clear tasks for OPS and DATA.

Find your role in the table and follow your section. How it works inside is in [Guide 29](29-api-lifecycle-framework.md). Deprecation notices and retirement rules are also in role guide RG01.

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Product owner | PRODUCT_OWNER | [1](#1-product-owner-product_owner) | **accountable**: plan APIs, own versions, deprecate, set sunset dates, retire, talk to consumers |
| Architect | ARCHITECT | [2](#2-architect-architect) | the versioning policy and the diff rules; the `compat` gate setting |
| API designer | DESIGNER | [3](#3-api-designer-designer) | compatible changes or a new major version; migration notes |
| Design reviewer | APPROVER | [4](#4-design-reviewer-approver) | decide on WARNING findings; check the version |
| API developer | DEVELOPER | [5](#5-api-developer-developer) | build v2 beside v1; keep `contracts/<proxy>.json` generated |
| Operations | OPS | [6](#6-operations-ops) | the retirement task: undeploy, revoke products, watch remaining traffic |
| Data governance | DATA | [7](#7-data-governance-data) | the retirement task: retention and data registrations |
| Consumer | CONSUMER | [8](#8-consumer-consumer) | migrate before the sunset date |
| Other roles | REVIEWER, SECURITY, TESTER, PUBLISHER | [9](#9-other-roles) | read the inventory and the findings |
| Portal administrator | ADMIN | [10](#10-portal-administrator-admin) | migration, bootstrap, analytics permission |

**Words used in this guide**

* **Version**: `info.version` of the design, in SemVer form `MAJOR.MINOR.PATCH`, for example `1.4.0`. The major is also in the base path (`/v1`) and in the proxy name (`orders-v1`).
* **Baseline**: the version a new one is compared with. It is the highest **approved** (or deprecated / retired) version of the same API that is lower than the new one.
* **Finding**: one difference between the baseline and the new version, with a level:
  * **BREAKING**: an existing consumer can fail, for example a removed operation or field, a new required field, a changed type, a narrower enum or a new scope;
  * **WARNING**: strict consumers may fail, for example a new enum value in a response, a new success code or a removed request field;
  * **COMPATIBLE**: additive, for example a new operation, a new optional field or a new response field;
  * **INFO**: documentation only.
* **VER-001**: breaking change without a new major version. The upload or submission is refused.
* **VER-002**: additive change released as only a patch. This is a warning: use a minor version.
* **VER-003**: the new version is not higher than the baseline. Refused.
* **Lifecycle state**: Planned → Design → Build → Published → Deprecated → Retired.
* **Sunset date**: the day a deprecated version may be switched off. Consumers get at least 3 months' notice, or 6 months for partner and public APIs.

Everything is on **Discover → API Inventory & Versions** (`/inventory`).

---

## 1. Product owner (PRODUCT_OWNER)

You are **accountable** for the lifecycle of your APIs: when they start, which versions exist, when an old version goes, and what consumers are told.

### 1.1 Plan a new API

1. **API Inventory & Versions → Planned → Plan an API**.
2. Fill in:
   * the name (kebab-case, for example `invoice-api`; it becomes the design's API name);
   * the title and the purpose;
   * the domain, the consumer type and the target date.
3. Tell the designer the name. When they upload the first design with this name, the plan turns **Started**, you become the design's product owner if none is set, and you are notified.
4. Plans you no longer need: **Cancel** with a reason.

You cannot plan a name that already exists. A new major version of an existing API is a new design of that API, not a plan.

### 1.2 Keep your inventory clean

1. **Inventory** tab, filter **Attention → No owner**: versions without a product owner. Ask the designer or approver to set the owner on the design page.
2. **Overview**:
   * *% of APIs with an owner* (target 100 %);
   * *APIs past their sunset date* (target 0);
   * *Median migration time*.

### 1.3 A new major version is published: deprecate the old one

1. Open the old version's design page and click **Deprecate**:
   * **Sunset date**: the portal refuses dates with less than 3 months' notice (6 for partner / public).
   * **Replacement**: the new approved major version.
   * **Reason**: at least 10 characters.
2. Consumers are notified with the replacement. The catalogue shows a deprecation warning with the sunset date and the replacement, and tells new integrations not to start on it.
3. Before announcing, open the API in **API Inventory & Versions → Consumer impact**. It lists each app with its owner and calls in the last 30 / 90 days, plus apps with traffic that are not known to the portal. Talk to the big consumers first.
4. Closer to the date, use **Remind consumers** on the design page.

### 1.4 Retire

1. **Deprecations** tab: days to sunset, consumers left and the replacement per version.
2. Retire on the design page with **Retire**. This is allowed on or after the sunset date, or earlier when no consumer app is left.
3. Retiring opens two tasks:
   * **OPS**: undeploy and revoke products;
   * **DATA**: retention and data registrations.
   You are notified when each is done. Check them in **Retirement tasks**.
4. Your dashboard lists your APIs that are **past their sunset date**. Retire them or agree a new date with the remaining consumers.

---

## 2. Architect (ARCHITECT)

You own the versioning policy and the diff rules.

1. **Versioning policy** tab: the states with entry / exit criteria, the policy text and every rule with its level. The rules come from `ci/scripts/oas-diff.js`. To change a rule's level, change that file (with a test in `tests/versioning.test.ts`) and bootstrap the APIM repo. The portal and the pipeline then use the new rule together.
2. **Releases → Release policy → Breaking contract changes (F10)**:
   * *off*: no gate;
   * *warn* (default): findings are shown and the build continues;
   * *block*: VER-001 / VER-003 fail the proxy build.
   Publish the gate settings afterwards (F8). Move to *block* once your proxies carry `contracts/<proxy>.json`.
3. Watch **Overview → Breaking changes caught before release**. Anything below 100 % means a breaking change reached an approved version without a new major. Open the version in the drawer and find out why.

---

## 3. API designer (DESIGNER)

### 3.1 Change an existing API

1. Upload the new version with a higher `info.version`.
2. The portal compares it with the baseline:

| Result | What you see | What you do |
|---|---|---|
| No finding / only INFO | Upload OK; *Compatibility (F10)* shows "none" or "patch" | Nothing |
| COMPATIBLE / WARNING with a minor version | Upload OK; the findings are listed | Explain the WARNINGs in the description for the reviewer |
| COMPATIBLE with only a patch | Upload OK with **VER-002** warning | Raise the minor version |
| BREAKING without a new major | **Upload refused, VER-001**, with the breaking findings | Make it compatible (keep the field, make the new field optional, add instead of rename), **or** start a new major version |
| Same or lower version | **Refused, VER-003** | Raise the version |

3. Keep changes compatible where you can:
   * Add a field instead of renaming it.
   * Make new request fields optional with a default.
   * Do not tighten `maxLength` / `minimum` or remove enum values from requests.
   * Never remove a response field: mark it `deprecated: true` instead.

### 3.2 A new major version

1. Set `info.version` to `2.0.0` and the server URL path to `/…/v2`.
2. Upload with the same API name. The baseline is the latest 1.x, and the major bump makes the breaking findings allowed.
3. Write a short **migration note** in the description, covering what changed and how to move. The product owner links it when deprecating v1.

### 3.3 Before you upload

In the API drawer (**API Inventory & Versions**, click the API): **Compare two versions** to see the findings of any two versions to see the findings in advance. In the APIM repo you can also run:

```
node ci/scripts/oas-diff.js --old old.json --new new.json
```

---

## 4. Design reviewer (APPROVER)

1. On every design page, check the **Compatibility (F10)** item:
   * the baseline;
   * the required bump against the actual bump;
   * the findings.
2. VER-001 cannot reach you: it is refused at upload and at submission. You decide the **WARNINGs**:
   * Is a new success code or a new enum value in a response acceptable for the known consumers?
   * Check **Consumer impact** in the inventory drawer before you accept.
3. A new major version: check that the base path and the planned proxy name (`-v2`) carry the major, and that a migration note exists.
4. Like the product owner, you can deprecate, remind and retire (RG01).

---

## 5. API developer (DEVELOPER)

1. A new major is a **new proxy** (`orders-v2`) next to the old one: a new development request for the v2 design. Do not change the major inside an existing proxy. The `compat` gate warns about that.
2. Every development request commits `contracts/<proxy>.json`, the approved contract. **Do not edit it**: the gate compares it with the default branch.
3. In the build log, the stage *Quality gates* has a **compat** line:
   * `PASS contract unchanged`;
   * `PASS … compatible`;
   * `WARN VER-002 …`;
   * `FAIL/WARN VER-001 …` with up to 20 findings.
   A VER-001 in the pipeline means the contract on your branch differs from the approved design. Regenerate through the portal rather than editing the spec in the repo.
4. Old proxies without `contracts/<proxy>.json` skip the gate until their next development request.

---

## 6. Operations (OPS)

When a version is retired you get a **retirement task** (notification, dashboard, **API Inventory & Versions → Retirement tasks**). The task text lists the recorded deployments and products.

1. Undeploy the proxy in every listed environment. Production goes through the `release-prod` job only.
2. Remove the API products from the remaining apps, then delete the products.
3. Open the API in the drawer, **Consumer impact**: traffic in the last 30 days must be 0. Apps with traffic that the portal does not know about are listed separately; chase their owners.
4. **Mark done** with a note of what you did (for example "undeployed from eval and prod, product orders-v1-product deleted").

Only OPS (or ADMIN) can complete this task.

---

## 7. Data governance (DATA)

When a version is retired you get the **DATA retirement task**.

1. Check that the logs and stored data of the API follow the retention of its data class (F3).
2. Remove its entries from `data/registrations/<env>/<proxy>.json` with the next data deployment (F3 Jenkinsfile.datagov).
3. **Mark done** with a note.

Only DATA (or ADMIN) can complete this task.

---

## 8. Consumer (CONSUMER)

* When a version you use is deprecated, you get a notification with the sunset date and the replacement. The catalogue shows the version as deprecated, with the replacement.
* Onboard to the replacement, test it in the sandbox, switch your app, and stop calling the old version before the sunset date. After that date the old version may be switched off at any time.
* Minor and patch versions never need a change from you. That is the versioning policy, and the portal enforces it.

---

## 9. Other roles

| Role | What F10 gives you |
|---|---|
| REVIEWER (development) | The compat gate line in the build; a new major in a new proxy only |
| SECURITY | `SECURITY_ADDED` / `SCOPE_ADDED` are breaking: new security requirements need a new major or a migration with the consumers |
| TESTER | The test suite is regenerated with the new contract (F9); a new major has its own suite |
| PUBLISHER | The inventory shows what is published, deprecated and retired |

---

## 10. Portal administrator (ADMIN)

1. Run `npm run seed` (migration 020).
2. **With the owner's OK**: `npm run bootstrap:apim`, then merge the PR. It brings `ci/scripts/oas-diff.js`, the compat gate and the `Jenkinsfile.proxy` fetch. **Integration health** warns until the file is on the base branch.
3. **With the owner's OK**: give the portal service account `roles/apigee.analyticsViewer` for the traffic in **Consumer impact**.
4. You can create plans for another product owner, cancel any plan and complete any task.

---

## 11. Common scenarios

| Situation | What to do |
|---|---|
| Upload refused with VER-001 for a renamed field | Keep the old field (optionally `deprecated: true`) and add the new one → minor version |
| Upload refused with VER-001 and the change is really needed | New major version `2.0.0`, base path `/v2`; later deprecate v1 |
| VER-002 warning | Use `1.3.0` instead of `1.2.1` |
| VER-003 | The version already exists or is lower than an approved one |
| Path parameter renamed `{id}` → `{orderId}` | Not a change: no finding |
| The gate says "major version change inside orders-v1" | The v2 design needs its own development request and proxy `orders-v2` |
| Consumer impact shows "traffic not available" | Mock mode, or the portal account lacks `apigee.environments.getStats` |
| An app calls v1 but is not in the portal | Listed under unknown apps; find the owner in Apigee and bring it into the portal |
| Cannot retire: "n consumer app(s) still use this API" | Wait for the sunset date, or migrate the apps first |

---

## 12. First pilot (end to end)

1. ADMIN: migration 020; bootstrap merged; analytics viewer granted (owner's OK).
2. PRODUCT_OWNER: plan `invoice-api`. DESIGNER: upload its first design. The plan shows **Started**.
3. DESIGNER: upload a new minor version of an existing pilot API with one added operation. Result: COMPATIBLE, minor, OK.
4. DESIGNER: try the same with an operation removed. Result: VER-001, upload refused. **Overview** counts it as caught.
5. DESIGNER: upload it as `2.0.0` with `/v2`. Then APPROVER approves, DEVELOPER creates `<api>-v2`, and the build shows the compat line.
6. PRODUCT_OWNER: check the consumer impact of v1, deprecate it with v2 as the replacement, and retire it once no consumer is left.
7. OPS and DATA: complete their retirement tasks. PRODUCT_OWNER: the **Overview** shows the migration time.

---

## 13. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| No *Compatibility (F10)* on a design | First version of the API (no approved baseline), or uploaded before F10 – saving a new spec version computes it |
| Findings compare against an unexpected version | The baseline is the highest **approved** version below the new one; drafts and rejected versions are ignored |
| *compat SKIP no --base-ref* | The default-branch fetch failed in Jenkins (network / credentials); the gate never blocks for that |
| *compat SKIP no contracts/<proxy>.json* | Proxy generated before F10 – run its development request again |
| *Only OPS completes this task* | The task belongs to another role |
| *The task is already done* | Someone completed it already – see **Done by** |
| *An API named … already exists* when planning | Plan only new APIs; a new major version is a new design |
| 403 on the page | Consumers do not see the inventory |
