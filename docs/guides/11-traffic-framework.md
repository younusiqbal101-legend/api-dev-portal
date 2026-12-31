# Guide 11 – Traffic & consumption framework (F4): what changed and how it works

This guide describes how framework **F4 Traffic & Consumption** (Apigee X Platform Frameworks v1.1) is built into the portal, the generated proxies, the APIM repository and the pipelines. It is for the people who run, maintain and roll out the portal: platform engineers, architects, DevOps and developers of the portal. The step-by-step manual for each role is [Guide 12](12-traffic-framework-user-guide.md).

```
 Portal                                         APIM repo + Jenkins                    Apigee X (each environment)
 ──────                                         ───────────────────                    ───────────────────────────
 Tiers (PO) ───────────▶ API product quota      traffic/sets/<set>.json                KVM "traffic-limits"
 Proxy Limits (DEV/ARCH) ─▶ review (ARCH) ─┐    apigee-traffic-<set>  ─────────────▶   X.<proxy>      defaults, ceilings, backend rate
 Consumer Limits (PO/ARCH/DEV) ─▶ PO (+ARCH)├─▶ release-prod/apigee-traffic-<set> (manual)     C.<client_id>  overrides of one app
 Quota request (consumer) ─▶ PO ───────────┘                                                ▲
 Emergency suspension (SECURITY, immediate)                                                 │ cached 5 min
                                                          every operation flow ─▶ FC-Traffic-<op> ─▶ sf-traffic-policy-v1
                                                                                           429 / 403 ─▶ sf-error-handler-v1
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Runtime | New platform shared flow **`sf-traffic-policy-v1`**: backend protection plus spike arrest and quota per consumer at **product**, **proxy** and **resource** (operation) level, read from the KVM `traffic-limits`. Errors go through the error framework (`TRAFFIC.*`). |
| Generator | New option **Frameworks → Traffic** in the development form. Every operation flow gets `FC-Traffic-<operationId>`; the proxy-wide `SA-SpikeArrest`, `Q-Quota` and per-operation `Q-<op>` policies are not generated. Rate-limit headers are added to responses and errors. The API product gets the attributes `tier` and `traffic.spike`. |
| Portal | New menu group **Traffic & consumption**: Consumer Limits, Proxy Limits, Traffic Deployments, Tiers, and **My Limits** for consumers. |
| Roles | New portal role **ARCHITECT** (ceilings, approval of proxy defaults, approval above a ceiling). |
| Approvals | Proxy defaults: developer → architect. Consumer limits: author → API's product owner (→ architect when above the ceiling). Emergency suspension: Security, immediately. |
| Existing flows | An approved **quota request** (My Apps) now becomes an approved product-level consumer limit; it can be **temporary** (end date, max 90 days). Approving a development request with the traffic framework **seeds** the proxy limits. Key **rotation / revocation / app deletion** redeploys the app's limits to its non-production environment. |
| Pipelines | New `ci/Jenkinsfile.traffic`, kind `traffic` in the manual release jobs (`release-prod/apigee-traffic-<set>` / `release-nonprod`), `deploy_traffic` in `ci/scripts/apigee-deploy.sh`. |
| Governance | Rules **TRF-001** (`x-traffic-class` must be `standard` or `heavy`, error) and **TRF-002** (429 of heavy operations documents `Retry-After` and `X-RateLimit-*`, warning). Guideline: Design §5.5. |
| Error catalogue | System `TRAFFIC` with `QUOTA_PRODUCT`, `QUOTA_PROXY`, `QUOTA_RESOURCE`, `SPIKE` (429) and `SUSPENDED` (403), approved by the migration. |
| Database | Migration `011_traffic_framework.sql` (forward-only). |

Proxies generated **without** the traffic framework keep working exactly as before (the framework is off by default; existing requests generate the same files).

---

## 2. Runtime: the shared flow `sf-traffic-policy-v1`

### 2.1 Where it runs

The generator inserts one FlowCallout at the start of **every operation (conditional) flow**, after the PreFlow authentication has set `client_id` and `apiproduct.name`:

```xml
<FlowCallout name="FC-Traffic-searchOrders">
  <SharedFlowBundle>sf-traffic-policy-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="traffic.input.operation">searchOrders</Parameter>   <!-- resource level -->
    <Parameter name="traffic.input.backendSpike">300ps</Parameter>       <!-- fallback backend rate -->
  </Parameters>
