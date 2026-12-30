# API Developer Portal — Code Walkthrough

**Backend (Node.js / TypeScript) · Frontend (React / TypeScript) · Libraries explained**

Version 1.0 · Companion to `docs/01–06` in the repository

---

## 1. How to use this document

This walkthrough explains how the code base is organised, how a request travels through it, what every folder and key file does, and why each library was chosen. It goes in the same order a new team member would explore the code:

1. Repository map (section 2)
2. One request traced end to end (section 3)
3. Backend: startup, cross-cutting code, each feature module, integrations, automation engine (sections 4–6)
4. Backend libraries (section 7)
5. Frontend: bootstrapping, routing, auth, data layer, pages (sections 8–9)
6. Frontend libraries (section 10)
7. Templates, pipelines and tooling (sections 11–12)
8. Recipes for common changes (section 13)

File paths are relative to the repository root `api-dev-portal/`.

---

## 2. Repository map

```
api-dev-portal/
├── docs/                         requirements, architecture, backlog, guidelines
├── services/portal-api/          BACKEND  (Express + PostgreSQL)
│   ├── src/
│   │   ├── server.ts             process entry point
│   │   ├── app.ts                Express app assembly
│   │   ├── config/               environment configuration (validated)
│   │   ├── common/               errors, HTTP helpers, logger
│   │   ├── middleware/           authentication, role checks, error handler
│   │   ├── db/                   connection pool, migrations, seed data
│   │   ├── types/                shared domain types (roles, statuses)
│   │   ├── integrations/         Apigee, GitHub, Jenkins, Confluence, secrets
│   │   └── modules/              one folder per business feature
│   ├── tests/                    vitest unit tests
│   ├── scripts/copy-assets.mjs   copies SQL files into dist/
│   └── Dockerfile, .env.example, package.json, tsconfig.json
├── apps/portal-web/              FRONTEND (React SPA)
│   ├── src/
│   │   ├── main.tsx              React entry point, global providers
│   │   ├── App.tsx               route table
│   │   ├── api/                  HTTP client + typed API functions
│   │   ├── auth/                 login state, route guards
│   │   ├── layout/               side menu + header shell
│   │   ├── components/           reusable UI pieces
│   │   ├── pages/                one folder per functional area
│   │   └── types.ts              TypeScript interfaces shared by pages
│   ├── public/samples/           reference OpenAPI YAML for "Load sample"
│   └── Dockerfile, nginx.conf, vite.config.ts, package.json
├── templates/
│   ├── confluence/               Confluence page templates: design/ and developer/ (Handlebars)
│   ├── apim-repo/                bootstrap for the APIM repo (Jenkinsfiles…)
│   └── samples/                  reference spec used by tests
├── ci/Jenkinsfile                CI/CD for the portal itself
└── docker-compose.yml            local stack: Postgres + API + web
```

**Two repositories in the real world.** This repository contains the *portal*. The portal writes generated Apigee artifacts into a *second* repository (the "APIM repo"), whose starting content lives in `templates/apim-repo/`.

---

## 3. One request traced end to end

The best way to understand the code is to follow one action. Here a designer uploads a YAML file.

| # | Where | What happens |
|---|---|---|
| 1 | `apps/portal-web/src/pages/designs/DesignEditorPage.tsx` | The designer types YAML in the Monaco editor. Every 700 ms the page calls `api.governance.lint(spec)` and shows the report. The **Save** button stays disabled while there are errors. |
| 2 | `apps/portal-web/src/api/index.ts` | `api.designs.create(spec)` calls `http.post('/designs', { spec })`. |
| 3 | `apps/portal-web/src/api/client.ts` | The axios interceptor adds `Authorization: Bearer <token>` from sessionStorage. |
| 4 | nginx (prod) or the Vite proxy (dev) | `/api/*` is forwarded to the backend on port 4000. |
| 5 | `services/portal-api/src/app.ts` | Express runs `helmet`, `cors`, the JSON body parser and `pino-http` logging, then routes `/api/v1/designs` to `designsRouter`. The `authenticate` middleware runs first for every route except `/auth`. |
| 6 | `modules/designs/designs.routes.ts` | `requireRole('DESIGNER')` checks the role. `multer` accepts a file upload or a JSON body. The handler calls `designsService.create(...)`. |
| 7 | `modules/designs/designs.service.ts` | `governSpec()` parses the YAML and lints it with the active ruleset. If any violation has severity `error`, it throws `GovernanceViolation`, which returns HTTP 422 and stores nothing. |
| 8 | `modules/governance/ruleEngine.ts` + `rules.ts` | `@apidevtools/swagger-parser` checks the spec against the OpenAPI schema, then the 24 governance rules run. |
| 9 | `modules/designs/specParser.ts` | `summarizeSpec()` extracts the API name, version, consumer type, base path and the resource list. |
| 10 | `modules/designs/designs.repository.ts` | An `INSERT` into `api_designs` through the `pg` pool. |
| 11 | `modules/audit/audit.service.ts` | Writes a `DESIGN_CREATED` row to `audit_log`. |
| 12 | back in the browser | The page shows a success message and navigates to `/designs/:id`. |

Every other feature follows the same shape: **page → api function → route → service → repository / integration**.

---

## 4. Backend: startup and cross-cutting code

### 4.1 `src/server.ts` — process entry point
Runs once when the process starts:
1. `migrate()` applies any new SQL migration.
2. `createApp()` builds the Express app and starts listening on `config.port`.
3. `recoverInterruptedRuns()` resumes any provisioning run that a previous restart interrupted.
4. `startNotificationListener()` opens one Postgres `LISTEN portal_notifications` connection that feeds the live notification streams (section 5.11).
5. `startScheduler()` (`modules/scheduler.ts`) runs background jobs every 6 hours, the first one a minute after start: certificate expiry reminders and deleting usage events older than 180 days. A Postgres advisory lock makes sure only one instance runs them.
6. On `SIGTERM`/`SIGINT` it stops the scheduler and listener, then closes the HTTP server and the database pool (graceful shutdown, important on Cloud Run/Kubernetes).

### 4.2 `src/app.ts` — application assembly
Builds the middleware chain in this order:

```ts
app.use(helmet());                       // security headers
app.use(cors({ origin: config.corsOrigins }));
app.use(express.json({ limit: '2mb' }));  // body parser, spec size limit
app.use(pinoHttp({ logger }));            // structured request logs
app.get('/health', ...);                  // liveness probe, no auth

api.use('/auth', authRouter);             // public: login
api.use(authenticate);                    // everything below needs a JWT
api.use('/users', usersRouter); ...       // feature routers
app.use('/api/v1', api);
app.use(notFoundHandler); app.use(errorHandler);
```

It also imports `devRequest.workflow` and `onboarding.workflow`. Those files *register themselves* with the provisioning engine when imported (section 6.1).

### 4.3 `src/config/index.ts` — configuration
* `dotenv/config` loads `.env` into `process.env`.
* A **zod** schema (`EnvSchema`) validates every variable and gives it a type and a default. A missing `JWT_SECRET` or `DATABASE_URL` stops the process at boot with a clear message, not later at runtime.
* It exports one typed `config` object grouped by concern: `config.apigee.org`, `config.github.token`, `config.jenkins.url`, and so on.
* `config.mockIntegrations` is `true` when `INTEGRATIONS_MODE=mock`, and every integration client checks it.

### 4.4 `src/common/`
| File | Purpose |
|---|---|
| `errors.ts` | `AppError(status, code, message, details)` plus helpers: `BadRequest`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `InvalidState`, `GovernanceViolation` (422). Services throw these; the error handler turns them into JSON. |
| `http.ts` | `asyncHandler` passes rejected promises to Express's error middleware. `validateBody(schema)` validates `req.body` with zod and replaces it with the parsed value. `param(req, name)` reads a path parameter safely. |
| `logger.ts` | A shared **pino** logger. `redact` masks `authorization` headers, passwords, client secrets and tokens in every log line. |

### 4.5 `src/middleware/`
| File | Purpose |
|---|---|
| `auth.ts` | `signToken(user)` creates a JWT (issuer `api-dev-portal`, default lifetime 8 h). `authenticate` verifies the `Bearer` token, then loads the user from the `users` table and sets `req.user` with the current roles: a user an admin disabled is refused on the next request (their open notification stream is closed too), and a role change applies at once, not when the token expires. `requireRole(...roles)` lets the request through if the user has any of the listed roles; ADMIN always passes. `hasRole()` is the same check for use inside services. This is the extension point for corporate SSO (OIDC). |
| `errorHandler.ts` | Turns an `AppError` into `{ code, message, details }` with the right HTTP status. Any other error is logged and returned as a generic 500, so stack traces never reach the client. |

