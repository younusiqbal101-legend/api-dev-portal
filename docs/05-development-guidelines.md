# 05 – Development Guidelines
**Owner:** API Platform / Development Governance · Version 1.0

Part A covers Apigee X proxy development (what the portal generates and what developers change afterwards).
Part B covers development of the portal code base itself.

---

# Part A – Apigee X development

## 1. Workflow
1. Design approved → development request assigned in the portal.
2. Developer completes the request; reviewer approves → portal generates artifacts, commits to `portal/<proxy>`, creates Jenkins jobs, deploys to **dev**.
3. Developer continues on the branch for custom logic; every push runs `apigee-proxy-<proxy>` (quality gates → import → deploy → release record → smoke test).
4. PR to `develop` (opened by the portal) → code review → merge.
5. **Releases → API → Promote** takes the same revision to the next environment with the approvals of the release policy; production via the
   `release-prod` job from the default branch, then *Check production run* (F8, [Guide 18](guides/18-cicd-release-user-guide.md)).

> **Regeneration rule:** re-running provisioning overwrites generated files. Put custom logic in **shared flows** or in policies prefixed `X-`
> referenced from a dedicated `X-` conditional flow, and document it in the proxy README.

## 2. Naming conventions
| Artifact | Pattern | Example |
|---|---|---|
| Proxy | `{apiName}-v{major}` | `customer-accounts-v1` |
| Base path | `/{apiName}/v{major}` | `/customer-accounts/v1` |
| Shared flow | `sf-{purpose}-v{n}` | `sf-logging-v1` |
| Target server | `{system}-backend` | `customer-core-backend` |
| KVM | `{proxy-or-system}-{purpose}` | `customer-core-creds` |
| Property set | `{system_or_api}` – letters, digits, `_` | `customer_core` |
| API product | `{apiName}-v{major}-product` | `customer-accounts-v1-product` |
| Developer app | `{consumer}-{api}` | `partner-inc-accounts` |
| AppGroup | `{organisation}` kebab-case | `partner-inc` |
| Jenkins job run by the portal | `apigee-{kind}-{name}` | `apigee-proxy-customer-accounts-v1` |
| Jenkins job started by hand | the same name in the folder `release-nonprod` or `release-prod`; written with the folder | `release-prod/apigee-proxy-customer-accounts-v1` |
| Jenkins job for the whole platform | `apigee-{purpose}-platform` | `apigee-config-platform` |
| Jenkins folder | `deploy-portal` (run by the portal) · `release-{environment}` (started by hand), kebab-case | `release-nonprod`, `release-prod` |
| Jenkins tab (view) | the Apigee or portal term, plural | *API proxies*, *Shared flows* |
| Git branch | `portal/{proxy}` · `feature/{ticket}-{api}-{desc}` – the API's name is needed for the branch list of the Jenkins jobs | `portal/customer-accounts-v1`, `feature/ABC-12-customer-accounts-paging` |

### 2.1 Policy name prefixes
| Prefix | Policy type | Prefix | Policy type |
|---|---|---|---|
| `AM-` | AssignMessage | `OA-` | OAuthV2 |
| `VA-` | VerifyAPIKey | `VJ-` / `GJ-` | VerifyJWT / GenerateJWT |
| `SA-` | SpikeArrest | `Q-` | Quota |
| `CORS-` | CORS | `AC-` | AccessControl |
| `JTP-` / `XTP-` | JSON / XML ThreatProtection | `OAS-` | OASValidation |
| `RF-` | RaiseFault | `FC-` | FlowCallout |
| `KVM-` | KeyValueMapOperations | `BA-` | BasicAuthentication |
| `EV-` | ExtractVariables | `JS-` | JavaScript |
| `SC-` | ServiceCallout | `RC-` / `LC-` / `PC-` | Response / Lookup / Populate cache |
| `ML-` | MessageLogging | `AE-` | AccessEntity |

Policy file name = policy name. Display name = policy name.

## 3. Proxy structure & flow order
Generated order (single source: `services/portal-api/src/modules/generator/flowPlan.ts`):