</FlowCallout>
```

The callout is skipped for CORS preflights (`request.verb != "OPTIONS"`). The traffic framework needs **API key or OAuth client credentials** (it counts per `client_id`) and cannot be combined with the `SF-FW-Quota` / `SF-FW-Spike-Arrest` frameworks; the form and the server enforce both rules.

### 2.2 Steps

| # | Step | What it does |
|---|---|---|
| 1 | `JS-TrafficPrepare` | KVM keys `C.<client_id>` (consumer) and `X.<proxy>` (proxy) |
| 2 | `KVM-TrafficGetConsumer`, `KVM-TrafficGetProxy` | read both entries from `traffic-limits` (cached 300 s) |
| 3 | `JS-TrafficResolve` | effective limits per level (2.3); a quota of 0 → **403 `TRAFFIC.SUSPENDED`** |
| 4 | `SA-TrafficBackend` | backend protection: one rate for **all** consumers of the proxy |
| 5 | `SA-TrafficProduct/Proxy/Resource` → `JS-TrafficCheckSpike` | per-consumer spike arrest → **429 `TRAFFIC.SPIKE`**, `Retry-After: 1` |
| 6 | `Q-TrafficProduct/Proxy/Resource` → `JS-TrafficCheckQuota` | per-consumer quotas; first exhausted (product → proxy → resource) → **429 `TRAFFIC.QUOTA_<LEVEL>`**, `Retry-After` = seconds to reset |
| 7 | `FC-TrafficRaise` | calls `sf-error-handler-v1` (system `TRAFFIC`) to build the error response |

The policies use `continueOnError="true"` and the JavaScript checks decide, so the error response always comes from the error catalogue. A malformed KVM value is ignored (`traffic.warning` is set) – a bad entry never blocks traffic.

### 2.3 Which limit applies

Per level, independently for quota and spike arrest:

**consumer override in its validity window → default → no limit**

| Level | Default comes from | Counter key (stable – do not change) |
|---|---|---|
| Product | API product quota (`apiproduct.developer.quota.*`, set from the tier) and product attribute `traffic.spike` | `<client_id>:<product>` |
| Proxy | `X.<proxy>` → `proxy.default` | `<client_id>:<proxy>` |
| Resource | `X.<proxy>` → `resource.<operationId>.default` | `<client_id>:<proxy>:<operationId>` |

All levels apply together; the first one used up fails the call. The product counter is shared by every proxy of the product (one key per client and product). Changing a counter key format resets every consumer's counter – that is a breaking change and needs a `v2` of the shared flow.

The same resolution is implemented in the portal (`resolveEffective()` in `modules/traffic/traffic.limits.ts`) for the **My Limits** page and the editors. A test runs the shared flow's JavaScript and checks that both agree (`tests/trafficSharedFlow.test.ts`).

### 2.4 Response headers

`JS-TrafficCheckQuota` sets `traffic.headers.limit / remaining / reset` from the **most restrictive** quota. The generated proxy adds:

* `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` on every response (`AM-TrafficRateLimitHeaders`, PostFlow and DefaultFaultRule);
* `Retry-After` on 429 responses (`AM-TrafficRetryAfter`).

In the DefaultFaultRule, `AM-Error-Default` only runs when the error framework has not already built the response (`errfw.result.source = null`).

### 2.5 Known runtime limits (PoC notes, F4.9)

* **Spike arrest is approximate**: it smooths traffic per message processor. Exact counts are quotas.
* Quotas are `calendar` quotas, distributed and synchronous, with windows starting at midnight UTC (`StartTime 2024-01-01 00:00:00`).
* A new or changed limit is live **within 5 minutes** of the deployment (KVM cache).
* A consumer entry must stay below the Apigee KVM value size limit. The portal refuses entries above 8 KB (the app is listed as *skipped*).

---

## 3. KVM contract (`traffic-limits`, environment scope)

```jsonc
// X.orders-v1 – written from the APPROVED proxy limits
{ "version": "9cad59bac3cc",                        // content hash, compared by "Check what is live"
  "backend":  { "spike": "300ps" },
  "proxy":    { "default": { "quota": { "limit": 500, "interval": 1, "unit": "day" }, "spike": "5ps" },
                "ceiling": { "quota": { "limit": 2000, "interval": 1, "unit": "day" } } },
  "resource": { "exportOrders": { "default": { "quota": { "limit": 10, "interval": 1, "unit": "hour" } } } } }

