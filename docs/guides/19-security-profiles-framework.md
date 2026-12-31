# Guide 19 – API security profiles framework (F2): what changed and how it works

This guide describes how framework **F2 API Security Profiles** (Apigee X Platform Frameworks v1.1) is built into the portal, the generator, the APIM repository and the Jenkins pipelines. It is for the people who run, maintain and roll out the portal: platform engineers, architects, security, operations (OPS) and developers of the portal. The step-by-step manual for each role is [Guide 20](20-security-profiles-user-guide.md).

```
 Portal: Security Profiles (SECURITY owns profiles + settings)          APIM repo                         Apigee X (per environment)
   5 profiles · parameters (IdP per env, algorithms, threat ceilings)   security/environments/<env>.json  KVM "security-profiles"
   environment settings (require a profile, threat for the rest)  ───▶  security/exceptions.json ───────▶   SETTINGS
   exceptions (≤ 180 days, decided by SECURITY)                         security/registrations/<env>/<p>.json   P.<proxy> = profile | exception
                                                                              │ apigee-security-platform (SEC_FILE)
 Development request: profile pre-selected from the consumer type            ▼
   → proxy generated WITHOUT its own authentication         every call:  Pre-proxy flow hook  sf-hook-preproxy-v1
   → FC-SecurityRaise + FC-SecurityGuard                                     ├─ sf-trace-context-v1 (F5)
   → FC-Authz-<operation> (scopes, claim = path param)                       └─ sf-security-baseline-v1   header hygiene → resolve →
   → registration in the dev environment (SECURITY_REGISTER)                      threat protection → profile authentication → identity
                                                                       proxy:  FC-SecurityGuard  (503 AUTH.BASELINE_NOT_APPLIED unless the
 Every pipeline: quality gate "security"                                       baseline applied exactly this proxy's profile)
   no own authentication next to a profile, no proxy without authentication    FC-Authz-<op> → sf-authz-claim-match-v1 (403 INSUFFICIENT_SCOPE /
                                                                                                                         OBJECT_FORBIDDEN)
```

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Profile catalogue | Five approved profiles (section 2). The **structure** of each (mechanism, consumer types, mTLS, CORS rule, scopes, audience) is fixed in `security.standard.ts`; Security owns the **parameters** in the portal: IdP issuer and JWKS per environment, allowed JWT algorithms (RS256 / ES256 only), threat-protection ceilings, status. Every change is versioned with history. |
| One baseline on every proxy | `sf-security-baseline-v1` runs in the **Pre-proxy flow hook** (inside `sf-hook-preproxy-v1`, after F5 trace context). It reads the proxy's entry from the environment KVM `security-profiles` and applies header hygiene, threat protection and the profile's authentication. The hook is attached with `continueOnError=false`. |
| Profile proxies carry no own authentication | A proxy generated with a profile has no VerifyAPIKey / OAuthV2 / VerifyJWT / SF-AUTH. It has a **guard** (`FC-SecurityGuard`) that refuses every call the baseline did not authenticate with exactly its profile – fail closed even if the hook were detached. |
| Scopes and object-level checks generated | Required scopes per operation come from the OpenAPI `security` of the operation (oauth2 / openIdConnect schemes). An optional **claim match** per operation (token claim = path parameter, e.g. `customerId`) is the BOLA pattern. Both run in `sf-authz-claim-match-v1` from a generated `FC-Authz-<operationId>`. |
| API product | `security.profile` custom attribute and the operation scopes on the product. |
| Registration | The development request writes the proxy's entry (`security/registrations/<env>/<proxy>.json`) and applies it in the dev environment (`SECURITY_REGISTER` step) before it deploys the proxy. |
| Environment deployments | **Security Profiles → Deployments → Deploy to &lt;env&gt;** writes the full environment file (settings + every registered proxy + approved `NO_PROFILE` exceptions) and runs `apigee-security-platform`; read-back compares the KVM with the file. Production: commit + PR, then the `release-prod` job. |
| Quality gate `security` | New gate in `ci/scripts/quality-gates.js` (every proxy pipeline): profile proxy with its own authentication → FAIL; proxy with no authentication at all → FAIL; both allowed only with an approved exception in `security/exceptions.json`. Setting `securityBaseline: off \| warn \| block` (default `warn`); only SECURITY may weaken it. |
| Exceptions | Requested by DEVELOPER / ARCHITECT / OPS, decided by SECURITY (never by the requester), at most **180 days**, revocable, expired automatically by the scheduler. |
| Errors | New error system **AUTH** with 12 catalogue codes (section 6), returned through `sf-error-handler-v1`. |
| Coverage | KPIs: % of deployed proxies with a profile, legacy proxies, open / active exceptions, exceptions ending in 14 days, client certificates expiring in 30 days. |
| OWASP API Top 10 | Control matrix (API1–API10 → control → owner) on **Standard & OWASP**. |

