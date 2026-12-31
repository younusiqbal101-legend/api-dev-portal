# Guide 20 – API security profiles: what each role does

This is the hands-on manual for framework F2. Every API picks one of five approved **security profiles**. It does not build its own security. One shared flow, the **baseline**, applies that profile to every call from the Pre-proxy flow hook, so no proxy can skip it. Scope checks and object checks per operation are generated from the spec. Find your role in the table and follow your section. How it works inside is in [Guide 19](19-security-profiles-framework.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Security | SECURITY | [1](#1-security-security) | **accountable**: profiles, environment settings, exceptions, OWASP mapping, the security gate |
| Architect | ARCHITECT | [2](#2-architect-architect) | baseline shared flow and flow hook, deployments, release policy |
| API designer | DESIGNER | [3](#3-api-designer-designer) | consumer type, security scheme and scopes per operation in the spec |
| API developer | DEVELOPER | [4](#4-api-developer-developer) | choose the profile, audience / service accounts, object checks, keep the gate green |
| Development reviewer | REVIEWER | [5](#5-development-reviewer-reviewer) | check the profile and the object checks at G2 |
| Tester | TESTER | [6](#6-tester) | negative security tests |
| Operations / SRE | OPS | [7](#7-operations--sre-ops) | deployments, what is live, certificates, truststores |
| API product owner | PRODUCT_OWNER | [8](#8-api-product-owner-product_owner) | know your APIs' profile and exceptions |
| Portal administrator | ADMIN | [9](#9-portal-administrator-admin) | roles, setup, health |

**Words used in this guide**

* **Profile**: an approved way to secure an API: `internal-apikey`, `internal-jwt`, `partner-mtls-oauth`, `public-pkce` or `system-gcp`. The profile fixes the mechanism (API key, OAuth, JWT, Google ID token), mTLS and CORS.
* **Baseline** (`sf-security-baseline-v1`): the shared flow that runs before every proxy. It removes forged identity headers, applies threat protection and authenticates the call as the proxy's profile says.
* **Profile proxy**: a proxy generated with a profile. It contains **no** authentication of its own. Its **guard** refuses every call the baseline did not authenticate (`503 AUTH.BASELINE_NOT_APPLIED`).
* **Legacy proxy**: a proxy without a profile. It authenticates itself, as before F2.
* **Registration**: the proxy's entry in the environment's `security-profiles` KVM. The development request writes it for dev. A **security deployment** writes all entries of an environment.
* **Object check** (claim match): a token claim must equal a path parameter, for example `customerId` in the token = `{customerId}` in `/customers/{customerId}`. This guards against API1 BOLA.
* **Exception**: an approved, time-limited deviation (at most 180 days), for example a proxy that keeps its own authentication.
* **Security gate**: the check in every proxy pipeline. It fails a proxy that has its own authentication next to a profile, or that has no authentication at all.

Everything is in the menu group **Security**:
* **Security Profiles**, with the tabs Coverage, Profiles, Environments, Exceptions, Deployments, and Standard & OWASP;
* **Security Exceptions**.

The development form has a **Security profile (F2)** card on its Security tab.

---

## 1. Security (SECURITY)

You own the profiles, the environment settings, the exceptions and the OWASP control matrix. Only you can relax the security gate.

### 1.1 Profiles (once, then on change)

1. **Security Profiles → Profiles**. Each card shows the mechanism, the consumer types, the rules, threat protection, IdP and **Used by**.
2. **Edit** a profile:
   * **Status**:
     * ACTIVE: can be chosen.
     * DEPRECATED: still works but should not be chosen for new APIs.
     * RETIRED: refused while any API uses the profile.
   * **Allowed JWT algorithms**: RS256 and / or ES256.
   * **Identity provider per environment** (`internal-jwt`, `public-pkce`): the issuer and JWKS URI, https only. Without them the profile cannot be used in that environment. You cannot remove an IdP that a proxy still uses there.
   * **Payload ceiling (KB)** and threat protection (JSON, XML, injection patterns). A proxy may set a lower payload limit, never a higher one.
   * **Why this change**: required, and kept in the **History**.
3. Save. Changes reach Apigee with the next security deployment of each environment (section 1.3 or 7.1).

### 1.2 Environment settings

**Environments** → choose the environment:

| Setting | Meaning | Recommendation |
|---|---|---|
| Require a security profile | calls to proxies without a profile and without a `NO_PROFILE` exception get `403 AUTH.PROFILE_MISSING` | **off** until Coverage shows no legacy proxy left in that environment; when you save it, the portal warns and lists the legacy proxies it would block |
| Threat protection for proxies without a profile | the baseline also protects legacy proxies | on in non-production first, watch for `AUTH.THREAT_DETECTED`, then production |
| Payload limit for proxies without a profile (KB) | the payload limit used with the setting above | the largest payload you expect, up to 10240 |

**Save settings**, then deploy (1.3). Settings must be saved once before an environment can be deployed.

### 1.3 Deploy to an environment

1. **Deployments** → choose the environment. The preview shows the files, the proxies, the exceptions and anything **skipped**. A proxy is skipped when it cannot be resolved there, for example because the IdP is missing.
2. Non-production: click **Deploy to &lt;env&gt;**. The portal commits, runs `apigee-security-platform` and reads the KVM back.
3. Production: click **Prepare production deployment** → merge the PR → run `release-prod/apigee-security-platform` in Jenkins (approval) → check **Environments → What is live**.

### 1.4 Exceptions

**Security Exceptions** shows the requests waiting for you.

* **Decide**:
  * Read the **Justification**, the **Compensating controls**, the environments, the end date and the APIM task.
  * Choose **Approve** or **Reject** and enter a **Comment**.
  * When you approve, you may *shorten* the end date, never extend it.
  * You cannot decide your own request.
* **Revoke** ends an approved exception early.
* The scheduler expires exceptions on their end date.
* A decision takes effect at runtime with the **next deployment** of each environment concerned (1.3). The security gate reads the exceptions file, which every deployment refreshes.

| Rule | When to approve |
|---|---|
| `NO_PROFILE` | an existing API that cannot move to a profile yet, or a platform proxy (for example the OAuth token proxy) |
| `OWN_AUTH` | an API that really needs a second, different authentication next to the profile (rare) |
| `OTHER` | anything else, recorded for the audit |

### 1.5 Security gate

Go to **Releases → Release policy → Security profiles (F2)**:
* `warn` (default): findings are reported, nothing is blocked;
* `block`: profile proxies with their own authentication, and proxies without any authentication, stop the pipeline unless they have an exception;
* `off`.

Move to `block` when Coverage shows no legacy proxy without an exception. Publish the gate settings and merge the PR. Only you can make the setting weaker.

### 1.6 Watch (weekly)

* **Coverage**:
  * % of proxies with a profile (target 100 %);
  * legacy proxies;
  * exceptions open / active, and those ending within 14 days;
  * **Client certificates expiring ≤ 30 days** (partners get reminders at 30, 14 and 7 days, US-908).
* **Standard & OWASP**: the control matrix for API1–API10 and its owners. Use it in audits.
* Auth failure rate: the F5 dashboards (`error.code` starting with `AUTH.`).

---

## 2. Architect (ARCHITECT)

1. **Baseline and hook**:
   * You version `sf-security-baseline-v1`, `sf-authz-claim-match-v1` and `sf-hook-preproxy-v1`. A breaking change means a new `-v2` flow and a new hook revision.
   * Deploy order: `sf-error-handler-v1`, `sf-mtls-cert-binding-v1` → baseline → authz → `sf-hook-preproxy-v1`.
   * Then re-run the F5 observability deployment, so the Pre-proxy hook runs with continueOnError=false.
2. **Deploy** security to environments like Security (1.3). You can deploy, but you cannot change profiles or settings.
3. **Release policy**: you can make the security gate stricter, not weaker.
4. **Exceptions**: you can request them (for example for a platform proxy), but not decide them.
5. Review new designs: the consumer type decides which profiles are allowed (INTERNAL → `internal-apikey`, `internal-jwt` or `system-gcp`; PARTNER / EXTERNAL → `partner-mtls-oauth`; BROWSER_APP → `public-pkce`).

---

## 3. API designer (DESIGNER)

* Declare the **consumer type** of the API. It decides which profiles the developer can choose.
* In the OpenAPI document:
  * declare an `oauth2` or `openIdConnect` security scheme with its scopes;
  * on each operation, give the scopes it requires, for example `security: [{ oAuth: [orders.read] }]`.
  * Those scopes are enforced **per operation** in the gateway, with no hand-written conditions. An operation needs every scope listed in its first scoped requirement.
* For operations on one customer's or account's object, put the owner's id in the **path** (`/customers/{customerId}/orders`). Then the developer can add the object check.
* API-key and Google ID token profiles carry no scopes. If operations need different rights, design for `internal-jwt`.

---

## 4. API developer (DEVELOPER)

### 4.1 Choose the profile (development request)

1. Open the request → **Security** tab → card **Security profile (F2)**.
   * The profile is pre-selected from the consumer type when the baseline is ready in the dev environment.
   * If you see *"The security baseline is not deployed to … yet"*, ask Security or OPS to deploy it (section 1.3), or continue without a profile (legacy).
2. **Profile**: choose one. The form sets the rest for you: authentication type, mTLS, certificate binding, CORS and the authentication framework (SF-AUTH, off). Those fields are then locked.
3. Fill what the profile needs:

   | Profile | You enter |
   |---|---|
   | `internal-apikey` | nothing more (optional IP allow list as before) |
   | `internal-jwt` | **Audience (aud) of this API**; API-wide scopes (optional) |
   | `partner-mtls-oauth` | API-wide scopes (optional) |
   | `public-pkce` | **Audience**; CORS: the exact origins (no `*`) |
   | `system-gcp` | **Audience**; **Service accounts allowed to call** (e-mails such as `orders-job@my-project.iam.gserviceaccount.com`) |

4. **Resources** table → column **Object check (F2): token claim = path parameter**. For an operation on one owner's object, enter the claim (for example `customerId`) and choose the path parameter. You can only do this with JWT or OAuth profiles.
5. **Validate**. Errors name the field, for example "partner-mtls-oauth requires mTLS" or "{id} is not a parameter of /orders".

When the request is provisioned:
* the proxy is generated **without** its own authentication, with the guard and one `FC-Authz-<operation>` per operation;
* the step **SECURITY_REGISTER** registers the proxy in dev **before** it is deployed.

The README of the proxy has a *Security profile (F2)* section that tells consumers how to call the API.

### 4.2 Do not add authentication yourself

Do not add VerifyAPIKey, OAuthV2, VerifyJWT or SF-AUTH to a profile proxy:
* the security gate warns now, and stops the pipeline once Security sets it to `block`;
* the baseline already did the work.

Threat-protection policies in the proxy are also reported, because they duplicate the baseline.

### 4.3 Existing (legacy) APIs

* Move an API to a profile with a new development request revision. Choose the profile, check the consumer apps still have the right credentials, and deploy.
* If it cannot move yet, **Security Exceptions → Request exception** with:
  * the rule `NO_PROFILE`;
  * the environments;
  * the APIM task;
  * the reason ("Why the standard cannot be met");
  * the compensating controls ("What reduces the risk meanwhile");
  * an end date (at most 180 days).

  Security decides.

### 4.4 Your backend

* The backend receives `X-Apim-Client-Id`, `X-Apim-Subject`, `X-Apim-Scopes` and `X-Apim-Profile` from the gateway. Clients cannot forge them, because the baseline removes them from incoming calls.
* Keep checking object ownership in the backend too: the gateway's object check covers path parameters only.

---

## 5. Development reviewer (REVIEWER)

At G2, on the request page (row **Security profile**) and in the generated files, check:

* the profile fits the consumer type, and the audience / service accounts are right;
* every operation on a single owner's object has an object check, or a reason why not;
* the generated proxy has `FC-SecurityGuard` and no authentication policies of its own;
* the spec's operation scopes match the intended rights;
* the gate report (`gates-report.json`) shows `security` PASS (or WARN only for known legacy items).

---

## 6. Tester

Since F9 the pipeline runs *missing auth* and *wrong scope* (with a `limited` test credential) after every deployment ([Guide 28](28-testing-quality-user-guide.md)). Run the other negative tests by hand (curl / Postman) in dev or sit for every new API, and attach the results as evidence to the promotion (F8):

| Test | Expected |
|---|---|
| no credentials | 401 `AUTH.MISSING_CREDENTIALS` |
| wrong API key / tampered or wrongly signed token | 401 `AUTH.INVALID_API_KEY` / `AUTH.INVALID_TOKEN` |
| expired token | 401 `AUTH.TOKEN_EXPIRED` |
| token with the wrong audience or issuer, or signed HS256 | 401 `AUTH.INVALID_TOKEN` |
| token without the operation's scope | 403 `AUTH.INSUFFICIENT_SCOPE` |
| claim of customer A on customer B's path | 403 `AUTH.OBJECT_FORBIDDEN` |
| partner without a client certificate | 401 `AUTH.CERT_REQUIRED` |
| partner token used with another partner's certificate | 403 `CERTIFICATE_MISMATCH` (certificate binding) |
| `system-gcp`: ID token of a service account not on the list | 403 `AUTH.FORBIDDEN` |
| payload above the limit | 413 `AUTH.PAYLOAD_TOO_LARGE` |
| deeply nested JSON / `' OR 1=1--` in a query parameter | 400 `AUTH.THREAT_DETECTED` |
| `X-Apim-Subject: admin` sent by the client | the backend receives the real subject, not `admin` |
| browser call from an origin not on the list (`public-pkce`) | no CORS headers, so the browser blocks the call |

---

## 7. Operations / SRE (OPS)

### 7.1 Deployments

Deploy to an environment like Security (1.3) after profile, settings or exception changes, if Security asks you to. You can deploy, but you cannot change profiles or settings.

* Each deployment has its own page with the steps, PR, build and read-back.
* If a run fails, use **Retry**: it is resumable.
* Production: merge the PR, then run the `release-prod` job.

### 7.2 What is live

Go to **Environments → What is live → Check again**:

* **Shared flows**: the deployed revisions of the baseline, authz and hook.
* **The Pre-proxy hook** must run with continueOnError=false. If not, re-run the F5 observability deployment.
* **KVM entries**:
  * **Missing**: in the portal, not in Apigee.
  * **Outdated**: different in Apigee.
  * **Not in the portal**: in Apigee only, and removed by the next full deployment.
  * If anything shows, deploy the environment.

### 7.3 Certificates and truststores

* **Coverage → Client certificates expiring within 30 days**. Partners are reminded at 30, 14 and 7 days. Their new certificate comes through the onboarding renewal (rotation upload, US-1613).
* Truststores and keystores stay in your truststore job, as before F2.

### 7.4 Requests

You can request an exception (4.3), for example during an incident. Security decides.

---

## 8. API product owner (PRODUCT_OWNER)

* **Security Profiles → Coverage** shows the profile of each of your APIs and any exception.
* An exception that is about to end (14 days) needs a plan: move to a profile, or ask the developer to request a new exception with a reason.
* Partners' certificates expiring soon affect your consumers: OPS and the partner act, and you may need to chase the partner.

---

## 9. Portal administrator (ADMIN)

* Give people the **SECURITY** role (profiles, settings, exceptions). Keep it to the security team: it relaxes gates.
* Setup: Guide 19, section 10, with the platform owner's OK for the cloud and Jenkins steps.
* **Admin → Health** should show *Security profiles (F2)* as OK. A WARN lists the missing pieces:
  * baseline not deployed;
  * hook with continueOnError;
  * no KVM;
  * an environment never deployed.

---

## 10. Common scenarios

| Scenario | What to do |
|---|---|
| New internal API | Developer: `internal-apikey` (or `internal-jwt` with scopes). Validate, submit; provisioning registers and deploys it. |
| New partner API | `partner-mtls-oauth`. Partners onboard with a certificate and get client credentials, as before. |
| New SPA / mobile API | `public-pkce` with the audience and the exact CORS origins. Security must have entered the IdP for each environment first. |
| Cloud Run job calls an API | `system-gcp`, with the audience and the job's service account. |
| Profile cannot be chosen | Missing or retired profile, IdP missing for dev, or no security deployment to dev yet → Security (1.1 / 1.3). |
| Calls get `503 AUTH.BASELINE_NOT_APPLIED` | the proxy has a profile, but the KVM has no entry or another profile, or the hook does not run the baseline → OPS: What is live; deploy the environment; check the hook revision. |
| Calls get `403 AUTH.PROFILE_MISSING` | *Require a security profile* is on and the proxy is legacy → move it to a profile, or Security approves a `NO_PROFILE` exception and redeploys. |
| Pipeline stops at gate `security` | read `gates-report.json`. Remove your own authentication policy from the profile proxy, or request an exception. |
| Change the IdP of an environment | Security edits the profile → deploy that environment. Running tokens from the old IdP fail after at most 5 minutes (KVM cache). |
| Exception ended | the proxy is treated as legacy. With *Require a security profile* on, it now gets 403. Plan before the end date. |

---

## 11. First pilot (end to end)

1. ADMIN / ARCHITECT:
   * run setup steps 1–4 of Guide 19, section 10;
   * Health: the baseline is deployed.
2. SECURITY:
   * Profiles: check them, and add the IdP if `internal-jwt` will be tested;
   * Environments (dev): keep defaults → **Save settings**;
   * Deployments → **Deploy to dev**: SUCCEEDED, the read-back has no differences.
3. OPS: re-run the F5 observability deployment for dev, then **What is live**: hook OK.
4. DEVELOPER:
   * a new internal API with `internal-apikey`, and one operation with scopes if JWT is used;
   * validate, submit; REVIEWER approves;
   * provisioning: SECURITY_REGISTER, then DEPLOY_PROXY.
5. TESTER: the negative tests of section 6 that apply. Then a call with a valid key gives 200, and the backend sees `X-Apim-Client-Id`.
6. SECURITY: Coverage shows the API with its profile. Request and approve an exception for a legacy API (with two different people), and redeploy dev.
7. Later: *Threat protection for proxies without a profile* on in dev, then gate `block`, then *Require a security profile* per environment.

---

## 12. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Deploy" refused: settings not saved | Environments → **Save settings** once for that environment. |
| "A security deployment to … is already running" | wait for it, or open it and **Retry** if it failed. |
| A proxy is listed as **skipped** | it cannot be resolved there (IdP missing for that environment, or profile retired) → fix the profile, then deploy again. |
| SECURITY_REGISTER failed: `Jenkinsfile.security` missing | the APIM repo does not have F2 yet → `npm run bootstrap:apim`, merge, then **Retry** the request. |
| Read-back "skipped" | Apigee is mocked, or the environment is production (checked by OPS with What is live after the `release-prod` job). |
| Exception request refused | end date in the past or more than 180 days ahead, or an open request already exists for that proxy and rule. |
| "Segregation of duties: you cannot decide your own exception request" | another Security member decides. |
| Everything is 401 after go-live | the AUTH errors are not deployed (generic error instead of `AUTH.*`), or keys / tokens are sent in the wrong place → check the README section *Security profile (F2)*. |
| Gate warns "legacy proxy with own authentication" | expected until the API moves to a profile. |
