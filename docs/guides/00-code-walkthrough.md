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
│   ├── confluence/               Confluence page templates (Handlebars)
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
4. On `SIGTERM`/`SIGINT` it closes the HTTP server and the database pool (graceful shutdown, important on Cloud Run/Kubernetes).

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
| `auth.ts` | `signToken(user)` creates a JWT (issuer `api-dev-portal`, default lifetime 8 h). `authenticate` verifies the `Bearer` token and sets `req.user`. `requireRole(...roles)` lets the request through if the user has any of the listed roles; ADMIN always passes. `hasRole()` is the same check for use inside services. This is the extension point for corporate SSO (OIDC). |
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
| `ruleEngine.ts` | `parseSpec(text)` parses YAML with the **yaml** library. `lintSpec(doc, overrides)` runs **swagger-parser** validation first (structural errors become `OAS-SCHEMA`), then every enabled rule with its configured severity. The report is `valid: false` when any `error` exists. `describeRules()` lists the rules for the UI. |
| `governance.service.ts` | Reads the active ruleset from the `rulesets` table. Publishing creates a new version and makes it the only active one. |
| `governance.routes.ts` | `POST /governance/lint` (live check, nothing stored), `GET /governance/rules`, and `GET/POST /governance/rulesets` (APPROVER/SECURITY). |

Rule groups: structure (`OAS-001`), metadata (`INFO-001/002`), servers (`SRV-001/002`), paths (`PATH-001..003`), operations (`OP-001..004`), responses (`RESP-001..004`), schemas (`SCHEMA-001/002`), pagination (`PAG-001`), security (`SEC-001..006`).

### 5.3 `designs/` — API design lifecycle
* `specParser.ts` → `summarizeSpec(doc)` returns a `SpecSummary`: `name` (from `x-api-metadata.apiName`), `version`, `majorVersion` (`v1`), `consumerType`, `mtlsRequired`, `basePath` (from the server URL), `backend` (from `x-backend`), `securitySchemes`, and `resources`. Each resource lists its path, verb, operationId, scopes, parameters, request body and responses. The Confluence pages, the developer form pre-fill and the API product all use this one summary.
* `designs.service.ts` implements the state machine:
  * `create` / `updateSpec` call `governSpec()`, which blocks on errors. The name and version cannot change on an existing design.
  * `submit` requires a product owner, re-lints with the current ruleset, sets status `SUBMITTED` and notifies all APPROVERs, the product owner and, when a security review is required (Confidential / Restricted / partner / external), SECURITY. No Confluence pages are created here (the reviewer uses `confluencePreview`).
  * `securityReview` records Cleared or Concerns (DPO reference required for RESTRICTED). `review` requires the design to be SUBMITTED, blocks self-review (segregation of duties), requires comments unless approving, refuses approval while a required security review is missing or has concerns, and notifies the owner.
  * `publish` creates the Confluence pages and/or a developer-portal publishing request (a PUBLISHER approves it). `deprecate`, `remindConsumers` and `retire` handle the API lifecycle (`lifecycle.rules.ts`).
  * `assign` works only on APPROVED designs. It creates a `dev_requests` row and notifies the developer.
* `designs.routes.ts`: `multer` with a 2 MB limit accepts multipart uploads; JSON `{ spec }` also works.

### 5.4 `confluence/` — documentation generation
* `loadTemplate(key)` looks in the `doc_templates` table first (templates edited in the portal) and otherwise reads `templates/confluence/<name>.hbs`.
* `buildContext(spec, dev?)` collects what the templates need: `spec`, `dev`, `gatewayUrl`, `security`, `traffic`, `cors`, `target`, `plan` (the ordered policy list) and the standard error table.
* `renderDesignPages()` returns the root, Northbound, Mediation (with **one child page per resource**) and Southbound pages.
* `publishDesignPages()` creates or updates each page under the right parent through the Confluence client.
* **Handlebars** helpers: `eq`, `join`, `inc` (1-based numbering), `or`.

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
| `proxyGenerator.ts` | Builds the `apiproxy/` bundle: descriptor, `proxies/default.xml` (PreFlow, one conditional flow per operation sorted most-specific first, a catch-all NotFound flow, DefaultFaultRule, base path, CORS preflight route), `targets/default.xml` (TargetServer load balancer, timeouts, Google auth, 5xx masking), all policy files, and the approved spec under `resources/oas/spec.yaml` for OASValidation. |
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
* `credentials.routes.ts`:
  * `mine` lists your credentials.
  * `reveal` returns the secret from Secret Manager to its owner and is audited.
  * `sandbox-invoke` calls the sandbox gateway for you. The host is fixed and the path must start with a base path of your products (SSRF protection). It fetches an OAuth token with your client ID and secret when needed.
  * `rotate`, `revoke` and `DELETE /:id/app` call `credentials.service.ts`. Rotate stores the new secret in Secret Manager first, then adds a key to the same Apigee app (`apigeeClient.createAppKey`). Reveal and sandbox-invoke refuse non-active credentials.
