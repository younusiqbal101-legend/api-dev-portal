# CLAUDE.md – API Developer Portal (Apigee X)

Context for Claude Code. Read this first; details are in `docs/` and `docs/guides/`.

## What this is
Role-based developer portal for API design / security / development governance on **Apigee X**:
designer YAML (or YAML generated from requirement documents and target specifications) → governance lint (errors block upload) →
design approval → Confluence design pages → developer request → reviewer approval → automated provisioning (Apigee developer/app, artifacts committed
to the APIM GitHub repo, Jenkins pipelines, deploy to dev, API product, Confluence developer pages, PR) → catalog → consumer onboarding
(mTLS + OAuth CC for partners) → sandbox.

## Layout
- `services/portal-api` – Node 22 + TypeScript + Express + PostgreSQL. Modules in `src/modules/<feature>/` (routes → service → repository).
  External systems only via `src/integrations/*` (apigee, github, jenkins, confluence, secrets); each supports mock mode.
- `apps/portal-web` – React 18 + Vite + Ant Design + TanStack Query. Pages in `src/pages/<area>/`, all HTTP in `src/api/index.ts`.
- `templates/confluence` – Handlebars page templates, `design/` and `developer/` · `templates/apim-repo` – Jenkinsfiles + platform proxy/shared flows (bootstrap)
- `templates/api-standards` – shared standards library (F1, `v1/common.yaml`) · `templates/samples` – reference spec, blank design template, sample requirement documents and target specifications + expected generated YAML
- `docs/01..06` requirements, architecture, backlog, guidelines · `docs/guides/` portal manuals per role, code walkthrough, **08-go-live-guide.md**
  · `10-error-framework.md`, `11-traffic-framework.md` (F4 internals), `12-traffic-framework-user-guide.md` (F4 per role),
    `13-observability-framework.md` (F5 internals), `14-observability-framework-user-guide.md` (F5 per role),
    `15-config-environments-framework.md` (F7 internals), `16-config-environments-user-guide.md` (F7 per role),
    `17-cicd-release-framework.md` (F8 internals), `18-cicd-release-user-guide.md` (F8 per role),
    `19-security-profiles-framework.md` (F2 internals), `20-security-profiles-user-guide.md` (F2 per role),
    `21-data-governance-framework.md` (F3 internals), `22-data-governance-user-guide.md` (F3 per role),
    `23-design-governance-framework.md` (F1 internals), `24-design-governance-user-guide.md` (F1 per role),
    `25-mediation-patterns-framework.md` (F6 internals), `26-mediation-patterns-user-guide.md` (F6 per role),
    `27-testing-quality-framework.md` (F9 internals), `28-testing-quality-user-guide.md` (F9 per role),
    `29-api-lifecycle-framework.md` (F10 internals), `30-api-lifecycle-user-guide.md` (F10 per role),
    `31-kvm-configuration-framework.md` (configuration management internals) and `32-kvm-configuration-user-guide.md` (per role),
    `33-resource-targets-traffic-framework.md` (target endpoint per resource + F4 capture internals) and `34-resource-targets-traffic-user-guide.md` (per role),
    `35-target-callout-logging-framework.md` (F5 target / service callout logging internals) and `36-target-callout-logging-user-guide.md` (per role),
    `37-sql-injection-framework.md` (SQL injection protection internals) and `38-sql-injection-user-guide.md` (per role),
    `39-target-response-framework.md` (target response handling internals) and `40-target-response-user-guide.md` (per role),
    `41-confluence-pages-standard-contract-framework.md` (Confluence design / developer pages, standard headers and payloads internals) and `42-confluence-pages-standard-contract-user-guide.md` (per role),
    `43-error-object-framework.md` (standard error object internals) and `44-error-object-user-guide.md` (per role)
- `docs/role-guides/` – lifecycle role guides RG00–RG10 (target process, [NOW]/[TARGET]); keep them in step with portal changes