| Flow | Steps |
|---|---|
| Proxy PreFlow request | AM-CorrelationId → CORS-Add* → AC-IP-Allowlist* → RF-mTLS-Required* → SA-SpikeArrest → **authN** (OA-VerifyAccessToken / VA-VerifyAPIKey / VJ-VerifyJWT) → FC-sf-mtls-cert-binding-v1* → Q-Quota → RF-PayloadTooLarge → JTP-JSONThreatProtection → OAS-ValidateRequest → FC-(preFlow SFs) → AM-RemoveAuthHeaders |
| Conditional flows | one per operation: `(proxy.pathsuffix MatchesPath "/accounts/*") and (request.verb = "GET")`; optional `Q-{operationId}`; F6 `FC-Cache-{operationId}` / `FC-Idem-{operationId}`* last; final `NotFound` → RF-NotFound |
| Target PreFlow request | FC-(targetPreFlow SFs) → KVM-GetBackendCreds* → BA-/AM-SetBackendAuth* (legacy) **or** FC-TargetAuth* (F6 `sf-target-auth-v1`) |
| Target PreFlow response | FC-TargetResponse-&lt;endpoint&gt; (`sf-target-response-v1`), first response step of every TargetEndpoint |
| Target PostFlow response | FC-(targetPostFlow SFs) |
| Proxy PostFlow response | FC-CacheRespond* → FC-IdemRespond* (F6) → AM-SecurityHeaders → FC-(postFlow SFs) |
| RouteRules | F6 `pattern-short-circuit` without target* (cache hit / idempotent replay) → default target |
| Faults | ProxyEndpoint DefaultFaultRule (AlwaysEnforce): AM-Error-Default (only when no framework built an answer) + AM-SecurityHeaders; TargetEndpoint DefaultFaultRule for calls without an answer (timeout, connection failure). Backend status codes need no FaultRule: `sf-target-response-v1` raises them |

\* only when configured. **Why this order:** cheap rejections first (IP, mTLS, spike) → identity → per-app quota → content inspection → business.

Rules:
* Spike arrest before authentication (protects the token verification path); quota after authentication (needs `client_id`).
* Never call ServiceCallout for authentication when a native policy exists.
* Conditional flows only for routing and per-resource policies; shared logic belongs in PreFlow/PostFlow or shared flows.
* Use `MatchesPath` with `*` per segment; order more specific paths first (the generator does this).

## 4. Policies – do & don't
| Topic | Do | Don't |
|---|---|---|
| Variables | `private.` prefix for secrets (masked in trace) | log or echo credentials |
| JavaScript | small, `timeLimit` ≤ 200 ms, unit-tested | business logic, HTTP calls |
| AssignMessage | `IgnoreUnresolvedVariables=true` only when intended | build JSON by string concat with user input (use `escapeJSON`) |
| ServiceCallout | timeouts, TargetServer, circuit-break via fault rules | hard-coded URLs |
| Caching | the `sf-cache-v1` pattern (key per consumer) | `LookupCache` / `PopulateCache` in a proxy; cache responses containing PII without key isolation |
| Fault handling | standard error shape, preserve status from policy faults | return backend error bodies |

## 5. Shared flows
* Platform shared flows are owned by the API platform team, versioned in the name (`-v1`, `-v2`), backward compatible within a version.
* A shared flow must not depend on proxy-specific variables except documented inputs (`sf.<name>.input.*`).
* New shared flows requested via the portal are scaffolded; implementation requires a platform review.
* **Frameworks** (`SF-FW-Spike-Arrest`, `SF-FW-Quota`, `SF-AUTH`, `SF-CORS`) may replace the generated policy of the same
  purpose. The portal keeps the flow order from `generator/flowPlan.ts` and writes the per-API settings to the framework KVM.
  A framework may only be chosen where it gives at least the protection of the policy it replaces (see the rules in
  `devRequest.schema.ts` and the developer guide §3.4a). The credential headers (`Authorization`, `x-api-key`, `apikey`) are
  always removed before the backend.

