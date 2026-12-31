# 02 – Technical Architecture & Design
**API Developer Portal for Apigee X** · Version 1.0

---

## 1. Technology stack

| Layer | Technology | Notes |
|---|---|---|
| Frontend | React 18, TypeScript, Vite, Ant Design 5, TanStack Query, React Router, Monaco editor, Swagger UI | SPA served by nginx |
| Backend | Node.js 22, TypeScript, Express 4, zod, pg, pino | Modular monolith, stateless |
| Database | PostgreSQL 16 | Workflow state, audit, configuration |
| Gateway | Apigee X (Management API v1) | Proxies, shared flows, target servers, KVMs, products, developers, AppGroups, apps |
| Source control | GitHub (portal repo + **APIM repo**) | Git Data API via Octokit |
| CI/CD | Jenkins (Pipeline-from-SCM jobs created by the portal) | Jenkinsfiles live in the APIM repo |
| Docs | Confluence REST API (storage format) | Handlebars templates |
| Secrets | Google Secret Manager | Client secrets, secret KVM values |
| mTLS | Google Cloud HTTPS LB + Certificate Manager TrustConfig | Northbound client cert validation |
| Identity | OIDC SSO (Azure AD / Okta / Google) → portal JWT | Local login for dev only |
| Document analysis | Anthropic Claude (Messages API, tool call, schema-validated) or built-in rule-based analyzer; pdf-parse, mammoth for text extraction | YAML generator |

## 2. System context

```mermaid
flowchart TB
  subgraph Users
    D[Designer]:::u; A[Approver]:::u; S[Security]:::u; DV[Developer]:::u; R[Reviewer]:::u; C[Consumer]:::u
  end
  P[API Developer Portal]
  IDP[(Corporate IdP / OIDC)]
  AX[Apigee X]
  GH[(GitHub – APIM repo)]
  JK[Jenkins]
  CF[Confluence]
  SM[(Secret Manager)]
  LB[GCLB + TrustConfig]
  Users --> P
  P --> IDP
  P -- developers, apps, products --> AX
  P -- commit artifacts / PR --> GH
  P -- create jobs / trigger --> JK
  JK -- checkout --> GH
  JK -- import & deploy, KVM, TS --> AX
  JK -- trust config --> LB
  JK -- resolve secrets --> SM
  P -- pages --> CF
  P -- secrets --> SM
  C -. sandbox calls .-> LB --> AX
  classDef u fill:#eef,stroke:#88a
```

## 3. Container view

```mermaid
flowchart LR
  B[Browser SPA<br/>portal-web] -- /api/v1 JSON+JWT --> N[nginx]
  N --> API[portal-api<br/>Express]
  API --> PG[(PostgreSQL)]
  API --> ENG[Provisioning engine<br/>in-process / worker]
  ENG --> INT[Integration clients<br/>Apigee · GitHub · Jenkins · Confluence · Secrets · Mail]
```

## 4. Backend architecture (`services/portal-api`)

Layered, feature-modular. Each module owns its routes, service (business rules), repository (SQL). Cross-cutting concerns live in `common/` and `middleware/`. External systems are behind `integrations/*` clients – each has a **mock mode** (`INTEGRATIONS_MODE=mock`).