// C.<client_id> – ALL approved, not-ended limits of one app (same value for each active key of the app)
{ "consumer": "Acme Partner", "version": "17c692f2675a",
  "product":  { "orders-v1-product": { "quota": { "limit": 3000, "interval": 1, "unit": "day" }, "validTo": "2027-01-15T23:59:59.000Z" } },
  "proxy":    { "orders-v1": { "quota": { "limit": 5000, "interval": 1, "unit": "day" } } },
  "resource": { "orders-v1:exportOrders": { "quota": { "limit": 0, "interval": 1, "unit": "minute" } } } }   // 0 = suspended
```

* Ceilings are stored in `X.<proxy>` for transparency; the gateway does not enforce them (they are an approval rule).
* `validFrom` / `validTo` are checked by the gateway: an expired override is ignored even before anyone cleans it up.
* When an app has no limit left, its `C.` keys are **removed**; revoked or deleted keys are removed too.
* Only **approved snapshots** are ever written. A change waiting for approval never reaches the gateway; the previous approved version stays deployable.

---

## 4. Portal

### 4.1 Pages

| Page | Path | Who |
|---|---|---|
| Consumer Limits (list, "Waiting for me", "ending within 7 days") | `/traffic/consumers` | staff roles |
| New / change consumer limit, **Emergency suspension** | `/traffic/consumers/new`, `…/new?emergency=1`, `…/:id/edit` | PRODUCT_OWNER, ARCHITECT, DEVELOPER; SECURITY (suspension) |
| Consumer limit detail (approvals, end, KVM value, live state, history) | `/traffic/consumers/:id` | staff; consumers for their own apps |
| Proxy Limits (list + editor) | `/traffic/proxies`, `/traffic/proxies/:proxy` | staff; edit DEVELOPER/ARCHITECT; ceilings and approval ARCHITECT |
| Traffic Deployments (+ detail, "Check what is live") | `/traffic/deployments`, `/traffic/deployments/:id` | staff; deploy DEVELOPER, ARCHITECT, SECURITY |
| Tiers | `/traffic/tiers` | everyone reads; PRODUCT_OWNER edits |
| APIM task view | `/traffic/tasks/:task` | staff |
| My Limits | `/traffic/my-limits` | consumers |

ADMIN passes every role check, as everywhere in the portal.

### 4.2 Roles (F4.6 RACI → portal roles)

| F4 role | Portal role | Responsibilities in the portal |
|---|---|---|
| PO – API product owner | `PRODUCT_OWNER` | Tier catalogue; approves consumer limits and quota requests of **their** APIs (the product owner named on the design); can end limits |
| ARCH – architect | `ARCHITECT` (new) | Sets ceilings (backend capacity); approves proxy defaults; second approval of consumer limits **above a ceiling**; can raise consumer limits |
| DEV – API developer | `DEVELOPER` | Chooses the traffic framework and tier in the development form; maintains proxy and resource defaults; raises consumer limits for the API team; deploys sets |
| DES – designer | `DESIGNER` | Marks expensive operations `x-traffic-class: heavy`; documents 429 headers (TRF-001/002) |
| SEC – security | `SECURITY` | Immediate suspension during incidents; can end limits; can deploy |
| OPS – DevOps / release | Jenkins (+ `DEVELOPER`/`ARCHITECT` in the portal) | Bootstrap, shared flow deployment, `release-prod` jobs, IAM |
| TEST – tester | – | Tests limits in non-production (Guide 12) |
| Consumer | `CONSUMER` | My Limits; requests higher (optionally temporary) quota in My Apps |

Segregation of duties is enforced by the API: nobody approves their own change, and the architect approval above a ceiling must come from another person than the product owner approval.

### 4.3 Lifecycles

```
Proxy limits      DRAFT ─submit─▶ SUBMITTED ─approve (ARCHITECT)─▶ APPROVED
                    ▲                  └──reject──▶ REJECTED ─(edit)─┘
                    └── editing an APPROVED version creates version n+1 (DRAFT); v n stays deployable