### 5.1 Mediation patterns (F6)
Common integration needs are solved once, as **patterns**: approved, versioned shared flows with a documented contract, listed in the
portal's **Mediation Patterns** catalogue (`/patterns`). Details: [Guide 25](guides/25-mediation-patterns-framework.md) (how it works),
[Guide 26](guides/26-mediation-patterns-user-guide.md) (per role).

| Need | Use | Don't |
|---|---|---|
| Authenticate to the backend (OAuth client credentials, Basic, API key) | `sf-target-auth-v1` (development request → Patterns) – credentials from Secret Manager, token cached | ServiceCallout to a token endpoint, BasicAuthentication / KVM reads in the proxy |
| Reuse GET answers | `sf-cache-v1` – private per consumer, TTL per operation | LookupCache / PopulateCache in the proxy |
| `Idempotency-Key` on create operations | `sf-idempotency-v1` – replay of the first answer, 422 on a reused key | own cache-based dedupe in the proxy |
| Errors | `sf-error-handler-v1` (error framework) | own error bodies |

* Select a pattern in the development form; the generator inserts the FlowCallout with its parameters where `flowPlan.ts` says (pattern
  steps after authorization and traffic). Never copy a pattern's policies into a proxy.
* Nothing fits? Propose a pattern (**Mediation Patterns → Proposals**). ARCHITECT decides; SECURITY / DATA sign off patterns that touch
  credentials / classified data. A breaking change of a pattern is a new name (`-v2`); `-v1` stays deployed while proxies use it.
* The F3 data class rule applies: never-cached classes (RESTRICTED) may not use `sf-cache-v1` or `sf-idempotency-v1`.

## 6. Target servers & southbound
* Always a **TargetServer** (never a hard-coded URL); TLS enabled with `enforce: true`; TLS 1.2+.
* **A target endpoint per resource:** every resource has its own TargetEndpoint (`targets/<operationId>.xml`: target server, target
  path, timeouts) and a RouteRule with the same condition as its flow; the `default` TargetEndpoint is the fallback route only. Choose
  the server and path per resource in the development form – don't edit RouteRules by hand
  ([Guide 33](guides/33-resource-targets-traffic-framework.md)).
* Southbound mTLS through keystore/alias/truststore references on the TargetServer.
* Timeouts: connect ≤ 5 s; IO ≤ 30 s (or SLA-based); `success.codes` includes every status, so `sf-target-response-v1` sees every answer.
* Backend responses: capture format, success codes, error object / status field and error fields per target in the development request.
  A success is returned as it is, an error becomes the standard error object. No own fault rules or JavaScript for backend errors
  ([Guide 39](guides/39-target-response-framework.md)).
* Backend auth preference: Google ID token (Cloud Run/GKE IAP) > OAuth client credentials > Basic/API key. OAuth client credentials, Basic
  and API key go through the F6 pattern `sf-target-auth-v1` (§5.1); `BASIC_FROM_KVM` / `API_KEY_FROM_KVM` in the proxy are legacy.

## 7. KVMs & configuration
* Environment-scoped, **encrypted** KVMs for any secret. Secret values come from Secret Manager at deploy time (Jenkinsfile.kvm).
* Cache KVM reads (`ExpiryTimeInSecs` 300) to reduce latency.
* Non-secret, per-environment configuration may live in KVM JSON in git (`kvms/<env>/<name>.json`).
* **Configuration management:** API configuration values in environment KVMs are maintained on the portal page **KVM Configuration**
  (environment, APIM task, KVM, key, value; *Secret* → Secret Manager), approved by a second person and deployed per environment on
  **KVM Deployments**. Read them with one FlowCallout to `sf-config-lookup-v1` (`config.input.kvm`, `config.input.key`, optional
  `config.input.assignTo` – `private.*` for a secret) instead of KeyValueMapOperations in the proxy; never read a platform KVM
  (error-catalog, traffic-limits, observability-config, security-profiles, data-governance, target-auth) yourself. The pre-deploy check
  finds keys a lookup needs that are missing in the target environment. Details: [Guide 31](guides/31-kvm-configuration-framework.md).
