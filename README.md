# API Developer Portal for Apigee X

A role-based portal for **API design governance, security governance, development governance, API discovery,
automated consumer onboarding and sandbox testing** on Apigee X, with GitHub, Jenkins and Confluence integration.
Designers can also **generate governed OpenAPI YAML from requirement documents** (BRD, user stories, solution and
target design) **and target specifications** (OpenAPI, Swagger) – one specification per integration point, standard or
pass-through.

```
designer ──documents──▶ YAML Generator (Claude or rule-based) ──▶ one governed YAML per integration point ─┐
designer ──YAML──────────────────────────────────────────────────────────────────────────────────────┘
         ──▶ governance lint (blocks violations) ──▶ submit for review
                                   │
approver (design governance) ◀─────┘ approve ─▶ designer publishes the design pages (Confluence) ─▶ assign to developer
                                                    │
developer ──proxy details──▶ validation ──▶ reviewer approves ──▶ AUTOMATION:
   Apigee developer/AppGroup + app (client IDs) → generate proxy, shared flows, target server, KVM, product, README
   → commit to GitHub → create Jenkins pipelines → deploy target server, KVM, shared flows, proxy to dev
   → create API product → grant app access → publish the developer pages (Confluence) → open PR → notify developer
consumer ──onboarding wizard (mTLS cert / redirect URIs)──▶ security approval ──▶ credentials + sandbox console
```

## Repository layout

| Path | What |
|---|---|
| `docs/` | Requirements, architecture, product backlog, API design / development / security guidelines; `docs/guides/` role guides, code walkthrough, YAML generation guide |
| `services/portal-api/` | Node.js + TypeScript backend (Express, PostgreSQL), modular architecture |
| `apps/portal-web/` | React + TypeScript frontend (Vite, Ant Design, TanStack Query) |
| `templates/confluence/` | Page templates in two sets: `design/` (what was agreed) and `developer/` (what was built) (Handlebars, Confluence storage format) |
| `templates/apim-repo/` | Bootstrap for the APIM GitHub repo: Jenkinsfiles (proxy, shared flow, target server, KVM, truststore) and platform shared flows |
| `templates/samples/` | Reference OpenAPI spec, blank design template, sample requirement documents and target specifications + expected generated YAML |
| `ci/Jenkinsfile` | CI/CD for the portal itself |
| `docker-compose.yml` | Local stack (Postgres + API in mock mode + web) |

## Quick start (local, no external systems)

```bash
docker compose up --build
# open http://localhost:8081 – log in as designer@example.com / Portal@12345
```

or without Docker:

```bash
# Postgres running locally – the database MUST be UTF8 (see "Database encoding" below)
psql -U postgres -f services/portal-api/scripts/create-database.sql
cd services/portal-api && cp .env.example .env && npm install && npm run seed && npm run dev
cd apps/portal-web && npm install && npm run dev      # http://localhost:5173
```

`INTEGRATIONS_MODE=mock` simulates Apigee, GitHub, Jenkins, Confluence, Secret Manager and e-mail so the complete
workflow can be demonstrated end-to-end. Switch to `live` and fill in `.env` to connect real systems
(see `docs/02-architecture.md` §8 for the service-account permissions).

### Demo walkthrough

0. **designer@** – YAML Generator → New generation → *Load sample documents* → enter a contact → Next → Next → Generate YAML → two APIs (order-management, shipment-tracking) → *Create design draft*.
1. **designer@** – API Designs → New design → *Load reference sample* → Save → choose the product owner → Submit. After the approval: Confluence pages → *Publish design pages*.
2. **approver@** – open the design → Review → Approve → *Assign to developer* (developer@).
3. **developer@** – Development Requests → open → fill Target / Consumers (fingerprint for partner) → Validate → Submit.
4. **reviewer@** – open the request → tick the checklist → Approve → watch the Provisioning tab run every step.
5. **consumer@** – API Catalog → Request access → onboarding wizard (paste a PEM for partner) → Submit.
6. **security@** – Onboarding → approve → consumer sees credentials in *My Apps & Sandbox* and can call the sandbox.

### Going live (real Apigee, GitHub, Jenkins, Confluence…)
Follow `docs/guides/08-go-live-guide.md`. In short:
```bash
INTEGRATIONS_MODE=live MOCK_INTEGRATIONS=confluence,mail   # switch on step by step
npm run preflight                    # checks every integration and prints what to fix (also: Admin → Integration Health)
npm run bootstrap:apim               # commit pipelines + platform proxy/shared flows to the APIM repo, create Jenkins jobs
npm run bootstrap:apim -- --deploy   # after merging the PR: deploy platform artifacts to dev and sandbox
```

### Database encoding (important on Windows)
The portal stores arbitrary Unicode text (YAML, requirement documents). PostgreSQL installed on **Windows** creates
databases as **WIN1252** by default, which fails with
`character with byte sequence 0xe2 0x86 0x92 in encoding "UTF8" has no equivalent in encoding "WIN1252"`.
The API now refuses to start on a non-UTF8 database and prints the fix. Check and fix:

```bash
psql -U postgres -c "SELECT datname, pg_encoding_to_char(encoding) FROM pg_database WHERE datname='devportal';"
# stop the portal API first, then:
psql -U postgres -f services/portal-api/scripts/create-database.sql   # drops and re-creates devportal as UTF8
cd services/portal-api && npm run seed                                # re-creates schema, demo users, ruleset
```
(`DB_ALLOW_NON_UTF8=true` downgrades the check to a warning – not recommended.) The Docker Compose database is created as UTF8.

## Tests

```bash
cd services/portal-api && npm test     # governance rule engine, artifact generator, YAML generator
```

## Extending

* YAML generator: AI analyzer prompt `modules/specgen/analyzers/llmAnalyzer.ts`, document conventions `heuristicAnalyzer.ts`,
  target specifications `targetSpec.ts` / `targetBuilder.ts`, guideline enforcement `specBuilder.ts`. Configure `SPEC_AI_PROVIDER`, `ANTHROPIC_API_KEY`, `SPEC_AI_MODEL`.
* New governance rule → add to `services/portal-api/src/modules/governance/rules.ts` (+ guideline section).
* New policy in generated proxies → `generator/flowPlan.ts` (order + docs) and `generator/policies.ts` (XML).
* New provisioning step → add a `StepDef` to `provisioning/devRequest.workflow.ts` (steps are resumable & idempotent).
* Bitbucket instead of GitHub → implement `commitFiles` / `ensurePullRequest` in `integrations/`.