What did **not** change: existing proxies without a profile (legacy) keep their own authentication and keep working; certificate reminders at 30 / 14 / 7 days (US-908) and rotation (US-1613) stay as they were – the coverage page only adds the 30-day view; secrets stay in Secret Manager (F7). The security files hold no secrets.

---

## 2. Profiles

| Profile | Consumer types | Mechanism (baseline) | mTLS / binding | CORS | Scopes | Audience | IdP params |
|---|---|---|---|---|---|---|---|
| `internal-apikey` | INTERNAL | VerifyAPIKey (`x-api-key`) | – | optional | – | – | – |
| `internal-jwt` | INTERNAL | VerifyJWT: JWKS cached, `iss` / `aud` / `exp` / `nbf`, RS256 or ES256 | – | optional | ✔ | required | issuer + JWKS per env |
| `partner-mtls-oauth` | PARTNER, EXTERNAL | OAuthV2 VerifyAccessToken + certificate binding (`sf-mtls-cert-binding-v1`) | required | forbidden | ✔ | – | – |
| `public-pkce` | BROWSER_APP | JWT from auth code + PKCE at the IdP, verified at the gateway | – | required, explicit origins | ✔ | required | issuer + JWKS per env |
| `system-gcp` | INTERNAL | Google ID token (RS256, `accounts.google.com`) + allowed service accounts | – | forbidden | – | required | fixed (Google) |

Default per consumer type: INTERNAL → `internal-apikey`, PARTNER / EXTERNAL → `partner-mtls-oauth`, BROWSER_APP → `public-pkce`. The developer may choose another profile allowed for the consumer type.

**Parameters** (Security → Profiles → Edit): status `ACTIVE | DEPRECATED | RETIRED` (RETIRED is refused while a proxy uses the profile), allowed JWT algorithms, issuer and JWKS URI per environment (https only; an IdP still used by a proxy in an environment cannot be removed), payload ceiling (KB, 1–10240; a proxy can only set a lower value), JSON / XML / injection-pattern protection, notes. Every save needs a reason, uses optimistic locking and writes a history row.

**Rules a proxy must meet** (`proxyProblems`, checked in the development form and again at provisioning): the profile fits the consumer type; SF-AUTH switched off; mTLS and certificate binding exactly as the profile says; CORS required with explicit origins (no `*`) or forbidden; audience required / not used; service accounts only for `system-gcp` (valid SA e-mails); scopes and claim matches only for profiles with tokens; the claim's parameter must be in the path.

A request can only be validated with a profile that is usable in the dev environment (`profileIssues`): ACTIVE, IdP present for that environment, and at least one successful **full** security deployment to it.

---

## 3. Runtime

### 3.1 Pre-proxy flow hook

`sf-hook-preproxy-v1` now calls `sf-trace-context-v1` and then `FC-SecurityBaseline` → `sf-security-baseline-v1`. The F5 observability deployment attaches the hook with **`continueOnError=false`** for the Pre-proxy hook (the post-proxy hooks stay `true`): a failure of the baseline must stop the call.

### 3.2 `sf-security-baseline-v1`