### 4.6 `src/db/`
| File | Purpose |
|---|---|
| `pool.ts` | One `pg.Pool` (10 connections). Helpers: `query<T>()` returns rows, `queryOne<T>()` returns the first row or null, `withTx(fn)` wraps a transaction (BEGIN/COMMIT/ROLLBACK). |
| `migrate.ts` | A forward-only migration runner. Applies `migrations/*.sql` in name order, records each in `schema_migrations`, and runs each file inside a transaction. |
| `migrations/001_init.sql` | Full schema: `users`, `rulesets`, `doc_templates`, `api_designs`, `design_reviews`, `dev_requests`, `dev_reviews`, `provisioning_runs`, `provisioning_steps`, `onboarding_requests`, `consumer_credentials`, `api_deployments`, `notifications`, `audit_log`. Uses `pgcrypto` for `gen_random_uuid()`, `jsonb` for flexible documents (spec, config, lint report), and `text[]` for roles and product lists. |
| `seed.ts` | Creates one demo user per role (password `Portal@12345`, hashed with bcrypt) and the default ruleset with every rule at its default severity. |

### 4.7 `src/types/domain.ts`
Shared vocabulary: `ROLES`, `CONSUMER_TYPES`, status unions (`DesignStatus`, `DevRequestStatus`, `OnboardingStatus`), `AuthUser`, `ApiResource`, `LintViolation` and `LintReport`.

---

## 5. Backend: feature modules (`src/modules/`)

The convention in every module:

* `*.routes.ts` handles HTTP only: role check, body validation, then a call to the service.
* `*.service.ts` holds business rules, state transitions, notifications and audit.
* `*.repository.ts` holds SQL only.

