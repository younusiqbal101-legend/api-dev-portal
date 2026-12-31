# Guide 25 – Reusable mediation & integration patterns framework (F6): what changed and how it works

This guide explains how framework **F6 Reusable Mediation & Integration Patterns** (Apigee X Platform Frameworks v1.1) is built into the portal. It covers:

* the pattern catalogue;
* the three new shared flows;
* how the generator inserts them;
* pattern proposals;
* the KPIs.

It is for the people who run, maintain and roll out the portal: platform engineers, architects (ARCHITECT), development reviewers, security, data governance and developers of the portal. The step-by-step manual for each role is [Guide 26](26-mediation-patterns-user-guide.md).

Before F6, the MVP was already in the portal:

* shared-flow selection and scaffolding in the development form;
* the error handler (`sf-error-handler-v1`);
* the framework shared flows of F4, F5 and F2.

This version adds the **Next** stage of the framework.

```
 Catalogue (patterns.standard.ts – ARCHITECT owns, changed by PR)
   AVAILABLE  sf-target-auth-v1 · sf-cache-v1 · sf-idempotency-v1         ← selectable in the development form
   PLATFORM   sf-error-handler-v1 · sf-traffic-policy-v1 · sf-security-baseline-v1 · … ← chosen through their framework
   PLANNED    sf-transform-json-xml-v1 · sf-field-mapping-v1 · sf-routing-v1 · sf-pagination-map-v1 · sf-async-callback-v1
        │
 DEVELOPER: development request → tab "Patterns"
   Backend authentication (OAuth CC / Basic / API key)   credentials → Secret Manager at once (reference kept)
   Response cache: GET operations + TTL                  F3: refused for never-cached data classes
   Idempotency: POST operations + TTL + required
        │ validate: rules (blocking) + pattern hints (advice for the reviewer)
        ▼
 Generator (flowPlan.ts = order)
   TargetEndpoint PreFlow   … FC-TargetAuth                          (targetauth.input.key = proxy)
   Operation flow           … authz · traffic · FC-Cache-<op> / FC-Idem-<op>      (phase lookup / check)
   ProxyEndpoint PostFlow   FC-CacheRespond · FC-IdemRespond · …     (phase respond)
   RouteRule "pattern-short-circuit" (no target): cache hit or idempotent replay skips the backend
   kvms/<env>/framework/<proxy>/target-auth.json   configuration + valueFrom.secretManager only
        │
 Reviewer: checklist item "No hand-written equivalent of a catalogue pattern"
 Proposals: DEVELOPER / REVIEWER / OPS / ARCHITECT propose → ARCHITECT decides → SECURITY / DATA sign off → ARCHITECT publishes
 KPIs: reuse rate · hand-written equivalents · development lead time · usage per pattern
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Pattern catalogue | A new portal page, **Mediation Patterns** (`/patterns`). It lists 14 patterns. Each pattern shows its purpose, how to use it, its inputs (FlowCallout parameters / flow variables), outputs, errors, configuration (KVM), what it replaces, a generated example, its version, its owner, the sign-offs it needs and the development requests that use it. The catalogue is code (`modules/patterns/patterns.standard.ts`), so a change to it is reviewed like the shared flow itself. |
| `sf-target-auth-v1` | New shared flow for backend authentication. It supports three modes: **OAuth 2.0 client credentials** (with a token cache), **Basic**, and **API key** in a header. Its configuration and credentials are read from the encrypted environment KVM `target-auth`, and the credentials go only into `private.*` variables. Errors: `PATTERN.TARGET_AUTH_CONFIG` 500 and `PATTERN.TARGET_AUTH_TOKEN` 502. |
| `sf-cache-v1` | New shared flow: a standard response cache for GET operations. It is **private per consumer**. The key is proxy, operation, consumer, path, sorted query and Accept. The TTL is 1–86400 s. It stores only 200 answers of at most 256 KB. It respects `Cache-Control: no-cache` / `no-store`. Responses carry `X-Cache: HIT` / `MISS`. |
| `sf-idempotency-v1` | New shared flow for the `Idempotency-Key` header on POST create operations. The same key with the same payload replays the stored first 2xx answer (`Idempotent-Replayed: true`). The same key with another payload returns 422 `IDEMPOTENCY_KEY_REUSED`. A missing key (when required) or an invalid key returns 400. Keys are kept for 60–604800 s (default 1 day). |
| Development form | New **Patterns** tab with three cards: Backend authentication, Response cache and Idempotency. Credentials are entered as passwords. They are moved to Secret Manager when the draft is saved, and only the reference is kept. |
| Generator | A selected pattern becomes a FlowCallout with parameters at the attach point the flow plan defines. A RouteRule without a target lets a cache hit or a replay skip the backend. Per environment, the target-auth KVM file (`kvms/<env>/framework/<proxy>/target-auth.json`) holds the configuration and **Secret Manager references only**. |
| Validation | Blocking rules check: one backend authentication only (the pattern **or** *Target → Backend authentication*); an https token URL; the credentials each mode needs; cache operations are GET and idempotency operations are POST; the TTL ranges. The F3 rule refuses the cache and idempotency patterns for data classes that are never cached (RESTRICTED). Non-blocking **pattern hints** name hand-written equivalents: `BASIC_FROM_KVM` / `API_KEY_FROM_KVM` backend authentication, and new shared flows named like *cache*, *idem*, *auth*, *token* or *cred*. |
| Development review | A new checklist item, **No hand-written equivalent of a catalogue pattern**. The hints are shown on the request. |
| Pattern proposals | A new register, `pattern_requests`. DEVELOPER, REVIEWER, OPS or ARCHITECT propose a pattern. ARCHITECT accepts or rejects it, never their own proposal. SECURITY signs off patterns that touch credentials, and DATA signs off patterns that touch classified data. ARCHITECT publishes it once the shared flow and its catalogue entry are merged. |
| Usage index | For each pattern, the development requests that use it, computed from their configuration. This covers the F6 patterns and the platform patterns chosen through F2, F4 and F5. |
| KPIs | Pattern reuse rate (share of development requests using a selectable pattern), hand-written equivalents, median development lead time (assigned → submitted), usage per pattern, open proposals. |
| Platform bootstrap | `PLATFORM_ARTIFACTS` adds the three shared flows after `sf-error-handler-v1`, which they raise through. `npm run bootstrap:apim` commits them, and `-- --deploy` deploys them. |

What did **not** change:

* the backend authentication options in *Target & KVM* (`BASIC_FROM_KVM`, `API_KEY_FROM_KVM`, Google tokens);
* the F4 / F5 / F2 shared flows and flow hooks;
* the other provisioning steps.

The `*_FROM_KVM` options still work, but they now raise a hint.

---

## 2. The shared flows

All three flows are in `templates/apim-repo/sharedflows/<name>/sharedflowbundle`. Their JavaScript is ES5, and their errors go through `sf-error-handler-v1` with `errfw.input.override=true`, `raise=true` and system `PATTERN`. Every flow is tested in a simulated message context (`tests/patterns.test.ts`).

### 2.1 `sf-target-auth-v1` (Target PreFlow)

| Step | What it does |
|---|---|
| `AM-TaPrepare`, `KVM-TaGet` | Read `<key>` (JSON configuration) into `targetauth.kvm.config`, and `<key>.clientId` / `.clientSecret` / `.username` / `.password` / `.apiKey` into `private.targetauth.*`. The KVM is `target-auth`, with environment scope. `<key>` is the FlowCallout parameter `targetauth.input.key`, which is the proxy name. |
| `JS-TaResolve` | Checks the mode (`oauth2-cc`, `basic` or `apikey`), the credentials of that mode, the https token URL and the header name. On any error it raises `TARGET_AUTH_CONFIG` 500 (fails closed: the backend is never called unauthenticated). |
| `LC-TaToken` … `PC-TaToken` | OAuth client credentials. The flow looks up a cached token first (cache prefix `sf-target-auth-v1`, key = the API key, scope Global). If there is none, it builds a Basic client authentication and a `grant_type=client_credentials` request, makes a ServiceCallout to the token URL (`servicecallout.SC-TaToken.target.url`), and reads the token in `JS-TaToken`. That token is cached until 60 s before it expires, for at least 60 s and at most 1 h. A non-200 answer, or one without an `access_token`, raises `TARGET_AUTH_TOKEN` 502. |
| `AM-TaBearer` / `BA-TaBasic` / `JS-TaApiKey` | Set `Authorization: Bearer …`, `Authorization: Basic …`, or the API key header (default `x-api-key`; `Authorization` is refused). |

Google ID and access tokens (for Cloud Run and Google APIs) stay in the TargetEndpoint `<Authentication>` element (*Target → Backend authentication*), because Apigee issues them natively. Backend mTLS stays in the target server's TLS settings (F7).

### 2.2 `sf-cache-v1` (operation flow + PostFlow response)

* **lookup phase** (at the end of the operation's request flow, after authentication, scopes and traffic):
  1. `JS-CacheKey` builds the key. It stops (no lookup) when the request is not a GET, carries `Cache-Control: no-cache` / `no-store`, or has no consumer identity. The consumer is `secbase.clientId`, else `client_id`, else `secbase.subject`, else `developer.app.name`.
  2. `LC-CacheLookup` and `JS-CacheHit` set `cache.result.hit`.
* **respond phase** (at the start of the PostFlow response):
  * on a hit, `AM-CacheRespond` writes the stored status, Content-Type and body, plus `X-Cache: HIT`;
  * otherwise `JS-CacheEntry` and `PC-CacheStore` store a 200 answer of at most 256 KB, and the response gets `X-Cache: MISS`.

A hit never reaches the backend: the proxy's RouteRule `pattern-short-circuit` has no target and matches `cache.result.hit = "true"`.

### 2.3 `sf-idempotency-v1` (operation flow + PostFlow response)

* **check phase**:
  * `JS-IdemKey` validates `Idempotency-Key`: 1–64 characters from `A–Z a–z 0–9 . _ : -`.
    * If the key is missing and `idem.input.required = true`, it returns 400 `IDEMPOTENCY_KEY_MISSING`.
    * An invalid key returns 400 `IDEMPOTENCY_KEY_INVALID`.
    * Calls without a consumer identity are never remembered.
  * The record key is proxy | operation | consumer | key. The payload hash is SHA-256 of `request.content`.
  * `JS-IdemDecide` compares the stored hash: the same hash means replay, another hash returns 422 `IDEMPOTENCY_KEY_REUSED`.
* **respond phase**:
  * `AM-IdemReplay` returns the stored status, Content-Type, Location and body, plus `Idempotent-Replayed: true`;
  * otherwise the first 2xx answer (body ≤ 256 KB) is stored for the TTL.
* **Limit of v1**: there is no lock. Two identical requests at the same moment can both reach the backend, so the backend must still deduplicate. This is documented in the catalogue entry.

---

## 3. Generator integration

| Where | Steps (in order) | Source |
|---|---|---|
| TargetEndpoint PreFlow | … target shared flows, then `FC-TargetAuth` | `flowPlan.ts` (`targetReq`) |
| Operation flow (request) | … authorization (`FC-Authz-<op>`), traffic (`FC-Traffic-<op>`) / quota, then `FC-Cache-<op>` / `FC-Idem-<op>` | `operationPatternSteps` |
| ProxyEndpoint PostFlow (response) | `FC-CacheRespond` (condition `cache.key != null`), `FC-IdemRespond` (`idem.key != null`), then `AM-SecurityHeaders` … | `flowPlan.ts` (`postResp`) |
| RouteRules | `pattern-short-circuit` without a target (`(cache.result.hit = "true") or (idem.result.replay = "true")`), before the default route | `proxyGenerator.ts` |

The parameters come from `patternCalloutParams`:

| FlowCallout | Parameters |
|---|---|
| `FC-TargetAuth` | `targetauth.input.key` = proxy name |
| `FC-Cache-<op>` | `cache.input.phase=lookup`, `cache.input.operation`, `cache.input.ttl` |
| `FC-Idem-<op>` | `idem.input.phase=check`, `idem.input.operation`, `idem.input.ttl`, `idem.input.required` |
| responders | `…phase=respond` |

Pattern steps run **after** authorization and traffic, so an unauthenticated or rate-limited call never gets a cached answer.

### 3.1 The target-auth KVM file

`targetAuthKvmFile` writes, per environment folder, `kvms/<env>/framework/<proxy>/target-auth.json`:

```json
{ "name": "target-auth", "encrypted": true, "entries": [
  { "name": "orders-v1", "value": "{\"mode\":\"oauth2-cc\",\"tokenUrl\":\"https://idp.example.com/oauth/token\",\"scope\":\"\"}" },
  { "name": "orders-v1.clientId",     "valueFrom": { "secretManager": "projects/…/secrets/target-auth-dev-orders-v1-clientId/versions/latest" } },
  { "name": "orders-v1.clientSecret", "valueFrom": { "secretManager": "projects/…/secrets/target-auth-dev-orders-v1-clientSecret/versions/latest" } } ] }