## Commands (services/portal-api)
```
npm install
npm run seed            # migrations + demo users (password Portal@12345) + default ruleset
npm run dev             # API on :4000
npm test                # vitest: governance rules, artifact generator, YAML generator
npm run lint            # tsc --noEmit
npm run preflight       # checks every live integration, prints fixes; exit 1 on failure
npm run bootstrap:apim  # commit templates/apim-repo to the APIM repo (PR) + create Jenkins jobs; add "-- --deploy" after merge
```
Frontend: `cd apps/portal-web && npm install && npm run dev` (:5173, proxies /api to :4000). Local stack: `docker compose up --build` (web at http://localhost:8081, API :4000).

## Key rules / conventions
- Database MUST be UTF8 (`services/portal-api/scripts/create-database.sql`); the API refuses to start otherwise.
  WARNING: `create-database.sql` DROPS the existing `devportal` database and everything in it. Run it only on a new machine
  or to fix a non-UTF8 database, never on a working database with data you need.
- `INTEGRATIONS_MODE=mock|live`; in live mode `MOCK_INTEGRATIONS=confluence,mail` keeps listed integrations simulated.
- Never weaken security in generators: `generator/flowPlan.ts` is the single source of policy order; `specgen/specBuilder.ts`
  enforces design + security rules regardless of analyzer output.
- Provisioning steps (`modules/provisioning/*.workflow.ts`) must be idempotent (GET → 404 → create) – runs are resumable.
- Traffic framework (F4): limits live in the `traffic-limits` KVM (`modules/traffic`), never as literals in proxies; only approved
  snapshots are deployed; `traffic.limits.ts` `resolveEffective()` must stay in step with `sf-traffic-policy-v1`'s `traffic-resolve.js` (tested).
- Observability (F5): flow hooks apply trace context, dimensions and logging to every proxy – never generate MessageLogging /
  DataCapture in proxies. `LOG_SCHEMA` / `DATA_COLLECTORS` (`modules/observability/observability.standard.ts`) must stay in step with
  `obs-build-log.js` / `DC-ObsDimensions.xml`, and the two `obs-collect.js` copies must be identical (tested). Every F5 policy continueOnError.
  Target / callout logging: `TARGET_LOG_SCHEMA` / `CALLOUT_LOG_SCHEMA` stay in step with `obs-target-log.js` / `obs-callout-log.js`, and the two
  `obs-payload.js` copies (`sf-target-logging-v1`, `sf-callout-log-v1`) must be identical (tested). Four flow hooks (`FLOW_HOOKS`); only the
  Pre-proxy hook is continueOnError=false. Every ServiceCallout is followed by a FlowCallout to `sf-callout-log-v1` (gate `calloutLogging` in
  `quality-gates.js`). Payloads only when SECURITY / DATA switched payload logging on for the environment – masked (credentials baseline +
  F3 `maskFields`, names only) before the cap, never for RESTRICTED; credentials always `***`; never read a `private.*` variable for logging.
- Configuration (F7, `modules/config`): `templates/apim-repo/ci/scripts/config-check.js` is the single source of the pre-deploy completeness
  check – the portal loads the same file (`config.standard.ts#configCheck`); never duplicate its rules. Per-environment config only in
  `targetservers|kvms|propertysets/<env>/`; secrets only as Secret Manager references – never read, compare, log or commit a secret value
  (drift findings hold names only). Production is changed only by the `release-prod` jobs (no revert from the portal).
- CI/CD & releases (F8, `modules/releases`): `templates/apim-repo/ci/scripts/quality-gates.js` is the single source of the quality gates,
  the secret scan, the bundle hash and the `apim-release` record line – the portal loads the same file (`release.standard.ts#qualityGates`);
  never duplicate them. Secret-scan findings hold path / line / rule only, never the matched text. Promotion deploys the existing revision
  (build once); production only through the `release-prod` jobs. Only SECURITY relaxes the secret scan or the Security approval of sensitive APIs;
  nobody approves their own release request.
- Security profiles (F2, `modules/security`): `security.standard.ts` (profiles, rules, KVM entries, AUTH errors) and the JavaScript of
  `sf-security-baseline-v1` / `sf-authz-claim-match-v1` must stay in step (tested, as is migration 015). A proxy with a profile gets NO
  authentication policy of its own – the baseline in the Pre-proxy flow hook authenticates and the proxy's `FC-SecurityGuard` fails closed;
  the Pre-proxy hook stays continueOnError=false. Only SECURITY edits profiles / environment settings, decides exceptions (never their own,
  at most 180 days) and weakens the `securityBaseline` gate. Security files and KVM entries hold public identifiers only, never secrets.
- Data governance (F3, `modules/data`): `data.standard.ts` (classes, policies, terms, markers, mask sets) stays in step with migration 016
  and with `sf-logging-v1` (`dataClass`, KVM `data-governance` `A.<proxy>`) – tested. Only fields marked `x-pii` or classified
  CONFIDENTIAL / RESTRICTED explicitly or by term are masked (the debug mask is per environment); never remove the credentials baseline
  (`BASELINE_MASK`). Only DATA edits terms / class policies and does the data review (never their own design); RESTRICTED always needs it
  and is never cached. Data files and KVM entries hold class names, paths and API names only – never field values or secrets.
- Design governance (F1, `modules/designgov`, `governance/standards.ts`): `templates/api-standards/<v>/*.yaml` is the single source of
  shared components – specs `$ref` it and the lint / upload bundle it (`x-standard`); `specBuilder` and the samples take components from it
  (`standardCopy`) – never copy library content into code. The two sample copies (`templates/samples`, `apps/portal-web/public/samples`)
  stay identical (tested). `PARSE`, `OAS-SCHEMA`, `LIB-003` are never waivable; a waiver is decided by the rule owner (DATA for DATA-*,
  SECURITY for security rules, ARCHITECT otherwise), never the requester, at most 180 days, end date only shortened. Approving a design
  requires every `REVIEW_CHECKLIST` item.
- Mediation patterns (F6, `modules/patterns`): `patterns.standard.ts` is the catalogue – it stays in step with the bundles in
  `templates/apim-repo/sharedflows` and `PLATFORM_ARTIFACTS` (tested); a pattern is selected in the development request and the generator
  inserts the FlowCallout with its parameters (order in `flowPlan.ts`, after authz / traffic) – never copy a pattern's policies into a proxy.
  Backend credentials go to Secret Manager on save; the `target-auth` KVM file holds `valueFrom.secretManager` only (the generator refuses a
  credential without reference) and the shared flow reads them into `private.*` only. The cache is per consumer; never-cached data classes
  (F3) may not use `sf-cache-v1` / `sf-idempotency-v1`. Breaking change = new `-vN`. ARCHITECT decides proposals (never their own);
  SECURITY / DATA sign off those touching credentials / classified data before publication.
- Testing & quality (F9, `modules/testing`): `templates/apim-repo/ci/scripts/api-tests.js` is the single source of test generation,
  the contract checks, the runner, the report and the `apim-tests` record line – the portal loads the same file (`testing.standard.ts#apiTests`);
  never duplicate it. The suite `tests/api/<proxy>.json` is generated from the approved contract with every development request – never
  hand-edited. Runs, reports, failures and defects hold test ids, status codes and violation paths / rules only – never bodies, field values
  or credentials (test credentials only as Jenkins credentials `apim-test-<proxy>`). Production runs only the read-only `smoke` profile.
  The product owner accepts scenarios (never their own); only TESTER verifies defects (never their own fix, never rejects their own report).
- Lifecycle & versioning (F10, `modules/lifecycle`): `templates/apim-repo/ci/scripts/oas-diff.js` is the single source of breaking-change
  detection and the version check (VER-001…003) – the portal loads the same file (`lifecycle.standard.ts#oasDiff`) at design create,
  updateSpec and submit, and the gate `compat` in `quality-gates.js` runs it; never duplicate its rules. A breaking change without a new
  major version is refused (VER-001, never waivable); a new major is a new proxy `-vN`. `contracts/<proxy>.json` is generated with every
  development request – never hand-edited. The lifecycle state is derived from the journey phase (`stateOfPhase`), never stored.
  Only the PRODUCT_OWNER plans APIs (own plans; ADMIN for others); deprecate / retire stay with the API's PO, APPROVER or ADMIN; retirement
  tasks are completed only by their role (OPS / DATA). Impact traffic holds app names and counts only.
- Configuration management (`modules/kvmconfig`, pages KVM Configuration / KVM Deployments): environment KVM entries (environment, APIM task,
  KVM, key, value) – every change (and removal) approved by another person (never `updated_by`), deployments use the approved snapshot only.
  Secrets go to Secret Manager on save (`kvm-<env>-<kvm>-<key>`); the DB, API, history and git hold the reference only. Deployments merge
  key by key into the F7 file `kvms/<env>/<kvm>.json` (`mergeKvmFile`: other keys kept, `config.maskedKeys` recomputed, deployed keys
  outside the selection never dropped) and run as an F7 change (source `KVM_CATALOGUE`, branch `portal/kvm-config-<env>`); production
  only via `release-prod/apigee-kvm-<kvm>`. Platform KVMs are refused – `RESERVED_KVM_DEFAULTS` stays in step with `sf-config-lookup-v1`'s
  `config-input.js` (tested); the flow returns secrets into `private.*` only. Proxies read values with a FlowCallout to
  `sf-config-lookup-v1`, never their own KeyValueMapOperations; `config-check.js` counts those FlowCallouts.
- Target endpoint per resource (`generator/targets.ts`): every enabled resource gets its own TargetEndpoint (`targets/<operationId>.xml`) and a
  RouteRule with its flow's condition; flows and RouteRules share `routeOrder()` (never sort them separately); `default` stays the last
  (fallback) route. Servers = `target` + `targetServers`; use `usedTargetServers` / `newTargetServers` / `reusedTargetServers` for files,
  pipelines, provisioning and F7 references – never `c.target` alone. Backend authentication stays API-wide (every endpoint).
  The request's F4 limits (`traffic.proxyLimits`, `resources[].limits`) map to the proxy limits document only through
  `traffic/traffic.request.ts#proxyLimitsFromRequest` and are checked with F4's `checkProxyLimits` – never as literals in the proxy.
- SQL injection protection (`modules/sqli`, page Security → SQL Injection): `sqli-scan.js` in `sf-sqli-protection-v1` is the only implementation of
  the check – the portal runs the same file (`sqli.standard.ts#runScan`); never duplicate its rules. Its `BUILT_IN` patterns equal those of
  migration 024 (tested) – new patterns go through the page, not into the code. ES5, double quotes only (apigeelint PO025 stops the pipeline).
  Per API OFF | GENERAL | SPECIFIC in the development request (`sqlInjection`); nothing named = everything, no place ticked = GENERAL; the proxy
  only gets `FC-SqlInjection` (order in `flowPlan.ts`: after authentication and payload limit, before request validation). Every change of a
  pattern / setting is approved by someone who did not work on it; deployments write approved versions only (F7 change, source `SQLI`, branch
  `portal/sqli-<env>`, production via `release-prod/apigee-kvm-sqli-protection`). `sqli-protection` is a platform KVM (keep the lists in step). BLOCK fails
  closed; the matched content is never logged, stored or returned – pattern id, place and field name only.
- Target response handling (`modules/targetresponse`): `tresp-check.js` in `sf-target-response-v1` is the only implementation of the success / error
  decision; its `BUILT_IN` rules and field notation stay in step with `targetresponse.standard.ts` (tested). The generator puts
  `FC-TargetResponse-<endpoint>` first in the response of EVERY TargetEndpoint and `success.codes` lets every status reach it – never add fault
  rules for backend status codes. Rules: resource → its target server → default target, never mixed. JSON is decided by the HTTP status only,
  XML / SOAP also by Fault, error object or status field. Errors only through `sf-error-handler-v1`; the payload is never copied to a variable
  or logged; backend 401 / 407 / 5xx are never passed on. The KVM file `target-responses.json` is the same for every environment, never
  hand-edited; `AM-Error-Default` stays conditional on `errfw.result.source = null`.
- Confluence pages (`modules/confluence`): two folders – DESIGN (what was agreed; published by the designer only when APPROVED) and DEVELOPER
  (what was built; read from the generated bundle, published by provisioning). Every write goes through `confluence.merge.ts`: people's text is
  never overwritten, conflicts are listed on the page; `confluence_pages.base_body` is the portal's content without people's changes. Merge keys
  are headings, first table cells and column names – keep them stable in the templates. Never touch a page the portal did not create; never write
  KVM values or secrets on a page. New template variables: `confluence.context.ts` + `confluence.sample.ts`.
- Standard headers (`governance/standardHeaders.ts`, HDR-001 / HDR-002): `X-Client-Identifier`, `X-Client-CorrelationId` (request and response) and
  `X-APIMsgRefId` (response) on every operation; definitions only in `api-standards`; the same code adds them in the generator and the editor.
  At runtime `sf-trace-context-v1` validates and `sf-hook-postproxy-v1` returns them (also called on the fault path).
- Standard error object: exactly `code`, `message`, `reason`, `APIMsgRefId` (= `messageid`), `timestamp` (UTC). Defined once in the library schema `Error`
  (`governance/standardError.ts` reads the fields); RESP-003, `errfw-build-error.js`, `errorPayload` in `generator/policies.ts`, `RF-CertMismatch.xml`,
  `ERROR_MODEL` in `api-tests.js` and `NEW_ERROR` in `oas-diff.js` stay in step (tested). Error system and correlation id stay in `errfw.result.*`, the logs
  and `X-Correlation-ID`, never in the body. In Apigee templates functions cannot be nested and a time format with colons must come from a variable.
- YAML generator (`modules/specgen`, DESIGNER only): a target specification decides the resources – `targetBuilder.ts` builds exactly one operation
  per target operation (`coverageOf` proves it); without one a standard API is built only after the designer confirmed the resources
  (`AWAITING_CONFIRMATION` → run `SPEC_BUILD`), a pass-through API never. A standard API never publishes the target's payload: `standardPayload.ts` rewrites it, where that is not possible
  the schema gets `x-fields-required` and the designer enters the fields (SCHEMA-003). Pass-through keeps the target's paths and success payloads; every failure
  is the standard `Error`; only `governance/passThrough.ts` relaxes naming rules (PATH-001…003, SCHEMA-001, error → warn, target's own names only) –
  never security, error, metadata or data rules. Both builders go through `specBuilder.ts#assembleSpec` and `dataGovernance.ts`. Never fetch external
  `$ref`s, never copy sample values from documents, never put the target's authentication into the contract. After an intended change of the output:
  `UPDATE_SAMPLES=1 npx vitest run tests/specgenSamples.test.ts` (samples in `templates/samples/spec-generation` and `public/samples` stay identical).
- Specifications come from users: every parser of an uploaded specification runs without external resolution (`resolve: { external: false }`);
  external `$ref`s are a blocking `OAS-SCHEMA` finding (`governance/externalRefs.ts`), never fetched or opened (tested).
- Jenkins folders (`jenkins.client.ts`): a job is named `apigee-<kind>-<artifact>` in every folder, without `-prod` / `-branch`. Manual branch /
  production jobs live in `JENKINS_BRANCH_FOLDER` / `JENKINS_PROD_FOLDER` inside `JENKINS_FOLDER`, jobs the portal runs in `JENKINS_PORTAL_FOLDER`.
  In code, database and messages a manual job is always `<folder>/<name>` (`releaseJobName`, `manualJob`, `isProdJob`), a bare name is the
  portal's job. The release Jenkinsfiles parse the job name; `Jenkinsfile.rollback` knows production by the parameter `CHANGE_TICKET`; every job path goes through the client's `jobPath` – never build one elsewhere. Setup and move: Guide 09, section 8.
- Branch dropdown of the manual branch jobs (`integrations/jenkins/releaseBranches.ts`, `modules/releases/release.related.ts`): default branch + the artifact's own
  branches. The Git Parameter plugin refuses a branch that is not listed, so an unknown origin lists every branch; a new `portal/…` branch prefix
  that changes files of an artifact must be added there (tested). The filter has exactly one group.
- New governance rule → `modules/governance/rules.ts` + guideline doc + test. New page → route in `App.tsx` + menu in `AppLayout.tsx`.
- TypeScript strict; zod validation at the edge; parameterised SQL; forward-only migrations (`db/migrations/NNN_*.sql`).

## Secrets – important
- Secrets live only in `services/portal-api/.env` (git-ignored) locally or in Secret Manager in deployed environments.
- Do NOT print, echo, log, commit or copy secret values (tokens, keys, passwords). Do not `cat .env`; to check a variable is set use
  e.g. `grep -c '^GITHUB_TOKEN=.\+' .env`. The user fills secret values in `.env` themselves.

## Current goal: go live with real integrations
Follow `docs/guides/08-go-live-guide.md`, one integration at a time, running `npm run preflight` after each step:
1. UTF8 database + `npm run seed`  2. Apigee X + Secret Manager (service accounts/roles)  3. GitHub APIM repo + token
4. Jenkins folder/bot/credentials/agent  5. `npm run bootstrap:apim` → merge PR → `-- --deploy`  6. Confluence  7. SMTP
8. Claude (optional)  9. end-to-end test (`docs/guides/06-end-to-end-walkthrough.md`)  10. SSO (OIDC) – not built yet (US-1301).
Changes to cloud resources (gcloud IAM bindings, creating repos/jobs, deployments) need the user's explicit OK before running.
