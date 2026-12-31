# API Developer Guide

**Turn an approved design into a deployed Apigee X proxy with the API Developer Portal**

Portal role: **DEVELOPER** · Version 1.0

---

## 1. Your role

Design governance assigns you an **approved** API design. You fill in what the specification cannot know: the proxy, security, traffic, target, KVMs, shared flows, consumers and product. After the development reviewer approves, the portal does all of the build and deployment work:

```
ASSIGNED ─▶ you fill the form (IN_PROGRESS) ─▶ Validate ─▶ Submit (SUBMITTED)
   ▲                                                         │
   └──── CHANGES_REQUESTED ◀── reviewer ─────────────────────┤
                                                             ▼ approved
                       PROVISIONING (automatic) ─▶ DEPLOYED_DEV  (or FAILED → Retry)
```

| Status | Meaning |
|---|---|
| ASSIGNED | New request for you; nothing saved yet |
| IN_PROGRESS | You saved a draft |
| SUBMITTED | Waiting for the development reviewer |
| CHANGES_REQUESTED | Reviewer asked for changes; editable again |
| PROVISIONING | Approved; automation running |
| DEPLOYED_DEV | Deployed to the dev environment; the branch is ready for you |
| FAILED | An automation step failed; see the Provisioning tab and **Retry provisioning** |

---

## 2. Find your requests
* **Dashboard** → *My work queue* → "Develop: <API> v<version>".
* **Discover → API Lifecycle** shows every API as a graph from the first draft to its consumers: where it is stopped, who has to act (with how long it has been waiting) and where the work goes back to if it is rejected. **Waiting on me** lists the APIs waiting for you to build, rework or retry a failed deployment. The same graph is the **Journey** tab on each design.
* **Bell icon** / email: "New development request: …" with the designer's notes.
* **Development governance → Development Requests** (status filter).

