# 01 – Requirements Specification
**API Developer Portal for Apigee X** · Version 1.0 · Status: Baseline for development

---

## 1. Purpose

Build a custom developer portal that is the single entry point for the full API lifecycle on Apigee X:
**API-first design → design & security governance → development governance → automated build and deployment →
API discovery → automated consumer onboarding → sandbox testing.**

The portal replaces manual, ticket-driven work (hand-written proxies, console-created developers/apps/products,
manually maintained Confluence pages, manually created Jenkins jobs) with governed, auditable automation.

## 2. Scope

### 2.1 In scope
| # | Capability |
|---|---|
| S1 | Role-based portal (Designer, Developer, Reviewer, Approver/design governance, Security governance, Admin, Consumer) |
| S2 | OpenAPI 3 authoring/upload with automatic validation against design & security guidelines; **violations block upload** |
| S3 | Automatic generation of Confluence pages from standard templates in two sets: **design pages** (what was agreed) and **developer pages** (what was built), each with **Northbound**, **Mediation (one per resource)** and **Southbound** |
| S4 | Design review & approval workflow; assignment of approved designs to developers |
| S5 | Development request capture: proxy name, base path, resources (from YAML), consumer type → authN/authZ, quota, spike arrest, CORS, IP allowlist, threat protection, target server/endpoint, KVMs, shared flows (PreFlow, PostFlow, Target PreFlow, Target PostFlow), consumers, API product |
| S6 | Development review (approve / request changes loop) |
| S7 | Automated provisioning after approval: Apigee developer/AppGroup + app, client ID stored; repo folders & files (proxy, shared flow, target server, KVM); Jenkins pipelines created & triggered; deployment to dev; API product created and granted; README generated; developer notified |
| S8 | API discovery catalog with interactive documentation |
| S9 | Automated consumer onboarding: external/partner → **mTLS + OAuth 2.0 client credentials**; apps/browsers → **HTTPS/TLS + OAuth 2.0 Authorization Code + PKCE**; internal → API key/JWT; consumer selects the APIs |
| S10 | Sandbox testing for newly onboarded consumers |
| S11 | Governance administration: rulesets, templates, users/roles, audit log, notifications |
| S12 | **YAML generator (designer only)**: designer uploads BRD, user stories, solution design, target design documents and target specifications and chooses pass-through or standard; the portal derives OpenAPI 3 YAML – one per integration point / proxy, with the same resources as the target – applying design guidelines, the security model and the data governance of the selected consumers |
| S13 | **Error framework**: shared flow `sf-error-handler-v1` returning a standard, localised error from an environment KVM (`error-catalog`, key `SYSTEM.CODE`); error systems and error catalogue managed in the portal (designers/developers author, reviewers approve), tracked per APIM task and deployed per proxy / task / tag / system / keys through Jenkins (non-prod by the portal, production by a manual job) |

### 2.2 Out of scope (v1)
* Promotion beyond **dev / sandbox** (test, pre-prod, prod) – the generated PR and pipelines are the hook; promotion workflow is backlog Epic E12.
* Monetisation, analytics dashboards (use Apigee Analytics), API versioning migration tooling.
* IdP client registration for OAuth Authorization Code apps (documented as integration point; Dynamic Client Registration in backlog).

## 3. Stakeholders & roles

| Role | Who | Main responsibilities in the portal |
|---|---|---|
| **DESIGNER** | API product owners / solution designers | Author & upload OpenAPI YAML following guidelines; fix violations; submit for review |
| **APPROVER** | Design governance team | Review designs (approve / request changes / reject); assign approved designs to developers; maintain rulesets & documentation templates |
| **SECURITY** | Security governance team | Maintain security rules; approve consumer onboarding; review audit log |
| **DEVELOPER** | API platform developers | Complete development request; iterate on review feedback; continue work on generated branch |
| **REVIEWER** | Senior API developers / tech leads | Review development requests against checklist; approval triggers automation |
| **ADMIN** | Platform team | Users & roles, system configuration; has all permissions |
| **CONSUMER** | Internal teams, partners, external developers, app teams | Discover APIs, request access, receive credentials, test in sandbox |

**Segregation of duties:** nobody can review or approve their own design, development request or onboarding request (enforced server-side).