```
src/
├── app.ts / server.ts            Express wiring, startup (migrate, resume runs, graceful shutdown)
├── config/                       zod-validated environment configuration
├── common/                       errors (AppError), http helpers (asyncHandler, validateBody), logger
├── middleware/                   auth (JWT, requireRole), errorHandler
├── db/                           pool, migration runner, migrations/*.sql, seed
├── types/domain.ts               roles, statuses, shared interfaces
├── integrations/
│   ├── apigee/apigee.client.ts   developers, AppGroups, apps, keys, products, deployments
│   ├── github/github.client.ts   single-commit-per-change via Git Data API, PRs
│   ├── jenkins/jenkins.client.ts job config.xml, create/update, trigger, wait
│   ├── confluence/…client.ts     read, create and update pages (a page saved in between is reported)
│   └── secrets/secret.service.ts Secret Manager put/get
└── modules/
    ├── auth, users               login/me, user admin
    ├── governance                rules.ts (rule catalogue) · ruleEngine.ts (OAS validate + rules) · rulesets
    ├── designs                   specParser (summary/resources) · service (state machine) · repository · routes
    ├── confluence                templates (DB → file) · context · publish (design / developer folder) · merge with people's changes
    ├── devrequests               devRequest.schema.ts (zod + governance refinements) · service · repository · routes
    ├── generator                 flowPlan (policy order – single source of truth) · policies (XML) · proxyGenerator · configGenerator · readmeGenerator
    ├── provisioning              engine (durable step runner) · devRequest.workflow · onboarding.workflow
    ├── onboarding                certificate inspection · service · routes
    ├── specgen                   YAML generator: documentExtractor · targetSpec · analyzers/{llmAnalyzer,heuristicAnalyzer} · planner · specBuilder · targetBuilder · dataGovernance · naming · service · routes
    ├── catalog, credentials      discovery, secret reveal, sandbox invoke
    └── admin, notifications, audit
```

**Design principles**
* *Single source of truth*: `flowPlan.ts` defines the policy pipeline; the proxy XML is rendered from it, and the Confluence developer pages are read from the generated proxy.
* *Deterministic generation*: same input ⇒ same files ⇒ idempotent commits (no-op commit when the tree is unchanged).
* *Governance in depth*: rules enforced in the UI (fast feedback), API (authoritative), schema refinements (dev config), pipelines (apigeelint), and reviewers (checklist).
* *Idempotent steps*: every provisioning step checks for existing resources (GET → 404 → POST) so retry is safe.

### 4.1 Provisioning engine
* `provisioning_runs` + `provisioning_steps` persist status, attempts, output, error.
* Steps share data through `provisioning_runs.context` (e.g. `apps[].clientId`, `commitSha`, `proxyRevision`, `pullRequestUrl`).
* `executeRun` claims the run atomically (`UPDATE … WHERE status IN ('PENDING','FAILED')`), so two instances never run the same run.
* On boot, `RUNNING` runs are marked failed and resumed.
* Scaling: when running more than one API instance, move `startRun` onto a queue (pg-boss / Cloud Tasks) – the `Workflow`/`StepDef` contract is unchanged.

### 4.2 Development-request workflow (after reviewer approval)

```mermaid
sequenceDiagram
  autonumber
  participant R as Reviewer
  participant P as Portal API
  participant A as Apigee X
  participant S as Secret Manager
  participant G as GitHub
  participant J as Jenkins
  participant C as Confluence
  R->>P: POST /dev-requests/{id}/review APPROVED
  P->>P: createRun(DEV_REQUEST) & start
  P->>A: ensure developers / AppGroups
  P->>A: ensure apps (no products yet)
  A-->>P: consumerKey / consumerSecret
  P->>S: store secret → ref, DB keeps clientId + ref
  P->>P: generate proxy, SF, TS, KVM, product, README
  P->>G: commit on portal/<proxy>
  P->>J: upsert jobs (TS, KVM if new, SF, proxy)
  P->>J: run TS → KVM → SF → proxy (wait each)
  J->>A: import + deploy (dev)
  P->>A: upsert API product
  P->>A: add product to each app key
  P->>C: publish the developer pages (merged with people's changes)
  P->>G: open PR to develop
  P-->>R: (notify developer) DEPLOYED_DEV
```

### 4.3 YAML generation workflow (designer)