| Step | Policies | What it does |
|---|---|---|
| Header hygiene | `AM-SecHeaderHygiene` | removes `X-Apim-Client-Id`, `X-Apim-Subject`, `X-Apim-Scopes`, `X-Apim-Profile` sent by the client |
| Resolve | `AM-SecPrepare`, `KVM-SecGet` (cached 300 s), `JS-SecResolve` | reads `SETTINGS` and `P.<apiproxy.name>`; decides mode PROFILE / EXCEPTION / UNREGISTERED; payload size, mTLS signal of the load balancer, credentials present, JWT algorithm allowed |
| Threat protection | `JTP-SecJson`, `XTP-SecXml`, `REP-SecInjection`, `JS-SecThreatCheck` | JSON / XML structure, injection patterns in path and query; payload ceiling from the entry |
| Authentication | `VA-SecApiKey` · `OA-SecVerifyToken` · `VJ-SecJwtRS256` / `VJ-SecJwtES256` · `VJ-SecGoogle`, `JS-SecIdentity` | the profile's mechanism; identity: `secbase.applied`, `secbase.profile`, client id, subject, scopes, claims; Google: allowed service accounts |
| Certificate binding | `FC-SecCertBinding` → `sf-mtls-cert-binding-v1` | `partner-mtls-oauth` only; a mismatch is answered by that shared flow (`CERTIFICATE_MISMATCH`, unchanged) |
| Identity to backend | `AM-SecIdentityHeaders` | sets `X-Apim-Client-Id`, `X-Apim-Subject`, `X-Apim-Scopes`, `X-Apim-Profile` |

Errors are raised through `FC-SecRaise` → `sf-error-handler-v1` (system AUTH).

**Modes:**

| KVM entry for the proxy | Result |
|---|---|
| valid profile entry | threat protection + authentication of the profile |
| exception entry, `validTo` in the future | the baseline does not authenticate; the proxy authenticates itself (approved `NO_PROFILE` exception) |
| none / invalid / expired | `SETTINGS.requireProfile` true → **403 AUTH.PROFILE_MISSING**; otherwise legacy: only `SETTINGS.unregisteredThreat` (threat protection with `maxPayloadBytes`) applies and the proxy authenticates itself |

A KVM change is live within 5 minutes (cache).

### 3.3 In the proxy (generated)

| Step | Where | Condition |
|---|---|---|
| `FC-SecurityRaise` | PreFlow, first | `secbase.result.raise = "true"` – re-raises a baseline error if the hook ever ran with continueOnError |
| `FC-SecurityGuard` | PreFlow | `(secbase.applied != "true") or (secbase.profile != "<profile>")` → **503 AUTH.BASELINE_NOT_APPLIED** |
| `FC-Authz-<operationId>` | operation flow, first | required scopes (all of them) and the claim match → `sf-authz-claim-match-v1` |

`flowPlan.ts` stays the single source of policy order. A proxy without a profile is generated as before (its own authentication, SF-AUTH optional).

### 3.4 `sf-authz-claim-match-v1`

Inputs (FlowCallout parameters): `authz.input.scopes`, `authz.input.claim`, `authz.input.pathTemplate`, `authz.input.param`. The claim is read from the JWT claims or from the OAuth token attribute `accesstoken.<claim>`; a list-valued claim matches when it contains the value. Missing scope → 403 `INSUFFICIENT_SCOPE`; mismatch → 403 `OBJECT_FORBIDDEN`. Any script error denies (`OBJECT_FORBIDDEN`). The claim match does not replace the backend's ownership check: the backend gets `X-Apim-Subject` / `X-Apim-Client-Id`.

---

## 4. KVM and files

### 4.1 KVM `security-profiles` (environment scope)