## 4. Glossary
| Term | Meaning |
|---|---|
| Northbound | Consumer-facing side of the proxy (gateway URL, security, quotas, resources) |
| Southbound | Backend-facing side (target server, TLS, timeouts, backend auth) |
| Mediation | Processing inside the proxy for a resource: validation, security, transformation, routing, error mapping |
| AppGroup | Apigee X replacement for Edge "Company"; a "Company App" is an **AppGroup App** |
| KVM | Apigee Key Value Map (environment-scoped configuration / encrypted secrets) |
| Shared flow | Reusable Apigee flow invoked by FlowCallout |
| Ruleset | Versioned configuration of governance rules (enabled flag + severity) |

## 5. Business process (to-be)

```mermaid
flowchart LR
  A[Designer uploads YAML] --> B{Governance lint}
  B -- errors --> A
  B -- ok --> C[Draft saved]
  C --> D[Submit] --> F{Security, data and design review}
  F -- changes/reject --> A
  F -- approve --> E[Design pages in Confluence] --> G[Assign to developer]
  G --> H[Developer fills details] --> I{Validation}
  I -- issues --> H
  I -- ok --> J{Development review}
  J -- changes --> H
  J -- approve --> K[Automated provisioning]
  K --> L[Deployed to dev + developer pages in Confluence + developer notified]
  L --> M[API in catalog] --> N[Consumer onboarding] --> O{Security approval}
  O -- approve --> P[Credentials + sandbox]
```

## 6. Functional requirements

Priority: **M** = Must, **S** = Should, **C** = Could.

### 6.1 Authentication & access (FR-AUTH)
| ID | Requirement | P |
|---|---|---|
| FR-AUTH-01 | Users authenticate via corporate SSO (OIDC). Local login exists for development/break-glass only. | M |
| FR-AUTH-02 | Roles: DESIGNER, DEVELOPER, REVIEWER, APPROVER, SECURITY, ADMIN, CONSUMER; a user may hold several roles. | M |
| FR-AUTH-03 | Navigation, pages and API endpoints are restricted by role; ADMIN has all permissions. | M |
| FR-AUTH-04 | Segregation of duties for all review/approval actions. | M |
| FR-AUTH-05 | Sessions expire after 8 h (configurable); failed logins rate-limited and audited. | M |

### 6.2 API design & design governance (FR-DES / FR-GOV)
| ID | Requirement | P |
|---|---|---|
| FR-DES-01 | Designer creates a design by uploading a `.yaml/.yml/.json` file or editing in the built-in YAML editor. | M |
| FR-DES-02 | Live validation while editing shows errors/warnings with rule id, message and location. | M |
| FR-DES-03 | **Any error-severity violation blocks the upload** (server-side, HTTP 422) – the file is not stored. | M |
| FR-DES-04 | API name and version derive from `info.x-api-metadata.apiName` and `info.version`; `(name, version)` is unique. | M |
| FR-DES-05 | Designs can be edited only in DRAFT / CHANGES_REQUESTED; name and version are immutable per design. | M |
| FR-DES-06 | On submit the spec is re-validated against the **currently active** ruleset. | M |
| FR-DES-07 | Status model: DRAFT → SUBMITTED → APPROVED / CHANGES_REQUESTED / REJECTED (→ DEPRECATED). | M |
| FR-DES-08 | Approver must enter comments when requesting changes or rejecting; designer is notified. | M |
| FR-DES-09 | Approver assigns an APPROVED design to a developer with optional due date and notes → creates a development request. | M |
| FR-GOV-01 | Governance rules cover structure, metadata, naming, versioning, operations, responses/errors, schemas, pagination and security (see 04/06 guidelines; rule ids e.g. PATH-001, SEC-003). | M |
| FR-GOV-02 | Approver/Security can enable/disable rules and change severity; publishing creates a new immutable ruleset version that becomes active. | M |
| FR-GOV-03 | Guidelines & rules page visible to all users. | M |
| FR-GOV-04 | Lint report stored with each design version for audit. | M |

### 6.3 Confluence documentation (FR-CONF)
| ID | Requirement | P |
|---|---|---|
| FR-CONF-01 | After the design is approved the designer publishes the **design pages**: overview, **Northbound**, **Mediation** (parent) with **one child page per resource** (verb + path), **Southbound**. The designer completes them in Confluence. | M |
| FR-CONF-02 | Pages are rendered from standard templates managed by design governance (Admin → Doc Templates); templates fall back to repository defaults. | M |
| FR-CONF-03 | Publishing again updates the existing pages instead of duplicating them and **merges with the changes people made**: their text is never overwritten; where both changed the same place, the portal's content is listed on the page for a check. | M |
| FR-CONF-04 | After the deployment to development the **developer pages** are published in a separate folder, with all policies, shared flows, configuration, target servers and limits of the proxy. | M |
| FR-CONF-05 | Portal shows a preview of every page and links to published pages. | S |
| FR-CONF-06 | Mediation pages list the ordered policy pipeline derived from the same plan used to generate the proxy (no drift). | M |