```mermaid
sequenceDiagram
  autonumber
  participant D as Designer
  participant P as Portal API
  participant AI as Claude / rule-based analyzer
  participant R as Rule engine
  D->>P: POST /spec-generation (build type, consumer, context + documents + target specifications)
  P->>P: store originals (sha256), create SPEC_GENERATION run
  P->>P: EXTRACT_TEXT (pdf-parse, mammoth, text)
  P->>P: READ_TARGETS (OpenAPI / Swagger / API document → operations, payloads)
  P->>AI: ANALYZE_REQUIREMENTS → blueprint (APIs per integration point, resources, fields, operations, refs)
  P->>P: match documents ↔ targets (same host or name)
  opt integration point without target specification (standard API)
    P-->>D: AWAITING_CONFIRMATION – resources found
    D->>P: POST /spec-generation/{id}/confirm (kept + added resources) → SPEC_BUILD run
  end
  P->>P: BUILD_SPECIFICATIONS: deterministic OpenAPI per API (pass-through or standard, security by consumer type, errors, data governance)
  P->>R: GOVERNANCE_CHECK with active ruleset
  P-->>D: notification – review, edit, download, "Create design draft" → normal design workflow
```

The analyzer only proposes the business model (*blueprint*). `specBuilder.ts` enforces every guideline and the security model, so AI output can never weaken security or naming rules.

With a target specification `targetBuilder.ts` builds exactly one operation per target operation; `coverageOf` compares the YAML with the target after the build and after every edit. Both builders use the same frame (`assembleSpec`: metadata, server URL, security, standard errors) and the same F3 step (`dataGovernance.ts`). In a pass-through API (`x-api-metadata.buildMode: PASS_THROUGH`) `governance/passThrough.ts` turns naming errors on the target's own paths and schemas into warnings. External `$ref`s in a target specification are refused and never fetched.

### 4.4 Consumer onboarding workflow

```mermaid
sequenceDiagram
  autonumber
  participant U as Consumer
  participant P as Portal API
  participant SEC as Security approver
  participant G as GitHub
  participant J as Jenkins
  participant A as Apigee X
  U->>P: POST /onboarding (type, APIs, PEM cert / redirect URIs)
  P->>P: validate cert (expiry, leaf, key size) → fingerprint
  SEC->>P: approve
  alt EXTERNAL / PARTNER
    P->>G: commit truststore/<env>/<app>.pem
    P->>J: apigee-truststore → Certificate Manager TrustConfig
    P->>A: ensure AppGroup (company)
  else BROWSER_APP / INTERNAL
    P->>A: ensure developer
  end
  P->>A: create app (attributes certFingerprint, origins…)
  P->>A: add requested products to key
  P->>P: store clientId + secret ref, notify consumer
```

### 4.5 Certificate renewal (partner, no downtime)

```mermaid
sequenceDiagram
  autonumber
  participant U as Consumer
  participant P as Portal API
  participant SEC as Security
  participant G as GitHub
  participant J as Jenkins
  participant A as Apigee X
  U->>P: POST /consumer-requests/certificate (new PEM)
  SEC->>P: approve (needs APIGEE_CERT_BINDING_MULTI=true)
  P->>G: commit truststore/<env>/<app>.pem (old) + <app>-renewal.pem (new)
  P->>J: apigee-truststore (both trusted)
  P->>A: app attribute certFingerprint = "old,new"  → OVERLAP
  U->>U: switch the application to the new certificate
  U->>P: POST /consumer-requests/{id}/finish
  P->>A: certFingerprint = "new"
  P->>G: <app>.pem = new, delete <app>-renewal.pem
  P->>J: apigee-truststore → COMPLETED
```

`sf-mtls-cert-binding-v1` accepts a comma-separated list in `certFingerprint` and fails closed when no value matches.

## 5. Data model

```mermaid
erDiagram
  users ||--o{ api_designs : owns
  rulesets ||--o{ api_designs : "linted with"
  api_designs ||--o{ design_reviews : has
  api_designs ||--o{ dev_requests : "assigned as"
  dev_requests ||--o{ dev_reviews : has
  dev_requests ||--o{ api_deployments : produces
  api_designs ||--o{ api_deployments : "deployed as"
  provisioning_runs ||--o{ provisioning_steps : has
  users ||--o{ onboarding_requests : requests
  users ||--o{ consumer_credentials : owns
  users ||--o{ notifications : receives
  users ||--o{ audit_log : acts
```