```
SETTINGS        {"schema":"apim-security v1","requireProfile":false,"unregisteredThreat":false,"maxPayloadBytes":10485760,"version":3}
P.orders-v1     {"schema":"apim-security v1","profile":"internal-jwt","version":2,"mechanism":"JWT","mtls":false,"certBinding":false,
                 "cors":false,"scopes":["orders.read"],"jwt":{"issuer":"https://idp…","jwksUri":"https://idp…/jwks","audience":"orders",
                 "algorithms":["RS256"]},"threat":{"json":true,"xml":true,"regex":true,"maxPayloadBytes":1048576}}
P.legacy-v1     {"schema":"apim-security v1","exception":true,"rule":"NO_PROFILE","validTo":"2027-03-31T23:59:59Z"}
```

### 4.2 Files in the APIM repo

| File | Written by | Applied by | Prune |
|---|---|---|---|
| `security/environments/<env>.json` | Security Profiles → Deployments (`portal/security-<env>` branch, PR) | `apigee-security-platform` (non-prod: the portal runs it; prod: `release-prod` job) | **yes**: `P.*` keys not in the file are deleted |
| `security/registrations/<env>/<proxy>.json` | development request (`portal/<proxy>` branch) | `SECURITY_REGISTER` step | no (only that key) |
| `security/exceptions.json` | every security deployment | read by the quality gate in every pipeline | – |

The environment folder is the F7 config folder (`prod` for production). A proxy that cannot be resolved for the environment (e.g. IdP missing) is **skipped** and listed on the deployment, never written half-way.

### 4.3 `apigee-deploy.sh` kind `security`

`KIND=security SEC_FILE=<path>` (default `security/environments/<CONFIG_FOLDER>.json` – what the `release-prod` job applies): the path must match `security/(environments/<env>|registrations/<env>/<proxy>).json`; the file's `kvm` must be `security-profiles` and its `environment` must equal `CONFIG_FOLDER`. Creates the KVM (409 = exists), upserts only keys `SETTINGS` / `P.<proxy>`, and with `prune` pages through the KVM and deletes stale `P.*` keys (other keys are never touched). `Jenkinsfile.security` refuses production; `Jenkinsfile.release-prod` / `.release-branch` accept kind `security`.

---

## 5. Quality gate `security`

| Proxy | Finding | `block` | `warn` (default) |
|---|---|---|---|
| has `FC-SecurityGuard` (profile proxy) and its own VerifyAPIKey / OAuthV2 / VerifyJWT / VerifyJWS / ValidateSAMLAssertion or SF-AUTH | own authentication next to the baseline | FAIL (unless an approved `OWN_AUTH` exception) | WARN |
| profile proxy with its own threat-protection policies | duplicates the baseline | WARN | WARN |
| legacy proxy with own authentication | not on a profile yet | WARN | WARN |
| no authentication at all and no guard | unauthenticated proxy | FAIL (unless an approved `NO_PROFILE` exception) | WARN |

`off` → SKIP; shared flows → SKIP. The gate reads `security/exceptions.json` (only APPROVED, not expired, for this environment – `--env`). The setting is part of the F8 release policy (**Releases → Release policy → Security profiles (F2)**), published with the other gate settings. Weakening it (block → warn → off) needs SECURITY.

Move to `block` once every proxy in the repo has a profile or an exception (Coverage shows the legacy list).

---

## 6. Errors (system AUTH)

| Code | HTTP | When |
|---|---|---|
| `AUTH.MISSING_CREDENTIALS` | 401 | no API key / token |
| `AUTH.INVALID_API_KEY` | 401 | VerifyAPIKey failed |
| `AUTH.INVALID_TOKEN` | 401 | token invalid (signature, issuer, audience, algorithm, service account) |
| `AUTH.TOKEN_EXPIRED` | 401 | `exp` passed |
| `AUTH.CERT_REQUIRED` | 401 | mTLS profile without a client certificate |
| `AUTH.FORBIDDEN` | 403 | app / product not allowed, service account not on the list (`system-gcp`) |
| `AUTH.INSUFFICIENT_SCOPE` | 403 | operation scope missing |
| `AUTH.OBJECT_FORBIDDEN` | 403 | claim ≠ path parameter |
| `AUTH.PROFILE_MISSING` | 403 | `requireProfile` on and the proxy has no profile / exception |
| `AUTH.PAYLOAD_TOO_LARGE` | 413 | payload ceiling |
| `AUTH.THREAT_DETECTED` | 400 | JSON / XML structure or injection pattern |
| `AUTH.BASELINE_NOT_APPLIED` | 503 | the proxy's guard: baseline not active or another profile in the KVM |