### 6.4 Development request (FR-DEV)
| ID | Requirement | P |
|---|---|---|
| FR-DEV-01 | Form is pre-filled from the approved YAML: proxy name, base path, resources, consumer type, scopes, `x-backend` target, product name. | M |
| FR-DEV-02 | Resource paths and methods come only from the YAML; developer may disable resources, add per-resource quota and mediation notes. | M |
| FR-DEV-03 | Consumer type drives security: EXTERNAL/PARTNER ⇒ mTLS + OAuth2 client credentials (+ certificate binding); BROWSER_APP ⇒ OAuth2 auth code + PKCE (JWT) + CORS with explicit origins; INTERNAL ⇒ API key / JWT / OAuth2. | M |
| FR-DEV-04 | Traffic: spike arrest rate; quota (limit, interval, unit); per-resource quota override. | M |
| FR-DEV-05 | Protection: CORS, IP allowlist (CIDR), JSON threat protection, payload size, OpenAPI request validation. | M |
| FR-DEV-06 | Target: server name, new/existing, host, port, TLS, southbound mTLS (keystore/alias/truststore), base path, timeouts, backend auth (none, Google ID/access token, basic/API key from KVM). | M |
| FR-DEV-07 | KVMs: name, new/existing, encrypted, entries; secret entries moved to Secret Manager on submit – never stored in DB or git. | M |
| FR-DEV-08 | Shared flows selectable for PreFlow, PostFlow, Target PreFlow, Target PostFlow; developer can request new shared flows (scaffolded). | M |
| FR-DEV-09 | Consumers: one or many; Developer App or AppGroup (company) App; email/AppGroup name, app name, callback URL, client certificate fingerprint (external). | M |
| FR-DEV-10 | API product: name, display name, approval type, environments. | M |
| FR-DEV-11 | Save draft at any time; *Validate* runs full server validation and an artifact generation dry-run. | M |
| FR-DEV-12 | Submit is rejected with a list of issues if any required detail is missing or a governance rule is violated. | M |

### 6.5 Development review (FR-REV)
| ID | Requirement | P |
|---|---|---|
| FR-REV-01 | Reviewer sees the full configuration and must confirm a checklist (naming, security vs consumer type, traffic limits, secrets, TLS, shared flows) before approval. | M |
| FR-REV-02 | Request changes requires comments; developer edits and re-submits (loop until approved). | M |
| FR-REV-03 | Approval immediately starts automated provisioning. | M |

### 6.6 Automated provisioning (FR-PROV)
Executed as a durable, resumable run; each step is idempotent and visible in the UI.

| # | Step | Detail | P |
|---|---|---|---|
| 1 | Validate | Design still approved; configuration valid | M |
| 2 | Developers / AppGroups | Create Apigee developer (email) or AppGroup if missing | M |
| 3 | Apps | Create Developer App / AppGroup App; **client ID stored in run variables and `consumer_credentials`**; secret stored in Secret Manager | M |
| 4 | Generate artifacts | Proxy bundle (proxy endpoint, target endpoint, policies, OAS resource), shared flow scaffolds, target server JSON, KVM JSON, product JSON, app manifests, README | M |
| 5 | Git commit | Single commit on branch `portal/<proxy>` in the APIM GitHub repo (folders: proxies, sharedflows, targetservers, kvms, products, apps) | M |
| 6 | Jenkins pipelines | Create/update jobs: target server, KVM (**only if KVM is new and pipeline does not exist**), shared flow, proxy | M |
| 7–10 | Deploy | Trigger & await: target server → KVMs → shared flows → proxy (dependency order) to **dev** | M |
| 11 | API product | Create/update product with operations from enabled resources and quota | M |
| 12 | Grant access | Add product to each app credential | M |
| 13 | Confluence | Publish the developer pages (when the design pages were published) | M |
| 14 | Record | Deployment record; pull request to `develop` | M |
| 15 | Notify | Developer notified (in-app + e-mail) that the dev deployment is ready for further modification | M |
| FR-PROV-02 | A failed run shows the failing step and error; *Retry* resumes from the failed step. | | M |
| FR-PROV-03 | Runs interrupted by a restart are resumed automatically. | | S |