Consumer limit    DRAFT ─submit─▶ SUBMITTED ─PO approves─▶ (above ceiling: ARCHITECT approves) ─▶ APPROVED
                                       └──reject──▶ REJECTED                                      │
                  any status ──end / withdraw──▶ ENDED  (removed at the next deployment) ◀────────┘
                  EMERGENCY (SECURITY) ─────────────────▶ APPROVED at once (open limit on the target is ended)
                  CONSUMER_REQUEST (quota request approved by the PO) ─▶ APPROVED product-level limit
```

Submitting is blocked when proxy limits have errors (a default of 0, a default above its ceiling, a heavy operation without a resource default quota). Warnings (for example a lower-level limit that can never be reached under a higher one, F4.1) are shown to the approver but do not block.

Temporary limits need an end date at most **90 days** after the start; renew by changing the limit (new end date) before it ends. A background job (every 6 hours) notifies the approver, the author and the app owner 7 days before the end and once after it.

### 4.4 Data model (`011_traffic_framework.sql`)

| Table | Content |
|---|---|
| `traffic_tiers` | tier catalogue; seeded BRONZE, SILVER, GOLD, INTERNAL |
| `traffic_proxy_limits` | one row per proxy: limits JSON, status, version, `approved_version`, `approved_snapshot` |
| `traffic_consumer_limits` | one open row per app and target (`product:<p>`, `proxy:<p>`, `resource:<proxy>:<op>`); approvals, ceilings breached, warnings, validity, source |
| `traffic_history` | every change with APIM task, snapshot and diff (task view, audit) |
| `traffic_deployments` | deployments (set, environment, entries, app lookups, removals, run state) |
| `traffic_environment_state` | last verified version of each KVM key per environment |
| `consumer_change_requests` | new columns `valid_to`, `traffic_limit_id` |

It also adds error system `TRAFFIC` and its five approved errors to the error catalogue.

### 4.5 API

All under `/api/v1/traffic` (`modules/traffic/traffic.routes.ts`): `tiers`, `apps`, `my-limits`, `apps/:app/effective`, `limits` (+ `preview`, `:id/submit|approve|reject|end`), `suspensions`, `proxies/:proxy` (+ `submit|approve|reject`), `tasks/:task`, `deployments` (+ `environments`, `preview`, `verify/:environment`, `:id/retry`). Input is validated with zod (`traffic.schema.ts`).

---

## 5. Deployment of limits

### 5.1 Sets

A deployment writes a **set**: the KVM entries selected by apps, proxies, products and/or APIM tasks. Several criteria are combined with **OR** (everything any of them touches); no criterion is the full export.

| Selection | Set name | Contains |
|---|---|---|
| one app | `consumer-<app>` | `C.<id>` of each active key; removals of revoked keys |
| one proxy | `proxy-<proxy>` | `X.<proxy>` and every app with a limit on that proxy |
| one product | `product-<product>` | every app with a limit on the product |
| one APIM task | `task-<task>` | everything changed under the task |
| nothing | `all` | everything approved |
| mixed | `custom-<hash>` | union of the above |

A consumer entry always holds **all** approved limits of the app, whatever selected it, so a set never drops a limit that belongs to another set.

### 5.2 Pipeline

1. The portal commits `traffic/sets/<set>.json` on branch `portal/traffic-<set>` and opens a pull request.
2. It creates/updates the Jenkins jobs `apigee-traffic-<set>` (portal, non-prod) and `release-prod/apigee-traffic-<set>` / `release-nonprod` (manual).
3. **Non-production**: it runs `apigee-traffic-<set>` with the environment, then reads the KVM back and compares the versions (`VERIFY_KVM`).
4. **Production**: status `AWAITING_MANUAL`. Merge the PR, run `release-prod/apigee-traffic-<set>` in Jenkins (approval step), then use **Check what is live → prod**.

`deploy_traffic` in `ci/scripts/apigee-deploy.sh` creates the KVM if needed, writes every entry (`PUT`, `POST` if new), then for each **app lookup** reads the app in the **target org** (`/developers/<email>/apps/<app>` or `/appgroups/<id>/apps/<app>`) and writes the same value for each *approved* consumer key there. That is how production works when it is a separate Apigee org with different client IDs. Finally it removes the listed keys (404 = already removed).

### 5.3 Check what is live

**Traffic Deployments → Check what is live → <env>** compares the KVM with what the portal expects: in sync, outdated (different content version), approved but not deployed, should be removed, unknown to the portal. It also updates the "Live in environments" tables on the detail pages. In mock mode, or when production is in another org, it explains why it cannot verify.

### 5.4 Automatic redeployments

* **Key rotation, revocation or app deletion** (My Apps) of an app with limits: the portal deploys `consumer-<app>` to the credential's non-production environment so `C.<client_id>` follows the keys. If that fails, the user is notified to ask the API team. Production follows with the next `release-prod` run of the app's set.
* Nothing is deployed automatically after an approval: the approval notification says which set to deploy.

---

## 6. Integration with existing portal flows

| Flow | What happens now |
|---|---|
| Development form (developer) | Traffic tab: **Framework (sf-traffic-policy-v1)**, **Tier** (copies quota + spike), product spike rate. The proxy spike rate becomes the backend protection fallback. Provisioning checks that `sf-error-handler-v1` and `sf-traffic-policy-v1` are deployed in the dev environment. |
| Development approval (G2) | When the traffic framework is on, the portal creates **draft proxy limits** for the proxy (task `DEVREQ-<id>`) from what the request captured (`traffic/traffic.request.ts`, [Guide 33](33-resource-targets-traffic-framework.md) §3): proxy default / ceiling, resource defaults / ceilings (or, for older requests, the quota overrides), heavy operations flagged from the OAS, the backend protection rate. The same `checkProxyLimits` rules already ran at submit. The developer is notified to complete and submit them. |
| Quota request (consumer → PO) | Optional end date (≤ 90 days). On approval the portal creates an **approved product-level consumer limit** (task `QUOTA-<id>`), ending an open one on the same product, and tells the API team which set to deploy. |
| Credentials | see 5.4 |
| Notifications | proxy limits to review (architects), consumer limit to approve (the API's product owner, then architects above the ceiling), approved/rejected (author), limit changed (app owner), suspension (product owner), expiry reminders, deployment results |

---

## 7. Setup checklist (go-live)

Do these once per installation, in order. Steps that change cloud resources need the usual explicit approval.

| # | Item | Where |
|---|---|---|
| 1 | Back up the database, then start the API: migration `011_traffic_framework.sql` runs on start (or `npm run migrate`). | portal server |
| 2 | Give people the new **ARCHITECT** role (Admin → Users & Roles). Make sure every design has its **product owner** set – they approve limits. | portal (admin) |
| 3 | Optional: `TRAFFIC_KVM_NAME` (default `traffic-limits`) in `.env`. | portal `.env` |
| 4 | `npm run bootstrap:apim` again and merge the PR: it adds `sf-traffic-policy-v1`, `ci/Jenkinsfile.traffic`, and `traffic` support in the release Jenkinsfiles and `apigee-deploy.sh`. | portal server, GitHub |
| 5 | Deploy `sf-error-handler-v1` (if not yet) and then `sf-traffic-policy-v1` to each non-production environment: **Admin → Integration Health → Platform artifacts** (or `npm run bootstrap:apim -- --deploy`). | portal (admin) |
| 6 | Deploy the **TRAFFIC** errors: Error Deployments → system `TRAFFIC` (+ defaults) → each environment (set `system-traffic`). | portal |
| 7 | Review the seeded tiers with the product owners (Traffic & consumption → Tiers). | portal |
| 8 | IAM: the Jenkins deployer already writes KVM entries (`roles/apigee.environmentAdmin`). For **app lookups** it also needs to read developer / app group apps in the target org (`apigee.developerapps.get`, `apigee.appgroupapps.get`, for example through `roles/apigee.readOnlyAdmin` or a custom role). For **Check what is live**, `portal-api` needs `apigee.keyvaluemapentries.list` (same as the error framework). | GCP |
| 9 | Production: run `release-prod/apigee-sharedflow-sf-traffic-policy-v1`, the `TRAFFIC` error set `release-prod`, then the traffic sets `release-prod` (all manual, default branch, approval step; Guide 09). | Jenkins |
| 10 | Pilot: one API with the traffic framework end to end (Guide 12, section 13) before switching more APIs. Existing APIs move when their development request is changed to **Framework** and regenerated. | all |

---

## 8. Tests

`npm test` in `services/portal-api` runs, among others:

| Test file | Covers |
|---|---|
| `tests/traffic.test.ts` | window maths, unreachable limits, ceilings, validity windows (90 days), KVM entries, set names and set file, proxy-limit checks, precedence, input schemas |
| `tests/trafficSharedFlow.test.ts` | runs the shared flow JavaScript in a simulated message context: backend protection, defaults, overrides and windows, suspension, spike and quota errors, headers, malformed KVM values, **agreement with `resolveEffective()`**; bundle completeness and KVM cache |
| `tests/frameworks.test.ts` | generated proxy (FlowCallout per operation, no proxy-wide SA/Quota, headers, fault rule), product attributes, shared flow dependencies, form rules |
| `tests/governance.test.ts` | TRF-001 and TRF-002 |

The deploy script was smoke-tested with stubbed `curl`/`gcloud` (writes, app lookups that skip revoked keys, removals). The complete portal flow was run against a fresh database in mock mode (proxy limits → consumer limit above ceiling → PO + architect approval → quota request → deployment to a non-production environment and production preparation → emergency suspension → end → expiry reminder → seeding from a development request).

---

## 9. Not built (F4.10 and limits of this version)

| Item | Status |
|---|---|
| Usage dashboards and analytics per consumer and level (F4.8 KPIs such as 429 rate, top consumers, limits close to exhaustion) | **Not built.** The shared flow sets `traffic.result.*` and `traffic.<level>.*` so logging (F5) or Apigee Analytics custom reports can use them. |
| Monetization (rate plans, billing) | **Not built** (Advanced). Tiers have a free-text commercial note only. |
| Consumer self-service for proxy / operation level | Consumers request product-level quota (My Apps). Proxy / operation limits are raised by the API team. |
| Automatic production deployment | By design: production runs only through the manual `release-prod` jobs. |
| Verification of a production org different from the portal's org | Verify in that org; the portal says so. |
| Automatic cleanup of expired limits | The gateway ignores them at once; ending them in the portal (after the reminder) removes them at the next deployment. |

---

## 10. Files

| Area | Files |
|---|---|
| Backend module | `services/portal-api/src/modules/traffic/` – `traffic.limits.ts` (pure rules), `traffic.schema.ts`, `traffic.context.ts`, `traffic.service.ts`, `trafficDeployments.service.ts`, `traffic.routes.ts` |
| Workflow | `src/modules/provisioning/trafficDeployment.workflow.ts`, `engine.ts` (run kind `TRAFFIC_DEPLOYMENT`) |
| Migration | `src/db/migrations/011_traffic_framework.sql`; `db/seed.ts` (architect user) |
| Generator | `generator/frameworks.ts`, `flowPlan.ts`, `policies.ts`, `proxyGenerator.ts`, `configGenerator.ts`, `readmeGenerator.ts`; `devrequests/devRequest.schema.ts` |
| Other backend | `credentials/changeRequests.service.ts`, `credentials/credentials.service.ts`, `devrequests/devRequests.service.ts`, `scheduler.ts`, `governance/rules.ts`, `platform/platform.artifacts.ts`, `config/index.ts`, `types/domain.ts`, `integrations/jenkins/jenkins.client.ts`, `app.ts` |
| Frontend | `apps/portal-web/src/pages/traffic/*`, `App.tsx`, `layout/AppLayout.tsx`, `api/index.ts`, `types.ts`, `pages/devrequests/DevRequestFormPage.tsx`, `pages/sandbox/MyAppsPage.tsx` |
| APIM repo templates | `templates/apim-repo/sharedflows/sf-traffic-policy-v1/`, `ci/Jenkinsfile.traffic`, `ci/Jenkinsfile.release-prod`, `ci/Jenkinsfile.release-branch`, `ci/scripts/apigee-deploy.sh`, `README.md` |
| Docs | this guide, [Guide 12](12-traffic-framework-user-guide.md), [Design guidelines §5.5](../04-api-design-guidelines.md), role guides RG00–RG10 |
