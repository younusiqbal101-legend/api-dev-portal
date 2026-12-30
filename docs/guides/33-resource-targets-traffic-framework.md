# Guide 33 – Target endpoint per resource and traffic limits per the traffic framework: what changed and how it works

Two changes to the **development request** and to the generated Apigee X proxy:

1. **A target endpoint per resource.** The developer chooses the backend (target server) and the target path of **every resource**.
   The generated proxy gets **one TargetEndpoint per resource** and one **RouteRule** per resource that sends the resource's calls to
   it. Before this change every resource went to the single `default` TargetEndpoint.
2. **Quota and spike arrest captured per the traffic framework (F4).** With the traffic framework, the request now captures
   everything F4 needs: tier and product quota, product spike rate, backend protection, the **proxy default and ceiling**, and the
   **resource default and ceiling of every operation** (quota and spike arrest, per consumer). These values become the proxy's draft
   limits at approval (G2). The framework's own rules check them at submit. The traffic framework is now switched on by default
   wherever the authentication allows it (API key, OAuth client credentials).

Steps per role are in [Guide 34](34-resource-targets-traffic-user-guide.md). The traffic framework itself is described in
[Guide 11](11-traffic-framework.md) / [Guide 12](12-traffic-framework-user-guide.md).

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Development request (`devRequest.schema.ts`) | `targetServers[]` (more backends besides the default `target`); `resources[].target` = `{ serverName, path, connectTimeoutMs?, ioTimeoutMs? }`; `resources[].limits` and `traffic.proxyLimits` = `{ default, ceiling }`, each `{ quota { limit, interval, timeUnit }, spike }`. All new fields are optional: requests saved before the change stay valid. |
| Routing (`generator/targets.ts`, new) | Single source of the southbound routing: servers used, new / reused servers, TargetEndpoint name per resource, the **route order** that flows and RouteRules share, and the backend URL used in the documentation. |
| Proxy generator (`proxyGenerator.ts`) | `targets/default.xml` plus `targets/<operationId>.xml` per enabled resource. A RouteRule per resource, with the same condition as its flow, sits before the `default` RouteRule. Flows and RouteRules use one order. |
| Target servers (`configGenerator.ts`, `generator/index.ts`) | `targetservers/<env>/<name>.json` and the write-once `CHANGE-ME` files of the other environments for **every new server used**, not just the default target. |
| Provisioning (`devRequest.workflow.ts`) | *Validate* checks that every reused server exists in dev. *Jenkins pipelines* creates `apigee-targetserver-<name>` (and the release jobs) per new server. *Deploy target servers* runs one pipeline per new server. |
| F7 (`config.service.ts`) | `apiReferences` lists every server the API calls, so the completeness check and the API configuration page ask for each one in every environment. The **API configuration** list shows all target servers. |
| F4 (`traffic/traffic.request.ts`, new) | `proxyLimitsFromRequest` maps the request to the framework's proxy limits document (`X.<proxy>`). `requestTrafficProblems` runs the framework's `checkProxyLimits` at validate / submit. `seedFromDevRequest` seeds the complete document at G2. |
| Validation (`devRequests.service.ts`) | F4 errors (default above ceiling, a heavy operation without a resource quota) block submit. F4 warnings and two hints (resources still on the default target; an API key / OAuth CC API without the traffic framework) are shown to the developer and the reviewer. |
| Prefill | Every resource starts on the default target (server and base path from `x-backend`). `frameworks.traffic` is on when the authentication allows it. |
| Portal web | Development form: **Target & KVM** has *Default target*, *Additional target servers* and *Target endpoint per resource* (server, path, timeouts, backend URL preview). **Traffic & protection** has *Proxy and resource limits per consumer (F4)*. Detail page: a table of each resource's target endpoint and limits, plus a new review checklist item. API configuration: every target server. |
| Confluence | Northbound: the F4 limits. Southbound: target servers and resource mapping with TargetEndpoint, backend URL and timeouts. Mediation page per resource: its target endpoint and resource limits. |
| Generated README | Target servers, and a routing table (resource → TargetEndpoint → backend URL). |
| Database | No migration: everything lives in the request's `config` (jsonb). |
| Roles | No new role, and no change to who does what. |

## 2. Target endpoint per resource

### 2.1 Data model

```
target            the default target: server fields + basePath, timeouts, backendAuth (+ KVM)
targetServers[]   further backends: serverName, isNew, host, port, sslEnabled, mtls
resources[].target = { serverName: <target.serverName | targetServers[].serverName>, path, connectTimeoutMs?, ioTimeoutMs? }
```