Seeded by migration `015` into the error catalogue (owner *API Security*, tag `security`). They are seeded APPROVED; deploy them to the `error-catalog` KVM with **Error Deployments** (Guide 10) before the first call. `security.standard.ts#AUTH_ERRORS`, the migration and every code raised in the JavaScript are kept in step by a test.

---

## 7. Exceptions

| Rule | Meaning | Effect |
|---|---|---|
| `NO_PROFILE` | the proxy keeps its own authentication (or is a platform proxy) | written to the KVM (`requireProfile` does not block it) and to `exceptions.json` (gate) |
| `OWN_AUTH` | own authentication next to the baseline | `exceptions.json` only (gate) |
| `OTHER` | another deviation | record only |

Lifecycle: `REQUESTED → APPROVED | REJECTED`, `APPROVED → REVOKED | EXPIRED`. Requesters: DEVELOPER, ARCHITECT, OPS (and SECURITY). Required: proxy, environments, APIM task, justification (≥ 20 characters), compensating controls, end date (future, ≤ 180 days). One open request per proxy and rule. Decision by SECURITY, never by the requester; the decision may shorten the end date, never extend it. The scheduler job `security-exception-expiry` marks expired exceptions every tick; the KVM entry stops working at `validTo` 23:59:59 UTC anyway. A decision takes effect at runtime with the **next deployment** of the environment.

---

## 8. Portal

### 8.1 Pages (menu group *Security*)

| Page | Route | Contents |
|---|---|---|
| Security Profiles | `/security` | tabs **Coverage** (KPIs, proxies and their profile, certificates ≤ 30 days, last deployment per environment), **Profiles** (parameters, Edit, History), **Environments** (settings, **Save settings**, *What is live*: shared flows, hook, KVM missing / outdated / not in the portal, **Check again**), **Exceptions**, **Deployments** (**Deploy to &lt;env&gt;** / **Prepare production deployment**, preview), **Standard & OWASP** |
| Security Exceptions | `/security/exceptions` | same page, Exceptions tab: **Request exception**, **Decide**, **Revoke** |
| Security deployment | `/security/deployments/:id` | file, branch, commit, PR, build, steps, read-back, **Retry** |

The development form has a **Security profile (F2)** card on the Security tab; the request page shows the profile; **Releases → Release policy** has the *Security profiles (F2)* gate setting.

### 8.2 Roles (F2 RACI → portal roles)

| Framework role | Portal role | In the portal |
|---|---|---|
| SEC – owns profiles, OWASP mapping, approves exceptions | SECURITY | edits profiles and environment settings, decides / revokes exceptions, deploys, owns the gate setting |
| ARCH – builds and versions the baseline and the hook | ARCHITECT | deploys, requests exceptions, platform artifacts / bootstrap, release policy |
| DES – consumer type, scopes, security scheme in OAS | DESIGNER | reads the profiles; the spec's `security` gives the operation scopes |
| DEV – selects the profile, object-level checks | DEVELOPER | picks the profile, audience / service accounts, claim match per operation, requests exceptions |
| Reviewer | REVIEWER | checks profile and claim matches at G2 |
| TEST – negative security tests (F9) | TESTER (F9) – *missing auth* and *wrong scope* run as generated tests | runs the negative tests of Guide 20 |
| OPS – truststores, certificates, deployments | OPS | deploys, watches certificates and *What is live*, requests exceptions |
| – | PRODUCT_OWNER, APPROVER | read |
| – | ADMIN | everything |

### 8.3 Data model (`015_security_profiles.sql`)

`security_profiles` (5 rows, params jsonb, status, optimistic version) + `security_profile_history`; `security_settings` (one row per environment); `security_exceptions`; `security_deployments` (scope `all` or `proxy:<name>`, file, content, proxies, skipped, branch / commit / PR, job / build, read-back). AUTH error system and codes seeded into the error catalogue.