### 6.7 API discovery (FR-CAT)
| ID | Requirement | P |
|---|---|---|
| FR-CAT-01 | Catalog lists approved APIs with search and domain filter, consumer type, data classification and deployment environments. | M |
| FR-CAT-02 | API page renders the OpenAPI (Swagger UI) with gateway URLs, deployment table and link to Confluence. | M |
| FR-CAT-03 | "Request access" opens onboarding with the API's product pre-selected. | M |

### 6.8 Consumer onboarding (FR-ONB)
| ID | Requirement | P |
|---|---|---|
| FR-ONB-01 | Wizard: consumer type & organisation → APIs (products) & environment → security material → review & submit. | M |
| FR-ONB-02 | EXTERNAL / PARTNER: client certificate (PEM) mandatory; validated (not expired, leaf, RSA ≥ 2048, validity ≤ 825 days); fingerprint stored; certificate added to the LB trust config via pipeline; OAuth2 client credentials issued; token bound to certificate. | M |
| FR-ONB-03 | BROWSER_APP: https redirect URIs and allowed origins mandatory; OAuth2 Authorization Code + PKCE. | M |
| FR-ONB-04 | INTERNAL: developer app with API key / JWT. | M |
| FR-ONB-05 | Only products deployed through the portal can be requested. | M |
| FR-ONB-06 | Security governance approves/rejects (comments mandatory on reject). | M |
| FR-ONB-07 | Approval triggers automation: (cert registration) → developer/AppGroup → app with attributes → product access → credential record → notification. No manual Apigee steps. | M |

### 6.9 Sandbox (FR-SBX)
| ID | Requirement | P |
|---|---|---|
| FR-SBX-01 | Consumer sees own credentials; secret reveal is explicit and audited. | M |
| FR-SBX-02 | Sandbox console invokes only the sandbox gateway host and only base paths of the credential's products (SSRF protection), obtaining OAuth tokens on the consumer's behalf. | M |

### 6.10 YAML generator from requirement documents (FR-GEN) – DESIGNER role only
| ID | Requirement | P |
|---|---|---|
| FR-GEN-01 | Only users with the DESIGNER role see the *YAML Generator* menu, pages and endpoints. | M |
| FR-GEN-02 | Designer enters the API context: **build type** (standard / pass-through), title, business domain, version, **consumers** (internal / partner / public: web-mobile app or third-party systems), internal auth option, data classification, owner team, contact, gateway host, optional IdP URLs and additional instructions. | M |
| FR-GEN-03 | Designer uploads up to 10 files (10 MB each): documents (PDF, DOCX, TXT, MD, CSV) tagged as BRD, user stories, solution design, target design or other, and **target specifications** (OpenAPI 3.x / Swagger 2.0 as YAML or JSON, or an API document). Originals and SHA-256 are kept for traceability. | M |
| FR-GEN-04 | The portal extracts text and analyses the documents with the configured analyzer: **Claude (AI)** when an API key is configured, otherwise a **rule-based analyzer**. | M |
| FR-GEN-05 | Each **integration point** (system of record / bounded context) becomes a **separate API specification = separate proxy**. | M |
| FR-GEN-06 | Security is derived from the consumer type and applied deterministically: PARTNER/EXTERNAL ⇒ `x-mtls-required: true` + OAuth 2.0 client credentials; BROWSER_APP ⇒ OAuth 2.0 authorization code + PKCE; INTERNAL ⇒ OAuth 2.0 CC, JWT bearer or header API key; read/write scopes per resource. | M |
| FR-GEN-07 | Every generated YAML follows the design guidelines (naming, versioned server URL, x-api-metadata, standard errors and Error schema, pagination, idempotency, examples, length limits, PII markers) and is validated with the active ruleset. | M |
| FR-GEN-08 | Each operation carries traceability to requirement / user-story ids (`x-source-refs`); a traceability table is shown per API. | M |
| FR-GEN-09 | The analysis shows APIs identified, assumptions and open questions. | M |
| FR-GEN-10 | Designer can edit, re-check, preview (Swagger UI) and download each YAML, and **create a design draft** from it, which enters the normal design governance workflow (FR-DES). | M |
| FR-GEN-11 | Generation runs as a resumable background job with step progress, notification on completion and retry on failure. | M |
| FR-GEN-12 | **Pass-through API**: needs a target specification; the target's resources and success payloads are published as they are, every failure is the APIM standard error. Naming findings on the target's own paths and schemas are warnings; all other rules stay errors. | M |
| FR-GEN-13 | **Standard API**: names, paging and limits follow the design guidelines; with a target specification the API has the same number of resources (method + path) as the target. | M |
| FR-GEN-14 | The portal shows the comparison target ↔ generated API (missing and added resources) and repeats it after every edit. | M |
| FR-GEN-15 | Without a target specification no YAML is generated until the designer has confirmed the resources (remove, add, confirm). | M |
| FR-GEN-16 | Data governance by consumer: catalogue fields get `x-pii` / `x-data-term`, the classification is raised to the most sensitive field, and personal data sent to partner or public consumers is listed as an open question. | M |
| FR-GEN-17 | Target authentication never becomes part of the consumer contract; external references in a target specification are refused, never fetched; sample values are never copied. | M |