* **SQL injection protection:** switched on in the development request; the proxy only calls `sf-sqli-protection-v1` (`FC-SqlInjection`).
  Never write your own injection checks (RegularExpressionProtection, JavaScript) in a proxy: add a pattern on **Security → SQL
  Injection** (Guide 38). Backends use parameterised queries.

### 7.1 Configuration per environment – what goes where (F7)
Everything that differs between environments lives in the APIM repo, one folder per environment (`targetservers/<env>/`,
`kvms/<env>/`, `propertysets/<env>/`; production `prod`). Details: [Guide 15](guides/15-config-environments-framework.md).

| Setting | Where | Read as |
|---|---|---|
| Backend host, port, TLS, client certificate | Target server | `<Server name="…"/>` |
| Secret (password, API key, client secret, private key) | Encrypted KVM entry; git holds only `{"valueFrom":{"secretManager":"projects/<p>/secrets/<s>/versions/<n>"}}` – entered on **KVM Configuration** with *Secret* ticked | `sf-config-lookup-v1` into `private.*` (or a KVM policy) |
| Non-secret setting per environment (timeouts, feature switches, URLs) | **Property set** `propertysets/<env>/<name>.properties` | `propertyset.<name>.<key>` |
| Value that must change without redeploying, or shared by several APIs | KVM (plain entry) – entered, approved and deployed on **KVM Configuration** (Guide 32) | FlowCallout to `sf-config-lookup-v1` |
| Per product / consumer setting | Product or app attribute | `verifyapikey.*` / `oauthv2accesstoken.*` / attribute variables |
| Traffic limits, error catalogue, observability settings | Platform KVMs (F4, error framework, F5) | their shared flows |

* Never a secret in a property set, a plain KVM entry, the bundle or the portal; keys that look like secrets are refused.
* `CHANGE-ME` means not filled in; the pipeline does not deploy a proxy whose target servers, environment KVMs (and the keys it reads)
  or property sets are missing, still `CHANGE-ME`, or not live in the environment (`ci/scripts/config-check.js`).
* Change configuration through the portal (Configuration → API configuration) or a PR – never in the Apigee console. The drift check
  reports console changes.

## 8. Development review checklist (enforced in the portal)
- [ ] Naming conventions (§2) applied to proxy, product, apps, KVMs
- [ ] Authentication matches consumer type (EXTERNAL/PARTNER ⇒ mTLS + OAuth CC + cert binding; BROWSER_APP ⇒ PKCE/JWT + CORS)
- [ ] Spike arrest and quota sized to backend capacity and consumer contract
- [ ] No secrets in plain text; secret KVM entries flagged secret
- [ ] Per-environment settings in target servers / KVMs / property sets (§7.1), not hard-coded; no `CHANGE-ME` left for the next environment
- [ ] Southbound TLS on; timeouts set
- [ ] Backend response rules (format, success codes, error object or status field, error fields) match what each backend really answers
- [ ] Shared flows are approved platform flows or justified new flows
- [ ] No hand-written equivalent of a catalogue pattern (backend auth, cache, idempotency – see the pattern hints, §5.1)

## 9. Source control & CI/CD
* Trunk: `develop` (integration) and `main` (released). Feature branches `portal/*`, `feature/*`. Protected branches; PR with ≥ 1 reviewer from the platform team.
* Commit messages: Conventional Commits (`feat(customer-accounts-v1): …`).
* Pipelines (`templates/apim-repo/ci`):

| Pipeline | Stages |
|---|---|
| proxy | auth → quality gates (`ci/scripts/quality-gates.js`: spec, apigeelint `--profile apigeex` 0 errors, secret scan, unit tests, Spectral, breaking changes against the default branch) → config check → zip/import → deploy (override) → wait READY → release record → smoke tests |
| sharedflow | auth → quality gates → import → deploy → wait → release record |
| promote / rollback | `apigee-promote-platform` / `apigee-rollback-platform` (+ `release-prod`): deploy an **existing** revision (config check, override, wait READY, release record); production rollback with approval and change ticket |
| targetserver | validate JSON → create or update |
| kvm | create (idempotent) → upsert entries (secrets from Secret Manager) |
| truststore | validate cert → rebuild TrustConfig from `truststore/<env>` |
| propertyset | refuse secret-like keys → create or update the environment resource file (type `properties`) |
| config | `apigee-config-platform` (non-production): `check` the environment's configuration or apply named items |

