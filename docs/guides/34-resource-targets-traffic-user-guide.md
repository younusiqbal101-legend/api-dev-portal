# Guide 34 – Target endpoint per resource and traffic limits: what each role does

The development request now asks for two more things:

* **The target endpoint of every resource**: which backend (target server) and which path on it. The generated proxy gets a
  dedicated target endpoint per resource and a routing rule that sends the resource's calls there.
* **Quota and spike arrest per the traffic framework (F4)**: the product tier and quota, the backend protection rate, and the
  proxy and resource limits every consumer gets, each with an optional ceiling.

How it works inside is in [Guide 33](33-resource-targets-traffic-framework.md). The traffic framework is explained per role in
[Guide 12](12-traffic-framework-user-guide.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| API developer | DEVELOPER | [1](#1-api-developer-developer) | declare the backends, choose each resource's target, enter the limits |
| Development reviewer | REVIEWER | [2](#2-development-reviewer-reviewer) | check targets and limits, confirm the two checklist items |
| Architect | ARCHITECT | [3](#3-architect-architect) | approve the proxy limits seeded from the request |
| Product owner | PRODUCT_OWNER | [4](#4-product-owner-product_owner) | agree the tier and the consumer limits |
| Operations | OPS | [5](#5-operations-ops) | fill in the target servers of each environment, deploy the limits |
| Tester | TESTER | [6](#6-tester-tester) | test each resource against its backend and its limits |
| Designer | DESIGNER | [7](#7-api-designer-designer) | describe the backend and mark heavy operations in the YAML |

---

## 1. API developer (DEVELOPER)

Page: **Development → My requests → (request) → Develop**.

### 1.1 Declare the backends (tab Target & KVM)

1. **Default target**: the API's main backend: target server name (`{system}-backend`), host, port, base path, TLS, timeouts,
   backend authentication and southbound mTLS. The portal fills it in from `x-backend` in the YAML.
2. **Additional target servers**: add one card per further backend that some resources call: name, host, port, TLS (always on),
   optional mTLS keystore / alias / truststore.
   * **Create new** on: the portal creates the target server in each environment (`targetservers/<env>/<name>.json` with its
     pipeline). In the other environments the host starts as `CHANGE-ME` and OPS fills it in.
   * **Create new** off: the target server must already exist in dev. Otherwise provisioning stops at *Validate* and names it.
3. Backend authentication (and the F6 pattern *Backend authentication*) applies to **every** target endpoint of the proxy.

### 1.2 Choose the target endpoint of each resource

In **Target endpoint per resource**, every resource of the approved YAML has one row:

| Column | What to enter |
|---|---|
| Target server | the default target or one of the additional servers |
| Target path | the path on that server, e.g. `/crm/api`; Apigee appends the resource path (`/crm/api` + `/customers/42`) |
| Timeouts (optional) | connect / IO in ms for this resource only, e.g. a longer IO timeout for a report; empty = the default target's |
| Backend call | preview of the URL the resource calls – check it |

* Every row starts on the default target with its base path. Confirm or change each one. Validate lists the resources you left on
  the default target.
* If you rename a server, the resources that use it follow.
* Remove an additional server that no resource uses, or validation refuses it.
* Disabled resources get no target endpoint.

### 1.3 Enter the traffic limits (tab Traffic & protection)

1. **Traffic & consumption framework (F4)** is preselected (*Framework (sf-traffic-policy-v1)*) for API key and OAuth client
   credentials APIs. Keep it. Other authentication types use the proxy-wide policies. For those, set the optional per-resource
   *Quota override (Policy mode)* on the Resources tab.
2. **Tier**: pick the product's tier. It fills **Product quota** and **Product spike rate**; adjust them only if agreed with the
   product owner.
3. **Backend protection (all consumers)**: the rate the backend can take from all consumers together, e.g. `200ps`.
4. **Proxy and resource limits per consumer (F4)**. Each consumer (`client_id`) gets these:

   | Level | Default | Ceiling (optional) |
   |---|---|---|
   | Proxy | quota (limit / interval / unit) and / or spike, e.g. `50,000 / day · 20ps` | highest value a consumer override may get |
   | Each resource | e.g. `POST /accounts` `100 / minute · 5ps` | e.g. `1,000 / minute` |

   * Leave a level empty when it needs no limit of its own: the product limit still applies.
   * Operations marked `x-traffic-class: heavy` in the YAML **must** have a resource default quota.
   * A default above its ceiling, or a default of 0, is refused. Suspend single consumers with a consumer limit instead.
5. Click **Validate**. Errors block. *Hints* show unreachable limits (e.g. a resource quota higher than the proxy quota allows) and
   resources still on the default target. Fix them or explain them to the reviewer, then **Submit for review**.

### 1.4 After approval

* Provisioning creates and deploys **each new target server**, then the proxy with one target endpoint per resource. The
  *Provisioning* tab shows one target server build per server.
* The limits you entered become **draft proxy limits** under **Traffic & consumption → Proxy limits** (task `DEVREQ-<id>`). Open
  them, check them and **submit them for architect approval**. Until they are approved and deployed, the backend protection rate in
  the proxy is the only limit besides the product quota.
* Later changes to limits (a new version, a busier backend) go through **Proxy limits** (with approval), not through a new request.
  Seeding happens only once per proxy.

## 2. Development reviewer (REVIEWER)

On the request's **Configuration** tab:

1. **Target endpoint and limits per resource** table: for every resource, check that the target server and path are right (compare
   with the backend's documentation or the YAML's `x-backend`), and that the timeouts are reasonable.
2. **Default target / Other target servers**: TLS on, hosts are internal names (no public endpoints for confidential data), and
   reused servers really exist.
3. **Traffic**: the framework is on wherever the authentication allows it. Check the tier and product quota against the agreed
   plan, backend protection against backend capacity, a resource quota on every heavy or expensive operation, and ceilings that are
   not wildly above the defaults.
4. Read the validation hints (shown to the developer as well).
5. Confirm the checklist items **"Quota and spike arrest fit backend capacity…"** and **"Every resource has the right target
   endpoint…"** before approving. Name the resource and the field when you request changes, e.g. *"Target & KVM → createAccount:
   target path /write is the old service; use /v2/write"*.

## 3. Architect (ARCHITECT)

* After G2 the proxy's draft limits contain everything the developer entered. Review them under **Traffic & consumption → Proxy
  limits**: approve, or request changes, as for any other proxy limits ([Guide 12](12-traffic-framework-user-guide.md)).
* Watch for APIs whose resources spread over many backends: each backend is a target server to run and monitor. Consider whether
  a façade or a separate API is cleaner.

## 4. Product owner (PRODUCT_OWNER)

* Agree the **tier** (product quota and spike) with the developer before submission. The tier catalogue is under **Traffic &
  consumption → Tiers**.
* Consumer-specific exceptions (above the default, below the ceiling) stay consumer limits under **Traffic & consumption**, not
  part of the development request.

## 5. Operations (OPS)

* **Target servers per environment**: every new server gets `targetservers/<env>/<name>.json`. The non-dev environments start with
  `CHANGE-ME`. Fill the hosts in under **Configuration & environments → API configuration**. The list now shows every target server
  of the API, and no proxy is deployed while one of them is missing or still `CHANGE-ME`.
* **Production**: run `release-prod/apigee-targetserver-<name>` for every new server before the proxy's `release-prod` job.
* **Limits**: deploy the approved proxy limits with **Traffic Deployments** (set `proxy-<name>`), as before.

## 6. Tester (TESTER)

* Test every resource against **its** backend: the trace shows the TargetEndpoint named after the operationId and the target
  server it called.
* Test the limits per consumer: product, proxy and resource quotas each return 429 with `X-RateLimit-*` headers once exhausted
  (only after the proxy limits are approved and deployed).

## 7. API designer (DESIGNER)

* Keep `x-backend` (name, host, port, basePath) in the YAML: it is the default target every resource starts on.
* Mark expensive operations with `x-traffic-class: heavy`. The developer must then give them a resource quota.

## 8. Pilot checklist

| # | Step | Who |
|---|---|---|
| 1 | Pick an API whose resources call two backends | DEVELOPER |
| 2 | Declare the second server, set each resource's target, enter proxy and resource limits, validate, submit | DEVELOPER |
| 3 | Review the per-resource table and the two checklist items; approve | REVIEWER |
| 4 | Provisioning: two target server builds, proxy deployed; trace one call per resource | DEVELOPER, TESTER |
| 5 | Submit the seeded proxy limits; approve; deploy them | DEVELOPER, ARCHITECT, OPS |
| 6 | Exhaust a resource quota with a test app: 429 with headers | TESTER |