* `selfservice.rules.ts`: pure rules (who may manage a credential, never revoke the last key, at most two active keys, who decides quota and renewals, the fingerprint list during the overlap). Tested in `tests/selfservice.test.ts`.
* `changeRequests.service.ts` / `changeRequests.routes.ts` (`/consumer-requests`): quota requests (decided by the API's product owner; the API team applies the limit) and certificate renewals (decided by Security; approval starts the CERT_RENEWAL run). Approving a renewal is refused until `APIGEE_CERT_BINDING_MULTI=true`.

### 5.10 `specgen/` — YAML generator (designer only)
Designers upload requirement documents. The portal generates one guideline-compliant OpenAPI YAML per integration point.

| File | Role |
|---|---|
| `specgen.schema.ts` | zod schemas: `GenerationInput` (consumer type, classification, contact, gateway host, version, IdP URLs) and the **Blueprint** (APIs → resources → entity fields → operations with source refs) |
| `documentExtractor.ts` | Text extraction: **pdf-parse** (PDF), **mammoth** (DOCX), UTF-8 (TXT, MD, CSV). Limits: 10 files of 10 MB each. |
| `analyzers/llmAnalyzer.ts` | Sends the documents to **Claude** through `@anthropic-ai/sdk`, forcing the `submit_api_blueprint` tool call. The result is validated against the Blueprint schema. |
| `analyzers/heuristicAnalyzer.ts` | Rule-based fallback that recognises `Integration point:`, `Entity:` plus field bullets, and `As a …, I want to …` user stories |
| `naming.ts` | kebab, camel, Pascal and UPPER_SNAKE conversion, plural and singular forms, verb-to-noun action segments, removal of vendor and tech words from API names |
| `specBuilder.ts` | **Deterministic** OpenAPI builder that enforces every guideline and the security model of the consumer type (mTLS + OAuth CC, PKCE, JWT or API key), whatever the analyzer returned |
| `specgen.service.ts` / `routes.ts` | Jobs, edit and re-check, create design draft (calls `designsService.create`), retry. All routes use `requireRole('DESIGNER')`. |
| `provisioning/specGeneration.workflow.ts` | Steps: EXTRACT_TEXT → ANALYZE_REQUIREMENTS → BUILD_SPECIFICATIONS → GOVERNANCE_CHECK, run on the durable engine |

### 5.11 `admin/`, `notifications/`, `audit/`
* `admin.routes.ts`: list and save documentation templates (upsert into `doc_templates`), view the audit log, list notifications and mark them read.
* `notification.service.ts`: `notify(userId, …)` writes an in-app notification and sends an email through **nodemailer**. In mock mode, or without SMTP, it only logs. `notifyRole(role, …)` notifies everyone with a role.
* `audit.service.ts`: `audit(actor, action, entityType, entityId, details)`. A failed audit write is logged but never breaks the business action.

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
| CONFLUENCE_UPDATE | Republish the pages with development details | confluenceService |
| RECORD_DEPLOYMENT | Upsert `api_deployments` and open the pull request | DB, githubClient |

`onSuccess` sets DEPLOYED_DEV and notifies the developer; `onFailure` sets FAILED and notifies.

### 6.3 `provisioning/onboarding.workflow.ts`
REGISTER_CLIENT_CERT (`syncTruststore`: the complete trust store of the environment, including this request, on the trust-store branch, then the `apigee-truststore` job; skipped without a certificate) → APIGEE_OWNER (AppGroup for external/partner, otherwise developer) → APIGEE_APP (attributes: `certFingerprint`, `allowedOrigins`, `ipAllowlist`) → GRANT_PRODUCTS → STORE_CREDENTIALS. On success the status is ACTIVE.

### 6.3a `provisioning/certRenewal.workflow.ts`
CERT_RENEWAL: TRUSTSTORE_ADD (`syncTruststore`: the current certificate stays `<app>.pem`, the new one is added as `<app>-renewal.pem`) → APP_BOTH_FINGERPRINTS (app attribute `certFingerprint` = "old,new"). Status OVERLAP.
CERT_RENEWAL_FINISH (started by the consumer's **Finish renewal**): APP_NEW_FINGERPRINT → TRUSTSTORE_REMOVE_OLD (`syncTruststore` with status FINISHING: `<app>.pem` = new certificate, `<app>-renewal.pem` deleted). Status COMPLETED. A failure sets FAILED; Security can retry.

### 6.3b `provisioning/truststore.ts` and `truststore.rules.ts` — partner trust store
All partner certificates are on one branch (`GITHUB_TRUSTSTORE_BRANCH`, default `portal/truststore`). `syncTruststore(env)` merges the base branch into it (`githubClient.updateFromBase`), computes the complete set of the environment from the database (`desiredTruststore`: every live partner app's current certificate, the new one during a renewal overlap, deleted apps removed; other files untouched), commits it, keeps a PR to the base branch open and runs `apigee-truststore`. Idempotent, so every caller can simply retry. `npm run truststore:sync` (script `scripts/truststore-sync.ts`) shows the set read-only, or applies it with `--apply`. Tested in `tests/truststore.test.ts`.

### 6.4 `src/integrations/` — external system clients
Every client follows the same pattern: **if `config.mockIntegrations`, log and return realistic fake data; otherwise call the real API.** Every method is idempotent (check, then create or update).

| Client | Library | Key methods |
|---|---|---|
| `apigee/apigee.client.ts` | axios + google-auth-library | `ensureDeveloper`, `ensureAppGroup`, `ensureApp`, `addProductsToAppKey`, `upsertProduct`, `listProducts`, `getProxyDeployment`. An axios interceptor adds a fresh Google access token to every request. |
| `github/github.client.ts` | @octokit/rest | `commitFiles(branch, files, msg)` uses the Git Data API: get or create the branch, create a tree with all files, create a commit, move the ref. It is a no-op when the tree is unchanged. `ensurePullRequest()`. |
| `jenkins/jenkins.client.ts` | axios | `jobExists`, `upsertJob` (builds a Pipeline-from-SCM `config.xml` with string parameters and `ci/Jenkinsfile.<kind>`), `runAndWait` (`buildWithParameters` → follow the queue item → poll the build until it has a result, with a timeout). |
| `confluence/confluence.client.ts` | axios | `findByTitle`, `upsertPage` (POST to create or PUT with version + 1). Uses basic auth with the API token. |
| `secrets/secret.service.ts` | axios + google-auth-library | `put(secretId, value)` creates the secret if needed and adds a version, returning the version resource name. `get(ref)` reads it. |

### 6.5 Tests (`services/portal-api/tests/`)
* `governance.test.ts`: the reference spec passes, a broken spec fails with the expected rule IDs, and severity overrides apply.
* `generator.test.ts`: a partner configuration generates every expected file, every `<Step>` has a matching policy file, KVM secrets appear only as references, and a partner configuration without mTLS is rejected.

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
| **axios** | ^1.7 | Promise-based HTTP client | Apigee, Jenkins, Confluence, Secret Manager and sandbox calls. Interceptors handle auth headers. |
| **google-auth-library** | ^9.15 | Google OAuth2 / service-account authentication | Gets access tokens for the Apigee Management API and Secret Manager from a service account key or Workload Identity. |
| **@octokit/rest** | ^21.0 | Official GitHub REST client | Branch, tree, commit and pull-request operations in `github.client.ts`. Works with GitHub Enterprise through `baseUrl`. |
| **nodemailer** | ^6.9 | Sends email over SMTP | Workflow notification emails (`notification.service.ts`). |
| **pino** | ^9.5 | Fast JSON logger | Application logging with secret redaction (`common/logger.ts`). JSON lines go straight into Cloud Logging. |
| **pino-http** | ^10.3 | HTTP request logging for pino | Logs every request with method, URL, status and duration. Skips `/health`. |
| **dotenv** | ^16.4 | Loads `.env` files | Local development configuration (`config/index.ts`). |
| **@anthropic-ai/sdk** | 0.x | Official Anthropic API client | YAML generator AI analyzer (`llmAnalyzer.ts`): Messages API with a forced tool call for structured output |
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
<ConfigProvider theme={...}>        // Ant Design theme (primary colour, radius)
  <AntApp>                          // context for message/modal/notification hooks
    <QueryClientProvider>           // TanStack Query cache (retry 1, no refetch on focus)
      <BrowserRouter>               // React Router history
        <AuthProvider>              // current user + login/logout
          <App/>
```

### 8.2 `src/App.tsx` — route table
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
* `RequireRole.tsx`: `RequireAuth` shows a spinner while loading and redirects to `/login` (remembering where you came from). `RequireRole` shows a 403 result page.

### 8.4 `src/api/` — the data layer
* `client.ts`: a shared **axios** instance with `baseURL: '/api/v1'`.
  * A request interceptor adds the Bearer token.
  * A response interceptor sends you to `/login` on a 401.
  * `errorBody(e)` and `errorMessage(e)` pull the backend's `{ code, message, details }`.
* `index.ts`: one typed function per backend endpoint, grouped as `api.designs.*`, `api.devRequests.*`, `api.onboarding.*` and so on. **Pages never call axios directly**, so endpoint changes happen in one place.

### 8.5 `src/layout/AppLayout.tsx`
* An Ant Design `Layout` with a side `Menu` built from the `NAV` config. Items carry optional `roles` and are hidden when the user lacks them.
* The header shows the notification bell (unread count refreshed every 30 s with `useQuery`) and a user menu with role tags and sign-out.

### 8.6 `src/components/`
| Component | Purpose |
|---|---|
| `common.tsx` | `StatusTag` (coloured status labels), `ConsumerTypeTag`, `fmtDate` (dayjs), `PageHeader` (title, subtitle, action buttons), `LintReportView` (blocking or success alert plus a sortable violations table) |
| `ProvisioningTimeline.tsx` | Vertical Ant Design `Steps` showing each automation step's status, time, attempts and error, plus a collapsible view of the run variables with clickable links (PR, commit, Jenkins builds, Confluence) |
| `SpecEditor.tsx` | Wrapper around the Monaco editor in YAML mode (optionally read-only) |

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
| Dashboard | `pages/DashboardPage.tsx` | KPI statistics plus a role-aware **work queue**: designs to review (APPROVER), rework (DESIGNER), dev reviews (REVIEWER), development tasks (DEVELOPER), security reviews of designs (SECURITY), onboarding approvals waiting for you (PRODUCT_OWNER / SECURITY / APPROVER); recent notifications |
| Catalog | `pages/catalog/CatalogPage.tsx` | Card grid of approved APIs with search and domain filter |
| | `pages/catalog/ApiDetailPage.tsx` | Swagger UI of the spec (with gateway URLs), overview, deployments table, **Request access** button that opens onboarding with the product pre-selected |
| Guidelines | `pages/governance/GuidelinesPage.tsx` | Read-only table of active rules by category and severity |
| Designs | `pages/designs/DesignListPage.tsx` | Status filter, search, "mine vs all" toggle |
| | `pages/designs/DesignEditorPage.tsx` | Monaco editor, file upload, "load reference sample", debounced live lint, **Save disabled while errors exist**, shows the server's 422 report |
| | `pages/designs/DesignDetailPage.tsx` | Tabs: Overview (resources), Specification (Swagger UI), YAML, Governance report, Confluence pages (published links and a rendered preview of every page). Actions by role: Edit/Submit (owner), Review modal (APPROVER), Assign-to-developer modal (APPROVER) |
| Development | `pages/devrequests/DevRequestListPage.tsx` | Status filter over development requests |
| | `pages/devrequests/DevRequestFormPage.tsx` | The main developer form, pre-filled from `/prefill`. Tabs: General, Resources (enable flag, quota override, mediation notes), Security (fields change with consumer type and auth type), Traffic & protection, Target & KVM (nested `Form.List` for KVM entries with a secret flag), Shared flows, Consumers (Developer vs AppGroup app; fingerprint for external), API product. Buttons: Save draft, Validate (shows the issue list), Submit |
| | `pages/devrequests/DevRequestDetailPage.tsx` | Configuration summary, live Provisioning timeline, raw JSON. A REVIEWER panel with the **mandatory checklist** and approve / request changes. Retry on failure |
| Onboarding | `pages/onboarding/OnboardingListPage.tsx` | My requests (or all, for SECURITY) |
| | `pages/onboarding/OnboardingWizardPage.tsx` | 4-step wizard: consumer type and organisation → APIs and environment → security material (PEM certificate checked by the server, or redirect URIs and origins) → review and submit |
| | `pages/onboarding/OnboardingDetailPage.tsx` | Request details, certificate info, credentials table, the approval steps, a decision panel for the step waiting for you (DPO confirmation for Restricted) and the automation timeline |
| Sandbox | `pages/sandbox/MyAppsPage.tsx` | My credentials (copyable client ID, audited "show secret", status, certificate expiry, open requests), the **Manage** menu (rotate, revoke, higher quota, renew certificate, delete app) and a sandbox console (method, path, auth type, JSON body, response with status and timing) |
| | `pages/sandbox/ConsumerRequestsPage.tsx` | Quota and certificate requests: list, detail, approval panel (product owner / Security), **Finish renewal**, automation timeline |
| Admin | `pages/admin/RulesetPage.tsx` | Toggle rules and change severity, publish a new version, version history |
| | `pages/admin/TemplatesPage.tsx` | Monaco editor for each Confluence template, with the variable reference |
| | `pages/admin/UsersPage.tsx` | User table and a create/edit modal (roles multi-select, password reset, active switch) |
| | `pages/admin/AuditPage.tsx` | Filter the audit log by entity type and id |
| YAML Generator (DESIGNER) | `pages/specgen/SpecGenListPage.tsx` | History of generations; shows which analyzer is active |
| | `pages/specgen/SpecGenWizardPage.tsx` | 3 steps: API context (consumer type drives security) → documents (drag & drop, type per file, "Load sample documents") → review & generate |
| | `pages/specgen/SpecGenJobPage.tsx` | Tabs: one panel per generated API (editable YAML, governance report, Swagger preview, traceability; Re-check, Save changes, Download YAML, **Create design draft**), Analysis (APIs, assumptions, open questions), Documents, Progress, Input |
| Notifications | `pages/NotificationsPage.tsx` | List with unread dots, mark all as read |

---

## 10. Frontend libraries explained

### 10.1 Runtime dependencies
| Library | Version | What it is | Where / why it is used |
|---|---|---|---|
| **react** / **react-dom** | ^18.3 | UI library and DOM renderer | All components; `createRoot` in `main.tsx` |
| **react-router-dom** | ^6.28 | Client-side routing | `App.tsx` routes, `Outlet` in the layout, `useNavigate`, `useParams`, `useSearchParams` (onboarding pre-selection), `Navigate` for redirects |
| **@tanstack/react-query** | ^5.62 | Server-state caching and fetching | Every data read (`useQuery`), cache invalidation after changes, conditional polling for provisioning progress. It replaces hand-written loading and error state. |
| **antd** (Ant Design) | ^5.22 | Enterprise React component library | Layout, Menu, Table, Form and Form.List, Tabs, Steps, Modal, Descriptions, Select (tags mode for CIDRs, origins, scopes), Upload, Alert, message. Chosen for its large set of data-heavy enterprise components with built-in validation. |
| **@ant-design/icons** | ^5.5 | Ant Design icon set | Menu and button icons |
| **axios** | ^1.7 | HTTP client | `api/client.ts` with auth and 401 interceptors |
| **@monaco-editor/react** | ^4.6 | React wrapper for the Monaco editor (the editor inside VS Code) | YAML editing with syntax highlighting (`SpecEditor.tsx`), template editing (`TemplatesPage.tsx`). Monaco loads from a CDN by default; the nginx CSP allows it. |
| **swagger-ui-react** | ^5.18 | Interactive OpenAPI documentation renderer | API detail and design detail pages. Its "Try it out" is disabled (`supportedSubmitMethods={[]}`) because testing goes through the governed sandbox console. |
| **dayjs** | ^1.11 | Small date library | `fmtDate` formatting; DatePicker values in the assign modal |

### 10.2 Development dependencies
| Library | Purpose |
|---|---|
| **vite** ^6.0 | Dev server with fast hot reload and the production bundler. `vite.config.ts` proxies `/api` to `http://localhost:4000` in development |
| **@vitejs/plugin-react** ^4.3 | React and JSX support with Fast Refresh for Vite |
| **typescript** ^5.7 | Type checking (`npm run build` runs `tsc --noEmit` before `vite build`) |
| **@types/react**, **@types/react-dom**, **@types/swagger-ui-react** | Type definitions |

### 10.3 Serving in production
`apps/portal-web/Dockerfile` builds with Node and serves `dist/` with **nginx-unprivileged**. `nginx.conf`:
* SPA fallback (`try_files $uri /index.html`).
* A reverse proxy for `/api/` to `portal-api:4000`.
* Security headers: CSP, X-Frame-Options DENY, nosniff, Referrer-Policy.

---

## 11. Templates and pipelines

### 11.1 Confluence templates (`templates/confluence/*.hbs`)
Written in Confluence **storage format** (XHTML plus `ac:` macros) with Handlebars placeholders.

| Template | Content |
|---|---|
| `root.hbs` | Info banner, API facts table, description, children macro |
| `northbound.hbs` | Endpoint, security (changes with auth type), mTLS, scopes, IP allowlist, CORS, traffic, resources table, headers, error model |
| `mediation.hbs` | Rendered **once per resource**: request parameters and body, ordered PreFlow policies from the flow plan, the conditional-flow condition, target processing, response processing, responses, fault handling, notes |
| `southbound.hbs` | Target server, TLS/mTLS, timeouts, backend auth (or design-time `x-backend` data), resource mapping, network notes |

### 11.2 APIM repository bootstrap (`templates/apim-repo/`)
| Item | Purpose |
|---|---|
| `ci/Jenkinsfile.proxy` | gcloud auth → apigeelint → zip → import (REST) → deploy with override → poll until READY → optional smoke test |
| `ci/Jenkinsfile.sharedflow` | Same flow for shared flows |
| `ci/Jenkinsfile.targetserver` | Create or update the target server from JSON |
| `ci/Jenkinsfile.kvm` | Create the KVM and upsert entries; secrets resolved from Secret Manager with `set +x` |
| `ci/Jenkinsfile.truststore` | Rebuild the Certificate Manager TrustConfig from all approved partner certificates on the trust-store branch (validates every certificate; refuses an empty set) |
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
| `CONFLUENCE_*` | Base URL, user, API token, space key, parent page |
| `SMTP_*`, `MAIL_FROM`, `PORTAL_BASE_URL` | Email notifications and links |
| `TEMPLATES_DIR` | Path to `templates/` (mounted at `/templates` in Docker) |

### 12.3 npm scripts
| Backend | Frontend |
|---|---|
| `dev` (tsx watch), `build` (tsc + copy SQL), `start`, `migrate`, `seed`, `test`, `lint` | `dev` (vite), `build` (tsc + vite build), `preview`, `lint` |

---

## 13. Recipes for common changes

| I want to… | Change these files |
|---|---|
| Add a governance rule | Add an entry to `RULES` in `modules/governance/rules.ts` → document it in `docs/04` or `docs/06` → add a test in `tests/governance.test.ts`. The rule appears automatically in the Guidelines and Ruleset pages. |
| Add a field to the developer form | `devRequest.schema.ts` (field plus refinement) → use it in `generator/flowPlan.ts`, `policies.ts` or `configGenerator.ts` → add the input in `DevRequestFormPage.tsx` → optionally show it in a Confluence template and in `DevRequestDetailPage.tsx` |
| Add a new Apigee policy to generated proxies | `flowPlan.ts` (position and purpose) → `policies.ts` (XML function) → the `switch` in `proxyGenerator.ts#policyFiles` → the generator test checks that every step has a file |
| Add a provisioning step | Add a `StepDef` to `devRequest.workflow.ts` or `onboarding.workflow.ts`. Make it idempotent and return the values later steps need. The UI timeline shows it automatically. |
| Support Bitbucket | Create `integrations/bitbucket/bitbucket.client.ts` with `commitFiles`, `ensurePullRequest` and `cloneUrl`, then switch on a config flag in the workflows |
| Connect corporate SSO | In `middleware/auth.ts`, verify the IdP token (JWKS) and map IdP groups to roles; replace the login form with an OIDC redirect |
| Add a page | Create `pages/<area>/XPage.tsx` → add a route in `App.tsx` (wrap in `RequireRole` if needed) → add a menu item in `AppLayout.tsx` `NAV` → add API functions in `api/index.ts` |
| Teach the generator a new document convention | `analyzers/heuristicAnalyzer.ts` (regexes) and the AI system prompt in `llmAnalyzer.ts` |
| Change what every generated YAML contains | `specgen/specBuilder.ts`, plus a test in `tests/specgen.test.ts` |
| Add a database column | Create `db/migrations/002_<name>.sql` (never edit 001) → update the repository SQL and the `types.ts` interfaces |