```

* The file never holds a credential value. A credential without a Secret Manager reference stops the generator.
* `dev` is written by provisioning. For the other folders, `generateReleasePlaceholders` writes a **write-once** placeholder (`ifMissing`) with `CHANGE-ME` token URL and references. `apigee-deploy.sh` refuses to deploy a file that still contains `CHANGE-ME` (F7).
* `frameworkKvms` lists the file, so the **DEPLOY_KVMS** step deploys it and **GIT_COMMIT** creates the KVM job when it is missing, like the F4 / F2 framework KVMs.
* `frameworkSharedFlows` includes the pattern shared flows, so the portal checks that they are deployed in dev (`undeployedSharedFlows`) before it provisions.

### 3.2 Credentials

`sealPatternCredentials` (`devRequests.service.ts`) runs on **save draft** and on **submit**. For each backend credential the developer typed, it:

1. puts the value into Secret Manager as `target-auth-<devEnv>-<proxy>-<key>`, with labels `pattern` and `proxy`;
2. stores the reference;
3. empties the value.

Validation problems never echo a value (tested). In mock mode, Secret Manager is the mock.

---

## 4. Pattern proposals

| Step | Who | Rule |
|---|---|---|
| Propose | DEVELOPER, REVIEWER, OPS, ARCHITECT | The name must be `sf-<purpose>-v<n>`. There can be at most one open proposal per name. The name of a pattern already in the catalogue is refused with the next version suggested (a breaking change is a new `-v2`). The proposal says whether the pattern touches credentials or classified data. ARCHITECT is notified. |
| Decide | ARCHITECT, never their own proposal | Accept or reject, with a comment. On accept, SECURITY and / or DATA are notified. |
| Sign off | SECURITY (credentials), DATA (classified data), never their own proposal | Only on accepted proposals, and only for the part the proposal declared. |
| Build | ARCHITECT team | The shared flow is written with tests in `templates/apim-repo/sharedflows`, its catalogue entry in `patterns.standard.ts`, and its entry in `PLATFORM_ARTIFACTS`. Then a pull request, `bootstrap:apim`, and deployment. |
| Publish | ARCHITECT | Allowed only when every required sign-off is given **and** the pattern is `AVAILABLE` in the deployed catalogue. The proposer is notified. |

Audit events: `PATTERN_REQUESTED`, `PATTERN_ACCEPTED`, `PATTERN_REJECTED`, `PATTERN_SECURITY_SIGNOFF`, `PATTERN_DATA_SIGNOFF`, `PATTERN_PUBLISHED`.

---

## 5. Portal

### 5.1 Pages

| Page | Who | What |
|---|---|---|
| **Mediation Patterns** (`/patterns`), menu group *Development governance* | DEVELOPER, REVIEWER, ARCHITECT, SECURITY, DATA, OPS, DESIGNER, APPROVER, PRODUCT_OWNER (and ADMIN) | Tabs: **Catalogue** (filter by status), **Overview** (KPIs, usage per pattern), **Proposals** (list, *Propose a pattern*, decide / sign off / publish in the drawer; links `?tab=requests&request=<id>`) |
| Pattern detail (`/patterns/<name>`) | the same roles | Purpose, how to use it, inputs, generated FlowCallout, outputs, errors, what it replaces, sign-offs, *Used by* |
| Development request form → **Patterns** tab | DEVELOPER | The three selectable patterns, plus pattern hints in the validation result |
| Development request review | REVIEWER | Checklist item `patternsReused` |
| Dashboard | ARCHITECT, SECURITY, DATA | Tasks: pattern proposals to decide and sign-offs to give |

### 5.2 Roles (F6 RACI → portal roles)

| F6 role | Portal role | In the portal |
|---|---|---|
| ARCH – owns the library, versioning, compatibility; approves new patterns | ARCHITECT | Decides and publishes proposals; changes the catalogue and shared flows by pull request |
| DEV – uses patterns, proposes new ones, contributes with tests | DEVELOPER | Patterns tab; proposals |
| Development reviewer – blocks duplicated logic | REVIEWER | Checklist item, pattern hints |
| TEST – regression tests per pattern version | TESTER (F9) | Today the shared-flow tests in `tests/patterns.test.ts` run in CI, and the F9 suite of every API runs after each deployment (Guide 27); regression proxies per pattern are F6 Advanced |
| SEC / DATA – review patterns touching credentials / classified data | SECURITY, DATA | Sign-off |

### 5.3 Data model (`018_mediation_patterns.sql`)

The migration adds the table `pattern_requests`:

* `name` (CHECK `^sf-[a-z0-9-]+-v[0-9]+$`), `title`, `problem`, `attach_point`, `inputs`, `example_apis`, `touches_credentials`, `touches_data`;
* `status` REQUESTED / ACCEPTED / REJECTED / AVAILABLE;
* who and when for the request, the decision (with comment), the SECURITY and DATA sign-offs and the publication.

A unique index allows only one open proposal (REQUESTED or ACCEPTED) per name. The selected patterns of an API live in `dev_requests.config.patterns`, so no other table changed.

### 5.4 API (`/api/v1/patterns`)

| Method and path | What |
|---|---|
| `GET /standard` | Catalogue, modes, TTL limits, roles |
| `GET /catalogue`, `GET /catalogue/:name` | Patterns with `usedBy` |
| `GET /kpis` | KPIs |
| `GET /requests?status=`, `GET /requests/:id` | Proposals (`missingSignoffs`) |
| `POST /requests` | Propose (PATTERN_REQUESTERS) |
| `POST /requests/:id/decision` | `{decision, comment}` (ARCHITECT) |
| `POST /requests/:id/signoff` | `{kind, comment?}` – kind is SECURITY or DATA |
| `POST /requests/:id/publish` | Publish (ARCHITECT) |

`POST /dev-requests/:id/validate` now also returns `hints`.

---

## 6. Integration with existing portal flows

* **F2 security profiles**: the profile still authenticates the *consumer*. `sf-target-auth-v1` authenticates the *proxy to the backend*. They are independent.
* **F3 data governance**: `cacheIssues` takes the pattern flows. For a class whose policy is `NEVER` cached (RESTRICTED by default), it refuses `sf-cache-v1` (path `patterns.cache`) and `sf-idempotency-v1` (path `patterns.idempotency`, because answers are kept in the cache). The DATA sign-off covers new patterns that handle classified data.
* **F4 traffic**: pattern steps run after `FC-Traffic-<op>`, so cached answers still count against quota and spike arrest.
* **F5 observability**: the flow hooks log every call, including cache hits and replays. `X-Cache` and `Idempotent-Replayed` are visible to consumers.
* **F7 configuration**: the target-auth KVM follows the F7 layout (`kvms/<env>/framework/…`). It goes through the configuration check (CHANGE-ME placeholders block deploys) and through drift detection (names only).
* **F8 releases**: promotion deploys the same revision. The target-auth KVM of each environment is filled through the `release-prod` jobs, never by the portal. The jobs `release-prod/apigee-kvm-target-auth` / `release-nonprod` are created at provisioning and apply the files of all APIs ([Guide 39](39-target-response-framework.md) §6).

---

## 7. Setup checklist (go-live)

1. Apply migration 018 (`npm run seed` or the API start).
2. Run `npm run bootstrap:apim`. The PR now contains the three shared flows. Merge it, then run `npm run bootstrap:apim -- --deploy` (or the platform release jobs). The order matters: `sf-error-handler-v1` comes before the three pattern flows, and they come before any proxy that uses them.
3. Secret Manager: no new IAM is needed. `portal-api` already holds `roles/secretmanager.admin` and creates the credential secrets. `apigee-deployer` already holds `roles/secretmanager.secretAccessor`; it resolves the `valueFrom.secretManager` references when the KVM job deploys the file (go-live guide §4). Check this with `gcloud projects get-iam-policy` before the pilot. **Changing IAM needs the user's explicit OK.**
4. For every production (and other release) environment, fill `kvms/<env>/framework/<proxy>/target-auth.json` (token URL and Secret Manager references) before the first `release-prod` deploy of a proxy that uses backend authentication.
5. Pilot: one API with backend OAuth, one GET with cache, one POST with idempotency. Then compare the KPIs after two weeks.

### 7.1 Rollback of F6 itself

* Unselecting the patterns in a development request and regenerating removes the FlowCallouts, the RouteRule and the KVM file from the next revision.
* The shared flows can stay deployed; they do nothing until a proxy calls them.
* Migration 018 is forward-only. The table can stay unused.

---

## 8. Tests

`tests/patterns.test.ts` (38 tests) covers:

* the catalogue is in step with the bundles and `PLATFORM_ARTIFACTS`;
* bundle consistency (steps ↔ policies ↔ JavaScript; raise via `sf-error-handler-v1`; credentials into `private.*` only; ES5);
* the JavaScript of the three shared flows in a simulated message context;
* the form rules, including that no value is echoed;
* the hints and the F3 rule;
* the generator (parameters, step order, RouteRule, KVM file with references only, write-once placeholders);
* the usage index and migration 018.

---

## 9. Not built (F6 Advanced and limits of this version)

* **Impact analysis** when a shared flow changes (list the affected proxies *and* run their regression tests, F9). The usage index lists them, but nothing runs.
* **apigeelint plugin** "duplicate of pattern" on the bundle. Today the portal only gives hints from the configuration, and the reviewer checks.
* **Regression proxies per pattern version** (with F9 / TESTER).
* The planned patterns: `sf-transform-json-xml-v1`, `sf-field-mapping-v1`, `sf-routing-v1`, `sf-pagination-map-v1`, `sf-async-callback-v1`.
* KPI *custom JavaScript lines per proxy* (needs the bundle scan) and *defects in mediation logic* (needs incident tagging).
* Idempotency without a lock (see 2.3). The cache is per consumer, never shared between consumers.
* Backend credentials can be changed only by a new development request (dev) or in the environment KVM file (other environments). There is no rotation screen.

---

## 10. Files

| File | Purpose |
|---|---|
| `services/portal-api/src/modules/patterns/patterns.standard.ts` | Catalogue, modes, rules, hints, generator helpers, KVM file, usage index |
| `…/patterns/patterns.{schema,service,routes}.ts` | Proposals, catalogue with usage, KPIs |
| `…/db/migrations/018_mediation_patterns.sql` | `pattern_requests` |
| `…/devrequests/devRequest.schema.ts`, `devRequests.service.ts` | `patterns` config, rules, credential sealing, hints |
| `…/generator/flowPlan.ts`, `proxyGenerator.ts`, `policies.ts`, `frameworks.ts`, `configGenerator.ts` | Generation |
| `…/data/data.standard.ts`, `data.service.ts` | F3 cache rule for the patterns |
| `…/platform/platform.artifacts.ts` | Bootstrap and deploy order |
| `templates/apim-repo/sharedflows/sf-target-auth-v1`, `sf-cache-v1`, `sf-idempotency-v1` | The shared flows |
| `apps/portal-web/src/pages/patterns/PatternsPage.tsx`, `devrequests/DevRequestFormPage.tsx` | Portal |
| `services/portal-api/tests/patterns.test.ts` | Tests |