### 6.11 Error framework (FR-ERR) – see guide 10
| ID | Requirement | P |
|---|---|---|
| FR-ERR-01 | Shared flow `sf-error-handler-v1` takes `errfw.input.*` (system, code, httpStatus, message, reason, language, override, raise) and returns `{code, message, reason, APIMsgRefId, timestamp}` with the error's HTTP status. | M |
| FR-ERR-02 | Lookup order in the environment KVM `error-catalog`: `SYSTEM.CODE` → `SYSTEM.DEFAULT` → `GLOBAL.DEFAULT` → built-in 500. A missing or unreadable KVM never breaks error handling. | M |
| FR-ERR-03 | `override=true` replaces code, status, message and reason of a *default* error with the input values; a catalogue entry is never overridden. | M |
| FR-ERR-04 | Language: input language → `Accept-Language` → base language → the error's default language → `en` → first available. | M |
| FR-ERR-05 | Error systems (first part of the key) are managed on their own page; `GLOBAL` is built in and cannot be deleted or deactivated. | M |
| FR-ERR-06 | Designers and developers create and edit errors: system, code, HTTP status (400–599), messages per language (reason + message), default language, proxies, tags, notes and the APIM task of every change. | M |
| FR-ERR-07 | `SYSTEM.CODE` is unique (enforced by the database); the editor shows key availability, similar errors and reasons already used in the system. | M |
| FR-ERR-08 | Review workflow DRAFT → SUBMITTED → APPROVED / REJECTED; reviewers cannot approve their own change; editing an approved error creates a new version while the approved version stays deployable. | M |
| FR-ERR-09 | Reviewers deprecate errors (except `GLOBAL.DEFAULT`); the next deployment that selects a deprecated error removes its key from the KVM. | M |
| FR-ERR-10 | Catalogue search by text and by system, code, status, HTTP status, proxy, APIM task, tag and language, in any combination. | M |
| FR-ERR-11 | Every change is kept in a history with its APIM task; Task Tracking lists per task which errors it introduced and which it modified or deprecated, with field-level changes. | M |
| FR-ERR-12 | Deployments select errors by proxy / task / tag / system / keys / text (+ defaults), freeze the approved versions, commit `errors/sets/<set>.json` to the APIM repo and use Jenkins jobs named after the set (`apigee-errors-<set>`, `release-prod`, `release-nonprod`). | M |
| FR-ERR-13 | Non-production deployments are run by the portal and verified by reading the KVM back; production deployments are committed and wait for a manual `release-prod` job run from the default branch. | M |
| FR-ERR-14 | "Check what is live" reads an environment's KVM and reports errors in sync, outdated, approved but not deployed, and unknown to the portal. | S |

### 6.12 Administration, notifications, audit (FR-ADM / FR-NOT / FR-AUD)
| ID | Requirement | P |
|---|---|---|
| FR-ADM-01 | Users & roles management (create, edit roles, deactivate). | M |
| FR-ADM-02 | Documentation template editor (Northbound, Mediation, Southbound, Root). | M |
| FR-NOT-01 | In-app notifications (bell + list) and e-mail for every workflow transition relevant to the user/role. | M |
| FR-AUD-01 | Audit log of logins, governance decisions, provisioning results, secret reveals, sandbox calls, ruleset/template changes; filter by entity. | M |