### 8.4 API (`/api/v1/security`)

`GET standard`, `GET profiles`, `GET profiles/options?consumerType`, `GET|PUT profiles/:name`, `GET settings`, `GET|PUT settings/:env`, `GET coverage`, `GET status/:env`, `GET|POST exceptions`, `GET exceptions/:id`, `POST exceptions/:id/decision|revoke`, `GET deployments`, `GET deployments/preview/:env`, `GET deployments/:id`, `POST deployments`, `POST deployments/:id/retry`. Every change is audited (`SECURITY_*`).

---

## 9. Integration with existing portal flows

| Flow | Change |
|---|---|
| Development request | profile, audience, service accounts, claim match per operation; validation with `proxyProblems` + `profileIssues`; `GIT_COMMIT` adds the registration file; `JENKINS_PIPELINES` creates `apigee-security-platform`; new step **SECURITY_REGISTER** before `DEPLOY_PROXY` (skipped without a profile) |
| Generator | `flowPlan.ts`: no auth policies with a profile, raise + guard, `FC-Authz-<op>`; product scopes + `security.profile`; README section *Security profile (F2)*; new auth type `GOOGLE_ID_TOKEN` |
| F5 observability | Pre-proxy hook calls the baseline; hook attached with continueOnError=false |
| F8 releases | gate `security`, setting `securityBaseline`, weakening = security field |
| F7 configuration | environment folders reused; secrets never in the security files |
| Platform artifacts / bootstrap | `sf-security-baseline-v1` and `sf-authz-claim-match-v1` deployed before `sf-hook-preproxy-v1`; `apigee-security-platform` (+ `release-prod` / `release-nonprod` with manual pipelines) |
| Health (Admin → Health) | new check *Security profiles (F2)* (OK / WARN, never FAIL): baseline deployed, Pre-proxy hook continueOnError=false, KVM present, a successful deployment per environment |

---

## 10. Setup checklist (go-live)

Do this after F8 (Guide 17, section 10). Cloud and Jenkins changes need the platform owner's OK.

1. **Migrate**: `npm run seed` (applies `015_security_profiles.sql`).
2. **APIM repo and jobs**: `npm run bootstrap:apim` – commits `ci/Jenkinsfile.security`, the updated `apigee-deploy.sh`, `quality-gates.js` / `.json`, Jenkinsfiles, the two new shared flows and the updated `sf-hook-preproxy-v1`; creates `apigee-security-platform` (and its `release-prod` / `release-nonprod` jobs with manual pipelines on). Merge the PR (base and default branch).
3. **Deploy the shared flows in this order** (`npm run bootstrap:apim -- --deploy`, or Admin → Platform artifacts): `sf-error-handler-v1`, `sf-mtls-cert-binding-v1` → `sf-security-baseline-v1` → `sf-authz-claim-match-v1` → `sf-hook-preproxy-v1`.
4. **AUTH errors**: **Error Deployments** → select the system AUTH (seeded as APPROVED) → deploy to each environment (Guide 10) – otherwise callers get the generic `GLOBAL.DEFAULT` error instead of the AUTH codes.
5. **Profiles**: SECURITY opens **Security Profiles → Profiles**, enters issuer and JWKS URI per environment for `internal-jwt` / `public-pkce` (if used), checks algorithms and ceilings.
6. **Settings + first deployment per environment**: **Environments** → keep *Require a security profile* **off** until every proxy has a profile or exception → **Save settings** → **Deployments → Deploy to &lt;env&gt;**. Production: **Prepare production deployment**, merge, run `release-prod/apigee-security-platform`.
7. **Re-run the F5 observability deployment** per environment, so the Pre-proxy hook is attached with continueOnError=false.
8. **Check**: Environments → *What is live* (no missing / outdated entries) and Admin → Health *Security profiles (F2)* OK.
9. **Gate**: leave `securityBaseline: warn`; switch to `block` when Coverage shows no legacy proxy without an exception.
10. **Pilot**: one new internal API with `internal-apikey` through the full flow (Guide 20, section 11).