### 5.1 `auth/` and `users/`
* `auth.routes.ts`: `POST /auth/login` checks the bcrypt hash and returns `{ token, user }`. **express-rate-limit** allows 20 attempts per 15 minutes. Failed logins are audited. `GET /auth/me` returns the current user.
* `users.routes.ts`: list users, optionally by role (the approver's "assign developer" picker uses this), and create or update users (ADMIN only). Passwords are hashed with bcrypt at cost 12.

### 5.2 `governance/` — the design rule engine
| File | Role |
|---|---|
| `rules.ts` | The **rule catalogue**. Each rule has `id`, `category`, `description`, `guideline` (the section in docs/04 or docs/06), `defaultSeverity` and a `check(ctx)` function that returns violations. `buildContext(doc)` flattens all operations into `{ path, verb, op }`. `resolveRef()` follows local `$ref` pointers. |
| `ruleEngine.ts` | `parseSpec(text)` parses YAML with the **yaml** library. `lintSpec(doc, overrides)` runs **swagger-parser** validation first (structural errors become `OAS-SCHEMA`; external `$ref`s are reported by `externalRefs.ts` and never opened), then every enabled rule with its configured severity. The report is `valid: false` when any `error` exists. `describeRules()` lists the rules for the UI. |
| `governance.service.ts` | Reads the active ruleset from the `rulesets` table. Publishing creates a new version and makes it the only active one. |
| `governance.routes.ts` | `POST /governance/lint` (live check, nothing stored), `GET /governance/rules`, `GET/POST /governance/rulesets` (APPROVER/SECURITY), and `GET /governance/spectral` (the active ruleset as a `.spectral.yaml` download). |
| `scorecard.ts` | `scoreSpec(doc, overrides)` turns a lint report into a **quality grade**: each category (security 40 %, design 35 %, documentation 25 %) starts at 100 and loses 15 per error, 5 per warning, 1 per info (a rule counts at most 3 times). Grades A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 40, else E. Used by the catalog. |
| `spectralExport.ts` | `toSpectralYaml(overrides)` maps portal rules to Spectral rules using **core functions only** (`truthy`, `pattern`, `schema`, …), so the file works in IDEs, CI and Apigee API hub. Rules that need code (`portalOnlyRules()`) are listed in the file header; the portal lint stays the gate. |

Rule groups: structure (`OAS-001`), metadata (`INFO-001/002`), servers (`SRV-001/002`), paths (`PATH-001..003`), operations (`OP-001..004`), headers (`HDR-001/002`), responses (`RESP-001..004`), schemas (`SCHEMA-001..003`), pagination (`PAG-001`), security (`SEC-001..006`).

### 5.3 `designs/` — API design lifecycle
* `specParser.ts` → `summarizeSpec(doc)` returns a `SpecSummary`: `name` (from `x-api-metadata.apiName`), `version`, `majorVersion` (`v1`), `consumerType`, `mtlsRequired`, `basePath` (from the server URL), `backend` (from `x-backend`), `securitySchemes`, and `resources`. Each resource lists its path, verb, operationId, scopes, parameters, request body and responses. The Confluence pages, the developer form pre-fill and the API product all use this one summary.
* `designs.service.ts` implements the state machine:
  * `create` / `updateSpec` call `governSpec()`, which blocks on errors. The name and version cannot change on an existing design.
  * `submit` requires a product owner, re-lints with the current ruleset, sets status `SUBMITTED` and notifies all APPROVERs, the product owner and, when a security review is required (Confidential / Restricted / partner / external), SECURITY. No Confluence pages are created here (the reviewer uses `confluencePreview`).
  * `securityReview` records Cleared or Concerns (DPO reference required for RESTRICTED). `review` requires the design to be SUBMITTED, blocks self-review (segregation of duties), requires comments unless approving, refuses approval while a required security review is missing or has concerns, and notifies the owner.
  * `publish` creates the Confluence design pages and/or a developer-portal publishing request (a PUBLISHER approves it). `deprecate`, `remindConsumers` and `retire` handle the API lifecycle (`lifecycle.rules.ts`).
  * `assign` works only on APPROVED designs. It creates a `dev_requests` row and notifies the developer.
* `designs.routes.ts`: `multer` with a 2 MB limit accepts multipart uploads; JSON `{ spec }` also works.

### 5.4 `confluence/` — documentation generation
Two sets of pages in two folders: `DESIGN` (what was agreed) and `DEVELOPER` (what was built). Details: [Guide 41](41-confluence-pages-standard-contract-framework.md).
* `confluence.templates.ts`: `loadTemplate(key)` looks in the `doc_templates` table first (templates edited in the portal) and otherwise reads `templates/confluence/<design|developer>/<page>.hbs`.
* `confluence.context.ts`: `designContext(doc)` collects what the design templates need (spec, resources with field mapping, samples and errors); `developerContext(doc, cfg, …)` reads steps, policies, shared flows and KVM names from the generated proxy bundle.
* `renderDesignPages()` and `renderDeveloperPages()` return the page tree, with **one mediation page per resource**.
* `confluence.publish.ts` creates or updates each page in its folder; `confluence.merge.ts` merges the new content with what people changed (three-way merge, people's text is never overwritten).
* **Handlebars** helpers: `fill` (a place people complete), `valueOr`, `code`, `yesNo`, `eq`, `join`, `inc` (1-based numbering), `or`.

### 5.5 `devrequests/` — development requests
* `devRequest.schema.ts` is the central model of what a developer provides. Its **zod** sub-schemas are `ResourceConfig`, `ConsumerConfig`, `KvmConfig`, security, traffic, cors, ipAllowlist, threatProtection, target, sharedFlows and product. `superRefine` adds the governance rules that span fields:
  * EXTERNAL/PARTNER ⇒ mTLS required, auth must be `OAUTH2_CC`, and each consumer needs a certificate fingerprint.
  * BROWSER_APP ⇒ `OAUTH2_AUTHCODE_JWT`, CORS enabled with explicit origins, no `*`.
  * JWT auth ⇒ issuer, audience and JWKS URI required. Southbound TLS is mandatory. Backend auth from a KVM needs the KVM name. Secret entries need an encrypted KVM.
  * `normalizeConfig()` cleans form input: empty strings are removed, a quota override without a limit is dropped, southbound mTLS without a keystore is dropped, and the JWT block is dropped for non-JWT auth.
* `devRequests.service.ts`:
  * `prefill()` builds a ready-made configuration from the approved YAML: proxy name `{api}-v1`, base path, resources, scopes, target from `x-backend`, and product name.
  * `saveDraft()` stores the configuration without strict checks. Only the assignee can save.
  * `validate()` runs the schema, checks that resources exist in the approved spec and that the consumer type matches, then does a **generator dry run** to catch problems before submission.
  * `submit()` validates, **moves secret KVM values into Secret Manager** (keeping only a reference), sets SUBMITTED and notifies REVIEWERs.
  * `review()` blocks self-review and requires every checklist item before approval. On approval it calls `createRun('DEV_REQUEST')` and `startRun()` and sets PROVISIONING.
  * `retry()` resumes a failed run.

### 5.6 `generator/` — Apigee artifact generation (pure functions)
| File | Role |
|---|---|
| `flowPlan.ts` | **The single source of truth for policy order.** `buildFlowPlan(cfg)` returns the ordered steps for proxy PreFlow, PostFlow, target PreFlow and target PostFlow. Both the XML generator and the Confluence Mediation pages use it, so documentation and implementation never drift. `defaultConfigForDesign()` supplies sensible security defaults at design time. |
| `policies.ts` | One XML template function per Apigee policy: AssignMessage (correlation id, remove auth headers, security headers, errors), CORS, AccessControl, RaiseFault, SpikeArrest, OAuthV2 VerifyAccessToken, VerifyAPIKey, VerifyJWT, Quota, JSONThreatProtection, OASValidation, FlowCallout, KeyValueMapOperations, BasicAuthentication. |
| `proxyGenerator.ts` | Builds the `apiproxy/` bundle: descriptor, `proxies/default.xml` (PreFlow, one conditional flow per operation sorted most-specific first, a catch-all NotFound flow, DefaultFaultRule, base path, CORS preflight route), `targets/default.xml` (TargetServer load balancer, timeouts, Google auth, `FC-TargetResponse-<endpoint>` that checks the backend's answer – Guide 39), all policy files, and the approved spec under `resources/oas/spec.yaml` for OASValidation. |
| `configGenerator.ts` | Target server JSON, KVM JSON (secrets written only as `valueFrom.secretManager` references), API product payload (operations built from enabled resources), app manifests (metadata, no credentials), and scaffolds for new shared flows. |
| `readmeGenerator.ts` | The per-proxy `README.md` for developers: resources, pipeline tables, how to call the API, workflow and Jenkins jobs. |
| `xml.ts` | `esc()` for XML escaping, `step()`/`steps()` for `<Step>` markup, `toMatchPath()` to turn `/accounts/{id}` into `/accounts/*`. |
| `index.ts` | `generateAll()` returns every file for one commit. |

### 5.7 `provisioning/` — automation engine and workflows
Explained in section 6.

### 5.8 `onboarding/`
* `certificate.ts` → `inspectClientCert(pem)` uses Node's built-in `crypto.X509Certificate`. It rejects expired, not-yet-valid and CA certificates, RSA keys under 2048 bits, and validity over 825 days. It returns the SHA-256 fingerprint, subject and expiry.
* `onboarding.service.ts`: the zod schema `OnboardingInput` requires a certificate for external/partner consumers, and redirect URIs plus origins for browser apps (https only). `availableProducts()` lists only products deployed through the portal. `create()` asks `approval.rules.ts` which approval steps the request needs (product owner / Security / standard review, by data classification and consumer type) and stores them in `onboarding_approvals`. `review()` lets each approver decide one step (segregation of duties) and starts the ONBOARDING workflow when every step is approved.
* `onboarding.routes.ts`: list products, inspect a certificate, create, list, get, review and retry.

### 5.9 `catalog/` and `credentials/`
* `catalog.routes.ts`: approved designs joined with `api_deployments`, with search and domain filters. The detail endpoint rewrites the spec's `servers` to the **gateway** URLs so the docs show how consumers really call the API.
  * Every list entry carries `scorecard: { overall, grade }`; the detail adds the full scorecard. Scores are cached per publication and ruleset version.
  * `GET /catalog/:id/versions` returns every published version with a changelog against the previous one (`changelog.ts` → `diffSpecs`: added, removed and changed operations, and **breaking** changes such as removed operations, new required parameters or fields, removed response codes).
  * `GET /catalog/:id/markdown` and `GET /catalog/llms.txt` (`markdown.ts`) give the docs as Markdown for people and AI assistants. Both honour the caller's audience, like the catalog itself.
* `credentials.routes.ts`:
  * `mine` lists your credentials.
  * `reveal` returns the secret from Secret Manager to its owner and is audited.
  * `sandbox-invoke` calls the sandbox gateway for you. The host is fixed and the path must start with a base path of your products (SSRF protection). It fetches an OAuth token with your client ID and secret when needed.
  * `rotate`, `revoke` and `DELETE /:id/app` call `credentials.service.ts`. Rotate stores the new secret in Secret Manager first, then adds a key to the same Apigee app (`apigeeClient.createAppKey`). Reveal and sandbox-invoke refuse non-active credentials.
* `selfservice.rules.ts`: pure rules (who may manage a credential, never revoke the last key, at most two active keys, who decides quota and renewals, the fingerprint list during the overlap). Tested in `tests/selfservice.test.ts`.
* `certReminders.ts`: `sendCertificateReminders()` (run by the scheduler) notifies the owner of a partner certificate 30, 14 and 7 days before expiry and once it has expired. The `cert_expiry_reminders` table (key: credential, fingerprint, threshold) makes each reminder go out once, also after a renewal changes the fingerprint.
* `changeRequests.service.ts` / `changeRequests.routes.ts` (`/consumer-requests`): quota requests (decided by the API's product owner; the API team applies the limit) and certificate renewals (decided by Security; approval starts the CERT_RENEWAL run). Approving a renewal is refused until `APIGEE_CERT_BINDING_MULTI=true`.

### 5.10 `specgen/` — YAML generator (designer only)
Designers upload requirement documents and target specifications. The portal generates one governed OpenAPI YAML per integration point, as a standard or a pass-through API.

How a job decides what to build (`planner.ts#matchDocuments`): every target specification becomes one API with exactly the target's operations; the documents add requirement ids and descriptions to it. An integration point without a target specification is built from the documents – for a standard API only after the designer confirmed its resources (`AWAITING_CONFIRMATION` → `POST /confirm` → run `SPEC_BUILD`), for a pass-through API not at all (open question).

| File | Role |
|---|---|
| `specgen.schema.ts` | zod schemas: `ResourcePlan` (confirmed resources), `GenerationInput` (build type, consumer type, classification, contact, gateway host, version, IdP URLs) and the **Blueprint** (APIs → resources → entity fields → operations with source refs) |
| `documentExtractor.ts` | Text extraction: **pdf-parse** (PDF), **mammoth** (DOCX), UTF-8 (TXT, MD, CSV, YAML, JSON). Limits: 10 files of 10 MB each. |
| `targetSpec.ts` | Reads a target specification into the `TargetApi` model: OpenAPI 3.0 / 3.1 and Swagger 2.0 (schemas converted to 3.0, external `$ref`s refused, credential headers dropped, version prefix moved to the base path) or an API document (`findOperations`, structure of JSON samples – never the values) |
| `planner.ts` | Matches documents and targets (same host or a common word in the name), lists the resources to confirm (`planOf`) and applies the designer's list (`applyPlan`) |
| `targetBuilder.ts` | `buildFromTarget`: one operation per target operation, pass-through or standard; markers `x-target-operation`, `x-target-name`, `x-target-schema`; `coverageOf` compares a YAML with the target |
| `dataGovernance.ts` | F3 for every generated YAML: `x-pii` / `x-data-term` from the field catalogue, classification raised, personal data sent to partner / public consumers as open question |
| `../governance/passThrough.ts` | Naming errors on the target's own paths and schemas are warnings in pass-through APIs (used by `ruleEngine.ts`) |
| `analyzers/llmAnalyzer.ts` | Sends the documents to **Claude** through `@anthropic-ai/sdk` (streamed) and asks for the `submit_api_blueprint` tool call; also reads API documents of targets. Forced tool choice is not used: current models reject it. The result is validated against the Blueprint schema. |
| `analyzers/heuristicAnalyzer.ts` | Rule-based fallback that recognises `Integration point:`, `Entity:` plus field bullets, and `As a …, I want to …` user stories |
| `naming.ts` | kebab, camel, Pascal and UPPER_SNAKE conversion, plural and singular forms, verb-to-noun action segments, removal of vendor and tech words from API names |
| `specBuilder.ts` | **Deterministic** OpenAPI builder that enforces every guideline and the security model of the consumer type (mTLS + OAuth CC, PKCE, JWT or API key), whatever the analyzer returned |
| `specgen.service.ts` / `routes.ts` | Jobs, inspection of a target specification, preview and confirmation of the resources, edit and re-check, create design draft (calls `designsService.create`), retry. All routes use `requireRole('DESIGNER')`. |
| `provisioning/specGeneration.workflow.ts` | Steps: EXTRACT_TEXT → READ_TARGETS → ANALYZE_REQUIREMENTS → BUILD_SPECIFICATIONS → GOVERNANCE_CHECK, run on the durable engine; the run `SPEC_BUILD` has the last two, after a confirmation |

### 5.11 `admin/`, `notifications/`, `audit/`
* `admin.routes.ts`: list and save documentation templates (upsert into `doc_templates`), view the audit log, list notifications and mark them read.
* `notification.service.ts`: `notify(userId, …)` writes an in-app notification and sends an email through **nodemailer**. In mock mode, or without SMTP, it only logs. `notifyRole(role, …)` notifies everyone with a role.
* `notification.stream.ts`: `GET /notifications/stream` is a **Server-Sent Events** stream. `notify()` and `markRead()` call `signalUser()`, which does `pg_notify('portal_notifications', userId)`; every instance listens and pushes `event: notifications` to that user's open streams, so it works with several replicas. A heartbeat every 25 s keeps proxies from closing the stream; `X-Accel-Buffering: no` stops nginx from buffering it.
* `audit.service.ts`: `audit(actor, action, entityType, entityId, details)`. A failed audit write is logged but never breaks the business action.

### 5.12 `analytics/` — portal usage
* `POST /analytics/events` (any signed-in user): batches of 1–20 events of kind `PAGE_VIEW`, `API_VIEW` or `SEARCH`. Ids in paths are replaced with `:id` (`normalisePath`) so no record ids are stored; the user id is kept for active-user counts.
* `GET /analytics/summary?days=7|30|90` (ADMIN): totals, daily active users, top pages and APIs, top searches, **searches without results**, and the onboarding funnel (API viewed → access requested → approved → active).
* Events live in `portal_events` (migration `008_portal_insights.sql`) and are deleted after 180 days by the scheduler.

### 5.13 `journey/` — API lifecycle tracker
The whole life of one API design as a graph (the model of a git commit graph): what happened, where it is stopped now, who has to act, and where the work goes back to when it is rejected. No new tables: everything is derived from existing data.
* `journey.rules.ts` — pure `buildJourney(facts)` (unit-tested). Returns nodes in display order (history by time, then the open steps). Each node has a `lane` (`design` trunk; `dev-<id>` per development request; `publishing`; `onb-<id>` per consumer onboarding; `…-rework-N` rework branches), a `state` (`done`, `changes`, `rejected`, `failed`, `current`, `pending`), the actor and role, `waitingOn` (the people who can act: the named assignee, or every active holder of the role), `onReject` (where a rejection sends the work) and `from` (fork and merge edges from another lane). Also `waiting` (what is waiting now; kind `action` / `rework` / `failure` / `automation`), `milestones`, `phase` (DESIGN, BUILD, LIVE, REJECTED, DEPRECATED, RETIRED), `headline` and `blocked`.
* `journey.service.ts` — `loadJourneys(designId?)`: a fixed number of bulk queries (designs, users with their roles, design reviews, development requests and reviews, publications, deployments, failed provisioning steps, onboarding requests and approvals, and the audit events `DESIGN_SUBMITTED`, `DESIGN_PUBLISHED`, `DEV_REQUEST_SUBMITTED`, `PROVISIONING_FAILED` / `RETRY` / `SUCCEEDED`) mapped into facts.
* `journey.routes.ts` — `GET /journey` (summaries without nodes, newest activity first) and `GET /journey/:designId`; staff roles only (DESIGNER, APPROVER, SECURITY, DEVELOPER, REVIEWER, PRODUCT_OWNER, PUBLISHER, ADMIN).

---

## 6. Backend: provisioning engine and integrations

### 6.1 `provisioning/engine.ts` — durable step runner
Core idea: an automation is a list of **steps**, each saved in the database, so a crash or a failed step never loses progress.

```ts
interface StepDef {
  key: string; title: string;
  skip?: (ctx) => boolean | Promise<boolean>;   // returns true -> status SKIPPED
  run:   (ctx) => Promise<Record<string, any> | void>; // output merged into ctx.vars
}
interface Workflow { kind; steps: StepDef[]; onSuccess(ctx); onFailure(ctx, err); }
```

* `registerWorkflow(w)` is called by each workflow file when it is imported.
* `createRun(kind, subjectId)` inserts one `provisioning_runs` row and one `provisioning_steps` row per step (PENDING).
* `startRun(runId)` starts the run in the background.
* `executeRun(runId)`:
  1. **Claims** the run with `UPDATE … SET status='RUNNING' WHERE status IN ('PENDING','FAILED')`, so two processes can never run it at the same time.
  2. Skips steps already SUCCEEDED or SKIPPED (this is what makes retry resume).
  3. Runs each step: sets RUNNING, then SUCCEEDED with its output, or FAILED with the error (including the external API response body).
  4. Saves `ctx.vars` after every step. Later steps read values such as `apps[].clientId` or `commitSha` from it.
  5. Calls `onSuccess` or `onFailure` (status change, audit, notification).
  6. On failure it also calls `alertFailedRun()`: one structured log line with `alert: "provisioning_failed"` (kind, subject, run, step, error) for a Cloud Monitoring log-based alert, and an in-app + e-mail notification to every ADMIN with a link to the request (`RUN_LINKS`).
* `recoverInterruptedRuns()`: on boot, runs stuck in RUNNING are marked FAILED and resumed.

### 6.2 `provisioning/devRequest.workflow.ts`
Every step calls `load(ctx)` to read the development request, the design and the validated configuration fresh from the database.

| Step key | What it does | Client used |
|---|---|---|
| VALIDATE | Design still APPROVED | DB |
| APIGEE_DEVELOPERS | Ensure the developer (email) or AppGroup exists | apigeeClient |
| APIGEE_APPS | Ensure the app, store the secret in Secret Manager, insert `consumer_credentials`, keep `apps[]` with client IDs in the run variables | apigeeClient, secretService |
| GENERATE_ARTIFACTS | `generateAll()` and record the file manifest | generator |
| GIT_COMMIT | One commit on `portal/<proxy>` | githubClient |
| JENKINS_PIPELINES | Upsert jobs for the target server, KVM (only if new and the job is missing), shared flows and proxy | jenkinsClient |
| DEPLOY_TARGET_SERVER / DEPLOY_KVMS / DEPLOY_SHARED_FLOWS | Trigger and wait. Each is skipped when not needed. | jenkinsClient |
| DEPLOY_PROXY | Trigger and wait, then read the deployed revision | jenkinsClient, apigeeClient |
| APIGEE_PRODUCT | Create or update the product | apigeeClient |
| GRANT_PRODUCT_ACCESS | Add the product to each app key | apigeeClient |
| CONFLUENCE_UPDATE | Publish the developer pages (skipped when the design pages were not published) | confluenceService |
| RECORD_DEPLOYMENT | Upsert `api_deployments` and open the pull request | DB, githubClient |

`onSuccess` sets DEPLOYED_DEV and notifies the developer; `onFailure` sets FAILED and notifies.

### 6.3 `provisioning/onboarding.workflow.ts`
REGISTER_CLIENT_CERT (commit the PEM and run the `apigee-truststore` job; skipped without a certificate) → APIGEE_OWNER (AppGroup for external/partner, otherwise developer) → APIGEE_APP (attributes: `certFingerprint`, `allowedOrigins`, `ipAllowlist`) → GRANT_PRODUCTS → STORE_CREDENTIALS. On success the status is ACTIVE.

### 6.3a `provisioning/certRenewal.workflow.ts`
CERT_RENEWAL: TRUSTSTORE_ADD (commit the current certificate as `<app>.pem` and the new one as `<app>-renewal.pem`, run `apigee-truststore`) → APP_BOTH_FINGERPRINTS (app attribute `certFingerprint` = "old,new"). Status OVERLAP.
CERT_RENEWAL_FINISH (started by the consumer's **Finish renewal**): APP_NEW_FINGERPRINT → TRUSTSTORE_REMOVE_OLD (`<app>.pem` = new certificate, delete `<app>-renewal.pem`, rerun the job). Status COMPLETED. A failure sets FAILED; Security can retry.

### 6.4 `src/integrations/` — external system clients
Every client follows the same pattern: **if `config.mockIntegrations`, log and return realistic fake data; otherwise call the real API.** Every method is idempotent (check, then create or update).

| Client | Library | Key methods |
|---|---|---|
| `apigee/apigee.client.ts` | axios + google-auth-library | `ensureDeveloper`, `ensureAppGroup`, `ensureApp`, `addProductsToAppKey`, `upsertProduct`, `listProducts`, `getProxyDeployment`. An axios interceptor adds a fresh Google access token to every request. |
| `github/github.client.ts` | @octokit/rest | `commitFiles(branch, files, msg)` uses the Git Data API: get or create the branch, create a tree with all files, create a commit, move the ref. It is a no-op when the tree is unchanged. `ensurePullRequest()`. |
| `jenkins/jenkins.client.ts` | axios | `jobExists`, `upsertJob` (builds a Pipeline-from-SCM `config.xml` with string parameters and `ci/Jenkinsfile.<kind>`), `runAndWait` (`buildWithParameters` → follow the queue item → poll the build until it has a result, with a timeout). |
| `confluence/confluence.client.ts` | axios | `getPage`, `findByTitle`, `createPage`, `updatePage` (PUT with version + 1; `PageChangedError` when somebody saved the page in between). Basic auth or bearer token. |
| `secrets/secret.service.ts` | axios + google-auth-library | `put(secretId, value)` creates the secret if needed and adds a version, returning the version resource name. `get(ref)` reads it. |

### 6.5 Tests (`services/portal-api/tests/`)
* `governance.test.ts`: the reference spec passes, a broken spec fails with the expected rule IDs, and severity overrides apply.
* `generator.test.ts`: a partner configuration generates every expected file, every `<Step>` has a matching policy file, KVM secrets appear only as references, and a partner configuration without mTLS is rejected.
* `insights.test.ts`: scorecard grades, the Spectral export (every rule mapped or listed as portal-only, valid regexes), the version changelog and breaking changes, Markdown/llms.txt, certificate reminder thresholds, and analytics path normalisation.
* `journey.test.ts`: the lifecycle tracker — open step and who it waits on for every status, rework branches that merge back at the resubmission, failed deployment → retry, rejected publishing, consumer approvals, deprecation and retirement, time order, and every branch starting from a node of another lane.
* Browser tests live in the frontend: `apps/portal-web/e2e/` (section 10.2).

---

## 7. Backend libraries explained

### 7.1 Runtime dependencies

| Library | Version | What it is | Where / why it is used |
|---|---|---|---|
| **express** | ^4.21 | Minimal HTTP framework for Node.js | Routing and middleware (`app.ts`, every `*.routes.ts`). Chosen because it is the most widely known option and simple to extend. |
| **cors** | ^2.8 | CORS middleware for Express | Allows only the portal origin(s) from `CORS_ORIGINS` to call the API from a browser. |
| **helmet** | ^8.0 | Sets secure HTTP response headers | Adds X-Content-Type-Options, HSTS, frameguard and more on every response. |
| **express-rate-limit** | ^7.5 | Request rate limiting | Brute-force protection on `/auth/login`. |
| **pg** | ^8.13 | PostgreSQL client (node-postgres) | Connection pool and parameterised queries in `db/pool.ts`. Plain SQL, no ORM, so the queries stay explicit and easy to tune. |
| **zod** | ^3.24 | Schema declaration and validation with TypeScript type inference | Environment config, every request body (`validateBody`), the development-request model with cross-field governance rules, and the onboarding input. One schema gives both runtime validation and the static type (`z.infer`). |
| **jsonwebtoken** | ^9.0 | Creates and verifies JWTs | Portal session tokens (`middleware/auth.ts`). |
| **bcryptjs** | ^2.4 | Password hashing (pure JS bcrypt) | Local login passwords (`auth.routes.ts`, `users.routes.ts`, `seed.ts`). The pure-JS build needs no native compilation in Docker. |
| **yaml** | ^2.6 | YAML 1.2 parser and stringifier | Parses uploaded OpenAPI YAML (`ruleEngine.ts`) and writes the spec into the proxy bundle (`proxyGenerator.ts`). |
| **@apidevtools/swagger-parser** | ^10.1 | OpenAPI/Swagger validator and dereferencer | Checks the spec against the official OpenAPI schema before the governance rules run. |
| **multer** | ^1.4 | multipart/form-data parser | YAML file uploads in `designs.routes.ts` (in memory, 2 MB limit). |
| **handlebars** | ^4.7 | Logic-light templating engine | Renders the Confluence pages from governance-owned templates. Values are HTML-escaped by default, which protects the previews. |
| **axios** | ^1.7 (1.23 installed) | Promise-based HTTP client | Apigee, Jenkins, Confluence, Secret Manager and sandbox calls. Interceptors handle auth headers. |
| **google-auth-library** | ^9.15 | Google OAuth2 / service-account authentication | Gets access tokens for the Apigee Management API and Secret Manager from a service account key or Workload Identity. |
| **@octokit/rest** | ^21.0 | Official GitHub REST client | Branch, tree, commit and pull-request operations in `github.client.ts`. Works with GitHub Enterprise through `baseUrl`. |
| **nodemailer** | ^6.9 | Sends email over SMTP | Workflow notification emails (`notification.service.ts`). |
| **pino** | ^9.5 | Fast JSON logger | Application logging with secret redaction (`common/logger.ts`). JSON lines go straight into Cloud Logging. |
| **pino-http** | ^10.3 | HTTP request logging for pino | Logs every request with method, URL, status and duration. Skips `/health`. |
| **dotenv** | ^16.4 | Loads `.env` files | Local development configuration (`config/index.ts`). |
| **@anthropic-ai/sdk** | 0.x | Official Anthropic API client | YAML generator AI analyzer (`llmAnalyzer.ts`): Messages API with a tool call, validated with zod |
| **pdf-parse** | ^1.1 | PDF text extraction | Requirement documents in PDF (`documentExtractor.ts`) |
| **mammoth** | ^1.8 | DOCX to text/HTML converter | Requirement documents in Word format (`documentExtractor.ts`) |

### 7.2 Built-in Node.js modules used
| Module | Use |
|---|---|
| `node:crypto` | `X509Certificate` for client certificate inspection; `randomBytes` and `createHash` for mock credentials and mock commit SHAs |
| `node:fs`, `node:path` | Reading SQL migrations and Handlebars templates |

### 7.3 Development dependencies
| Library | Purpose |
|---|---|
| **typescript** ^5.7 | Compiler and type checker (`npm run build`, `npm run lint` = `tsc --noEmit`) |
| **tsx** ^4.19 | Runs TypeScript directly with hot reload (`npm run dev`, `migrate`, `seed`) |
| **vitest** ^2.1 | Unit test runner (`npm test`) |
| **@types/*** (express, node, pg, jsonwebtoken, bcryptjs, multer, nodemailer, cors) | Type definitions for JavaScript libraries |

---

## 8. Frontend: structure and core plumbing

### 8.1 `src/main.tsx` — providers
The app is wrapped in providers, from the outside in:

```tsx
<ThemeModeProvider>                 // light/dark Ant Design theme (src/theme/ThemeMode.tsx)
  <AntApp>                          // context for message/modal/notification hooks
    <QueryClientProvider>           // TanStack Query cache (retry 1, no refetch on focus)
      <BrowserRouter>               // React Router history
        <AuthProvider>              // current user + login/logout
          <App/>
```

`main.tsx` also loads the bundled **Inter** font (`@fontsource-variable/inter`, no Google Fonts call) and `theme/global.css` (empty states, minimum 24 px click targets).

### 8.2 `src/App.tsx` — route table
* Every page except the login page is loaded with `React.lazy`, so each page is its own JavaScript file and the first load stays small (Swagger UI and Monaco only load on the pages that use them). `<Suspense fallback={<PageLoading/>}>` shows a spinner meanwhile.
* `/login` is public.
* Every other route is nested under `<RequireAuth><AppLayout/></RequireAuth>`, so the layout (menu and header) wraps each page through `<Outlet/>`.
* Role-restricted pages are wrapped in `<RequireRole roles={[…]}>`. For example `designs/new` requires DESIGNER and `admin/users` requires ADMIN.
* Unknown paths redirect to `/`.

### 8.3 `src/auth/`
* `AuthContext.tsx`:
  * On load, if a token is in `sessionStorage`, it calls `/auth/me` to restore the user.
  * `login()` stores the token. `logout()` clears it.
  * `hasRole(...roles)` mirrors the backend rule: ADMIN always passes.
  * `sessionStorage` is used so the token disappears when the tab closes.
  * `tabSession.ts`: a new tab ("Open link in new tab", Ctrl+click) has an empty `sessionStorage`, so it asks the open portal tabs for the token over a `BroadcastChannel` (same origin only). Each tab can use its own account: the new tab takes the account of the tab used last (the one the link was clicked in). **Sign out** signs out every tab of the same account (tabs with another account stay signed in); **Switch account** signs out only its own tab. Live notifications hold one stream per account (`useNotificationStream`: Web Lock and channel named per user id). Once all portal tabs are closed the next tab needs a new sign-in.
* `RequireRole.tsx`: `RequireAuth` shows a spinner while loading and redirects to `/login` (remembering where you came from). `RequireRole` shows a 403 result page.

### 8.4 `src/api/` — the data layer
* `client.ts`: a shared **axios** instance with `baseURL: '/api/v1'`.
  * A request interceptor adds the Bearer token.
  * A response interceptor sends you to `/login` on a 401.
  * `errorBody(e)` and `errorMessage(e)` pull the backend's `{ code, message, details }`.
* `index.ts`: one typed function per backend endpoint, grouped as `api.designs.*`, `api.devRequests.*`, `api.onboarding.*` and so on. **Pages never call axios directly**, so endpoint changes happen in one place.

### 8.5 `src/layout/AppLayout.tsx`
* A Google Cloud console–style shell (same design as the aamp control center), styled in `AppLayout.css`: a light-blue frame holds the top bar and the side menu, and each page sits in a white rounded panel that scrolls on its own.
* The side menu is built from the `NAV` config (lucide icons). Items carry optional `roles` and are hidden when the user lacks them. The menu starts with a product row, as the console shows "Apigee" above its menu: the product mark (`src/brand/ProductMark.tsx`) and "API Developer Portal" (links to the dashboard), then a panel button with the tooltip "Toggle API Developer Portal navigation menu". That button and the ☰ in the top bar switch between the full menu (288 px) and an icon-only rail (remembered in `localStorage`); at 900 px and below the menu is a drawer over the page.
* Menu items work like the Google Cloud console: hovering shows a **⋮** (More options) button with **Add to favorites**. Favorites are listed under **Portal favorites** at the top (page name, its section below, a blue star to remove it; the pencil reorders and removes). The last visited pages appear as **recent** pages in the search box. Both lists are kept in `localStorage` (favorites under `portal.pinnedPages`).
* Menu groups (Discover, Design governance, …) fold and unfold from their heading (tooltip "Collapse …" / "Expand …"; kept under `portal.foldedNavGroups`). The current page has a blue bar on its left edge.
* The top bar search (**/** or Ctrl/Cmd+K) finds pages the user can open and, from 2 characters, APIs, designs, development requests and onboarding requests by name (results grouped by type, Enter or the **Search** button opens the first). With an empty box it shows **Recently visited** pages and favorites. Searches are sent to usage analytics.
* The right side of the top bar follows the Cloud console. Icon buttons have navy name tooltips that include their shortcut.
  * **Notifications (G then N)**: the unread count shows in a green ring. The panel lists the latest five with a green, red or blue icon (done, problem, information; `notificationTone()`), the time as "2 hours ago", **Mark all read** and **View all notifications**.
  * **⋮ Settings and utilities (G then M)**: Appearance, Keyboard shortcuts, Guidelines & rules, Notification history, Integration health (admins) and About this portal.
  * **Account (G then A)**: the tooltip shows "Account: name (email)". The panel shows a large avatar, roles and team, shortcuts to the same settings, and **Switch account** (signs out this tab only and opens the login page with an empty e-mail; other tabs stay signed in) and **Sign out** (signs out this account in every tab).
* Dialogs and messages, in `src/layout/` with styles in `ConsoleDialogs.css`:
  * `AppearanceDialog.tsx` offers Light, Dark or **Same as device** (the default; follows the operating system's setting live).
  * `ShortcutsDialog.tsx` turns single shortcuts on and off (kept under `portal.shortcutsOff`).
  * `Snackbar.tsx` shows the bottom message "… preference saved".
* Keyboard shortcuts are defined once in `src/layout/shortcuts.ts` (`SHORTCUTS` and `useKeyboardShortcuts`). The keys are `?` `.` `/` `u`, plus `g` followed by `h` `c` `l` `n` `m` `a`. They are ignored while typing in a field, in the YAML editor and inside dialogs. Add one there and give it a handler in `AppLayout.tsx`.
* Browser tab titles read "Page – Section – Tech Marvaly API Portal" ("Details – …" on detail pages).
* While the session is checked on load, `ShellSkeleton.tsx` shows a grey outline of the shell with a spinner instead of a blank page.
* The notification bell is updated live by `useNotificationStream.ts` (an SSE stream read with `fetch`, so the token goes in a header; reconnects with back-off; a 2-minute poll is the fallback). The drop-down shows the latest five and has **Mark all read**.
* Accessibility: a "Skip to main content" link, `main#main-content`, visible focus rings, and breadcrumbs on detail pages.
* `src/analytics/track.ts` records page views (ids replaced with `:id`), API views and searches, and sends them in batches every 5 s or when the tab is hidden.
* The theme lives in `src/theme/ThemeMode.tsx`: mode `light`, `dark` or `system` (default; follows `prefers-color-scheme`), stored under `portal.theme`. It switches Ant Design's light/dark tokens for every page; the loading screen in `index.html` reads the same setting. The login page always stays light.

### 8.6 `src/components/`
| Component | Purpose |
|---|---|
| `common.tsx` | `StatusTag` (coloured status labels), `ConsumerTypeTag`, `fmtDate` (dayjs), `PageHeader` (title, subtitle, action buttons), `LintReportView` (blocking or success alert plus a sortable violations table) |
| `ProvisioningTimeline.tsx` | Vertical Ant Design `Steps` showing each automation step's status, time, attempts and error, plus a collapsible view of the run variables with clickable links (PR, commit, Jenkins builds, Confluence) |
| `SpecEditor.tsx` | Wrapper around the Monaco editor in YAML mode (optionally read-only); follows the dark theme |
| `feedback.tsx` | `EmptyState` (icon, text, action), and loading skeletons `ListSkeleton`, `CardGridSkeleton`, `StatSkeleton` |
| `journey/JourneyGraph.tsx` | The journey as an SVG lane graph like the VS Code Source Control graph: a column per lane (free columns are reused), straight lines within a lane, fork and merge curves for `from`; filled dot = done, ringed = waiting now, dashed = upcoming, red × = rejected or failed, amber ! = changes asked. Rows grow with their text, so the graph is drawn from measured row positions (`ResizeObserver`). Lane colours are validated colour-blind-safe slots with light and dark variants; every row also names its lane |
| `journey/JourneyView.tsx` | Loads `/journey/:designId` and shows the milestones, the **Waiting now** cards (who, for how long, where a rejection goes; "You" when it is waiting on you), a legend and the graph, with a "Show upcoming steps" switch. Refreshed every 60 s and whenever a live notification arrives |
| `../brand/` (`brand.ts`, `BrandMark.tsx`, `brand.css`) | Company and product names (`BRAND`: Tech Marvaly, API Developer Portal) and the Tech Marvaly logo mark as an inline SVG. The letters use `currentColor` (black in light mode, white in dark mode); the arcs and waves keep the brand blue and red, one step lighter in dark mode. Used in the header (24 px mark + "Tech Marvaly" in 18 px medium grey; the name hides below 360 px; the product name sits in the side menu's product row), on the login page (white badge on the blue panel, © footer) and in browser tab titles ("API Lifecycle – Discover – Tech Marvaly API Portal"). Static icons are in `public/`: `favicon.svg` (follows the system light/dark setting), `favicon-32.png`, `apple-touch-icon.png` and `logo.svg` (fixed colours, used by the loading screen in `index.html`) |

### 8.7 `src/types.ts`
TypeScript interfaces that mirror the backend responses: `User`, `Role`, `LintReport`, `Design`, `DesignSummary`, `DevRequest`, `ProvisioningRun`, `ProvisioningStep`, `ApiResource`.

### 8.8 How pages load and change data
* **Reading**: `useQuery({ queryKey, queryFn })`. Pages that show running automation pass `refetchInterval: q => q.state.data?.status === 'PROVISIONING' ? 3000 : false`, so they poll only while something is running.
* **Writing**: call `api.x.y()` inside `try/catch`, show `message.success` or `message.error`, then `queryClient.invalidateQueries(...)` to refresh.
* **Forms**: Ant Design `Form` with rules that mirror the backend zod rules. The server's answer is authoritative and its issues are shown verbatim.

---

## 9. Frontend: pages by functional area

| Area | Page file | What it does |
|---|---|---|
| Login | `pages/LoginPage.tsx` | Email and password form, error alert, redirect to the original page |
| Dashboard | `pages/DashboardPage.tsx` | Role-based **quick actions**, clickable KPI tiles (they open the list pre-filtered with `?status=`) plus a role-aware **work queue**: designs to review (APPROVER), rework (DESIGNER), dev reviews (REVIEWER), development tasks (DEVELOPER), security reviews of designs (SECURITY), onboarding approvals waiting for you (PRODUCT_OWNER / SECURITY / APPROVER); recent notifications |
| Catalog | `pages/catalog/CatalogPage.tsx` | Card grid of approved APIs with search and domain filter, quality grade on each card, skeletons and "Clear filters" empty state |
| | `pages/catalog/ApiDetailPage.tsx` | Swagger UI of the spec (with gateway URLs), overview, deployments table, **Request access** button that opens onboarding with the product pre-selected, **Download as Markdown**, and the tabs below |
| | `pages/catalog/TryItPanel.tsx` + `specSamples.ts` | "Code samples & try it": per operation a curl / JavaScript / Python / Java sample with the auth headers from the spec, an example (mock) response from the spec's examples or schema, and **Send in the sandbox** (opens the sandbox console pre-filled) |
| | `pages/catalog/Scorecard.tsx` | "Quality" tab: overall grade, per-category bars and the top findings; `ScoreBadge` for cards and titles |
| | `pages/catalog/VersionsPanel.tsx` | "Versions & changes" tab: timeline of published versions with added, removed, changed and breaking changes |
| Lifecycle (staff) | `pages/lifecycle/LifecyclePage.tsx` | **API Lifecycle**: every API with its phase, what it is waiting on and who, for how long, and milestone progress; filters Waiting on me / Blocked / In progress / Live / All and search by API or person. On wide screens the selected API's journey (`JourneyView`) is shown beside the list; on narrow screens it opens on its own page (`/lifecycle/:designId`) |
| Analytics (ADMIN) | `pages/admin/AnalyticsPage.tsx` | Portal usage: totals, daily active users (chart or table), onboarding funnel, top APIs and pages, searches without results; 7/30/90 days |
| Guidelines | `pages/governance/GuidelinesPage.tsx` | Read-only table of active rules by category and severity; **Download Spectral ruleset** |
| Designs | `pages/designs/DesignListPage.tsx` | Status filter, search, "mine vs all" toggle |
| | `pages/designs/DesignEditorPage.tsx` | Monaco editor, file upload, "load reference sample", debounced live lint, **Save disabled while errors exist**, shows the server's 422 report |
| | `pages/designs/DesignDetailPage.tsx` | Tabs: Overview (resources), **Journey** (`JourneyView`, staff roles), Specification (Swagger UI), YAML, Governance report, Confluence pages (published links and a rendered preview of every page). Actions by role: Edit/Submit (owner), Review modal (APPROVER), Assign-to-developer modal (APPROVER) |
| Development | `pages/devrequests/DevRequestListPage.tsx` | Status filter over development requests |
| | `pages/devrequests/DevRequestFormPage.tsx` | The main developer form, pre-filled from `/prefill`. Tabs: General, Resources (enable flag, quota override, mediation notes), Security (fields change with consumer type and auth type), Traffic & protection, Target & KVM (nested `Form.List` for KVM entries with a secret flag), Shared flows, Consumers (Developer vs AppGroup app; fingerprint for external), API product. Buttons: Save draft, Validate (shows the issue list), Submit |
| | `pages/devrequests/DevRequestDetailPage.tsx` | Configuration summary, live Provisioning timeline, raw JSON. A REVIEWER panel with the **mandatory checklist** and approve / request changes. Retry on failure |
| Onboarding | `pages/onboarding/OnboardingListPage.tsx` | My requests (or all, for SECURITY) |
| | `pages/onboarding/OnboardingWizardPage.tsx` | 4-step wizard: consumer type and organisation → APIs and environment → security material (PEM certificate checked by the server, or redirect URIs and origins) → review and submit |
| | `pages/onboarding/OnboardingDetailPage.tsx` | Request details, certificate info, credentials table, the approval steps, a decision panel for the step waiting for you (DPO confirmation for Restricted) and the automation timeline |
| Sandbox | `pages/sandbox/MyAppsPage.tsx` | My credentials (copyable client ID, audited "show secret", status, certificate expiry, open requests), the **Manage** menu (rotate, revoke, higher quota, renew certificate, delete app) and a sandbox console (method, path, auth type, JSON body, response with status and timing) |
| | `pages/sandbox/ConsumerRequestsPage.tsx` | Quota and certificate requests: list, detail, approval panel (product owner / Security), **Finish renewal**, automation timeline |
| Admin | `pages/admin/RulesetPage.tsx` | Toggle rules and change severity, publish a new version, version history, **Export for Spectral / API hub** |
| | `pages/admin/TemplatesPage.tsx` | Monaco editor for each Confluence template, with the variable reference |
| | `pages/admin/UsersPage.tsx` | User table and a create/edit modal (roles multi-select, password reset, active switch). **Delete** (not for your own account) disables the user at once and shows "Deleting in 24 h" with **Undo delete**; after 24 hours the scheduler's 5-minute job `user-deletions` (`completeUserDeletions`) hides the user from the portal and notifies the admin who deleted them. The row stays (`users.deleted_at`, migration 023), so history keeps pointing to it and the email can't be reused |
| | `pages/admin/AuditPage.tsx` | Filter the audit log by entity type and id |
| YAML Generator (DESIGNER) | `pages/specgen/SpecGenListPage.tsx` | History of generations; shows which analyzer is active |
| | `pages/specgen/SpecGenWizardPage.tsx` | 3 steps: API context (standard or pass-through; internal, partner or public) → documents & target (each target specification is inspected at once; type per document, "Load sample documents") → review & generate |
| | `pages/specgen/SpecGenJobPage.tsx` | Tabs: one panel per generated API (editable YAML, governance report, Swagger preview, target resources, open questions, traceability; Re-check, Save changes, Download YAML, **Create design draft**), Analysis (target specifications, APIs, assumptions, open questions), Documents, Progress, Input. While the job waits: `ResourceConfirmation.tsx` (remove, add, confirm resources). Shared labels in `options.tsx` |
| Notifications | `pages/NotificationsPage.tsx` | List with unread dots, mark all as read |

---

## 10. Frontend libraries explained

### 10.1 Runtime dependencies
| Library | Version | What it is | Where / why it is used |
|---|---|---|---|
| **react** / **react-dom** | ^18.3 | UI library and DOM renderer | All components; `createRoot` in `main.tsx` |
| **react-router-dom** | ^7.18 | Client-side routing (v7; the `react-router-dom` package re-exports `react-router`) | `App.tsx` routes, `Outlet` in the layout, `useNavigate`, `useParams`, `useSearchParams` (onboarding pre-selection), `Navigate` for redirects |
| **@tanstack/react-query** | ^5.62 | Server-state caching and fetching | Every data read (`useQuery`), cache invalidation after changes, conditional polling for provisioning progress. It replaces hand-written loading and error state. |
| **antd** (Ant Design) | ^5.25 | Enterprise React component library | Layout, Menu, Table, Form and Form.List, Tabs, Steps, Modal, Descriptions, Select (tags mode for CIDRs, origins, scopes), Upload, Alert, message. Chosen for its large set of data-heavy enterprise components with built-in validation. |
| **@ant-design/icons** | ^5.5 | Ant Design icon set | Menu and button icons |
| **axios** | ^1.7 | HTTP client | `api/client.ts` with auth and 401 interceptors |
| **@monaco-editor/react** + **monaco-editor** | ^4.6 / ^0.58 | React wrapper for the Monaco editor (the editor inside VS Code) and the editor itself | YAML editing with syntax highlighting (`SpecEditor.tsx`), template editing (`TemplatesPage.tsx`). `components/monacoSetup.ts` loads Monaco from the installed package with its web workers (`loader.config({ monaco })`), not from the wrapper's default CDN, so no third-party script is loaded and the nginx CSP allows scripts from the portal only. `vite.config.ts` pre-bundles Monaco for the dev server. |
| **swagger-ui-react** | ^5.18 | Interactive OpenAPI documentation renderer | API detail and design detail pages. Its "Try it out" is disabled (`supportedSubmitMethods={[]}`) because testing goes through the governed sandbox console. |
| **@ant-design/charts** | ^2.6 | Ant Design's chart library (G2) | Portal analytics: active users per day (`Column`); loaded only with that page |
| **dayjs** | ^1.11 | Small date library | `fmtDate` formatting; DatePicker values in the assign modal |
| **lucide-react** | ^1.9 | Line icon set | Side menu, top bar and dashboard quick-action icons in the shell |
| **@fontsource-variable/google-sans-flex** | ^5 | Self-hosted Google Sans Flex font | Loaded in `main.tsx`, so no request to an external font service |

`package.json` `overrides` forces **dompurify** ^3.5.2: `monaco-editor` pins an older patch with known advisories (`npm audit` stays at 0).

### 10.2 Development dependencies
| Library | Purpose |
|---|---|
| **vite** ^6.0 | Dev server with fast hot reload and the production bundler. `vite.config.ts` proxies `/api` to `http://localhost:4000` in development |
| **@vitejs/plugin-react** ^4.3 | React and JSX support with Fast Refresh for Vite |
| **typescript** ^5.7 | Type checking (`npm run build` runs `tsc --noEmit` before `vite build`) |
| **@types/react**, **@types/react-dom**, **@types/swagger-ui-react** | Type definitions |
| **@playwright/test** | Browser tests in `e2e/` (`npm run e2e`): login, shell (search, menu, pins, appearance/dark mode, keyboard shortcuts, notifications, skip link), catalog API page, phone layout. `e2e/global-setup.ts` signs in once through the API, because the login endpoint allows only 20 attempts per 15 minutes. Point it at any stack with `E2E_BASE_URL`. |

### 10.3 Serving in production
`apps/portal-web/Dockerfile` builds with Node and serves `dist/` with **nginx-unprivileged**. `nginx.conf`:
* SPA fallback (`try_files $uri /index.html`).
* A reverse proxy for `/api/` to `portal-api:4000`.
* Security headers: CSP, X-Frame-Options DENY, nosniff, Referrer-Policy.

---

## 11. Templates and pipelines

### 11.1 Confluence templates (`templates/confluence/{design,developer}/*.hbs`)
Written in Confluence **storage format** (XHTML plus `ac:` macros) with Handlebars placeholders.

| Template | Content |
|---|---|
| `root.hbs` | Design: facts, agreements, open points. Developer: proxy, revision, branch, differences from the design |
| `northbound.hbs` | Endpoint, consumers, security, traffic, headers, resources |
| `mediation.hbs` | Design: rules for all resources. Developer: the steps every call runs through, and error handling |
| `resource.hbs` | Rendered **once per resource**. Design: target, security, limits, field mapping, samples, error mapping. Developer: flow, target endpoint, steps before and after the target, notes |
| `southbound.hbs` | Target system or target servers, connection, success and error rules, resource mapping |
| `configuration.hbs` | Developer set only: shared flows, policies, KVMs with their keys, property sets, files |

### 11.2 APIM repository bootstrap (`templates/apim-repo/`)
| Item | Purpose |
|---|---|
| `ci/Jenkinsfile.proxy` | gcloud auth → apigeelint → zip → import (REST) → deploy with override → poll until READY → optional smoke test |
| `ci/Jenkinsfile.sharedflow` | Same flow for shared flows |
| `ci/Jenkinsfile.targetserver` | Create or update the target server from JSON |
| `ci/Jenkinsfile.kvm` | Create the KVM and upsert entries; secrets resolved from Secret Manager with `set +x` |
| `ci/Jenkinsfile.truststore` | Rebuild the Certificate Manager TrustConfig from all approved partner certificates |
| `proxies/oauth-token-v1/` | Platform token endpoint (OAuthV2 GenerateAccessToken, client_credentials) |
| `sharedflows/sf-mtls-cert-binding-v1/` | AccessEntity → ExtractVariables → JavaScript normalisation → RaiseFault if the presented certificate fingerprint matches none of the values in the app attribute (a comma-separated list during a certificate renewal) |

Tools used by the pipelines: **gcloud** (auth, Secret Manager, Certificate Manager), **curl** (Apigee REST API), **jq** (JSON), **zip**, **openssl** (certificate checks) and **apigeelint** (static analysis of proxy bundles, run with `npx`).

### 11.3 Portal CI/CD (`ci/Jenkinsfile`)
Backend `npm ci`, lint and test → frontend build → `npm audit` and **gitleaks** secret scan → Docker images → deploy to Cloud Run with secrets mounted from Secret Manager.

---

## 12. Running and configuring

### 12.1 Local
```bash
docker compose up --build          # Postgres + API (mock mode, auto-seed) + web on :8080
# or
cd services/portal-api && cp .env.example .env && npm install && npm run seed && npm run dev
cd apps/portal-web && npm install && npm run dev   # :5173, /api proxied to :4000
```

### 12.2 Key environment variables (backend)
| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Portal token signing secret and lifetime |
| `INTEGRATIONS_MODE` | `mock` (no external calls) or `live` |
| `APIGEE_ORG`, `APIGEE_DEV_ENV`, `APIGEE_SANDBOX_ENV`, `APIGEE_HOSTNAME_*` | Apigee organisation, environments and gateway hostnames |
| `GOOGLE_APPLICATION_CREDENTIALS` | Service account key file (or use Workload Identity) |
| `GITHUB_*` | API URL, token, owner/repo and base branch of the APIM repo |
| `JENKINS_*` | URL, user, API token, folder, git credentials ID, build timeout |
| `CONFLUENCE_*` | Base URL, user, API token, space key, parent page, names of the design and developer folder |
| `SMTP_*`, `MAIL_FROM`, `PORTAL_BASE_URL` | Email notifications and links |
| `TEMPLATES_DIR` | Path to `templates/` (mounted at `/templates` in Docker) |

### 12.3 npm scripts
| Backend | Frontend |
|---|---|
| `dev` (tsx watch), `build` (tsc + copy SQL), `start`, `migrate`, `seed`, `test`, `lint` | `dev` (vite), `build` (tsc + vite build), `preview`, `lint`, `e2e` (Playwright, against a running stack) |

---

## 13. Recipes for common changes

| I want to… | Change these files |
|---|---|
| Add a governance rule | Add an entry to `RULES` in `modules/governance/rules.ts` → document it in `docs/04` or `docs/06` → add a test in `tests/governance.test.ts`. The rule appears automatically in the Guidelines and Ruleset pages. |
| Add a field to the developer form | `devRequest.schema.ts` (field plus refinement) → use it in `generator/flowPlan.ts`, `policies.ts` or `configGenerator.ts` → add the input in `DevRequestFormPage.tsx` → optionally show it in a Confluence template and in `DevRequestDetailPage.tsx` |
| Add a new Apigee policy to generated proxies | `flowPlan.ts` (position and purpose) → `policies.ts` (XML function) → the `switch` in `proxyGenerator.ts#policyFiles` → the generator test checks that every step has a file |
| Add a provisioning step | Add a `StepDef` to `devRequest.workflow.ts` or `onboarding.workflow.ts`. Make it idempotent and return the values later steps need. The UI timeline shows it automatically. |
| Change the logo or the company name | Names: `src/brand/brand.ts` (and the e-mail subject in `notification.service.ts`, the llms.txt heading in `catalog/markdown.ts`). Logo: the paths in `src/brand/BrandMark.tsx`, `public/favicon.svg` and `public/logo.svg` (same paths), then regenerate `public/favicon-32.png` and `public/apple-touch-icon.png` from the SVG. The supplied original is `docs/brand/tech-marvaly-logo-original.jpg` |
| Support Bitbucket | Create `integrations/bitbucket/bitbucket.client.ts` with `commitFiles`, `ensurePullRequest` and `cloneUrl`, then switch on a config flag in the workflows |
| Connect corporate SSO | In `middleware/auth.ts`, verify the IdP token (JWKS) and map IdP groups to roles; replace the login form with an OIDC redirect |
| Add a page | Create `pages/<area>/XPage.tsx` → add a route in `App.tsx` (wrap in `RequireRole` if needed) → add a menu item in `AppLayout.tsx` `NAV` → add API functions in `api/index.ts` |
| Teach the generator a new document convention | `analyzers/heuristicAnalyzer.ts` (regexes) and the AI system prompt in `llmAnalyzer.ts` |
| Change what every generated YAML contains | `specgen/specBuilder.ts#assembleSpec`; from a target `targetBuilder.ts`. Tests: `tests/specgen.test.ts`, `specgenTargets.test.ts`; refresh the samples with `UPDATE_SAMPLES=1 npx vitest run tests/specgenSamples.test.ts` |
| Add a database column | Create `db/migrations/002_<name>.sql` (never edit 001) → update the repository SQL and the `types.ts` interfaces |
