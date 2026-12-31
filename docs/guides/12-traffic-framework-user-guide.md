# Guide 12 – Traffic & consumption: what each role does

This is the hands-on manual for the traffic framework (F4): tiers, proxy limits, consumer limits, suspensions and their deployment. Find your role in the table, then follow your section. How it works inside is in [Guide 11](11-traffic-framework.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| API product owner | PRODUCT_OWNER | [1](#1-api-product-owner-product_owner) | keep the tiers, approve consumer limits and quota requests |
| Architect | ARCHITECT | [2](#2-architect-architect) | set ceilings, approve proxy defaults and limits above a ceiling |
| API designer | DESIGNER | [3](#3-api-designer-designer) | mark heavy operations, document 429 responses |
| Design reviewer | APPROVER | [4](#4-design-reviewer-approver) | check traffic classes at G1 |
| API developer | DEVELOPER | [5](#5-api-developer-developer) | switch the framework on, keep proxy defaults, raise consumer limits, deploy |
| Development reviewer | REVIEWER | [6](#6-development-reviewer-reviewer) | check the traffic settings at G2 |
| Security | SECURITY | [7](#7-security-security) | suspend a consumer in an incident, end it afterwards |
| Tester | – | [8](#8-tester) | prove limits, headers and errors in non-production |
| DevOps / release manager | Jenkins (+ DEVELOPER or ARCHITECT) | [9](#9-devops-and-release-manager) | shared flow, pipelines, production runs |
| Consumer | CONSUMER | [10](#10-consumer-consumer) | see your limits, ask for more |
| Portal administrator | ADMIN | [11](#11-portal-administrator-admin) | roles, setup |

**Words used in this guide**

* **Level**: *product* (the API product, all its APIs together), *proxy* (one API), *operation* (one endpoint, called *resource* in Apigee). All levels apply at the same time; the first one used up stops the call.
* **Quota**: how many calls per minute, hour, day or month. **Spike arrest**: smooths bursts (e.g. `20ps` = 20 per second, `600pm` = 600 per minute).
* **Default**: the limit for every consumer. **Consumer limit**: a different limit for one app (higher, lower, or 0 = suspended). **Ceiling**: the highest consumer limit allowed without an architect's approval.
* **Set**: what one deployment writes to the gateway, e.g. `consumer-partner-app`. Nothing is live before its set is deployed.
* **APIM task**: your task or ticket id (e.g. `APIM-1234`, `INC-4711`). Every change needs one; Traffic & consumption groups all changes of a task.

Everything is in the menu group **Traffic & consumption**. Notifications (bell icon) link straight to the item that needs you.

---

## 1. API product owner (PRODUCT_OWNER)

You own the commercial side: what a consumer gets by default (tiers) and who gets more or less (consumer limits). You approve consumer limits of the APIs where you are the named product owner.

### 1.1 Keep the tier catalogue

1. **Traffic & consumption → Tiers**.
2. **New tier**: code (e.g. `GOLD`), name, quota (limit, interval, unit), spike arrest rate, optionally max payload, support level and a commercial note. **Save**.
3. To change a tier, click **Edit**. To retire one, switch **Active** off (existing products keep their values; developers no longer see it).

The tier a developer picks becomes the API product's quota (the product level) the next time the API is generated. Changing a tier does not change products that already exist.

### 1.2 Approve a consumer limit

You get the notification **Approve consumer limit: <app>**.

1. Open it, or **Consumer Limits → Waiting for me**.
2. Read **Limit**, **Valid**, **Reason** and the **APIM task**. Check the warnings:
   * *Above the ceiling*: an architect approves after you.
   * *can never be reached under …*: the limit is higher than a limit above it (e.g. a proxy limit above the product quota). Either it is intended, or ask for the product level to be raised too.
   * *does not use the traffic framework yet*: the limit has no effect on that proxy until it is regenerated.
3. **Approve**, or **Reject** with a reason (the author can change and resubmit).

You cannot approve a change you made yourself.

### 1.3 Approve a quota request from a consumer

You get **Approve quota: <app>** (Quota & Certificate Requests).

1. Check the requested limit, expected volume, justification and the end date (**Needed until**) if the request is temporary.
2. **Approve**. The portal creates an approved product-level consumer limit for the app (it replaces an open one on the same product) and tells the API team to deploy it. The consumer is notified.

### 1.4 Raise, lower or suspend a limit yourself

Follow [5.4](#54-raise-lower-or-suspend-a-consumer-limit). Someone else must approve it: when you are the API's named product owner, any other product owner (or an administrator) approves.

### 1.5 After an emergency suspension

Security tells you (**Consumer suspended: <app>**). When the incident is closed, open the suspension and **End suspension** (APIM task + comment), then ask the API team to deploy `consumer-<app>`.

### 1.6 Expiry reminders

Seven days before a temporary limit ends you get **Limit ends soon**. Renew it (**Change / renew**, new end date, at most 90 days) or let it end. After the end date the gateway ignores it; **End limit** to clean it up.

**Checklist:** tiers reviewed · every design has you as product owner where it should · "Waiting for me" empty · temporary limits renewed or ended.

---

## 2. Architect (ARCHITECT)

You protect the backends: ceilings come from backend capacity, and the proxy defaults must make sense. You approve proxy defaults and consumer limits above a ceiling.

### 2.1 Set ceilings

1. **Traffic & consumption → Proxy Limits → <proxy>**.
2. Fill the **ceiling** rows (proxy, and per operation where it matters): quota and/or spike. Only architects can change ceiling fields.
3. Enter the **APIM task** and in **Notes** where the capacity figure comes from. **Save draft**, then **Submit for approval** – another architect approves.

### 2.2 Approve proxy defaults

You get **Proxy limits to review: <proxy>**.

1. Open the proxy. Check:
   * the **backend protection** rate fits the backend capacity (all consumers together);
   * defaults are below their ceilings (the portal blocks anything above);
   * every **heavy** operation has a resource default quota (the portal blocks submitting otherwise);
   * the **Consistency warnings** (a resource default that can never be reached under the proxy default, a proxy default above the product quota).
2. **Approve**, or **Reject** with what must change.

You cannot approve your own change. After approval the developer deploys `proxy-<proxy>`.

### 2.3 Approve a consumer limit above a ceiling

You get **Above ceiling – approve consumer limit: <app>** after the product owner has approved.

1. Open it. The yellow box lists what is above the ceiling.
2. Decide whether the backend can take it (look at the proxy's backend rate and other consumers on the proxy page). Prefer a **temporary** limit for one-off needs.
3. **Approve** or **Reject**. Your approval must come from another person than the product owner's.

**Checklist:** ceilings set for every proxy with the framework · heavy operations covered · nothing waiting in Proxy Limits (status SUBMITTED) or Consumer Limits (Waiting for me).

---

## 3. API designer (DESIGNER)

1. In the OpenAPI document, mark expensive operations (exports, searches without paging, reports, bulk writes):

   ```yaml
   post:
     operationId: exportOrders
     x-traffic-class: heavy          # or standard (default)
   ```

   Any other value is a blocking error (**TRF-001**).
2. For heavy operations, document the 429 response with the headers the gateway sends (**TRF-002**, warning):

   ```yaml
   responses:
     '429':
       description: Too many requests
       headers:
         Retry-After:           { schema: { type: integer } }
         X-RateLimit-Limit:     { schema: { type: integer } }
         X-RateLimit-Remaining: { schema: { type: integer } }
         X-RateLimit-Reset:     { schema: { type: integer } }
   ```

3. Mention expected volumes in the description; the developer and architect use them for the defaults.

Design guideline: [04 – §5.5](../04-api-design-guidelines.md).

---

## 4. Design reviewer (APPROVER)

At the design review (G1), additionally check:

* expensive operations are marked `x-traffic-class: heavy` (ask the designer when in doubt);
* heavy operations document the 429 headers (TRF-002 warning in the lint report).

---

## 5. API developer (DEVELOPER)

### 5.1 Switch the framework on (development form)

1. Open the development request → **Traffic & protection** tab.
2. **Traffic & consumption framework (F4)** → **Framework (sf-traffic-policy-v1)** (preselected for new requests). It needs API key or OAuth client credentials. It replaces the proxy-wide spike arrest / quota and the `SF-FW-Quota` / `SF-FW-Spike-Arrest` frameworks.
3. Pick the **Tier**: it fills **Product quota** and **Product spike rate**. Adjust if the product owner agreed something else.
4. **Backend protection (all consumers)**: the rate for all consumers together (`backend.spike`; also the fallback until the approved proxy limits are deployed).
5. The **proxy and resource limits per consumer** you entered on the Traffic tab (default and ceiling, quota and spike) become the proxy's starting limits ([Guide 34](34-resource-targets-traffic-user-guide.md) §1.3); older requests use their per-operation quota overrides.
6. Validate and submit as usual.

After the development review (G2) you get **Complete the traffic limits of <proxy>**: the portal has created draft proxy limits from the form.

### 5.2 Complete and submit the proxy defaults

1. **Proxy Limits → <proxy>**.
2. Set the **backend protection** rate, the **proxy default** (per consumer) and the **operation defaults**. Every operation tagged **heavy** needs a quota default.
3. Fix everything in the red box; read the yellow warnings.
4. **APIM task**, notes → **Save draft** → **Submit for approval**. An architect approves (and may set ceilings first).

### 5.3 Deploy

When something is approved, the notification names the set to deploy.

1. **Traffic Deployments**: choose apps, proxies, products or APIM tasks (or use **Deploy…** on the proxy / limit page, which fills the selection).
2. **Preview**: check the KVM entries (`X.<proxy>` = proxy defaults, `C.<client id>` = a consumer), removals and anything *Not included* (e.g. not approved yet).
3. Choose the **environment**, keep the proposed **set name**, add a comment → **Deploy**.
4. The detail page shows the steps (commit → Jenkins job → pipeline → KVM read-back). **Retry** if it failed. The limit is live within 5 minutes.
5. Production: choose `prod` → **Prepare production deployment**. Then the release manager merges the PR and runs `release-prod/apigee-traffic-<set>` (section 9).

### 5.4 Raise, lower or suspend a consumer limit

Use this when the API team agrees a different limit with a consumer (product owners and architects use the same screen).

1. **Consumer Limits → New consumer limit**.
2. **Consumer app** → **Level** (API product, proxy or operation) → the target.
3. **Limit**: quota and/or spike arrest. A part you leave empty keeps the default. **Suspend** = quota 0 (403 for that level).
4. **Validity**: for a temporary need switch **Temporary** on and set **Valid to** (at most 90 days).
5. **Business reason** and **APIM task**.
6. Read **Checks and approvals** on the right: ceilings, warnings, who must approve. **Save and submit**.
7. When it is approved, deploy `consumer-<app>` (5.3).

One open limit per app and target: to change an existing one, open it and **Change / renew**. The approved version stays deployable until the new one is approved.

### 5.5 Key rotation

When a consumer rotates, revokes a key or deletes an app with limits, the portal redeploys `consumer-<app>` to that non-production environment automatically. For production, run the set's `release-prod` job (section 9).

**Checklist:** framework and tier chosen · proxy defaults submitted after G2 · heavy operations have defaults · approved changes deployed to every non-production environment · production prepared.

---

## 6. Development reviewer (REVIEWER)

At G2, in the development request:

* **Traffic & protection**: is the traffic framework on for APIs with external or partner consumers or heavy operations? Is the **tier** the one the product owner agreed? Is the backend protection rate realistic?
* The framework needs API key or OAuth client credentials; the form blocks other combinations.
* After approval, check the proxy limits were submitted (Proxy Limits → status SUBMITTED / APPROVED).

You can read every traffic page; you do not approve limits.

---

## 7. Security (SECURITY)

### 7.1 Suspend a consumer (incident)

1. **Consumer Limits → Emergency suspension**.
2. **Consumer app**, **Level** (product = all APIs of the product; proxy; or one operation) and target.
3. **What happened** and the **incident id** → **Suspend now**. It is approved at once; an open limit on the same target is ended. The product owner is informed.
4. Deploy it straight away: **Deploy consumer-<app>…** on the detail page → environment → **Deploy** (and prepare production). The consumer gets **403 `TRAFFIC.SUSPENDED`** within 5 minutes.

To block an app completely, you can also revoke its keys in the credentials view; a suspension is reversible and keeps the keys.

### 7.2 End a suspension

Open the suspension → **End suspension** (incident id + comment) → deploy `consumer-<app>` again. The product owner can do this too.

### 7.3 Review

Use **Consumer Limits → All** (emergency suspensions carry the tag *emergency*) and the **Audit Log** (`TRAFFIC_*` actions).

---

## 8. Tester

Test in a non-production environment after the set is deployed (wait 5 minutes for the KVM cache).

| Test | Expected |
|---|---|
| Normal call | 2xx with `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` |
| Exceed the operation quota (use a test app with a small consumer limit) | 429, body code `QUOTA_RESOURCE` (system `TRAFFIC`), `Retry-After` = seconds to reset |
| Exceed proxy / product quota | 429 `QUOTA_PROXY` / `QUOTA_PRODUCT` |
| Burst above the spike rate | 429 `SPIKE`, `Retry-After: 1` (spike arrest is approximate – test with a clear margin) |
| Suspended app | 403 `SUSPENDED` |
| Temporary limit after its end date | the default applies again |
| Key rotation | new key has the same limits after the automatic redeployment |
| CORS preflight (`OPTIONS`) | not counted |

Report the APIM task of the limit you tested with; it links all changes on **Traffic & consumption → task**.

---

## 9. DevOps and release manager

### 9.1 One-time setup

See [Guide 11, section 7](11-traffic-framework.md#7-setup-checklist-go-live): bootstrap again and merge, deploy `sf-traffic-policy-v1` after `sf-error-handler-v1`, deploy the `TRAFFIC` error set, IAM for KVM writes and app lookups.

### 9.2 Production run of a set

1. The portal deployment shows **AWAITING MANUAL** with the PR link and the job name.
2. Review and merge the PR (`traffic/sets/<set>.json`): check the keys and the removals.
3. Jenkins → `release-prod/apigee-traffic-<set>` → **Build** → approve. The log shows each key added / updated / removed, and *app <name> not found* when an app does not exist in the production org.
4. In the portal: **Traffic Deployments → Check what is live → prod** (only when production is in the portal's org).

To test a changed `sf-traffic-policy-v1` from a feature branch: `release-nonprod/apigee-sharedflow-sf-traffic-policy-v1` with `BRANCH` and a non-production `TARGET_ENV`. Never change counter key formats in v1 (Guide 11, 2.3).

### 9.3 Monitoring

Watch 429 and 403 rates per proxy (Apigee Analytics) and the deployment notifications. Dashboards per consumer are not built yet (Guide 11, section 9).

---

## 10. Consumer (CONSUMER)

### 10.1 See your limits

**Consumers → My Limits** shows, per app and API, the limit at each level and where it comes from: *product / tier*, *default*, or *consumer limit* (agreed for your app only). Operations with their own limit are listed separately. Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`.

**Consumers → App Usage** shows how much of each hourly, daily or monthly quota your app has used in the current window (warning from 80 %), with calls, errors, 429s and response times per API ([consumer guide, section 11.5](01-consumer-onboarding-guide.md#115-watch-your-usage-app-usage)).

When you get **429**: wait the number of seconds in `Retry-After`, then retry. The error body says which limit was reached (`QUOTA_PRODUCT`, `QUOTA_PROXY`, `QUOTA_RESOURCE` or `SPIKE`). A **403 `SUSPENDED`** means your app was suspended: contact the API team.

### 10.2 Ask for more

1. **My Apps** → your app → **Request higher quota**.
2. API product, requested limit and unit, expected volume and peaks, justification.
3. For a campaign or migration, set **Needed until** (at most 90 days).
4. **Send to product owner**. You are notified of the decision; the new limit is live once the API team has deployed it. **My Limits** then shows it as *consumer limit*.

---

## 11. Portal administrator (ADMIN)

1. Give people the **ARCHITECT** role (Users & Roles). Check that product owners, developers and security have their roles.
2. Make sure every design names its product owner – they approve consumer limits.
3. Run the setup in [Guide 11, section 7](11-traffic-framework.md#7-setup-checklist-go-live) with DevOps.

Administrators pass every role check; still follow segregation of duties (do not approve your own changes).

---

## 12. Common scenarios

| Scenario | Who | Steps |
|---|---|---|
| New API with heavy export | DES → DEV → ARCH → DEV | `x-traffic-class: heavy` (3) · framework + tier (5.1) · defaults incl. export (5.2) · approve (2.2) · deploy `proxy-<proxy>` (5.3) |
| Partner needs 3× for one month | Consumer or DEV → PO (→ ARCH) → DEV | quota request with end date (10.2) or temporary consumer limit (5.4) · approve (1.2/1.3, 2.3 if above ceiling) · deploy `consumer-<app>` |
| Abuse from one app | SEC → DEV/SEC → PO | emergency suspension (7.1) · deploy at once · end after the incident (7.2) |
| Lower a noisy consumer on one operation | DEV → PO | consumer limit at operation level (5.4) · approve · deploy |
| Backend capacity changed | ARCH → DEV | change ceilings / backend rate (2.1) · approve · deploy `proxy-<proxy>` |
| Temporary limit ending | PO / DEV | reminder → renew or end (1.6) · deploy |
| Promote to production | DEV → release manager | prepare `prod` (5.3) · merge + `release-prod` job (9.2) |

## 13. First pilot (end to end)

1. ADMIN: architect role assigned; setup done (Guide 11, 7).
2. DEV: development request with **Framework** and a tier → G2.
3. DEV: complete proxy limits → submit. ARCH: ceilings → approve.
4. DEV: deploy `proxy-<proxy>` to the first non-production environment.
5. DEV: consumer limit for a test app, temporary, above the ceiling → submit. PO approves, ARCH approves.
6. DEV: deploy `consumer-<app>`. TEST: run section 8.
7. SEC: emergency suspension on one operation → deploy → 403 → end → deploy → 200.
8. Release: prepare production, merge, run `release-prod`.

## 14. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| *Only an architect can set or change ceilings* | A developer changed a ceiling field. Leave ceilings to an architect. |
| *Operation … is marked heavy and needs a resource default quota* | Add a quota default for that operation before submitting. |
| *App … already has a limit on …* | One open limit per app and target: change the existing one (Change / renew), or end it first. |
| Approve button missing | You made the change, you are not the API's product owner, or the product owner has not approved yet (architect step). |
| Limit approved but nothing changes | Deploy the set; wait 5 minutes; check **Live in environments**. The proxy must use the framework (Proxy Limits → *Framework* column). |
| Deployment *Nothing to deploy* | Nothing in the selection is approved yet. |
| Production log: *app … not found in <org>* | The app does not exist in the production org yet; onboard it there, then run the job again. |
| *Check what is live*: outdated / not deployed | Deploy the listed set(s) again. *Should be removed*: deploy the app's set (it removes old keys). |
| A temporary limit still shows after its end | The gateway already ignores it. End it to clean up. |