* A resource **without** `target` uses the default target: its server, `target.basePath` and timeouts. The `inherited` flag in
  `resourceTargets()` shows this, and the validate hint names such resources once the API has more than one resource.
* **Server-level** settings (host, port, TLS, southbound mTLS, *create new*) are entered once per server. **Resource-level**
  settings (which server, target path, timeouts) are entered per resource.
* **Backend authentication** (`target.backendAuth`, the F6 pattern `sf-target-auth-v1`, target shared flows) is API-wide. Every
  TargetEndpoint of the proxy runs the same target PreFlow / PostFlow from `flowPlan.ts`. The Google ID token audience is the
  host of each endpoint's own server.

Schema rules:

| Rule | Message |
|---|---|
| Server names unique across default + additional | `Target server "x" appears twice` |
| Every resource's server is declared | `<op>: target server "x" is not declared` |
| Every additional server is used by an enabled resource | `Target server "x" is not used by any resource` |
| TLS on every server | `Southbound TLS is mandatory` |
| Target path `^/[A-Za-z0-9._~-/]*$` (no query, no spaces) | `Target path such as /crm/api` |
| Timeouts 100–120000 ms (connect) / 100–600000 ms (I/O) | zod range |

`normalizeConfig` drops a resource `target` without a server (the resource then uses the default target) and a server's
half-filled mTLS block.

### 2.2 Generated proxy

```
apiproxy/
  proxies/default.xml            flows per resource + RouteRules
  targets/default.xml            default target (fallback route)
  targets/<operationId>.xml      one per enabled resource: <Server name="…"/>, <Path>, timeouts
```

The ProxyEndpoint ends like this:

```xml
<RouteRule name="preflight">…</RouteRule>                     <!-- CORS only, no target -->
<RouteRule name="pattern-short-circuit">…</RouteRule>         <!-- F6 cache hit / replay, no target -->
<RouteRule name="searchAccounts">
  <Condition>(proxy.pathsuffix MatchesPath "/accounts/search") and (request.verb = "GET")</Condition>
  <TargetEndpoint>searchAccounts</TargetEndpoint>
</RouteRule>
<RouteRule name="getAccount">
  <Condition>(proxy.pathsuffix MatchesPath "/accounts/*") and (request.verb = "GET")</Condition>
  <TargetEndpoint>getAccount</TargetEndpoint>
</RouteRule>
…
<RouteRule name="default"><TargetEndpoint>default</TargetEndpoint></RouteRule>
```

* **Same condition, same order.** Apigee picks the first conditional flow that matches and, separately, the first RouteRule that
  matches. Both lists are built from `routeOrder()`, so the RouteRule of a request always belongs to the flow that processed it. The
  order is: more path segments first, then literal before templated segments (`/accounts/search` before `/accounts/{id}`), then the
  order of the specification. The ordering change also applies to flows. Before it, two paths with the same number of segments
  kept the specification order.
* The `default` RouteRule stays last. Calls to undefined resources never reach it, because the `NotFound` flow raises 404 first. It
  is kept so that every proxy has a fallback route.
* TargetEndpoint name = the operationId, with characters outside `A-Za-z0-9_.-` replaced by `-`. `default` becomes
  `default-operation`, and duplicates get `-2`, `-3`.
* Apigee appends `proxy.pathsuffix` to the target path. For example, target path `/read/v2` and resource `/accounts/42` give
  `https://<host>/read/v2/accounts/42`. This is unchanged Apigee behaviour; a resource that needs a different backend path
  structure needs mediation (a pattern or a shared flow).
* Checked: apigeelint (`--profile apigeex`) reports no errors, and Apigee's validate-only import accepts a bundle with 4
  TargetEndpoints on 3 target servers.

### 2.3 Target servers, pipelines and F7

| Function (`generator/targets.ts`) | Used by |
|---|---|
| `usedTargetServers(c)` – default target + every server an enabled resource uses | F7 `apiReferences` (completeness check, API configuration), README |
| `newTargetServers(c)` – used and `isNew` | `targetservers/<env>/<name>.json`, placeholders for other environments, `apigee-targetserver-<name>` jobs, *Deploy target servers* |
| `reusedTargetServers(c)` – used and not new | *Validate* step: each must exist in dev |
| `resourceTargets(c)` – per enabled resource, in route order | proxy generator, README, Confluence, detail page |