### 10.1 IAM

| Who | Needs | Why |
|---|---|---|
| Jenkins deployer SA (`apigee-deployer-sa`, prod credentials for `release-prod`) | `apigee.keyvaluemaps.create/list`, `apigee.keyvaluemapentries.create/get/list/update/delete` (in *Apigee Environment Admin* / *Apigee API Admin*) | write and prune the `security-profiles` KVM |
| Portal SA | `apigee.keyvaluemapentries.list` on non-production environments | read-back / *What is live* |

No new secrets: the security files contain issuers, JWKS URLs, audiences and service-account e-mails – public identifiers only.

### 10.2 Rollback of F2 itself

* Runtime: set *Require a security profile* off and redeploy – legacy proxies are unaffected. To take the baseline out of the hook, deploy the previous `sf-hook-preproxy-v1` revision; **profile proxies then answer 503 by design** (their guard), so redeploy them without a profile first (new development request revision) or keep the hook.
* Gate: set `securityBaseline: off` (SECURITY) and publish.
* The migration is forward-only; its tables are not read by other features.

---

## 11. Tests

`services/portal-api/tests/security.test.ts` (38 tests): the standard (profiles, defaults, parameter rules); `AUTH_ERRORS` = migration 015 = every code the JavaScript raises; development-request rules per profile; generator (profile proxy has no own auth, guard and raise in order, `FC-Authz-<op>`, product scopes, legacy unchanged); files (environment, registration, exceptions; skipped proxies; expired exceptions left out); `kvmDiff` / `canonical`; the quality gate (every row of section 5, `warn` / `off`, exceptions per environment) and release-policy weakening; bundle consistency (every policy referenced exists); the JavaScript run in a VM: resolve (modes, payload, mTLS, algorithms), identity (scopes, claims, service accounts), threat check, authz (scopes, claim match, list claims, errors deny). `releases.test.ts` covers the gate in the F8 suite.

---

## 12. Not built (F2 Advanced and limits of this version)

* Advanced API Security scores as a release gate and abuse detection / security actions (paid add-on).
* A BOLA pattern library beyond claim = path parameter (body fields, lists, hierarchies).
* Automatic key / certificate rotation (rotation stays the upload flow of US-1613 with the 30 / 14 / 7 day reminders of US-908).
* IP allow list per `internal-apikey` proxy stays in the proxy (development form), not in the profile.
* Negative security test suites: *missing auth* and *wrong scope* run automatically since F9 (Guide 27); the rest of the Guide 20 negative tests and the auth matrix are F9 Advanced.

Backlog: epic E23 in [03 – Product backlog](../03-product-backlog.md).

---

## 13. Files

| File | Purpose |
|---|---|
| `services/portal-api/src/modules/security/security.standard.ts` | profiles, rules, KVM entries, AUTH errors, OWASP matrix, roles |
| `services/portal-api/src/modules/security/security.files.ts` | environment, registration and exceptions files |
| `services/portal-api/src/modules/security/security.{schema,service,routes}.ts` | API |
| `services/portal-api/src/modules/provisioning/securityDeployment.workflow.ts` | `SECURITY_DEPLOYMENT` run |
| `services/portal-api/src/db/migrations/015_security_profiles.sql` | tables, AUTH errors |
| `templates/apim-repo/sharedflows/sf-security-baseline-v1/` | baseline shared flow |
| `templates/apim-repo/sharedflows/sf-authz-claim-match-v1/` | scopes + claim match |
| `templates/apim-repo/sharedflows/sf-hook-preproxy-v1/` | calls the baseline |
| `templates/apim-repo/ci/Jenkinsfile.security`, `ci/scripts/apigee-deploy.sh` | kind `security` |
| `templates/apim-repo/ci/scripts/quality-gates.js`, `ci/quality-gates.json` | gate `security` |
| `apps/portal-web/src/pages/security/SecurityPage.tsx` | pages |