| Table | Purpose |
|---|---|
| users | identity, roles[] |
| rulesets | versioned governance rule overrides; exactly one active |
| doc_templates | governance-edited Confluence templates (override repo defaults) |
| api_designs | spec YAML + parsed JSON, resources, lint report, Confluence page refs (`confluence` = design pages, `confluence_dev` = developer pages), status |
| confluence_folders / confluence_pages | the two folder pages; per published page its id, version and the content the portal wrote last (base of the merge) |
| design_reviews / dev_reviews | decisions, comments, checklist |
| dev_requests | assignment, status, configuration JSON (validated by `DevRequestConfig`) |
| provisioning_runs / steps | durable automation state |
| onboarding_requests | consumer requests incl. certificate fingerprint |
| spec_generation_jobs / spec_generation_documents | YAML generator jobs (input, blueprint, targets, results with lint, traceability and coverage, who confirmed the resources) and uploaded originals with extracted text |
| consumer_credentials | app ↔ client ID ↔ Secret Manager ref ↔ products; status ACTIVE / REVOKED / DELETED, `rotated_from` |
| consumer_change_requests | consumer quota requests (product owner decides) and certificate renewals (Security decides; overlap → finish) |
| api_deployments | catalog: proxy/env/revision/product/commit |
| notifications, audit_log | user notifications, immutable audit trail |

## 6. Security architecture (portal)

* **AuthN**: OIDC Authorization Code + PKCE at the IdP; the backend validates the IdP token and issues/uses a short-lived portal JWT (`middleware/auth.ts` is the extension point). IdP groups map to roles (e.g. `grp-api-designers → DESIGNER`).
* **AuthZ**: `requireRole(...)` on every mutating route; ownership checks + segregation of duties in services.
* **Secrets**: integration tokens injected from Secret Manager into env; consumer secrets and secret KVM values only in Secret Manager; logs redact `authorization`, `password`, `*Secret`, `token`.
* **Transport**: HTTPS only (LB / Cloud Run); HSTS; strict CSP in nginx.
* **Input**: zod validation of every body; spec size limit 2 MB; YAML parsed safely; Confluence previews rendered from escaped Handlebars output.
* **Sandbox SSRF control**: host fixed to sandbox gateway; path must start with a base path of the credential's products.

## 7. Deployment architecture

| Component | Recommended runtime | Scaling |
|---|---|---|
| portal-web | Cloud Run / GKE (nginx) | stateless, autoscale |
| portal-api | Cloud Run (min 1 instance) or GKE Deployment | stateless; provisioning on one worker or a queue |
| PostgreSQL | Cloud SQL (HA) | PITR backups |
| Secrets | Secret Manager | – |

Service account for portal-api: `roles/apigee.developerAdmin`, `roles/apigee.apiAdminV2` (products), `roles/secretmanager.admin` on the portal secrets prefix, `roles/cloudsql.client`. Jenkins deployer SA: `roles/apigee.apiAdminV2`, `roles/apigee.environmentAdmin`, `roles/secretmanager.secretAccessor`. Network SA: `roles/certificatemanager.editor`.

Environments: portal itself runs `dev` → `prod`; the APIM artifacts it produces go to Apigee `dev` (and `sandbox` for consumers). Promotion to higher Apigee environments happens through the PR + release pipelines (backlog E12).

## 8. Integration details

### 8.1 Apigee X management API (base `https://apigee.googleapis.com/v1/organizations/{org}`)
| Operation | Endpoint |
|---|---|
| Developer get/create | `GET/POST /developers[/{email}]` |
| AppGroup get/create | `GET/POST /appgroups[/{name}]` |
| Developer app | `GET/POST /developers/{email}/apps[/{app}]` |
| AppGroup app | `GET/POST /appgroups/{ag}/apps[/{app}]` |
| Add products to key | `POST …/apps/{app}/keys/{consumerKey}` body `{apiProducts:[…]}` |
| Product upsert | `GET/POST /apiproducts`, `PUT /apiproducts/{name}` |
| Proxy import / deploy (Jenkins) | `POST /apis?name=&action=import` · `POST /environments/{env}/apis/{api}/revisions/{rev}/deployments?override=true` |
| Shared flow import / deploy (Jenkins) | `POST /sharedflows?name=&action=import` · `…/sharedflows/{sf}/revisions/{rev}/deployments` |
| Target server (Jenkins) | `GET/POST/PUT /environments/{env}/targetservers[/{name}]` |
| KVM (Jenkins) | `POST /environments/{env}/keyvaluemaps` · `POST/PUT …/entries[/{key}]` |