* Promotion: same artifact, environment-specific config files (`targetservers/<env>`, `kvms/<env>`, `propertysets/<env>`); never edit in the Apigee UI.
  Every proxy deployment first checks the environment's configuration is complete (`ci/scripts/config-check.js`).
* **Build once, deploy many (F8)**: an environment after dev gets the revision that was tested before it (promotion), not a new build; production
  is built from the default branch and the portal compares its bundle hash with the tested release. Settings of the gates: `ci/quality-gates.json`
  (published from **Releases → Release policy**). Every deploying job writes one `apim-release …` line into its build description – do not
  change it. Details: [Guide 17](guides/17-cicd-release-framework.md).
* **Security profiles (F2)**: a proxy with a profile contains no VerifyAPIKey / OAuthV2 / VerifyJWT / SF-AUTH of its own. The baseline in the
  Pre-proxy flow hook authenticates, and the generated `FC-SecurityGuard` refuses anything else. Do not add or remove these steps by hand:
  the `security` quality gate reports them, and blocks them once Security sets it to `block`. Object checks (claim = path parameter) and
  scopes per operation are generated. Details: [Guide 19](guides/19-security-profiles-framework.md).
* **Data classification (F3)**: never log payloads, headers or query strings (F5 logs metadata and `dataClass` only); never add a
  response-cache shared flow to an API with RESTRICTED data (validation refuses it); keep personal data out of paths. Fields the designer marked
  are masked in debug sessions per environment; the development request registers the API's mask set in dev (`DATA_REGISTER`). Details:
  [Guide 21](guides/21-data-governance-framework.md).
* **Versioning (F10)**: MINOR and PATCH versions stay backward compatible; a breaking change is a new major version, a new design and a new
  proxy `<api>-v<major>` next to the old one – never a major change inside an existing proxy. The portal refuses a breaking change without a
  new major at upload and submission (VER-001), and the gate `compat` compares `contracts/<proxy>.json` (generated, never edit) with the
  default branch (`ci/scripts/oas-diff.js`). Details: [Guide 29](guides/29-api-lifecycle-framework.md).
* **No secrets in git**: the secret scan blocks private keys, tokens, literal credentials and plain KVM secrets before anything is deployed;
  findings name file, line and rule only.

## 10. Testing
| Level | Tool | Minimum |
|---|---|---|
| Static | apigeelint (+ Spectral on the spec when the policy switches it on) | 0 errors |
| Unit (JS policies) | `node --test` in `tests/unit/<proxy>/*.test.js` (run by the quality gates; mocha / jest with an apigee-mock context inside the test is fine) | every JS resource (`required for code` in the release policy makes it blocking) |
| Contract + negative (F9) | `tests/api/<proxy>.json`, generated by the portal from the approved contract; `ci/scripts/api-tests.js` runs it after every deployment (dev / promotions: profile *full*; production: *smoke*) | every operation with a positive test (documented examples) and its negative tests (401 / 403 / 404 / 400 / 413); every answer valid against the contract and every error in the standard error model |
| Smoke | `tests/smoke/<proxy>.sh` (curl), optional, after the API tests | each resource happy path + 401 + 404 |
| Functional | business scenarios accepted by the product owner (Testing & Quality); executable version in `tests/functional/<proxy>/` (apickli / Newman) | every accepted scenario |
| Performance | k6 / JMeter on test env | SLA load + 2× spike |
| Security | negative tests: no token, wrong scope, wrong cert, oversized payload, invalid JSON, SQLi strings (no token, wrong scope, oversized payload and invalid JSON are generated – F9) | per release |