Before you start, read the **design pages** in Confluence (link in the header of the request): they hold what the designer agreed with the target team, per resource ([Guide 42, section 3](42-confluence-pages-standard-contract-user-guide.md#3-api-developer-developer)).

Open a request and click **Open development form**. The button is visible to the assignee while the status is ASSIGNED, IN_PROGRESS or CHANGES_REQUESTED.

---

## 3. The development form

The form is **pre-filled from the approved YAML**: proxy name (`{apiName}-v{major}`), base path, consumer type, all resources, scopes, the target from `x-backend`, and the product name (`{apiName}-v{major}-product`). Complete the remaining fields tab by tab. Buttons at the top right:

| Button | What it does |
|---|---|
| **Save draft** | Stores your work at any time, without strict checks |
| **Validate** | Full server validation plus a dry run of the artifact generator; shows a list of issues |
| **Submit for review** | Validates again, moves secrets to Secret Manager, sends to the reviewer |

### 3.1 Tab: General
| Field | Rule / guidance |
|---|---|
| Proxy name | kebab-case, 3–63 characters; keep the default `{apiName}-v{major}` |
| Base path | `/{api-name}/v{major}`, e.g. `/customer-accounts/v1` |
| Consumer type | Read-only, taken from the approved design. It drives the security rules. |
| Description | Short purpose |

### 3.2 Tab: Resources
One row per operation in the YAML. You cannot add resources that are not in the approved spec.

| Column | Guidance |
|---|---|
| Enabled | Switch an operation off if it should not be exposed yet |
| Method / Path / Operation | From the YAML (read-only) |
| Quota override (Policy mode) | Only without the traffic framework: optional stricter limit for expensive operations, e.g. search at 100 per minute. With the framework, resource limits are entered on the Traffic tab (3.4) |
| Target endpoint | The resource's target server and path, chosen on the Target & KVM tab (3.5) |
| Mediation notes | Transformations or mappings for this resource. They appear on its developer page in Confluence. |

### 3.3 Tab: Security

**Security profile (F2)** – the card at the top. For a new API, pick one of the approved profiles. It is pre-selected from the consumer type once Security has deployed the baseline to dev:
* the form then sets and locks the authentication, mTLS, certificate binding, CORS and the SF-AUTH switch;
* you fill in only what the profile needs: the **Audience (aud) of this API** for JWT and Google ID token profiles, the **Service accounts allowed to call** for `system-gcp`, and the exact CORS origins for `public-pkce`;
* in the Resources tab, the column **Object check (F2): token claim = path parameter** adds the object-level check for an operation;
* the generated proxy has **no authentication policy of its own**, because the baseline in the Pre-proxy flow hook authenticates every call.

Leave the profile empty only for a legacy API that keeps its own authentication. Such an API needs an exception once Security requires profiles. Details: [Guide 20](20-security-profiles-user-guide.md), section 4.

Without a profile (legacy), or for the fields the profile does not lock:

| Field | Guidance |
|---|---|
| Authentication / authorization | **OAuth 2.0 client credentials** (external / partner) · **API key** (internal) · **JWT from corporate IdP** (internal) · **OAuth 2.0 auth code + PKCE → JWT** (browser / mobile apps) |
| Northbound mTLS | Forced on (and locked) for external and partner consumers |
| Bind token to client cert | Recommended for mTLS; requires a certificate fingerprint per consumer |
| Required OAuth scopes | Pre-filled from the spec; type and press Enter to add |
| JWT issuer / Audience / JWKS URI | Shown for the JWT options; all three are required |
| IP allowlist | Enable it and add CIDRs, e.g. `203.0.113.0/24` |
| CORS | Enable it and list exact **Allowed origins** (no `*`) and allowed headers |

**Rules the portal enforces:**

| Consumer type | Required |
|---|---|
| EXTERNAL / PARTNER | mTLS on + OAuth 2.0 client credentials + a certificate fingerprint for each consumer (when binding is on) |
| BROWSER_APP | OAuth 2.0 auth code + PKCE → JWT, plus CORS enabled with explicit origins |
| JWT options | issuer, audience and JWKS URI |

### 3.4 Tab: Traffic & protection
**Traffic & consumption framework (F4)** is preselected for API key and OAuth client credentials APIs: every operation calls
`sf-traffic-policy-v1`, and limits count per consumer. Keep it. Step by step: [Guide 34](34-resource-targets-traffic-user-guide.md) §1.3.

| Field | Guidance |
|---|---|
| Tier | F4: the product's tier. It fills the product quota and the product spike rate |
| Backend protection (all consumers) / Spike arrest | Format `30ps` (per second) or `600pm` (per minute). With F4 it is the rate the backend takes from all consumers together; without F4 it is the proxy's SpikeArrest |
| Product quota / Quota limit, Interval, Time unit | Per-app allowance, e.g. 10000 per 1 day. Size it to the backend capacity and the consumer contract. |
| Proxy and resource limits per consumer (F4) | Proxy default / ceiling and, per operation, resource default / ceiling (quota and spike). Operations marked `x-traffic-class: heavy` need a resource quota. A default above its ceiling is refused. They become the proxy's draft limits at approval |
| JSON threat protection | Keep on (limits nesting depth, array sizes and string lengths) |
| Validate requests against OAS | Keep on. Requests are validated against the approved spec embedded in the proxy. |
| Max payload (KB) | Default 512; larger requests get 413 |
| SQL injection protection | **Off** (default), **General settings** (whole query string, path and payload) or **Specific to this API** (named parameters, headers, payload fields; block or monitor only). Switch it on when the API takes free text or search values and the backend uses a SQL database. Later changes and new patterns: **Security → SQL Injection** – [Guide 38](38-sql-injection-user-guide.md) §1 |

### 3.4a Policy or framework
For spike arrest, quota, authentication and CORS the form has an **Implemented by** choice:

* **Policy** (default) – the portal generates the policy inside the proxy, as before.
* **Framework** – the proxy only calls the platform shared flow (a FlowCallout at the same place in the flow). The values you
  enter in the form are written to the framework's KVM for this API (`kvms/<env>/framework/<proxy>/<KVM>.json`, applied by the
  `apigee-kvm-<KVM>` pipeline). The platform team owns and deploys the shared flows; Validate fails if one is not deployed.

| Framework | Replaces | KVM / key | Rules |
|---|---|---|---|
| SF-FW-Spike-Arrest | SA-SpikeArrest | `FW-Spike-Arrest-Configs` / `<proxy>` → `{"spike":{"rate":"30ps"}}` | any API |
| SF-FW-Quota | Q-Quota | `FW-Quota-Configs` / `<proxy>` → `{"quota":{"allow","interval","timeunit"}}` | any API. One counter per API unless the platform team adds a per-app key (`<proxy>-<client_id>`) |
| SF-AUTH | VA-VerifyAPIKey / OA-VerifyAccessToken | `AuthorizationProxyConfig` / `<proxy>` → `[{method, url, securityMechanism}]` per enabled resource | API key or OAuth client credentials only; not for EXTERNAL/PARTNER, mTLS or scoped APIs. Consumers send the key in the **`apikey`** header |
| SF-CORS | CORS-Add | `FW-Cors-Configs` / `<proxy>` (preflight) and `<proxy>_<appName>` per consumer app | needs CORS enabled and API key or OAuth client credentials auth (policy or SF-AUTH); it finds the calling app through `developer.app.name`. Apps onboarded later through the catalog get their `<proxy>_<appName>` key automatically (onboarding step "Add the app to the CORS framework of the APIs") |

### 3.5 Tab: Target & KVM
Every resource gets a **dedicated target endpoint** in the proxy, and a routing rule (same path and method as the resource) sends its
calls there. You declare the backends once (**Default target** and **Additional target servers**) and choose each resource's target
server and path under **Target endpoint per resource**. Every resource starts on the default target with its base path; confirm or
change each row and check the *Backend call* preview. Details: [Guide 34](34-resource-targets-traffic-user-guide.md) §1.1–1.2.

**Default target**

| Field | Guidance |
|---|---|
| Target server name / Create new | `{system}-backend`. Switch **Create new** off to reuse an existing target server. |
| Host / Port / Target base path | Backend address, e.g. `customer-core.internal.example.com`, 443, `/core/customers` |
| TLS | Must stay on (southbound TLS is mandatory) |
| Connect / IO timeout (ms) | Typical values 5000 / 30000, or per the backend SLA |
| Backend authentication | `NONE`, `GOOGLE_ID_TOKEN` (Cloud Run / IAP), `GOOGLE_ACCESS_TOKEN`, `BASIC_FROM_KVM`, `API_KEY_FROM_KVM` |
| KVM with backend credentials | Required for the `*_FROM_KVM` options. The KVM must contain `username`/`password` or `apiKey`. |
| Southbound mTLS (Keystore / Key alias / Truststore) | Optional; fill all three or leave all empty |

Backend authentication and the target shared flows apply to every target endpoint of the proxy.

**Additional target servers**: one card per further backend (name, create new, host, port, TLS, optional mTLS). Each must be used by
at least one resource.

**Target endpoint per resource**

| Column | Guidance |
|---|---|
| Target server | The default target or an additional server |
| Target path | Path on that server, e.g. `/crm/api`. Apigee appends the resource path (`/crm/api/customers/42`) |
| Timeouts | Optional connect / IO for this resource; empty = the default target's |

**Key value maps**: click **Add KVM** for each map.

| Field | Guidance |
|---|---|
| KVM name | kebab-case, e.g. `customer-core-creds` |
| New KVM | On if the KVM must be created. Its pipeline is only created when it doesn't already exist. |
| Encrypted | Must be on if any entry is secret |
| Entries | **Add entry** → key, value, and the **secret / plain** switch |

> Secret values are moved to Google Secret Manager when you submit. They are never stored in the portal database, in git or in Jenkins logs; the KVM file in git holds only a reference.

A target server or KVM you **reuse** (Create new / New KVM off) must already exist in dev; otherwise provisioning stops at Validate and names it.
Each new target server gets its own `apigee-targetserver-<name>` pipeline and deployment.

**Property sets (F7)**: non-secret settings that differ per environment (timeouts, feature switches, URLs). Click **Add property set**, give a
name (letters, digits, `_`, e.g. `customer_core`) and the keys with their **dev** values. Read them in the proxy as
`propertyset.<name>.<key>`. Keys that look like secrets (`password`, `token`, `apiKey` …) are refused – use a secret KVM entry. What goes
where: [05 – Development guidelines §7.1](../05-development-guidelines.md). Values for the other environments: **Configuration → API
configuration** (Guide 16, 3.3).

### 3.6 Tab: Shared flows
* Pick existing platform shared flows for **Proxy PreFlow**, **Proxy PostFlow**, **Target PreFlow** and **Target PostFlow**. You can also type a name.
* Logging, trace context and analytics dimensions are **not** picked here: the F5 flow hooks apply them to every proxy (Guide 14, section 3).
* **Request new shared flows**: name (`sf-<purpose>-v1`) and purpose. The portal scaffolds the bundle and creates its own pipeline; the platform team implements the logic.
  Check the pattern catalogue first: a new shared flow that looks like a pattern raises a hint, and the reviewer refuses duplicates.

### 3.6a Tab: Patterns (F6)
* **Backend authentication** (`sf-target-auth-v1`): OAuth client credentials (https token URL, optional scope, client ID and secret),
  Basic (username, password) or API key (header, key). Set *Target & KVM → Backend authentication* to **NONE** – the form refuses both.
  Credentials are moved to Secret Manager when you save the draft; only the reference is kept.
* **Response cache** (`sf-cache-v1`): GET operations and a TTL (1–86400 s); private per consumer; a hit skips the backend.
* **Idempotency** (`sf-idempotency-v1`): POST create operations, how long keys are remembered, whether the header is required.
* Not for RESTRICTED data (F3). Details, examples and the catalogue: **Mediation Patterns** and [Guide 26](26-mediation-patterns-user-guide.md), section 2.

### 3.7 Tab: Consumers
**Add consumer** for each application that should get credentials in dev:

| Field | Guidance |
|---|---|
| App type | **Developer app** (an individual developer or internal team) or **AppGroup (company) app** (external organisations; Apigee X AppGroups replace Edge "companies") |
| Consumer name | Display name |
| App name | kebab-case, e.g. `partner-inc-accounts` |
| Developer email / AppGroup name | Developer email for a developer app; AppGroup name for an AppGroup app |
| First / Last name, Callback URL | Optional |
| Client cert SHA-256 fingerprint | External / partner: `AB:CD:…`, from `openssl x509 -noout -fingerprint -sha256 -in client.crt` |

### 3.8 Tab: API product
| Field | Guidance |
|---|---|
| Product name | Default `{apiName}-v{major}-product` |
| Display name | Shown to consumers |
| Key approval | `manual` (recommended for external) or `auto` |
| Environments | `dev` by default |

---

## 4. Validate and submit

1. Click **Validate**. Any issues appear in a red **Validation issues** box with a field path (e.g. `security.authType`) and a message:
   * *External/partner consumers require mTLS*
   * *Resource X is not in the approved specification*
   * *Secret entry "password" needs a value*
   * *Artifact generation dry-run failed: …*
2. Fix them and **Validate** again until you see *"All checks passed – ready to submit"*.
3. Click **Submit for review**. The status becomes SUBMITTED and the reviewers are notified.

---

## 5. What happens after approval (automatic)

Open the request → **Provisioning** tab. Each step shows status, time, attempt number and any error:

| # | Step | Result |
|---|---|---|
| 1 | Validate development request | Design still approved; reused target server / KVMs exist in dev |
| 2 | Create developers / AppGroups in Apigee | Consumers exist |
| 3 | Create Developer / AppGroup apps and store client IDs | Client IDs in the run variables and the credential store; secrets in Secret Manager |
| 4 | Generate artifacts | Proxy bundle (a target endpoint per resource), shared flows, target servers, KVMs, property sets, product, README |
| 5 | Commit to the APIM GitHub repository | Generated files secret-scanned (F8), then one commit on branch `portal/<proxy-name>` (with a profile also `security/registrations/<dev>/<proxy>.json`, F2; once dev has a data deployment also `data/registrations/<dev>/<proxy>.json`, F3) |
| 6 | Create / update Jenkins pipelines | `apigee-targetserver-…`, `apigee-kvm-…` (new KVMs only), `apigee-propertyset-…`, `apigee-sharedflow-…`, `apigee-proxy-…` |
| 7–11 | Deploy target server → KVMs → property sets → shared flows → (F2: register the security profile, `SECURITY_REGISTER`) → (F3: register the mask set and data class, `DATA_REGISTER`) → proxy to dev | Each waits for its Jenkins build; the proxy build runs the quality gates (F8) and checks the environment's configuration is complete (F7) |
| 11 | Create / update API product | Operations from the enabled resources |
| 12 | Grant apps access to the API product | |
| 13 | Publish the developer pages in Confluence | Policies, shared flows, targets, limits and configuration of the proxy in the developer folder; your notes on the pages stay. Skipped when the designer has not published the design pages; publish later in the tab **Confluence pages** |
| 14 | Record deployment & open pull request | API appears in the catalog and in **Releases** (first release, bundle hash, gate results); PR to `develop` |

You receive **"Deployed to dev: <proxy>"** with the PR link. Expand **Run variables** to see the commit, the Jenkins build URLs, the revision, the PR, the Confluence URL and the client IDs.

**If a step fails:** the status becomes FAILED, and the failing step shows the error, including the external system's response. Fix the cause outside the portal (e.g. a Jenkins agent or permissions), then click **Retry provisioning**. The run resumes from the failed step, and earlier steps are not repeated.

---

## 6. Continue development on the generated branch

```bash
git clone <APIM repo> && cd apigee-apim
git checkout portal/customer-accounts-v1
```

```
proxies/customer-accounts-v1/apiproxy/   proxy bundle (proxies/, targets/, policies/, resources/oas/spec.yaml)
proxies/customer-accounts-v1/README.md   generated developer README – read this first
targetservers/dev/…json   kvms/dev/…json   propertysets/dev/…properties   products/…json   apps/dev/…json
```

1. Run the quality gates locally (the same script as the pipelines – lint, secret scan, unit tests, Spectral):
   `node ci/scripts/quality-gates.js gates --kind proxy --artifact <proxy> --bundle proxies/<proxy>/apiproxy`.
   JavaScript resources need tests in `tests/unit/<proxy>/*.test.js` (`node --test`). Guide 18, section 3.1.
2. Push, then start **`release-nonprod/apigee-proxy-<proxy>`** in Jenkins with your branch and a non-prod environment. It deploys the latest commit of that branch (quality gates, import, deploy, smoke test).
3. Review the PR the portal opened to `develop` with your team.
4. Take the tested revision to the next environments with **Releases → your API → Promote from …** (approvals, change ticket and test evidence as the release policy says). Production: after the approvals, merge into the default branch; the release manager runs the **`release-prod`** job and checks the run in the portal. Something wrong in a non-production environment? **Roll back** there in one action. Guide 18, sections 3.2–3.4.

See **Guide 09 – Manual release pipelines** for both manual jobs, the CHANGE-ME placeholder files for other environments, and KVM pruning.
Fill the configuration of each environment before the API goes there: **Configuration → API configuration** (Guide 16, section 3). A proxy is
not deployed to an environment while its target servers, KVMs or property sets are missing or still `CHANGE-ME` there.

**Regeneration rule:** if the request is changed and provisioned again, generated files are overwritten. Put custom logic in **shared flows**, or in policies prefixed `X-`, and document it in the README.

### Generated request pipeline (for orientation)
`AM-CorrelationId → CORS-Add* → AC-IP-Allowlist* → RF-mTLS-Required* → SA-SpikeArrest → OA-VerifyAccessToken / VA-VerifyAPIKey / VJ-VerifyJWT → FC-sf-mtls-cert-binding-v1* → Q-Quota → RF-PayloadTooLarge → JTP-JSONThreatProtection → OAS-ValidateRequest → shared flows → AM-RemoveAuthHeaders`, then one conditional flow per operation and a catch-all 404. (* only when configured.)

---

## 7. Test your dev deployment
```bash
# API key
curl -H "x-api-key: $CLIENT_ID" https://api-dev.example.com/customer-accounts/v1/accounts
# OAuth CC + mTLS
TOKEN=$(curl -s --cert c.crt --key c.key -u $CLIENT_ID:$SECRET -d grant_type=client_credentials \
        https://api-dev.example.com/oauth/v1/token | jq -r .access_token)
curl --cert c.crt --key c.key -H "Authorization: Bearer $TOKEN" https://api-dev.example.com/customer-accounts/v1/accounts
```
The negative tests – no token (401), wrong scope (403), unknown id (404), invalid body (400), over-long string (400), oversized body (413) – are **generated from the contract** (F9) and run by the pipeline after every deployment (stage *API tests*). Check the result in **Testing & Quality → Runs** or in the second line of the build description, and run the suite yourself while you work:

```bash
node ci/scripts/api-tests.js run --suite tests/api/<proxy>.json --env eval --base-url https://api-dev.example.com --profile full
```

A failed run notifies you; fix the API (not the test). Details: [Guide 28](28-testing-quality-user-guide.md), section 2.

---

## 8. Developer checklist before submitting
- [ ] Names follow the conventions (proxy, product, apps, KVM, target server)
- [ ] Security matches the consumer type; scopes are correct
- [ ] Spike arrest and quota agreed with the backend owner
- [ ] Target host, port, base path and timeouts verified with the backend team; TLS on
- [ ] Secret KVM entries marked **secret** in an **encrypted** KVM
- [ ] Settings that differ per environment in a property set / KVM / target server, never hard-coded; no secrets in property sets
- [ ] Only approved platform shared flows, or new ones justified
- [ ] Backend authentication, caching and idempotency through the catalogue patterns (F6); pattern hints resolved or justified
- [ ] **Testing & Quality → Tests** of the API: every operation has a positive test (no missing examples) and its negative tests (F9)
- [ ] Consumers complete (fingerprints for partners)
- [ ] No secret values anywhere in the request or the branch (the secret scan blocks the commit and the deployment)
- [ ] **Validate** shows no issues