### 8.2 APIM repository layout
```
ci/Jenkinsfile.{proxy,sharedflow,targetserver,kvm,truststore}
proxies/<proxy>/apiproxy/{<proxy>.xml, proxies/default.xml, targets/default.xml, policies/*.xml, resources/oas/spec.yaml}
proxies/<proxy>/README.md
sharedflows/<sf>/sharedflowbundle/…
targetservers/<env>/<name>.json      kvms/<env>/<name>.json      products/<name>.json
apps/<env>/<app>.json                truststore/<env>/*.pem      tests/smoke/<proxy>.sh
```
Branching: portal commits to `portal/<proxy>`; Jenkins jobs build `BRANCH`; PR to `develop`; release branches promote.

### 8.3 Jenkins
Jobs (`apigee-<kind>-<name>`) are *Pipeline from SCM* pointing to `ci/Jenkinsfile.<kind>` with parameters `BRANCH, ARTIFACT_NAME, ARTIFACT_PATH, APIGEE_ENV, APIGEE_ORG`. The portal triggers `buildWithParameters`, follows the queue item to the build and polls until `result` is set. The manual `release-nonprod` and `release-prod` jobs are in the folders `release-nonprod` and `release-prod` inside `JENKINS_FOLDER` (`JENKINS_BRANCH_FOLDER`, `JENKINS_PROD_FOLDER`), the jobs the portal runs in `deploy-portal` (`JENKINS_PORTAL_FOLDER`); `jenkins.client.ts#jobFolder` decides.

### 8.4 Confluence
Cloud: REST v2 (`/wiki/api/v2/pages`); Data Center: `/rest/api/content`. Two folders (container pages): design pages and developer pages, per API version root → Northbound, Mediation → one child per resource, Southbound; developer pages also *Shared flows and configuration*. Every publish is a three-way merge with what people changed: [Guide 41](guides/41-confluence-pages-standard-contract-framework.md).

## 9. REST API (portal backend, base `/api/v1`)