Rules for F9 ([Guide 27](guides/27-testing-quality-framework.md), [Guide 28](guides/28-testing-quality-user-guide.md)):
* Never edit `tests/api/<proxy>.json` by hand – it is regenerated from the contract. Missing tests mean missing **examples** in the spec.
* Test data is synthetic; example ids in the contract exist in the test environments. Test credentials only as Jenkins credentials `apim-test-<proxy>`.
* A failed run is fixed in the API (or in a new contract version), never by changing the test. With the gate `apiTests: block`, a failed run blocks promotion.

## 11. Logging & monitoring
* Framework F5 (Guides 13 and 14): the **flow hooks** apply trace context (`sf-trace-context-v1`), analytics dimensions (`sf-analytics-dimensions-v1`) and logging (`sf-logging-v1`) to every proxy. Do **not** add `MessageLogging`, `DataCapture` or an `FC-sf-logging-v1` step to a proxy; ask the architect for a new field or dimension.
* The log entry follows the log standard `apim-log v1` (allow list): correlation id, trace id, API, revision, environment, operation, path template, status, app, product, tier, tenant, error code / system / source, latencies, salted client-IP hash – **never** payloads, query strings, raw paths, tokens, API keys / client ids or raw IPs.
* Backends read `X-Correlation-ID` and `traceparent`, log the correlation id and pass both on.
* Dashboards and alerts are code (`observability/` in the APIM repo): 5xx ratio, p95 latency per proxy; AUTH failures and 429s per environment. Every error code that pages people has a runbook link in the error catalogue.

---

# Part B – Portal code base guidelines

## 12. Architecture rules
* **Backend modules**: `routes.ts` (HTTP only: parse, authorise, call service) → `service.ts` (business rules, state machine, notifications, audit) → `repository.ts` (SQL only). No SQL in routes, no `req/res` in services.
* External systems only via `integrations/*` clients; every client supports mock mode.
* Validation with **zod** at the edge (`validateBody`) and for domain configs (`DevRequestConfig`).
* Errors: throw `AppError` helpers (`BadRequest`, `Forbidden`, `InvalidState`, `GovernanceViolation`…); never send raw errors.
* Audit every state transition with `audit(actor, ACTION, entityType, id, details)`.
* Provisioning: new automation = new `StepDef` (idempotent, returns outputs to persist). Never put long-running work in a request handler.
* Generators are **pure functions** (input → files) – keep them deterministic and unit-tested.

## 13. Frontend rules
* Pages in `pages/<area>/`, reusable UI in `components/`, all HTTP in `api/index.ts` (typed), server state via TanStack Query (no ad-hoc global state).
* Role checks: `RequireRole` for routes, `useAuth().hasRole` for actions – UI checks are convenience; the API is authoritative.
* Forms: Ant Design `Form` with validation rules mirroring backend zod rules; show server issues verbatim.

## 14. Coding standards
* TypeScript `strict`; no `any` in new domain code (allowed at integration boundaries); ESLint + Prettier (2 spaces, single quotes, 140 cols).
* Naming: files `camelCase.ts` for modules, `PascalCase.tsx` for React components; DB snake_case; API JSON camelCase (DB rows exposed as-is in v1 – normalise when adding a public API).
* SQL: parameterised queries only; migrations forward-only `NNN_description.sql`; never edit an applied migration.
* Tests: vitest; rule engine and generators must keep 100 % of rules covered by at least one positive and one negative case.
* Secrets: never commit `.env`; use Secret Manager in deployed environments.

## 15. Adding things – quick reference
| Task | Where |
|---|---|
| New governance rule | `modules/governance/rules.ts` + guideline section + test |
| New dev-request field | `devRequest.schema.ts` (+ refinement) → generator/flowPlan → `DevRequestFormPage.tsx` → developer template in Confluence |
| New policy | `generator/flowPlan.ts` (order/purpose) + `generator/policies.ts` (XML) + `proxyGenerator.ts` switch |
| New provisioning step | `provisioning/*.workflow.ts` |
| New page | `apps/portal-web/src/pages/...` + route in `App.tsx` + menu in `AppLayout.tsx` |
| New Confluence variable | `confluence/confluence.context.ts` (`designContext` / `developerContext`) + `confluence.sample.ts` + templates in `templates/confluence/<set>` |