The F7 pre-deploy check (`config-check.js`) already reads every `<Server name>` in the bundle, so it needs no change. A
production release must have `targetservers/prod/<name>.json` filled in for every server.

## 3. Traffic limits captured per F4

### 3.1 Fields and where they go

| Form (Traffic & protection) | Request field | F4 |
|---|---|---|
| Tier | `traffic.tier` | product tier (copies its quota and spike) |
| Product quota | `traffic.quota` | the API product's quota |
| Product spike rate | `traffic.productSpike` | product attribute `traffic.spike` |
| Backend protection (all consumers) | `traffic.spikeArrest` | `backend.spike` + the FlowCallout fallback rate |
| Proxy default / ceiling (quota · spike) | `traffic.proxyLimits.default / .ceiling` | `proxy.default / proxy.ceiling` |
| Resource default / ceiling per operation | `resources[].limits.default / .ceiling` | `resources.<operationId>.default / .ceiling` |
| — (from the OAS) | `x-traffic-class: heavy` | `resources.<operationId>.heavy` |

`proxyLimitsFromRequest(c, heavy)` builds the document (the request uses `timeUnit`; F4 uses `unit`). For older requests, a
resource's `quotaOverride` becomes its default quota when it has no `limits`. The product quota and product spike are not part of
`X.<proxy>`: they stay on the API product, as before.

### 3.2 Checks

At **validate / submit**, `requestTrafficProblems()` runs F4's own `checkProxyLimits()` with the product quota and the heavy
operations of the approved specification:

* **Blocking:** a default of 0 (suspension is per consumer only), a default above its ceiling (quota compared over the ceiling's
  window, spike in calls per second), a heavy operation without a resource default quota.
* **Warnings (hints):** a resource default that can never be reached under the proxy default or the product quota, a proxy default
  that can never be reached under the product quota, and a missing backend rate.

The same function runs on the *Proxy limits* page, so the request and the framework cannot disagree.

### 3.3 From the request to the KVM

```
development request ──G2 approve──▶ seedFromDevRequest: draft proxy limits (task DEVREQ-<id>, complete document)
   ──developer submits──▶ ARCHITECT approves ──▶ Traffic Deployments (approved snapshot) ──▶ traffic-limits KVM X.<proxy>
```

Nothing changed after G2: only approved snapshots are deployed, and limits are never literals in the proxy. Seeding still happens
**once per proxy**. For a proxy that already has proxy limits (a second request, a new version), the values in the request are
documentation for the reviewer. The developer changes the limits under **Traffic & consumption → Proxy limits**, with a new
approval there.

### 3.4 Default on

The prefill sets `frameworks.traffic = true` for API key and OAuth client credentials APIs. JWT, auth code and Google ID token
APIs cannot use F4 (it counts per `client_id`) and keep the proxy-wide policies. For them the *Quota override* column stays on the
Resources tab (Policy mode only). A validate hint asks API key / OAuth CC APIs without F4 to switch it on.

## 4. Tests

`services/portal-api/tests/targets.test.ts`:

* route order;
* a dedicated endpoint per resource, with inherited and own targets;
* the generated files, with RouteRules equal to the flow conditions in the same order and `default` last;
* CORS preflight first;
* new / reused / used servers, placeholders, F7 references and the README;
* the schema rules (undeclared, duplicate, unused, plain HTTP, bad path, empty target row);
* old requests;
* the F4 mapping, including `quotaOverride`;
* the blocking / warning checks;
* the normalisation of half-filled limits.

`generator.test.ts` now checks the steps of every `targets/*.xml`.

## 5. Rollout and rollback

* **No platform change.** No new shared flow, no Apigee or Jenkins setup, no migration. The portal change is enough.
* The Confluence templates (now `templates/confluence/developer/*.hbs`, see [Guide 41](41-confluence-pages-standard-contract-framework.md)) have new sections. If an admin has saved their own copy of a template in
  the portal (table `doc_templates`), that copy wins: add the new sections to it.
* Existing proxies change only when they are generated again (a new development request). The new bundle routes each resource to
  its own TargetEndpoint, on the same backend unless the developer changes it. Calls behave the same: same server, path and
  timeouts.
* **Rollback:** deploy the previous proxy revision (F8 rollback). In the portal, revert the commit. Requests saved with the new
  fields stay readable, because the fields are optional and the older code ignores them.