| Method & path | Role | Purpose |
|---|---|---|
| POST /auth/login · GET /auth/me | – | login / current user |
| GET/POST/PUT /users | ADMIN (list: all) | users & roles |
| POST /governance/lint | any | lint spec text (no persistence) |
| GET /governance/rules · GET/POST /governance/rulesets | any · APPROVER/SECURITY | rules, publish ruleset |
| GET /designs · GET /designs/{id} | any | list / detail (+reviews, dev requests) |
| POST /designs · PUT /designs/{id}/spec | DESIGNER | upload (422 on violation) |
| POST /designs/{id}/submit | DESIGNER (owner) | submit for review |
| POST /designs/{id}/review · /assign | APPROVER | decision · create dev request |
| GET /designs/{id}/confluence-preview · /developer | any · staff | design pages / developer pages as the portal writes them |
| POST /designs/{id}/confluence | DESIGNER (owner) / DEVELOPER (assignee) | publish or update the pages of one area (`DESIGN`, `DEVELOPER`) |
| POST /governance/standard-headers | any | specification text with the standard headers added and the error object updated |
| GET /dev-requests · /{id} · /{id}/prefill | DEVELOPER/REVIEWER | list / detail / pre-filled config |
| PUT /dev-requests/{id}/config · POST /validate · /submit | DEVELOPER (assignee) | draft / validate / submit |
| POST /dev-requests/{id}/review · /retry | REVIEWER | approve (starts automation) / retry |
| GET /dev-requests/{id}/provisioning/{runId} | any authorised | run status |
| GET /onboarding/products · POST /onboarding/inspect-certificate | any | products · cert check |
| GET/POST /onboarding · GET /onboarding/{id} | any | requests |
| POST /onboarding/{id}/review | the approver of a pending step: PRODUCT_OWNER / SECURITY / APPROVER (see approval.rules.ts) | decide one approval step; the last approval starts the automation (dpoConfirmed + dpoReference for RESTRICTED) |
| POST /onboarding/{id}/retry | SECURITY/APPROVER | retry failed automation |
| POST /designs/{id}/deprecate · /deprecation-reminder · /retire | the API's PRODUCT_OWNER / APPROVER | API lifecycle (RG01): APPROVED → DEPRECATED (sunset date, replacement, reason; consumers notified) → RETIRED (hidden from catalog and onboarding) |
| PUT /designs/{id}/product-owner | DESIGNER (owner, until approval) / APPROVER | set the API's product owner |
| POST /designs/{id}/security-review | SECURITY (not the owner) | SECURITY_OK / SECURITY_CONCERNS on a submitted design; required before approval of confidential / restricted / partner APIs |
| POST /designs/{id}/data-review | DATA (not the owner) | DATA_OK / DATA_CONCERNS on a submitted design; required before approval when the data class policy says so or a field is RESTRICTED (F3) |
| GET /spec-generation/settings · GET/POST /spec-generation · GET /spec-generation/{id} | DESIGNER | YAML generator jobs (multipart upload) |
| POST /spec-generation/inspect-target | DESIGNER | resources, host and authentication of one target specification; nothing is stored |
| POST /spec-generation/{id}/plan · POST /spec-generation/{id}/confirm | DESIGNER (owner) | preview and confirm the resources (status AWAITING_CONFIRMATION) |
| PUT /spec-generation/{id}/results/{i} · POST …/results/{i}/design · POST /spec-generation/{id}/retry | DESIGNER (owner) | edit & re-check, create design draft, retry |
| GET /catalog (?q=name/domain/capability, domain, env) · /catalog/domains · /catalog/environments · /catalog/{id} | any (consumers: PUBLIC/BOTH audience only) | discovery of approved publications; the API page adds authentication, quotas, contact and gateway URLs (catalog.summary.ts) |
| GET /publications/candidates · GET /publications · /publications/{id} | DESIGNER/PUBLISHER | API Publishing page |
| POST /publications/from-design · /publications/upload | DESIGNER | request publishing (guideline check; 422 on violation) |
| POST /publications/{id}/review | PUBLISHER (not the requester) | approve / reject |
| GET /credentials/mine · POST /credentials/{id}/reveal · /sandbox-invoke | owner | credentials & sandbox (active credentials only) |
| POST /credentials/{id}/rotate · /revoke · DELETE /credentials/{id}/app | owner (revoke also SECURITY) | self-service: new key on the same app, revoke a key, delete the app |
| GET /consumer-requests · POST /consumer-requests/quota · /certificate · GET /consumer-requests/{id} | owner · PRODUCT_OWNER (quota) · SECURITY (certificates) | quota and certificate renewal requests |
| POST /consumer-requests/{id}/review · /finish · /retry | approver (not the requester) · owner or SECURITY · SECURITY | decide; finish a renewal after the overlap; retry a failed renewal |
| GET/PUT /admin/templates · GET /admin/audit | APPROVER · ADMIN/SECURITY | templates · audit |
| GET /notifications · POST /notifications/read | any | notifications |

Errors: `{code, message, details}`; governance failures return **422 GOVERNANCE_VIOLATION** with the lint report in `details`.

## 10. Observability
* pino JSON logs (request logs via pino-http, secrets redacted) → Cloud Logging.
* `/health` endpoint (service status + integration mode; add a DB ping for readiness probes).
* Suggested metrics: provisioning runs by status, step duration, lint violations by rule (governance KPI), onboarding lead time.