## 7. Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-01 | Security | OWASP ASVS L2 for the portal; OWASP API Top 10 controls in generated proxies (see 06). |
| NFR-02 | Secrets | No secret in DB, git, logs or Jenkins console; Secret Manager references only. |
| NFR-03 | Availability | 99.5 % business hours; provisioning runs survive restarts. |
| NFR-04 | Performance | Lint ≤ 2 s for specs ≤ 1 MB; page loads ≤ 2 s P95; full provisioning ≤ 15 min (pipeline bound). |
| NFR-05 | Scalability | Stateless API; horizontal scaling (move provisioning to queue workers when > 1 instance – see 02 §7). |
| NFR-06 | Auditability | Immutable audit log retained ≥ 1 year; lint report & ruleset version kept per design. |
| NFR-07 | Maintainability | Modular code (route → service → repository), typed (TypeScript), unit tests for rule engine and generators; ≥ 70 % coverage target for services. |
| NFR-08 | Usability | Role-aware dashboard / work queue; inline validation messages referencing guideline sections. |
| NFR-09 | Portability | Docker images; runs on Cloud Run or GKE; Postgres 14+. |
| NFR-10 | Observability | Structured JSON logs with correlation, health endpoint, metrics on provisioning success/duration. |
| NFR-11 | AI data handling | Documents are sent to the AI provider only when `SPEC_AI_PROVIDER` resolves to `anthropic`; organisations can force the rule-based analyzer. The UI states which analyzer is used. AI output is never trusted for security – security and guideline rules are enforced by deterministic code. |

## 8. Status models

| Entity | States |
|---|---|
| Design | DRAFT → SUBMITTED → (APPROVED \| CHANGES_REQUESTED \| REJECTED); CHANGES_REQUESTED → SUBMITTED; APPROVED → DEPRECATED → RETIRED |
| Dev request | ASSIGNED → IN_PROGRESS → SUBMITTED → (CHANGES_REQUESTED → SUBMITTED)* → APPROVED → PROVISIONING → (DEPLOYED_DEV \| FAILED → PROVISIONING) |
| Onboarding | SUBMITTED → (APPROVED → PROVISIONING → ACTIVE \| FAILED) \| REJECTED |
| Provisioning step | PENDING → RUNNING → (SUCCEEDED \| SKIPPED \| FAILED) |
| Error definition | DRAFT → SUBMITTED → (APPROVED \| REJECTED); REJECTED → DRAFT (edit); APPROVED → DRAFT (edit, version + 1; approved version stays deployable); any → DEPRECATED |
| Error deployment | PENDING → RUNNING → (SUCCEEDED \| AWAITING_MANUAL (production) \| FAILED → RUNNING (retry)) |

## 9. RACI

| Activity | Designer | Approver | Security | Developer | Reviewer | Admin | Consumer |
|---|---|---|---|---|---|---|---|
| API design (YAML) | **R/A** | C | C | I | | | |
| Design approval | I | **R/A** | C | | | | |
| Assignment | I | **R/A** | | I | | | |
| Development details | | | | **R/A** | C | | |
| Development approval | | I | C | I | **R/A** | | |
| Rulesets | | **R/A** | **R/A** | | | I | |
| Onboarding request | | | C | | | | **R/A** |
| Onboarding approval | | | **R/A** | | | | I |

## 10. Assumptions & constraints
* Apigee X organisation with `dev` and `sandbox` environments; northbound via Google Cloud HTTPS LB; mTLS terminated at LB (ServerTlsPolicy + Certificate Manager TrustConfig), LB forwards `X-Client-Cert-Present` / `X-Client-Cert-Hash` headers.
* A platform OAuth token proxy (`/oauth/v1/token`) and platform shared flows (`sf-mtls-cert-binding-v1`, `sf-logging-v1`, `sf-error-handler-v1`) are deployed per environment.
* GitHub (cloud or Enterprise) hosts two repos: portal code, and APIM artifacts. Bitbucket can be supported via the same integration interface.
* Jenkins agents labelled `apigee` have gcloud, jq, zip, curl, node; credentials `apigee-deployer-sa`, `apigee-network-sa`, `github-apim`.
* Confluence Cloud or Data Center with a dedicated space and a technical user.

## 11. Acceptance criteria (release level)
1. A spec with any error-severity violation cannot be uploaded or submitted (verified with rule test suite).
2. Publishing an approved design creates 4 + N design pages (N = resources), and the deployment to dev 5 + N developer pages, using the governed templates.
3. Approving a development request results – without manual intervention – in: Apigee developer/AppGroup and app with client ID recorded; artifacts committed; pipelines created and green; proxy deployed to dev; product created and attached; README present; developer notified.
4. A partner can be onboarded end-to-end with mTLS + OAuth2 CC and call the sandbox from the portal.
5. Every approval/decision is attributable in the audit log.
