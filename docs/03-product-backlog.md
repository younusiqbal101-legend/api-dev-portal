# 03 – Product Backlog
**API Developer Portal for Apigee X** · Version 1.0

Priority: **M** Must · **S** Should · **C** Could. Estimates in story points (SP, Fibonacci).
Status column reflects the delivered code base: ✅ implemented in this repository · 🔶 partially / stubbed · ⬜ not started.

---

## Epics

| Epic | Title | Goal | SP |
|---|---|---|---|
| E1 | Platform foundation | Repo structure, CI, DB, auth, RBAC, audit, notifications | 34 |
| E2 | Design governance | YAML authoring, lint engine, blocking upload, review workflow | 47 |
| E3 | Confluence documentation | Northbound / Mediation per resource / Southbound pages from templates | 21 |
| E4 | Development request | Pre-filled configuration capture with governance validation | 34 |
| E5 | Development review | Reviewer checklist, approval loop | 8 |
| E6 | Artifact generation | Proxy, shared flow, target server, KVM, product, README generators | 34 |
| E7 | Provisioning automation | Apigee, GitHub, Jenkins orchestration, resumable runs | 47 |
| E8 | API discovery | Catalog, interactive docs | 13 |
| E9 | Consumer onboarding | mTLS + OAuth CC, PKCE apps, internal; automated provisioning | 34 |
| E10 | Sandbox | Credential management, sandbox console | 13 |
| E11 | Governance administration | Rulesets, templates, users, audit UI | 21 |
| E12 | Promotion & lifecycle (next release) | test/prod promotion, deprecation, versioning | 40 |
| E13 | Hardening & operations | SSO, queue workers, monitoring, DR, pen test | 34 |
| E14 | YAML generator from requirement documents and target specifications | Designer uploads BRD / stories / solution & target design / target specification → governed OpenAPI per integration point, pass-through or standard | 77 |
| E18 | Error framework | Shared flow `sf-error-handler-v1` + error catalogue (systems, review, task tracking) + KVM deployments per proxy / task / tag / system | 55 |
| E19 | Traffic & consumption framework (F4) | Shared flow `sf-traffic-policy-v1` + tiers, proxy defaults with ceilings, consumer limits (raise / lower / suspend, temporary), approvals per role, KVM deployments, My Limits | 68 |
| E20 | Observability & logging framework (F5) | Flow hooks with `sf-trace-context-v1`, extended `sf-logging-v1` (log standard), `sf-analytics-dimensions-v1`; dashboards and alerts as code per proxy; OPS role, settings, deployments, Find a call, runbooks | 66 |
| E21 | Configuration, environments & secrets framework (F7) | Environment matrix, property sets, pre-deploy completeness check (`config-check.js`, pipeline + portal), API configuration editor, drift check with revert / bring into git / accept, secrets inventory and rotation policy | 72 |
| E22 | CI/CD & release management framework (F8) | Golden quality-gate stage (`quality-gates.js`, pipeline + portal), secret scan, bundle hash and release record, promotion of the same revision with approvals, production check, one-action rollback, release policy, DORA metrics | 62 |
| E23 | API security profiles framework (F2) | Five approved profiles enforced by `sf-security-baseline-v1` in the Pre-proxy flow hook, proxy guard, scopes and object checks per operation (`sf-authz-claim-match-v1`), registration + environment deployments (KVM `security-profiles`), security quality gate, time-limited exceptions, coverage KPIs, OWASP API Top 10 matrix | 70 |
| E24 | Data governance & privacy framework (F3) | Field classification in the spec (terms, classes, x-pii) with lint DATA-001…004, field catalogue and class policies (DATA role), DATA design review, debug masks per environment, data class in every log entry for retention, cache rule, exposures, coverage KPIs | 63 |
| E25 | API design governance framework (F1, Next) | Shared standards library (`api-standards`) with `$ref` bundling and lint LIB-001…003, idempotent create (IDEM-001), naming registry (NAME-001/002), rule waivers decided by the rule owner (ARCHITECT / SECURITY / DATA), mandatory review checklist, ruleset version in reports, design KPIs | 70 |
| E26 | Reusable mediation & integration patterns framework (F6, Next) | Pattern catalogue page with usage index, `sf-target-auth-v1` (OAuth CC with token cache / Basic / API key from Secret Manager), `sf-cache-v1` (private per-consumer response cache), `sf-idempotency-v1` (Idempotency-Key replay / 422), generator inserts FlowCallouts with parameters and the short-circuit RouteRule, pattern hints and review checklist item, pattern proposals with ARCHITECT decision and SECURITY / DATA sign-off, reuse KPIs | 90 |
| E27 | API testing & quality framework (F9, Next) | Test suites generated from the approved contract (positive from examples, negative 401 / 403 / 404 / 400 / 413 / 429) in `api-tests.js` (pipeline + portal), contract checks (response schemas, error model), stage *API tests* in every deploying pipeline with profiles (full / smoke in production), gate `apiTests`, runs read back into the portal, promotion check and stage rule *Passing API tests*, business scenarios accepted by the product owner, defect register with escaped defects, TESTER role, KPIs | 101 |
| E28 | API lifecycle, versioning & deprecation framework (F10, Next) | Breaking-change detection between contract versions (`oas-diff.js`, pipeline + portal) with levels BREAKING / WARNING / COMPATIBLE / INFO, version check VER-001…003 at design upload and submission, gate `compat` against the default branch with the committed contract `contracts/<proxy>.json`, lifecycle states derived from the journey, API Inventory & Versions page with planned APIs, compare, consumer impact (apps + Apigee traffic 30 / 90 days), retirement tasks for OPS and DATA, KPIs | 72 |
| E29 | Configuration management framework (environment KVM entries) | KVM Configuration page (environment, APIM task, KVM name, key name, value, secret checkbox → Secret Manager), approval of every change by another person, copy to other environments, deployments by KVM / APIM task / entry through the F7 configuration change (key-level merge into `kvms/<env>/<kvm>.json`, `apigee-config-platform`, `release-prod` job), shared flow `sf-config-lookup-v1` (KVM + key in, value out, secrets into `private.*`), completeness check of lookup keys, live check | 58 |
| E30 | Target endpoint per resource and traffic limits per F4 (development request) | Developer declares the backends (default target + additional target servers) and the target server / path / timeouts of every resource; the proxy gets a TargetEndpoint and a RouteRule per resource (same condition and order as the flows); a target server file, pipeline and deployment per new server; F7 references every server; the request captures the F4 limits (tier, backend protection, proxy and resource default / ceiling per consumer), checked at submit with `checkProxyLimits` and seeded as draft proxy limits at G2; F4 preselected | 47 |
| E31 | F5 target and service callout logging | Pre- / Post-target flow hooks and `sf-target-logging-v1` (one `apim-target v1` entry per backend call: endpoint, server, URL, redacted headers, status, latency, fault; TargetEndpoint fault rules and proxy fault fallback), `sf-callout-log-v1` after every ServiceCallout (`apim-callout v1`) with quality gate `calloutLogging`, payload logging per environment decided by SECURITY / DATA (masked with the baseline + F3 `maskFields`, capped, never RESTRICTED), all with the call's correlation id | 39 |
| E32 | SQL injection protection | Shared flow `sf-sqli-protection-v1` checks query string, path, headers and payload against patterns from the `sqli-protection` KVM; the developer chooses off, general or API-specific settings in the development request; page for patterns and settings with approval by another person, try-out and deployment per environment through the F7 configuration change | 33 |
| E33 | Target response handling | The developer captures per backend (and per resource where it differs) the response format, success codes, error object or status field and error fields; `sf-target-response-v1` on every target endpoint returns a success as it is and raises an error through the error framework with the backend's code and description | 26 |
| E34 | Confluence design and developer pages, standard headers and payloads | Design pages (what was agreed, completed by the designer) and developer pages (what was built) in two folders, merged with people's changes; client and reference headers in every operation, checked by the lint; standard APIs get a standard payload instead of the target's, missing fields are entered by the designer | 39 |
| E35 | Standard error object | One error object for every API: `code`, `message`, `reason`, `APIMsgRefId`, `timestamp`; standards library, YAML generator, lint, error framework, generated proxies, API tests and version check follow it; calls are found by `APIMsgRefId` | 14 |

## User stories

### E1 – Platform foundation
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-101 | As the team, we want a monorepo with backend, frontend, templates and docs so that code is organised consistently | Layout as in README; build scripts per app | M | 3 | ✅ |
| US-102 | As an admin I want PostgreSQL schema migrations applied automatically on start | Forward-only runner; `schema_migrations` table | M | 3 | ✅ |
| US-103 | As a user I want to sign in and see only what my roles allow | JWT; `requireRole`; menu filtered by role; 403 page | M | 5 | ✅ |
| US-104 | As security I want every decision/action audited | audit_log rows for listed actions; filter UI | M | 5 | ✅ |
| US-105 | As a user I want in-app and e-mail notifications for my tasks | bell with unread count; mark read; SMTP | M | 5 | ✅ |
| US-106 | As a user I want a dashboard with my work queue | tasks per role with deep links | S | 5 | ✅ |
| US-107 | As the team we want CI for the portal (typecheck, tests, scans, images, deploy) | `ci/Jenkinsfile` green on main | M | 5 | ✅ |
| US-108 | As a developer I want a local stack with mocked integrations | `docker compose up` works end-to-end | M | 3 | ✅ |

### E2 – Design governance
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-201 | As a designer I want to upload a YAML file or edit it in an editor | .yaml/.yml/.json ≤ 2 MB; Monaco editor | M | 5 | ✅ |
| US-202 | As a designer I want live guideline feedback while editing | debounce ≤ 1 s; table of rule/severity/message/location | M | 5 | ✅ |
| US-203 | As governance I want uploads with violations blocked | 422 + report; nothing persisted; Save disabled in UI | M | 3 | ✅ |
| US-204 | As governance I want a rule catalogue covering design, documentation and security guidelines | ≥ 20 rules mapped to guideline sections; unit tests | M | 13 | ✅ |
| US-205 | As a designer I want to edit and resubmit after change requests | edit only in DRAFT/CHANGES_REQUESTED; name/version immutable | M | 3 | ✅ |
| US-206 | As an approver I want to approve / request changes / reject with comments | comments mandatory unless approve; SoD enforced; owner notified | M | 5 | ✅ |
| US-207 | As an approver I want to assign an approved design to a developer | developer picker; due date; notes; dev request created & notified | M | 5 | ✅ |
| US-208 | As a designer I want to see design history and reviews | review timeline on detail page | S | 3 | ✅ |
| US-209 | As governance I want Spectral-compatible export of the ruleset | `.spectral.yaml` generated for IDE linting | C | 5 | ✅ (download on Guidelines and Ruleset pages; core functions only so API hub accepts it; portal-only rules listed in the file header) |

### E3 – Confluence documentation
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-301 | As governance I want pages generated on submission | root + Northbound + Mediation + child per resource + Southbound | M | 8 | ✅ |
| US-302 | As governance I want pages updated, not duplicated, on resubmission | upsert by title, version incremented | M | 3 | ✅ |
| US-303 | As governance I want to maintain the standard templates in the portal | template editor; DB overrides file default | M | 5 | ✅ |
| US-304 | As a reviewer I want pages enriched with development details after approval | provisioning step re-publishes | M | 3 | ✅ |
| US-305 | As a designer I want a preview before publishing | preview tab renders all pages | S | 2 | ✅ |

### E4 – Development request
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-401 | As a developer I want the form pre-filled from the YAML | proxy name, base path, resources, consumer type, scopes, backend, product | M | 5 | ✅ |
| US-402 | As a developer I want security options driven by consumer type | external ⇒ mTLS + OAuth CC enforced; browser ⇒ PKCE/JWT + CORS | M | 5 | ✅ |
| US-403 | As a developer I want to set quota, spike arrest, CORS, IP allowlist, threat protection | validated inputs, per-resource quota | M | 5 | ✅ |
| US-404 | As a developer I want to capture target server & endpoint details | host/port/TLS/mTLS/timeouts/backend auth | M | 3 | ✅ |
| US-405 | As a developer I want to define KVMs with secret entries | secrets moved to Secret Manager on submit | M | 5 | ✅ |
| US-406 | As a developer I want to attach shared flows to Pre/Post/Target flows and request new ones | multi-select; new SF scaffolded | M | 3 | ✅ |
| US-407 | As a developer I want to register multiple consumers (developer or AppGroup apps) | list editor; validation per kind | M | 3 | ✅ |
| US-408 | As a developer I want to validate before submitting | server validation + generator dry run; issue list | M | 5 | ✅ |

### E5 – Development review
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-501 | As a reviewer I want a checklist that must be confirmed before approval | all items mandatory; stored with review | M | 3 | ✅ |
| US-502 | As a reviewer I want to send the request back with comments | status CHANGES_REQUESTED; developer notified | M | 2 | ✅ |
| US-503 | As a reviewer I want to see a diff between submissions | JSON diff of configs | C | 3 | ⬜ |

### E6 – Artifact generation
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-601 | Generate proxy endpoint with conditional flow per resource, catch-all 404, fault rules | well-formed XML; every Step has a policy file (unit test) | M | 8 | ✅ |
| US-602 | Generate policies by configuration (OAuth/APIKey/JWT, SA, Quota, CORS, AC, JTP, OAS, KVM, BA, headers) | naming convention; correct order from flowPlan | M | 8 | ✅ |
| US-603 | Generate target endpoint + target server JSON | TLS, timeouts, Google auth | M | 3 | ✅ |
| US-604 | Generate KVM, product, app manifest JSON | no secrets in output | M | 3 | ✅ |
| US-605 | Scaffold new shared flows | bundle + placeholder policy | M | 2 | ✅ |
| US-606 | Generate README for developers | resources, pipeline, how to call, workflow | M | 2 | ✅ |
| US-607 | Generate smoke tests per resource | `tests/smoke/<proxy>.sh` | S | 5 | ✅ (by E27 / F9: `tests/api/<proxy>.json` generated from the contract per operation, smoke profile in production – US-2701, US-2704) |
| US-608 | Run apigeelint in the portal before commit | blocking on errors | S | 3 | ⬜ |

### E7 – Provisioning automation
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-701 | Durable step engine with retry/resume | per-step status, output, error; retry from failed step; resume on boot | M | 8 | ✅ |
| US-702 | Create developers / AppGroups and apps; store client IDs | idempotent; secret to Secret Manager | M | 5 | ✅ |
| US-703 | Commit artifacts to GitHub in one commit on feature branch | Git Data API; no-op when unchanged | M | 5 | ✅ |
| US-704 | Create/update Jenkins jobs (KVM job only if new & missing) | config.xml from SCM | M | 5 | ✅ |
| US-705 | Trigger and await pipelines in dependency order | TS → KVM → SF → proxy; failure stops run | M | 5 | ✅ |
| US-706 | Create API product and grant apps | operations from enabled resources | M | 3 | ✅ |
| US-707 | Record deployment, open PR, notify developer | catalog entry; PR link; notification | M | 3 | ✅ |
| US-708 | Live progress in the UI | polling timeline with links | M | 3 | ✅ |
| US-709 | Bitbucket support | same interface as GitHub client | C | 5 | ⬜ |
| US-710 | Queue-based workers for multi-instance | pg-boss / Cloud Tasks | S | 5 | ⬜ |

### E8 – API discovery
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-801 | Browse/search catalog by text and domain | card grid; filters | M | 5 | ✅ |
| US-802 | Read interactive spec with gateway URLs | Swagger UI; deployment table | M | 5 | ✅ |
| US-803 | Request access from an API page | onboarding wizard pre-selects product | M | 3 | ✅ |

### E9 – Consumer onboarding
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-901 | Wizard capturing consumer type, org, contact, app, APIs, environment | 4 steps; validation per step | M | 5 | ✅ |
| US-902 | Partner/external: upload client certificate; validate; fingerprint | expiry/leaf/key-size/validity checks | M | 5 | ✅ |
| US-903 | Register certificate in LB trust config via pipeline | `apigee-truststore` job | M | 5 | ✅ |
| US-904 | Browser apps: redirect URIs and origins | https only | M | 2 | ✅ |
| US-905 | Security approval with comments | SoD; notifications | M | 3 | ✅ |
| US-906 | Automated developer/AppGroup + app + product grant + credential record | no manual steps | M | 8 | ✅ |
| US-907 | IdP client registration for PKCE apps (DCR) | client created in IdP with redirect URIs | S | 8 | ⬜ |
| US-908 | Certificate expiry reminders & rotation | 30/14/7 day notices; upload new cert (upload + rotation done in US-1613; reminders at 30/14/7 days and on expiry, in-app + e-mail, once per certificate and threshold) | S | 5 | ✅ |

### E10 – Sandbox
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-1001 | See my credentials and reveal secret (audited) | owner only | M | 3 | ✅ |
| US-1002 | Sandbox console with OAuth token handling | sandbox host only; path whitelist from products | M | 5 | ✅ |
| US-1003 | Sandbox mock backends generated from OAS examples | Apigee mock target / response from examples | C | 5 | 🔶 (portal-side: mock response per operation from OAS examples/schemas on the API page; no Apigee mock target yet) |

### E11 – Governance administration
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-1101 | Tune rule severity/enablement and publish ruleset version | history; one active | M | 5 | ✅ |
| US-1102 | Manage users & roles | create/edit/deactivate | M | 3 | ✅ |
| US-1103 | Audit log viewer | filters by entity | M | 3 | ✅ |
| US-1104 | Governance KPIs (top violated rules, lead times) | dashboard | S | 5 | ⬜ |
| US-1105 | Custom rules authored without code (JSONPath + regex) | admin UI | C | 5 | ⬜ |

### E12 – Promotion & lifecycle (next release)
| ID | Story | P | SP |
|---|---|---|---|
| US-1201 | Promotion request dev → test → prod with approvals and change ticket (done in E22, US-2206/2207) | M | 13 |
| US-1202 | Production onboarding (separate from sandbox) with stricter approval | M | 8 |
| US-1203 | API deprecation & sunset workflow (headers, consumer notices) – notices and retirement done in US-1605…1607 and E28 (retirement tasks, US-2810); headers, notification schedule and runbook pipeline: US-2813…2815 | S | 8 |
| US-1204 | Breaking-change detection between spec versions (catalog "Versions & changes" tab shows added/removed/changed operations and breaking changes – done; classification, version check and pipeline gate done in E28, US-2801…2803) | S | 8 |
| US-1205 | Consumer key rotation self-service | S | 3 |

### E13 – Hardening & operations
| ID | Story | P | SP | Status |
|---|---|---|---|---|
| US-1301 | OIDC SSO with IdP group → role mapping | M | 8 | 🔶 (extension point) |
| US-1302 | Workload Identity instead of key files | M | 3 | ⬜ |
| US-1303 | Metrics & alerting on failed provisioning | M | 5 | 🔶 (admins notified + structured log `alert=provisioning_failed`; Cloud Monitoring alert policy to be created at go-live, see 08 §Monitoring) |
| US-1304 | Backup/restore & DR runbook | M | 5 | ⬜ |
| US-1305 | Penetration test & remediation | M | 8 | ⬜ |
| US-1306 | Frontend & API e2e tests (Playwright) | S | 5 | 🔶 (frontend Playwright suite `apps/portal-web/e2e`, desktop + phone; API covered by unit tests only) |

### E14 – YAML generator from requirement documents and target specifications (designer only)
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-1401 | As a designer I want to enter the API context incl. consumer type and classification | wizard step 1; zod-validated | M | 3 | ✅ |
| US-1402 | As a designer I want to upload BRD, user stories, solution and target design documents | PDF/DOCX/TXT/MD/CSV, 10×10 MB, typed, originals kept with SHA-256 | M | 5 | ✅ |
| US-1403 | As a designer I want the documents analysed to identify APIs, resources, fields and operations | Claude analyzer (tool call, schema-validated) + rule-based fallback | M | 13 | ✅ |
| US-1404 | As governance I want one YAML per integration point (one proxy each) | blueprint.apis → one result per API | M | 3 | ✅ |
| US-1405 | As security I want security applied from the consumer type, independent of AI output | deterministic builder; tests per consumer type | M | 5 | ✅ |
| US-1406 | As governance I want generated YAML compliant with all design rules | 0 errors / 0 warnings on sample docs and messy blueprints (tests) | M | 8 | ✅ |
| US-1407 | As a designer I want traceability, assumptions and open questions | x-source-refs, traceability table, analysis tab | M | 3 | ✅ |
| US-1408 | As a designer I want to edit, re-check, preview, download and create a design draft | job page actions; draft enters FR-DES workflow | M | 5 | ✅ |
| US-1409 | As a designer I want to regenerate a single API with extra instructions | partial regeneration | S | 5 | ⬜ |
| US-1410 | As security I want PII redaction before documents leave for the AI provider | configurable redaction | S | 5 | ⬜ |
| US-1411 | As a designer I want OCR for scanned PDFs | tesseract step | C | 3 | ⬜ |
| US-1412 | As a designer I want to share the target's specification | OpenAPI 3.0 / 3.1, Swagger 2.0 or an API document; read at upload with resource count; external references refused | M | 8 | ✅ |
| US-1413 | As a designer I want to choose pass-through or standard | pass-through: target resources and success payloads as is, APIM standard error for failures; standard: design guidelines; both with the same security and data governance | M | 8 | ✅ |
| US-1414 | As a designer I want the same number of resources as the target | one operation per target operation; comparison on the job page, repeated after edits | M | 3 | ✅ |
| US-1415 | As a designer I want to confirm the resources when there is no target specification | status AWAITING_CONFIRMATION; remove, add, address preview, confirm; no YAML before | M | 5 | ✅ |
| US-1416 | As DATA I want data governance derived from the consumers | catalogue terms marked, classification raised, personal data to partner / public consumers as open question | M | 3 | ✅ |
| US-1417 | As a designer I want a guide | Guide 07 (version 2.0) and PDF | M | 3 | ✅ |
| US-1418 | As a DEVELOPER I want renamed paths and fields mapped in the proxy | the proxy generator uses `x-target-operation` / `x-target-name` / `x-target-fields` / `x-target-payload` for the target path and the payload mapping | S | 8 | ⬜ |

### E15 – API publishing with approval
| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-1501 | As a designer I want to request publishing of an approved API for internal, public or both developers | API Publishing page; guideline re-check | M | 5 | ✅ |
| US-1502 | As a designer I want to upload a YAML (API-first or modified spec) and publish it | 422 on error violations; same API + major replaces after approval | M | 5 | ✅ |
| US-1503 | As a publisher I want to approve or reject publishing requests | PUBLISHER role; no self-approval; reject needs comment | M | 3 | ✅ |
| US-1504 | As a public developer I want to see only APIs published for public developers | catalog + onboarding filtered by audience | M | 3 | ✅ |
| US-1505 | As a designer I want to publish to Apigee API hub | API hub integration | S | 8 | ⬜ |

### E16 – Role guides alignment (RG00–RG10)

Guides: [`docs/role-guides/`](role-guides/README.md). Still open from the guides: production onboarding, plans, 180-day inactive apps.

| ID | Story | Acceptance | Priority | Points | Status |
|---|---|---|---|---|---|
| US-1601 | As a product owner I want to be named on every API I own | PRODUCT_OWNER role; designer (or design reviewer) picks the PO; submit refused without one; PO notified; PO reads designs and dev requests | M | 3 | ✅ |
| US-1602 | As Security I want to review confidential, restricted and partner designs before approval | Security review (cleared / concerns); approver cannot approve until cleared; DPO reference required for RESTRICTED | M | 5 | ✅ |
| US-1603 | As a product owner I want to approve consumer access to my Confidential / Restricted / partner APIs | approval steps by classification; one step per person; no self-approval; work queue + notifications | M | 8 | ✅ |
| US-1604 | As Security I want to confirm the DPO approval and contract for Restricted onboarding | checkbox + reference required to approve | M | 2 | ✅ |
| US-1605 | As a product owner I want to deprecate an API with a sunset date and its replacement | minimum notice 6 months partner/public, 3 months internal; reason required; consumers notified; catalog shows deprecated | M | 5 | ✅ |
| US-1606 | As a product owner I want to remind consumers of a deprecated API | reminder to every consumer app owner | S | 1 | ✅ |
| US-1607 | As a product owner I want to retire a deprecated API | after the sunset date or when no consumer is left; hidden from catalog and onboarding; undeploy list for the release manager | M | 3 | ✅ |
| US-1608 | As a consumer I want to search the catalog by capability and filter by environment | search covers resources/operations and domain; environment filter from real deployments | M | 2 | ✅ |
| US-1609 | As a consumer I want to see authentication, quotas, environments and contact on the API page | auth from the spec (scopes, mTLS); quotas from the deployed configuration only; gateway URL per environment | M | 3 | ✅ |
| US-1610 | As a consumer I want to rotate my client secret without downtime | second key on the same app (max. two active); secret in Secret Manager; old key works until revoked | M | 3 | ✅ |
| US-1611 | As a consumer I want to revoke a credential or delete my app | never the last key (delete the app instead); app deletion removes all keys; audited | M | 2 | ✅ |
| US-1612 | As a consumer I want to request a higher quota | product, limit, time unit, expected volume, justification; the API's product owner approves; the API team is told to apply it | M | 3 | ✅ |
| US-1613 | As a partner I want to renew my client certificate without downtime | Security approves; old + new trusted (truststore + app attribute) during an overlap; consumer finishes; needs `sf-mtls-cert-binding-v1` with fingerprint lists (`APIGEE_CERT_BINDING_MULTI`) | L | 8 | ✅ |
| US-1614 | As Security I want to revoke any credential immediately | revoke on the onboarding request; owner notified; audited | S | 1 | ✅ |
| US-1615 | As every role I want the role guides in the repository and matching the portal | RG00–RG10 in docs/role-guides (v1.1): no automatic approval, Security records the DPO agreement, Confluence pages at publish, PUBLISHER approves listings, portal roles table, [NOW]/[TARGET] updated | M | 2 | ✅ |

### E17 – Portal experience & insights
| ID | Story | Acceptance | Priority | Points | Status |
|---|---|---|---|---|---|
| US-1701 | As a user I want to find pages, APIs, designs, requests and onboarding by name from the header | grouped results; Enter opens first hit; Ctrl/Cmd+K; recent and pinned pages | S | 3 | ✅ |
| US-1702 | As a user I want notifications to arrive without reloading | SSE stream (Postgres LISTEN/NOTIFY, multi-instance); "Mark all read"; polling fallback | S | 3 | ✅ |
| US-1703 | As a consumer I want a quality grade for each API | scorecard per API (security / design / documentation, A–E) in catalog and API page | S | 3 | ✅ |
| US-1704 | As a consumer I want code samples and example responses | curl / JavaScript / Python / Java per operation with auth from the spec; open in sandbox console | S | 3 | ✅ |
| US-1705 | As an admin I want portal usage analytics | active users, top pages/APIs, searches without results, onboarding funnel; events kept 180 days | S | 5 | ✅ |
| US-1706 | As a consumer or AI assistant I want docs in Markdown | `/catalog/:id/markdown`, `/catalog/llms.txt` (role-filtered) | C | 2 | ✅ |
| US-1707 | As a user I want an accessible, fast portal | skip link, focus rings, 24px targets, empty states, skeletons, per-page code splitting, dark-mode audit | S | 3 | ✅ |
| US-1709 | As a team member I want to see where every API is in its lifecycle, who has to act next and where rejected work goes | API Lifecycle page + Journey tab: graph like a git commit graph (trunk, branches per development request / consumer, rework branches merging back), waiting-on people and age, "Waiting on me" / "Blocked" filters, live refresh | S | 5 | ✅ |
| US-1710 | As a user I want the portal to carry our brand and behave like the Cloud console I already know | Tech Marvaly logo/name (header, login, favicons, tab titles, mails); softer nav colours, hover states and name tooltips; account tooltip + panel (switch account); notifications count ring + panel; ⋮ Settings and utilities; Appearance (light / dark / same as device); configurable keyboard shortcuts (`?`, `/`, G then N …); Recently visited search; foldable menu groups; loading skeleton | S | 3 | ✅ |
| US-1708 | As a consumer I want to ask questions of the docs | Claude answers from published specs only, with links | C | 5 | ⬜ |

### E18 – Error framework
Guide: [`docs/guides/10-error-framework.md`](guides/10-error-framework.md).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-1801 | As an API developer I want one shared flow that returns a standard, localised error | `sf-error-handler-v1`: `errfw.input.*`; lookup SYSTEM.CODE → SYSTEM.DEFAULT → GLOBAL.DEFAULT → built-in 500; override only for defaults; language input → Accept-Language → default → en; FaultRule and raise modes; tested in `errorHandlerSharedFlow.test.ts` | M | 8 | ✅ |
| US-1802 | As the platform team I want error sets deployed into the environment KVM by Jenkins | `ci/Jenkinsfile.errors`; `apigee-deploy.sh` kind `errors` upserts entries and deletes only the `remove` keys; release-prod/-branch accept `errors` | M | 5 | ✅ |
| US-1803 | As a designer or developer I want to manage error systems | add / edit / deactivate / delete (only without errors); GLOBAL built in | M | 2 | ✅ |
| US-1804 | As a designer or developer I want to create and edit errors | system from list, code, HTTP status, messages per language, default language, proxies, tags, notes, APIM task; KVM preview with 8 KB limit | M | 5 | ✅ |
| US-1805 | As a catalogue owner I want no duplicate errors | unique SYSTEM.CODE (DB); live key availability, similar-error and same-reason hints | M | 3 | ✅ |
| US-1806 | As a reviewer I want to approve or request changes to errors | DRAFT → SUBMITTED → APPROVED / REJECTED; no self-approval; editing an approved error creates a new version, approved version stays deployable | M | 5 | ✅ |
| US-1807 | As a reviewer I want to deprecate an error | APIM task + comment; GLOBAL.DEFAULT protected; next deployment removes the key | M | 2 | ✅ |
| US-1808 | As any role I want to search the error catalogue | text + system, code, status, HTTP status, proxy, task, tag, language in any combination; paged | M | 3 | ✅ |
| US-1809 | As a team lead I want to see what each APIM task introduced or modified | history with field-level diff per change; Task Tracking page per task | M | 5 | ✅ |
| US-1810 | As a developer I want to select errors to deploy and preview them | proxy / task / tag / system / keys / text + defaults; approved versions only; skipped and removed lists; set name derived from the selection | M | 5 | ✅ |
| US-1811 | As a developer I want the portal to deploy errors to non-production and verify them | commit `errors/sets/<set>.json` + PR, jobs `apigee-errors-<set>`, run, read KVM back, live state per error; retry on failure | M | 5 | ✅ |
| US-1812 | As a release manager I want production error deployments to run only by hand | portal commits and creates `release-prod/apigee-errors-<set>`, status AWAITING_MANUAL; job runs from the default branch with approval | M | 3 | ✅ |
| US-1813 | As a reviewer I want to check what is live in an environment | in sync / outdated / not deployed / unknown keys; needs `apigee.keyvaluemapentries.list` for the portal SA | S | 3 | ✅ |
| US-1814 | As every role I want a guide to the error framework | Guide 10: shared-flow usage, KVM format, portal pages, deployment, setup checklist | M | 1 | ✅ |

### E19 – Traffic & consumption framework (F4)
Guides: [`docs/guides/11-traffic-framework.md`](guides/11-traffic-framework.md) (how it works), [`docs/guides/12-traffic-framework-user-guide.md`](guides/12-traffic-framework-user-guide.md) (per role).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-1901 | As the platform team I want one shared flow that enforces product, proxy and resource limits per consumer | `sf-traffic-policy-v1`: KVM `C.<client_id>` / `X.<proxy>` cached 5 min; override in window → default → none per level; backend protection; stable counter keys; 403 SUSPENDED, 429 SPIKE / QUOTA_* via `sf-error-handler-v1`; rate-limit headers; tested in `trafficSharedFlow.test.ts` | M | 8 | ✅ |
| US-1902 | As a developer I want the generator to use the traffic framework | Frameworks → Traffic; `FC-Traffic-<op>` per operation flow; no proxy-wide SA/Quota; `X-RateLimit-*` and `Retry-After`; product attributes `tier`, `traffic.spike`; needs API key / OAuth CC; exclusive with SF-FW-Quota / Spike-Arrest | M | 5 | ✅ |
| US-1903 | As a product owner I want a tier catalogue | create / edit / deactivate tiers; developer picks a tier in the form (copies quota and spike) | M | 3 | ✅ |
| US-1904 | As a developer I want to maintain proxy and operation defaults | editor with backend rate, proxy and operation defaults; heavy operations (OAS) need a quota default; consistency warnings; seeded on G2 approval | M | 5 | ✅ |
| US-1905 | As an architect I want to set ceilings and approve proxy defaults | ARCHITECT role; only architects change ceilings; DRAFT → SUBMITTED → APPROVED / REJECTED; no self-approval; versioning keeps the approved version deployable | M | 5 | ✅ |
| US-1906 | As the API team I want to raise, lower or suspend one consumer's limit | product / proxy / operation level; quota and/or spike; suspend = 0; one open limit per app and target; preview of ceilings, unreachable limits, approvals | M | 5 | ✅ |
| US-1907 | As a product owner I want to approve consumer limits; above a ceiling an architect approves too | the API's named product owner (another product owner for their own change) → architect above ceiling, different person; reject with reason; notifications | M | 5 | ✅ |
| US-1908 | As the API team I want temporary limits | valid from / to, max 90 days, renewal by change; gateway ignores expired ones; reminders 7 days before and after the end | M | 3 | ✅ |
| US-1909 | As Security I want to suspend a consumer immediately during an incident | emergency suspension approved at once, ends an open limit on the target, informs the product owner; end afterwards | M | 3 | ✅ |
| US-1910 | As a consumer I want an approved quota request to become my limit | optional end date; approval creates an approved product-level consumer limit; My Limits shows the effective limits per API | M | 3 | ✅ |
| US-1911 | As a developer I want to deploy limit sets and verify them | consumer- / proxy- / product- / task- / all sets; `traffic/sets/<set>.json` + PR; `apigee-traffic-<set>`; KVM read-back; Check what is live; production via `release-prod` with app lookups in the target org | M | 8 | ✅ |
| US-1912 | As a consumer I want my limits to follow key rotation | rotation / revocation / app deletion redeploys `consumer-<app>` to the non-production environment; revoked keys removed | S | 2 | ✅ |
| US-1913 | As a designer I want rules for traffic classes | TRF-001 (`x-traffic-class` standard / heavy, error), TRF-002 (429 headers on heavy operations, warning); guideline §5.5 | S | 2 | ✅ |
| US-1914 | As every role I want guides to the traffic framework | Guide 11 (changes, runtime, KVM, deployment, setup) and Guide 12 (step by step per role); role guides updated | M | 1 | ✅ |
| US-1915 | As a product owner I want usage dashboards per consumer and level (F4.8 KPIs) | 429 / 403 rates, top consumers, limits close to exhaustion, from logging (F5) or Apigee Analytics | S | 8 | ⬜ |
| US-1916 | As a product owner I want monetization (rate plans, billing) | Apigee monetization, linked to tiers | C | 13 | ⬜ |

### E20 – Observability & logging framework (F5)
Guides: [`docs/guides/13-observability-framework.md`](guides/13-observability-framework.md) (how it works), [`docs/guides/14-observability-framework-user-guide.md`](guides/14-observability-framework-user-guide.md) (per role).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2001 | As an architect I want one correlation id and trace context on every call | `sf-trace-context-v1` in the pre-proxy flow hook: valid W3C `traceparent` continued with a new span id, invalid / missing → new trace; `X-Correlation-ID` reused when valid, otherwise replaced; both sent to the backend; correlation id returned on every response; tested | M | 5 | ✅ |
| US-2002 | As an architect I want one structured log entry per call in a fixed format | `sf-logging-v1` extended (same name): log standard `apim-log v1` (allow list, 27 fields, schema version), no keys / tokens / raw paths / query strings / raw IPs, salted IP hash from Secret Manager via encrypted KVM, logged once per call (hook, proxy or fault rule) | M | 8 | ✅ |
| US-2003 | As a product owner I want analytics dimensions for tenant, tier, consumer, operation and error code | `sf-analytics-dimensions-v1` (DataCapture, 10 `dc_apim_*` collectors incl. error code / system / source and F4 level / source); collectors created before deployment; app attribute `tenant` on new apps | M | 5 | ✅ |
| US-2004 | As the platform team I want F5 applied to every proxy without code in proxies | flow-hook wrappers `sf-hook-preproxy-v1` / `sf-hook-postproxy-v1`; generator adds `AM-Op-<op>` and the fault-path callout; hook-provided flows not attached per proxy; pre-deploy check | M | 5 | ✅ |
| US-2005 | As OPS I want dashboards and alerts as code for every proxy | `observability/monitoring/proxies/<proxy>/` dashboard (golden signals + error codes) and alerts (5xx ratio, p95); platform alerts (AUTH, 429); log metric `apim_error_calls`; applied by the development request and by observability deployments; idempotent | M | 8 | ✅ |
| US-2006 | As OPS I want to manage observability settings and deployments per environment | OPS role; settings (hooks ATTACH / DETACH / LEAVE, trace sampling ≤ 20 % in prod, salt reference, project, channels, thresholds) with optimistic locking; deployment = commit + PR + `apigee-observability-platform` + read-back; production via `release-prod`; What is live | M | 8 | ✅ |
| US-2007 | As OPS I want to find one call by correlation or trace id | Find a call → Logs Explorer and Cloud Trace links + query; ids validated; the portal reads no logs; Monitoring links on the API page | M | 3 | ✅ |
| US-2008 | As OPS I want a runbook link per error code | Error Catalogue → Runbook (http/https), history, audit; alert texts point to it | S | 2 | ✅ |
| US-2009 | As every role I want guides to the observability framework | Guide 13 (changes, runtime, log standard, pipeline, setup, IAM) and Guide 14 (step by step per role); role guides updated | M | 1 | ✅ |
| US-2010 | As OPS I want SLOs with burn-rate alerts | SLO per proxy as code; burn-rate alerts | S | 8 | ⬜ |
| US-2011 | As OPS / SEC I want an error-code analytics page in the portal | error codes per API / consumer / period from the log metric or Analytics; % resolved to a catalogue code (F5 KPI) | S | 8 | ⬜ |
| US-2012 | As Security I want security events exported to the SIEM | log sink on `apigee-api-transactions` (AUTH errors, abuse), managed as code | S | 5 | ⬜ |

### E21 – Configuration, environments & secrets framework (F7)
Guides: [`docs/guides/15-config-environments-framework.md`](guides/15-config-environments-framework.md) (how it works), [`docs/guides/16-config-environments-user-guide.md`](guides/16-config-environments-user-guide.md) (per role).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2101 | As OPS I want an environment matrix | Configuration → Environments: environments from the portal settings, stage, org / Apigee environment (exists), config folder, environment groups and hostnames (live), region, owner, daily drift check; optimistic locking; audit | M | 5 | ✅ |
| US-2102 | As a developer I want property sets for non-secret settings per environment | Property sets in the development request (names, keys, no secret-like keys, no duplicates); `propertysets/<env>/<name>.properties` generated (dev values, `CHANGE-ME` elsewhere, write-once); job `apigee-propertyset-<name>` (+ `release-prod`, `release-nonprod`); DEPLOY_PROPERTY_SETS before the proxy; README section | M | 8 | ✅ |
| US-2103 | As the platform team I want no proxy deployed while its configuration is incomplete | `ci/scripts/config-check.js` (single source, also loaded by the portal): target servers, environment KVMs + literal keys, property sets of the bundle; files, `CHANGE-ME`, missing keys, live existence; runs in `Jenkinsfile.proxy` and before every `release-prod` / `release-nonprod` proxy import; fails closed; `NOT_IN_GIT` warning for items configured outside git; `SKIP_CONFIG_CHECK` logged bypass; tested | M | 8 | ✅ |
| US-2104 | As a developer I want to see and edit my API's configuration per environment | Configuration → API configuration: completeness (same verdicts as the pipeline) with live check; editor for target server, KVM entries (secret = Secret Manager reference), property sets; validation (placeholders, TLS, production hosts, own items only, reference format and existence) | M | 8 | ✅ |
| US-2105 | As a developer / OPS I want configuration changes applied through git | Configuration change = commit + PR on `portal/config-<proxy>-<env>`; non-production: `apigee-config-platform` with an item scope, then read-back; production: AWAITING_MANUAL with the `release-prod` jobs; resumable workflow `CONFIG_CHANGE`; one running change per API and environment; retry | M | 8 | ✅ |
| US-2106 | As OPS I want a drift check between git and Apigee | target servers (fields), KVMs and entries (plain values only, secrets by presence), property sets (keys), F5 flow hooks, secret existence and age; names only in findings; severities; daily scheduler + on demand; OPS notified of new HIGH findings | M | 8 | ✅ |
| US-2107 | As OPS I want to resolve drift findings | Revert (re-apply git, prune extra entries; not in production), bring into git (target servers, property sets; PR), accept (reason, carried over by fingerprint); finding status follows the change | M | 5 | ✅ |
| US-2108 | As Security I want a secrets inventory and a rotation policy | rotation policy per environment set by SECURITY only; Configuration → Secrets: references, KVM use, exists / state / age, overdue; metadata only, never values; Security notified of every new secret reference; secret drift findings | M | 5 | ✅ |
| US-2109 | As the platform team I want the new pipelines and kinds | `ci/Jenkinsfile.config` (`apigee-config-platform`, non-production only, `check` and item scopes), `ci/Jenkinsfile.propertyset`, kinds `propertyset` / `config` in `apigee-deploy.sh`, `propertyset` in the release jobs, created by `bootstrap:apim` | M | 5 | ✅ |
| US-2110 | As an admin I want F7 in Integration Health | Configuration (F7) check: read access for the drift check, last drift checks; warning only | S | 2 | ✅ |
| US-2111 | As every role I want guides to the configuration framework | Guide 15 (changes, standard, check, drift, setup, IAM) and Guide 16 (step by step per role); role guides, guidelines and go-live guide updated | M | 2 | ✅ |
| US-2112 | As a developer I want reused target servers / KVMs validated before provisioning | VALIDATE fails with the names when a reused item does not exist in dev | S | 1 | ✅ |
| US-2113 | As a product owner I want a feature flags page | flags per API and environment on top of property sets, with history and approvals | S | 8 | ⬜ |
| US-2114 | As Security I want automatic secret rotation | rotation schedule in Secret Manager; new version triggers the KVM refresh in every environment that uses it | S | 8 | ⬜ |
| US-2115 | As the platform team I want environments, environment groups and flow hooks as Terraform | Terraform module per org; plan in the PR; the portal reads the matrix from it | S | 13 | ⬜ |
| US-2116 | As OPS I want drift checks for production in another org | portal credentials for the production org (read-only) or a scheduled `release-prod` check job reporting to the portal | S | 5 | ⬜ |

### E22 – CI/CD & release management framework (F8)
Guides: [`docs/guides/17-cicd-release-framework.md`](guides/17-cicd-release-framework.md) (how it works), [`docs/guides/18-cicd-release-user-guide.md`](guides/18-cicd-release-user-guide.md) (per role).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2201 | As the platform team I want one golden quality-gate stage for every proxy and shared flow pipeline | `ci/scripts/quality-gates.js` (single source, no dependencies, also loaded by the portal): spec, apigeelint (blocks), secret scan, unit tests `tests/unit/<artifact>/`, Spectral; settings in `ci/quality-gates.json`; replaces the lint stage in `Jenkinsfile.proxy` / `.sharedflow` and in `apigee-deploy.sh`; `gates-report.json` archived; tested | M | 8 | ✅ |
| US-2202 | As Security I want secrets found before anything is deployed | secret scan rules (private keys, SA keys, provider tokens, JWT, credentials in URLs and policies, hard-coded secrets, plain KVM secrets); findings with file / line / rule, never the matched text; configuration files scanned in `apigee-deploy.sh`; generated files scanned before the portal commits them | M | 5 | ✅ |
| US-2203 | As the platform team I want a release record of every deployment | bundle hash (sha256, order / location independent) as release identity; one `apim-release` line in the build description of every deploying job (also when the smoke test fails); portal records provisioning, promotion, rollback and manual builds; one LIVE row per API and environment; REPLACED / ROLLED_BACK | M | 8 | ✅ |
| US-2204 | As OPS I want to see what is deployed where, including changes outside the pipeline | Releases overview (API × path), API page per environment (live revision, in step with Apigee); scheduled and on-demand sync of Jenkins records and live revisions; OUTSIDE_PIPELINE rows; health warning | M | 5 | ✅ |
| US-2205 | As an architect I want a release policy | path from the F7 environment matrix; per stage approvals, change ticket, evidence, Security for sensitive APIs; production rollback approvals; same-bundle rule; gate settings published with a PR; optimistic locking; Security owns the security settings and only Security relaxes them; audit | M | 5 | ✅ |
| US-2206 | As a developer I want to promote the same revision to the next environment | promotion request with ticket / evidence / notes; checks: previous environment live, same org, F7 configuration complete, one open request; approvals with segregation of duties (no self-approval, named product owner, reason for rejection); `apigee-promote-platform` deploys the existing revision (kind `revision`, F7 check, override, wait READY, record); read-back; resumable `RELEASE_REQUEST` run; next step notified | M | 13 | ✅ |
| US-2207 | As a release manager I want production releases tied to the tested release | production promotion approved in the portal → AWAITING_MANUAL with `release-prod/apigee-proxy-<p>`; Check production run records the build, compares the bundle hash with the tested release (mismatch notifies OPS / ARCHITECT); default-branch bundle check at request time | M | 8 | ✅ |
| US-2208 | As OPS I want rollback in one action | non-production: `apigee-rollback-platform` run by the portal at once; production: `release-prod/apigee-rollback-platform` with Jenkins approval and required CHANGE_TICKET, only to a revision production ran before, optional portal approvals; OPS notified | M | 5 | ✅ |
| US-2209 | As an architect / OPS I want DORA metrics | deployment frequency, lead time, change failure rate, time to restore, % through the pipeline per environment and window; tested formulas | S | 3 | ✅ |
| US-2210 | As every role I want guides to the CI/CD & release framework | Guide 17 (changes, gates, record, promotion, rollback, setup, IAM) and Guide 18 (step by step per role); role guides, guidelines, go-live and release-pipeline guides updated | M | 2 | ✅ |
| US-2211 | As a developer I want a breaking-change gate | spec diff against the version live in the target environment blocks a breaking change without a new major version (with F10) | S | 8 | 🔶 (gate `compat` compares with the default branch and blocks VER-001 with *block*: US-2803; comparison with the revision deployed in the target environment still open) |
| US-2212 | As a tester I want contract and functional test gates | F9 test suites as gates before promotion; results attached as evidence automatically | S | 8 | 🔶 (contract gate and result as promotion check: US-2705 / US-2707; functional suites as a gate: US-2717) |
| US-2213 | As a product owner I want release notes generated | from the spec diff, error catalogue changes and task IDs, attached to the release and the Confluence page | S | 5 | ⬜ |
| US-2214 | As OPS I want canary releases | weighted target routing between revisions with automatic promotion / rollback on error rate | C | 13 | ⬜ |
| US-2215 | As the platform team I want the pipeline as a Jenkins shared library | `apim-pipeline-lib` repository with versioned stages for proxies, shared flows, configuration and error sets | C | 8 | ⬜ |
| US-2216 | As a developer I want shared flows promoted from the portal | promote / roll back shared flows like proxies (the jobs and script already support `ARTIFACT_KIND=sharedflow`) | S | 3 | ⬜ |

### E23 – API security profiles framework (F2)
Guides: [`docs/guides/19-security-profiles-framework.md`](guides/19-security-profiles-framework.md) (how it works), [`docs/guides/20-security-profiles-user-guide.md`](guides/20-security-profiles-user-guide.md) (per role).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2301 | As Security I want a catalogue of approved security profiles | `internal-apikey`, `internal-jwt`, `partner-mtls-oauth`, `public-pkce`, `system-gcp`; fixed structure in `security.standard.ts`; Security edits parameters (status, JWT algorithms RS256 / ES256, IdP issuer + JWKS per environment, threat ceilings) with reason, optimistic locking and history; RETIRED / IdP removal refused while in use | M | 5 | ✅ |
| US-2302 | As the platform team I want one baseline on every proxy | `sf-security-baseline-v1` in the Pre-proxy flow hook (`sf-hook-preproxy-v1`, continueOnError=false): header hygiene, payload / mTLS / credential / algorithm checks, JSON / XML / injection protection, profile authentication, identity headers; KVM `security-profiles` (SETTINGS, `P.<proxy>`); modes profile / exception / unregistered; tested in a VM | M | 13 | ✅ |
| US-2303 | As Security I want profile proxies to have no authentication of their own | generator: no VerifyAPIKey / OAuthV2 / VerifyJWT / SF-AUTH with a profile; `FC-SecurityRaise` + `FC-SecurityGuard` (503 `AUTH.BASELINE_NOT_APPLIED`); `flowPlan.ts` order; product attribute `security.profile`; legacy proxies unchanged | M | 8 | ✅ |
| US-2304 | As a designer / developer I want scopes and object checks per operation generated | operation scopes from the OAS `security` (oauth2 / openIdConnect); claim = path parameter per operation; `FC-Authz-<op>` → `sf-authz-claim-match-v1` (403 `INSUFFICIENT_SCOPE` / `OBJECT_FORBIDDEN`, errors deny); product scopes | M | 8 | ✅ |
| US-2305 | As a developer I want to pick a profile in the development request | profile pre-selected from the consumer type when the baseline is ready; form sets and locks auth type, mTLS, binding, CORS, SF-AUTH; audience, service accounts, claim match; rules per profile in form and provisioning; `GOOGLE_ID_TOKEN` auth type; README section | M | 5 | ✅ |
| US-2306 | As Security / OPS I want profiles deployed per environment | registration file + `SECURITY_REGISTER` step before the dev deployment; environment file (settings, proxies, `NO_PROFILE` exceptions, prune) via `apigee-security-platform`; preview with skipped proxies; read-back; resumable `SECURITY_DEPLOYMENT` run; production via commit + PR + `release-prod` job | M | 8 | ✅ |
| US-2307 | As Security I want a pipeline gate against own or missing authentication | gate `security` in `quality-gates.js`: own auth next to a profile / no auth at all fail with `block`, approved exceptions per environment from `security/exceptions.json`; setting `securityBaseline` off / warn / block in the release policy; only Security weakens it | M | 5 | ✅ |
| US-2308 | As Security I want time-limited exceptions | request (DEVELOPER / ARCHITECT / OPS) with task, justification, compensating controls, environments, end date ≤ 180 days; decision by Security, never the requester, may only shorten; revoke; automatic expiry; notifications; audit | M | 5 | ✅ |
| US-2309 | As Security / OPS I want coverage and drift | KPIs (% with profile, legacy, exceptions open / active / ending in 14 days, certificates expiring in 30 days); per environment what is live (shared flows, hook continueOnError, KVM missing / outdated / extra); health check *Security profiles (F2)* | M | 5 | ✅ |
| US-2310 | As a consumer I want catalogue errors for every security failure | error system AUTH with 12 codes seeded (migration 015); kept in step with the standard and the JavaScript (tested) | S | 3 | ✅ |
| US-2311 | As Security I want the OWASP API Top 10 control mapping in the portal | API1–API10 → controls → owners on *Standard & OWASP* | S | 2 | ✅ |
| US-2312 | As every role I want guides to the security profiles framework | Guide 19 (internals, setup, IAM, rollback) and Guide 20 (per role, negative tests, pilot); role guides, guidelines and go-live guide updated | M | 3 | ✅ |
| US-2313 | As Security I want Advanced API Security scores as a release gate | promotion blocked below a score threshold per environment; abuse detection and security actions (add-on) | S | 8 | ⬜ |
| US-2314 | As a developer I want a BOLA pattern library | object checks on body fields, lists and hierarchies, beyond claim = path parameter | S | 8 | ⬜ |
| US-2315 | As OPS I want automatic key and certificate rotation | rotation of consumer keys and client certificates with overlap, driven by the 30 / 14 / 7 day reminders | C | 13 | ⬜ |
| US-2316 | As a tester I want negative security tests run automatically | the Guide 20 negative tests as an F9 suite per profile, attached as promotion evidence | S | 5 | 🔶 (missing auth and wrong scope generated and run after every deployment: US-2701; the rest with US-2713) |

### E24 – Data governance & privacy framework (F3)
Guides: [`docs/guides/21-data-governance-framework.md`](guides/21-data-governance-framework.md) (how it works), [`docs/guides/22-data-governance-user-guide.md`](guides/22-data-governance-user-guide.md) (per role).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2401 | As data governance I want a field catalogue | business terms with class, personal-data flag, category, purposes, record retention, owner, aliases, status; 15 terms seeded (migration 016, in step with `DEFAULT_TERMS`, tested); DATA adds / edits with reason, optimistic locking and history; term details show exposures | M | 5 | ✅ |
| US-2402 | As data governance I want class policies | PUBLIC / INTERNAL / CONFIDENTIAL / RESTRICTED with log retention, DATA review, caching; RESTRICTED always reviewed and never cached, CONFIDENTIAL never in shared caches; versioned | M | 3 | ✅ |
| US-2403 | As a designer I want to classify fields in the spec | `x-data-term`, `x-data-classification`, `x-pii`; lint DATA-001 (invalid), DATA-002 (above the API), DATA-003 (personal data below CONFIDENTIAL) as errors, DATA-004 (unmarked personal-looking field) as warning; reference spec and template updated; YAML generator raises the API to CONFIDENTIAL when it marks personal data | M | 5 | ✅ |
| US-2404 | As a designer / DATA I want the data view of a design | Data tab: effective class per field (parameters, bodies with JSONPath, headers; $ref resolved), markers, masked, *looks personal*, catalogue suggestions, unknown terms, the API's mask set | M | 5 | ✅ |
| US-2405 | As data governance I want to review confidential and restricted designs | DATA review (`DATA_OK` / `DATA_CONCERNS`) required by class policy or restricted fields, snapshotted at submit; approval blocked until cleared; no self-review; notifications, journey step, dashboard task | M | 5 | ✅ |
| US-2406 | As Security / DATA I want sensitive fields masked in debug sessions | mask set per API from explicitly sensitive fields; baseline mask for credentials and tokens; environment file (replace mask, prune `A.*`) and registration file (add to mask) via kind `datagov` (`apigee-datagov-platform`, `release-prod`); preview; read-back; resumable `DATA_DEPLOYMENT` run | M | 8 | ✅ |
| US-2407 | As OPS I want log retention by data class | KVM `data-governance` `A.<proxy>` = class + retention; `sf-logging-v1` writes `dataClass` (continueOnError, tested in a VM); `data/logging/retention.json` with bucket and sink filter per class | M | 5 | ✅ |
| US-2408 | As a developer I want the development request to register the API's data | `GIT_COMMIT` adds the registration once dev has a data deployment; `DATA_REGISTER` step before `DEPLOY_PROXY`; cache rule: no cache shared flow for data whose class is never cached | M | 5 | ✅ |
| US-2409 | As DATA I want to find where data is exposed | exposures by term (marked fields + unmarked alias matches) or class over submitted / approved / deprecated APIs with proxies | S | 3 | ✅ |
| US-2410 | As DATA / OPS I want coverage and what is live | KPIs (% APIs classified, % fields explicit, suspected unmarked, restricted without approval, mask coverage per environment); what is live per environment (mask missing, KVM missing / outdated / extra); health check *Data governance (F3)* | M | 3 | ✅ |
| US-2411 | As every role I want guides to the data governance framework | Guide 21 (internals, setup, IAM, rollback) and Guide 22 (per role, pilot); security guidelines §11, role guides and go-live guide updated | M | 3 | ✅ |
| US-2412 | As a product owner I want responses filtered by consumer entitlement | `sf-response-filter` in the target PostFlow removes field groups by the product attribute `data.entitlements`; field groups chosen at onboarding | S | 13 | ⬜ |
| US-2413 | As DATA I want a full data flow register | which API / proxy exposes which classified field to which consumer apps, exportable | S | 8 | ⬜ |
| US-2414 | As DATA / Security I want log samples scanned for personal data | scheduled Cloud DLP scan of log samples; findings feed the *PII in log scans* KPI (target 0) | S | 8 | ⬜ |
| US-2415 | As DATA I want residency rules | restricted data served only from approved regions (environment groups per region), checked at deployment | C | 8 | ⬜ |
| US-2416 | As OPS I want log buckets and sinks managed by the pipeline | buckets, sinks and `_Default` exclusions created from `retention.json` by a job | S | 5 | ⬜ |
| US-2417 | As DATA I want field entries closed when an API is retired | retire closes the API's exposures and checks the log retention | C | 3 | ⬜ |

### E25 – API design governance framework (F1, Next)
Guides: [`docs/guides/23-design-governance-framework.md`](guides/23-design-governance-framework.md) (how it works), [`docs/guides/24-design-governance-user-guide.md`](guides/24-design-governance-user-guide.md) (per role). The F1 MVP (rule engine, blocking upload, review, templates, YAML generator) is E2 / E14; the Spectral export is US-209.

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2501 | As an architect I want a shared standards library | `templates/api-standards/v1/common.yaml` (valid OAS): `Error`, `ProblemDetails`, `Money`, `Address`, `Pagination`, `limit` / `offset` / `idempotencyKey` / `correlationId`, 9 error responses, 5 headers; owned by ARCHITECT, changed by PR, breaking change = new version folder | M | 3 | ✅ |
| US-2502 | As a designer I want to reference the library with `$ref` | `api-standards/<v>/<file>.yaml#/components/<kind>/<name>` (any path prefix) bundled at lint and upload into `components` with `x-standard`, transitive components included; stored spec is the bundled one; LIB-003 (error, not waivable) for unknown refs, wrong kind and name clashes; idempotent | M | 8 | ✅ |
| US-2503 | As an architect I want re-invented and modified library components reported | LIB-001 (Money / Address / ProblemDetails look-alikes) and LIB-002 (modified copy, unknown marker) as warnings; DATA-004 and the F3 field extraction skip library components | M | 3 | ✅ |
| US-2504 | As a consumer I want idempotent create operations | IDEM-001 (warn) for POST → 201 without `Idempotency-Key`; library parameter; reference spec, template and YAML generator use it | M | 2 | ✅ |
| US-2505 | As a designer I want a naming registry | latest version of every API (not rejected / retired) by domain with base path, versions and resources, searchable; lint NAME-001 (similar name / same title) and NAME-002 (same base path) as warnings | M | 5 | ✅ |
| US-2506 | As an architect I want an exceptions register of rule waivers | per API + rule + optional location, justification, compensating controls, end date ≤ 180 days; decided by the rule owner (DATA for `DATA-*`, SECURITY for security rules, ARCHITECT otherwise), never the requester, end date only shortened; one open waiver per scope; revoke; expiry job; notifications; audit | M | 8 | ✅ |
| US-2507 | As a reviewer I want waived findings visible but not counted | lint marks waived findings (id, end date), counts and validity exclude them; `PARSE`, `OAS-SCHEMA`, `LIB-003` never waived; submit stores the re-lint report; report shows ruleset version, waived count, library components; **Request waiver** link prefilled | M | 3 | ✅ |
| US-2508 | As a design reviewer I want a mandatory review checklist | 9 items (design guidelines §11) all required to approve, stored with the review (version + items), shown in the history | M | 3 | ✅ |
| US-2509 | As an architect I want design governance KPIs | first-time-right, median review lead time, findings per spec, library use, waivers requested / active / ending / past expiry, top findings, period selectable | S | 3 | ✅ |
| US-2510 | As an architect I want to own the ruleset | ARCHITECT views and publishes ruleset versions (with APPROVER, SECURITY) | M | 1 | ✅ |
| US-2511 | As every role I want guides to the design governance framework | Guide 23 (internals, setup, rollback) and Guide 24 (per role, pilot); design guidelines §11–13, role guides and go-live guide updated | M | 3 | ✅ |
| US-2512 | As an architect I want approved specs registered in Apigee API hub | approved spec and version published to API hub on approval / publication, kept in sync on deprecation | S | 8 | ⬜ |
| US-2513 | As an architect I want a nightly re-lint debt report | all approved specs re-linted against the newest ruleset; new findings per API and rule; trend | S | 5 | ⬜ |
| US-2514 | As an architect I want a rule impact simulation | before publishing a ruleset, show how many APIs (and which) would fail or get new warnings | S | 5 | ⬜ |
| US-2515 | As a developer I want the pipeline to re-lint with the same ruleset version | the proxy pipeline lints the embedded spec with the ruleset version recorded at approval and fails on errors | S | 5 | ⬜ |
| US-2516 | As an architect I want the library in its own repository | `api-standards` Git repository with releases, published to the portal; consumers pin a release | C | 5 | ⬜ |

### E26 – Reusable mediation & integration patterns framework (F6, Next)
Guides: [`docs/guides/25-mediation-patterns-framework.md`](guides/25-mediation-patterns-framework.md) (how it works), [`docs/guides/26-mediation-patterns-user-guide.md`](guides/26-mediation-patterns-user-guide.md) (per role). The F6 MVP (shared-flow selection and scaffolding in the development form, error handler) is E4 / E6 / E18.

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2601 | As a developer I want a pattern catalogue | page `/patterns`: every pattern with status (available / platform / planned), purpose, how to use, inputs, outputs, errors, configuration, replaces, generated example, version, owner, sign-offs; catalogue is code (`patterns.standard.ts`) in step with the bundles and the platform artifacts (tested) | M | 5 | ✅ |
| US-2602 | As a developer I want backend authentication as a pattern | `sf-target-auth-v1`: OAuth 2.0 client credentials with token cache (expiry − 60 s, 60 s–1 h), Basic, API key header; KVM `target-auth` per environment, credentials only into `private.*`; fails closed with `TARGET_AUTH_CONFIG` 500 / `TARGET_AUTH_TOKEN` 502 via the error framework | M | 8 | ✅ |
| US-2603 | As a developer I want a standard response cache | `sf-cache-v1`: GET only, private per consumer, key = proxy / operation / consumer / path / sorted query / Accept, TTL 1–86400 s, `no-cache` / `no-store` honoured, 200 ≤ 256 KB stored, `X-Cache` HIT / MISS, hit skips the backend | M | 5 | ✅ |
| US-2604 | As a consumer I want idempotent create operations enforced | `sf-idempotency-v1`: key format check, required option (400), same payload → stored first 2xx answer with `Idempotent-Replayed: true`, other payload → 422, TTL 60–604800 s; unauthenticated calls never remembered | M | 8 | ✅ |
| US-2605 | As a developer I want to select patterns in the development form | **Patterns** tab; rules: one backend authentication only, https token URL, credentials per mode, GET-only cache, POST-only idempotency, TTL ranges; problems never echo a credential | M | 5 | ✅ |
| US-2606 | As security I want backend credentials never stored in the portal or git | credentials moved to Secret Manager on save draft and submit (reference kept, value emptied); KVM file holds `valueFrom.secretManager` only; generator refuses a credential without reference | M | 3 | ✅ |
| US-2607 | As a developer I want the generator to insert the patterns | FlowCallouts with parameters at the flow plan's attach points (target PreFlow; end of the operation flow after authz and traffic; start of the PostFlow response); RouteRule `pattern-short-circuit` without target; target-auth KVM file per environment (dev) and write-once CHANGE-ME placeholders (release environments); KVM deployed and job created at provisioning; pattern flows checked as deployed in dev | M | 8 | ✅ |
| US-2608 | As data governance I want the cache rule to cover the patterns | F3 refuses `sf-cache-v1` and `sf-idempotency-v1` for classes never cached (RESTRICTED) | M | 1 | ✅ |
| US-2609 | As a reviewer I want hand-written equivalents flagged | pattern hints on validate (`*_FROM_KVM` backend auth, new shared flows named like a pattern); checklist item "No hand-written equivalent of a catalogue pattern" | M | 2 | ✅ |
| US-2610 | As an architect I want pattern proposals | propose (DEVELOPER / REVIEWER / OPS / ARCHITECT; name `sf-…-vN`, one open per name, existing name → next version); ARCHITECT decides (never own); SECURITY / DATA sign off when declared (never own); publish only with all sign-offs and the pattern available; notifications, dashboard tasks, audit | M | 5 | ✅ |
| US-2611 | As an architect I want pattern KPIs and a usage index | reuse rate, hand-written equivalents, median development lead time, usage per pattern (F6 and platform patterns), open proposals; **Used by** per pattern | S | 3 | ✅ |
| US-2612 | As every role I want guides to the patterns framework | Guide 25 (internals, setup, rollback) and Guide 26 (per role, pilot); development guidelines, role guides, go-live guide, APIM repo README updated | M | 3 | ✅ |
| US-2613 | As an architect I want impact analysis when a pattern changes | a shared-flow PR lists the affected proxies (usage index) and triggers their regression tests (F9) | S | 8 | ⬜ |
| US-2614 | As a reviewer I want an apigeelint rule "duplicate of pattern" | apigeelint plugin flags LookupCache / PopulateCache, hand-written token ServiceCallouts and Idempotency-Key handling in proxy bundles; runs in the quality gates | S | 5 | ⬜ |
| US-2615 | As a tester I want regression proxies per pattern version | a test proxy per pattern version with a test suite run on every change of the shared flow (TESTER, F9) | S | 8 | ⬜ |
| US-2616 | As a developer I want the planned patterns | `sf-transform-json-xml-v1`, `sf-field-mapping-v1`, `sf-routing-v1`, `sf-pagination-map-v1`, `sf-async-callback-v1`, each through a proposal | C | 13 | ⬜ |

### E27 – API testing & quality framework (F9, Next)
Guides: [`docs/guides/27-testing-quality-framework.md`](guides/27-testing-quality-framework.md) (how it works), [`docs/guides/28-testing-quality-user-guide.md`](guides/28-testing-quality-user-guide.md) (per role). The F9 MVP (smoke-test hook after deployment, test YAMLs and certificates for portal testing) is E7 / E10 / E22.

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2701 | As a tester I want the test suite generated from the approved contract | `ci/scripts/api-tests.js` `generateSuite`: positive test per operation from the documented examples (skipped with the reason when a path parameter has no example); missing auth → 401 (mTLS: 401 / 403), wrong scope → 403, unknown id → 404 (value matching the pattern), invalid body → 400, over-long string → 400, oversized payload → 413, rate limit → 429; options from the development request; coverage = operations with a positive and a negative test | M | 8 | ✅ |
| US-2702 | As a tester I want every answer checked against the contract | response validated against the documented schema of its status (types, required, enum, pattern, lengths, ranges, nullable, arrays, oneOf / anyOf / allOf, `$ref`); every 4xx / 5xx against the standard error model (since E35 `code`, `message`, `reason`, `APIMsgRefId`, `timestamp`); violations as path + rule, never a value | M | 5 | ✅ |
| US-2703 | As OPS I want one runner for the pipelines and the developers | CLI `api-tests.js run` with profiles full / smoke / traffic, host from `--base-url` / `ci/test-hosts.json` / Apigee environment group, optional credentials (`APIM_TEST_CREDENTIALS` incl. `limited`, client-credentials token once, mTLS files), tests needing a missing credential skipped; report `api-tests-report.json` and record line `apim-tests …`; exit 1 only with gate *block*; no dependencies | M | 8 | ✅ |
| US-2704 | As OPS I want the tests in every deploying pipeline | stage *API tests* after the deploy in `Jenkinsfile.proxy` (dev, full), `Jenkinsfile.promote` (full) and `Jenkinsfile.release-prod` (smoke); optional Jenkins credential `apim-test-<proxy>` / `release-prod`; failure → build fails only with gate *block*, otherwise unstable; record line appended to the build description, report archived | M | 5 | ✅ |
| US-2705 | As an architect I want an API tests gate | `apiTests` off / warn / block (default warn) in `quality-gates.js` / `ci/quality-gates.json` and the release policy; published with the gates PR | M | 2 | ✅ |
| US-2706 | As a tester I want the runs in the portal | sync of the jobs' build descriptions (scheduler + *Sync runs*) into `test_runs` (one per build), failures from the archived report (ids, codes, violation paths / rules only); developer and testers notified of a failed run; runs page with filters and build links | M | 5 | ✅ |
| US-2707 | As a release manager I want promotions to use the test results | promotion refused when the revision's latest run in the source environment failed and the gate blocks, or when the stage rule *Passing API tests* has no passing run; result stored in the promotion's checks (evidence) | M | 5 | ✅ |
| US-2708 | As a product owner I want to accept business scenarios | scenarios (Given / When / Then, operations, path of the executable feature) written by TESTER / DEVELOPER, submitted, accepted or rejected by the API's product owner (never own); notifications, dashboard task | S | 3 | ✅ |
| US-2709 | As a tester I want a defect register | report (category FUNCTIONAL / CONTRACT / SECURITY / PERFORMANCE / MEDIATION, severity, found in, revision, test id, link); found in production = escaped; DEVELOPER / TESTER marks fixed; TESTER closes / reopens / rejects (never own fix, never own report); SECURITY notified of security defects; audit | S | 5 | ✅ |
| US-2710 | As a tester I want quality KPIs | generated and executed coverage, missing examples, pass rate, contract violations per release, security failures, escaped defects and security findings by severity, defects by category, median days to close, scenarios by status | S | 3 | ✅ |
| US-2711 | As an admin I want a TESTER role | portal role TESTER (demo `tester@example.com`); Testing & Quality page, releases pages and release evidence | M | 2 | ✅ |
| US-2712 | As every role I want guides to the testing framework | Guide 27 (internals, setup, rollback) and Guide 28 (per role, pilot); development guidelines, role guides (RG06 rewritten), go-live guide, APIM repo README updated | M | 3 | ✅ |
| US-2713 | As security I want ZAP and auth-matrix tests | OWASP ZAP API scan in uat; auth matrix per profile (mTLS without a certificate, another customer's token / BOLA, expired token); findings into the defect register | S | 13 | ⬜ |
| US-2714 | As OPS I want performance gates | k6 scripts per tier (F4 baseline) in perf / uat for critical APIs; thresholds on p95 and error rate as a gate | S | 8 | ⬜ |
| US-2715 | As a tester I want mock backends from the contract | Apigee mock target generated from the OAS examples for early testing and the sandbox (completes US-1003) | C | 8 | ⬜ |
| US-2716 | As a developer I want JavaScript unit-test coverage as a gate | Mocha / Jest for JavaScript resources and shared flows, ≥ 80 % coverage enforced in the quality gates | S | 5 | ⬜ |
| US-2717 | As a tester I want the functional suites run in the pipeline | apickli / Newman runner for `tests/functional/<proxy>/` after deployment, results with the runs, accepted scenarios linked to their feature | S | 8 | ⬜ |
| US-2718 | As a tester I want defects synced with Jira | create / update the Jira issue from the register; status back from Jira | C | 5 | ⬜ |

### E28 – API lifecycle, versioning & deprecation framework (F10, Next)
Guides: [`docs/guides/29-api-lifecycle-framework.md`](guides/29-api-lifecycle-framework.md) (how it works), [`docs/guides/30-api-lifecycle-user-guide.md`](guides/30-api-lifecycle-user-guide.md) (per role). The F10 MVP (design status incl. DEPRECATED / RETIRED, sunset date and notice rules, name + version uniqueness, catalogue *Versions & changes*) is E12 / E16 (US-1605…1607).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2801 | As an architect I want breaking changes classified automatically | `ci/scripts/oas-diff.js` (single source, portal + pipeline): operations keyed by method + templated path (parameter renames are no change), parameters, body, media types, responses, security / scopes, base path; schemas after `$ref` / `allOf`, recursion-safe; ~40 rules with levels BREAKING / WARNING / COMPATIBLE / INFO; findings hold rule, operation and path only; CLI with exit codes | M | 8 | ✅ |
| US-2802 | As a designer I want the version checked at upload and submission | baseline = highest approved / deprecated / retired version below the new one; VER-001 (breaking without new major) and VER-003 (not higher) refuse with 422 in the lint-report shape, VER-002 (additive as patch) warns; checked at create, updateSpec and submit; result stored on the design; audit `DESIGN_BREAKING_BLOCKED` | M | 5 | ✅ |
| US-2803 | As OPS I want a breaking-change gate in the pipeline | gate `compat` in `quality-gates.js`: `contracts/<proxy>.json` vs the default branch (`--base-ref`, fetched in `Jenkinsfile.proxy`); VER-001 / VER-003 FAIL (block) or WARN, VER-002 WARN, major change inside a proxy WARN, SKIP with reason for new APIs / old proxies / no base ref | M | 5 | ✅ |
| US-2804 | As a developer I want the approved contract in the repo | generator commits `contracts/<proxy>.json` (bundled OAS) with every development request; README section | M | 2 | ✅ |
| US-2805 | As an architect I want to set the gate | `breakingChanges` off / warn / block (default warn) in the release policy, published with the gates PR | M | 1 | ✅ |
| US-2806 | As a product owner I want every API version with its lifecycle state | page **API Inventory & Versions** (`/inventory`): state derived from the journey phase (Planned → Design → Build → Published → Deprecated → Retired), owner, designer, consumers, environments, sunset, replacement, compatibility; filters (state, no owner, past sunset); states with entry / exit criteria and the versioning policy shown | M | 5 | ✅ |
| US-2807 | As a product owner I want to plan APIs | register (PO only, own plans; ADMIN for others; kebab-case name not existing, one open plan per name); first design with the name starts the plan, sets the PO if none and notifies; cancel with reason | S | 3 | ✅ |
| US-2808 | As a reviewer I want the findings where I decide | *Compatibility (F10)* on the design page; compare any two versions in the API drawer; F10 findings per version in the catalogue *Versions & changes* | M | 3 | ✅ |
| US-2809 | As a product owner I want the consumer impact of a version | active consumer apps of the version's products with owner and onboarding date; calls per app for 30 / 90 days from the Apigee stats API; apps with traffic unknown to the portal; clear note when analytics are not readable | S | 5 | ✅ |
| US-2810 | As OPS and DATA I want retirement tasks | retiring a version opens OPS_RETIRE (undeploy listed deployments, revoke products, check zero traffic) and DATA_RETIRE (retention, data registrations), once per version; only the role (or ADMIN) completes with a note; PO notified; dashboard tasks; PO dashboard lists own APIs past sunset | S | 3 | ✅ |
| US-2811 | As an architect I want lifecycle KPIs | breaking changes caught before release (%), new major versions, APIs past sunset, median migration days, % with an owner (and the list without), count per state, open tasks per role | S | 3 | ✅ |
| US-2812 | As every role I want guides to the lifecycle framework | Guide 29 (internals, setup, rollback) and Guide 30 (per role, pilot); role guides, go-live guide, APIM repo README updated | M | 3 | ✅ |
| US-2813 | As a consumer I want deprecation headers | `sf-deprecation-v1` adds `Deprecation`, `Sunset` (RFC 8594) and `Link` to the migration guide; KVM entry per proxy deployed automatically on deprecation | S | 8 | ⬜ |
| US-2814 | As a product owner I want a notification schedule | notices at announcement and 90 / 30 / 7 days before sunset; consumer acknowledgement tracked per app | S | 5 | ⬜ |
| US-2815 | As OPS I want a retirement runbook pipeline | Jenkins job revokes products, undeploys in every environment (production via `release-prod`), archives the spec, closes catalogue and data entries; replaces the manual tasks (completes US-1203) | C | 8 | ⬜ |
| US-2816 | As a product owner I want per-operation traffic and a zero-traffic alert | impact per operation; notification when a deprecated version has had no traffic for 30 days | C | 5 | ⬜ |

### E29 – Configuration management framework (environment KVM entries)
Guides: [`docs/guides/31-kvm-configuration-framework.md`](guides/31-kvm-configuration-framework.md) (how it works), [`docs/guides/32-kvm-configuration-user-guide.md`](guides/32-kvm-configuration-user-guide.md) (per role). Builds on E21 (F7 KVM files, configuration change workflow, `apigee-config-platform`).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-2901 | As a developer I want to enter a KVM value for an environment | page **KVM Configuration** (`/kvm-config`): environment, APIM task (2–40, `^[A-Za-z0-9][A-Za-z0-9._-]*$`), KVM name, key name, value, description; one entry per environment + KVM + key; platform KVMs and `config.maskedKeys` refused; DEVELOPER / OPS / ARCHITECT; history and audit | M | 5 | ✅ |
| US-2902 | As a developer I want secrets kept out of the portal and git | **Secret** checkbox: value to Secret Manager (`kvm-<env>-<kvm>-<key>`, new version per change), only the reference stored (DB check), never returned by the API; secret-like key names must be marked secret; the shared flow returns secrets into `private.*` only | M | 5 | ✅ |
| US-2903 | As a reviewer I want to approve every change | DRAFT → SUBMITTED → APPROVED / REJECTED (comment); removal is a change of its own; never the author (last change, or creator of a new entry); approved snapshot deployed until a newer version is approved; review queue; notifications to REVIEWER / OPS and the author | M | 5 | ✅ |
| US-2904 | As a developer I want to deploy approved values to an environment | page **KVM Deployments**: selection by KVMs / APIM tasks / entries, preview (approved versions, removals, skipped, files, branch, jobs), deploy through the F7 configuration change (`KVM_CATALOGUE`, branch `portal/kvm-config-<env>`, PR, `apigee-config-platform` with scope + prune for removals, read-back); one running deployment per environment; retry; production stops for `release-prod/apigee-kvm-<kvm>` | M | 8 | ✅ |
| US-2905 | As a developer I want only my keys changed in the KVM file | key-level merge (`mergeKvmFile`) on the open deployment branch or the base branch; other keys kept; `config.maskedKeys` recomputed; deployed catalogue keys outside the selection never dropped (safety floor) | M | 5 | ✅ |
| US-2906 | As a developer I want to take values to the next environment | copy selected entries to another environment as drafts with an APIM task; plain values copied, secrets need the target value; entries in review skipped | S | 3 | ✅ |
| US-2907 | As a developer I want a shared flow that returns a value | `sf-config-lookup-v1`: inputs KVM, key, assignTo, secret, required, default; outputs `config.found`, `config.value`, `private.config.value`; errors `CONFIG_LOOKUP_INVALID` / `CONFIG_KEY_NOT_FOUND` via `sf-error-handler-v1`; platform KVMs refused; 120 s cache; no leftovers between calls; apigeelint clean; platform artifact + F6 catalogue entry; FlowCallout snippet per entry | M | 8 | ✅ |
| US-2908 | As OPS I want missing keys found before a release | `config-check.js` reads FlowCallouts to `sf-config-lookup-v1` (literal KVM + key, `required=false` and refs not counted) – MISSING_KEYS in the portal and the release jobs | M | 3 | ✅ |
| US-2909 | As OPS I want to see what is live | deployed version per entry (non-production); live check per environment + KVM: IN_SYNC / DIFFERENT / PRESENT (secrets presence only) / MISSING / LIVE_NOT_APPROVED / REMOVAL_NOT_DEPLOYED, keys only in Apigee by name | S | 3 | ✅ |
| US-2910 | As every role I want guides | Guide 31 (internals, setup, rollback) and Guide 32 (per role, pilot); role guides, go-live guide, APIM repo README, development guidelines updated | M | 3 | ✅ |
| US-2911 | As OPS I want bulk import / export | CSV import of entries as drafts per environment and export (no secret values) | C | 5 | ⬜ |
| US-2912 | As an architect I want a usage index | which proxies call which KVM key (from the committed bundles); warn when removing a key that is still used | S | 5 | ⬜ |
| US-2913 | As OPS I want stricter production approval | optional second approver for production entries and per-KVM owners | C | 3 | ⬜ |

### E30 – Target endpoint per resource and traffic limits per F4 (development request)
Guides: [`docs/guides/33-resource-targets-traffic-framework.md`](guides/33-resource-targets-traffic-framework.md) (how it works), [`docs/guides/34-resource-targets-traffic-user-guide.md`](guides/34-resource-targets-traffic-user-guide.md) (per role). Builds on E6 (generator), E19 (F4) and E21 (F7).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-3001 | As a developer I want to declare more than one backend | **Additional target servers** (name, create new, host, port, TLS, optional mTLS) beside the default target; names unique; TLS mandatory; every additional server used by a resource; older requests valid unchanged | M | 3 | ✅ |
| US-3002 | As a developer I want to give each resource its target endpoint | table *Target endpoint per resource*: target server, target path (`^/[A-Za-z0-9._~-/]*$`), optional connect / IO timeouts, backend URL preview; every row prefilled with the default target and base path; renaming a server keeps its resources; hint for resources left on the default target | M | 5 | ✅ |
| US-3003 | As a developer I want a dedicated TargetEndpoint and routing rule per resource | `targets/<operationId>.xml` per enabled resource (server, path, timeouts, shared target flows); RouteRule per resource with the flow's condition, after preflight / pattern short-circuit, before `default`; one order for flows and RouteRules (`routeOrder`: deeper paths, literal before templated); apigeelint clean; Apigee validate-only accepts it | M | 5 | ✅ |
| US-3004 | As OPS I want every backend provisioned and checked | `targetservers/<env>/<name>.json`, write-once `CHANGE-ME` placeholders, `apigee-targetserver-<name>` (+ release jobs) and a deployment per new server; *Validate* checks reused servers in dev; F7 `apiReferences` and the API configuration list name every server | M | 5 | ✅ |
| US-3005 | As a developer I want to capture the traffic limits the way F4 manages them | Traffic tab (F4): tier, product quota and spike, backend protection, proxy default / ceiling, resource default / ceiling per operation (quota and spike); F4 preselected for API key / OAuth CC; quota override only in Policy mode | M | 5 | ✅ |
| US-3006 | As an architect I want the captured limits checked and handed to F4 | `proxyLimitsFromRequest` (request → `X.<proxy>` document, quota overrides of older requests as resource defaults, heavy operations from the OAS); `checkProxyLimits` errors block submit, warnings shown as hints; `seedFromDevRequest` seeds the complete document (task `DEVREQ-<id>`) for architect approval | M | 5 | ✅ |
| US-3007 | As a reviewer I want to see and confirm targets and limits | detail page: table of target endpoint and limits per resource, F4 summary; review checklist item *Every resource has the right target endpoint*; Confluence northbound (F4 limits), southbound (target servers, resource mapping), mediation (target endpoint, resource limits); README routing table | M | 3 | ✅ |
| US-3008 | As every role I want guides | Guide 33 (internals, rollout, rollback) and Guide 34 (per role, pilot); developer / reviewer guides, F4 guides, development guidelines, role guides updated | M | 3 | ✅ |
| US-3009 | As a developer I want backend path rewriting per resource | optional target path template per resource (e.g. `/v2/clients/{id}` for `/customers/{id}`) without a shared flow | C | 5 | ⬜ |
| US-3010 | As a designer I want to give each operation its backend in the YAML | operation-level `x-backend` (server, path) prefills the resource's target endpoint | S | 3 | ⬜ |
| US-3011 | As a developer I want load balancing across servers | several servers (and health monitor) for one target endpoint | C | 5 | ⬜ |

### E31 – F5 target and service callout logging
Guides: [`docs/guides/35-target-callout-logging-framework.md`](guides/35-target-callout-logging-framework.md) (how it works, rollout, rollback), [`docs/guides/36-target-callout-logging-user-guide.md`](guides/36-target-callout-logging-user-guide.md) (per role). Builds on E18 (F5) and E24 (F3).

| ID | Story | Acceptance criteria | P | SP | Status |
|---|---|---|---|---|---|
| US-3101 | As OPS I want every backend call logged against the correlation id | `sf-hook-pretarget-v1` / `sf-hook-posttarget-v1` on the Pre- / Post-target flow hooks (continueOnError); `sf-target-logging-v1` writes one `apim-target v1` entry (allow list `TARGET_LOG_SCHEMA`, tested): target endpoint, target server, URL without query, verb, status, latency, fault, redacted headers; one entry per backend call (`obs.target.logged`); generated TargetEndpoint fault rules log failed calls; older proxies via the post-proxy fallback (no messages) | M | 8 | ✅ |
| US-3102 | As a developer I want service callouts logged the same way | `sf-callout-log-v1` (inputs name / request / response / endpoint, `private.*` refused) writes one `apim-callout v1` entry (`CALLOUT_LOG_SCHEMA`, tested); snippet on Observability → Log standard; `sf-target-auth-v1` logs its token call (credentials `***`) | M | 5 | ✅ |
| US-3103 | As an architect I want unlogged service callouts blocked | quality gate `callout` / setting `calloutLogging` off / warn / block (default block) in `quality-gates.js`, `ci/quality-gates.json`, release policy page; every ServiceCallout step followed in the same step list by a FlowCallout to `sf-callout-log-v1` with its name; all platform shared flows pass | M | 3 | ✅ |
| US-3104 | As SECURITY / DATA I want to decide payload logging per environment | migration 022; `PUT /observability/settings/:env/payload-logging` (SECURITY, DATA; audited; production needs a reason); default on outside production, off in production; environment file `payloadLogging` → KVM `observability-config` by the pipeline; takes effect with the observability deployment | M | 5 | ✅ |
| US-3105 | As DATA I want logged payloads masked with the API's classification | `obs-payload.js` (identical in both flows, tested): credentials baseline (= F3 `BASELINE_MASK` names) + credential-like names + `maskFields` masked at any depth in JSON / form / XML; other types not logged; masked before the cap; RESTRICTED never; CONFIDENTIAL without `maskFields` not logged; non-technical header values hidden without payload logging; F3 `A.<proxy>` gains `maskFields` (names only) | M | 8 | ✅ |
| US-3106 | As every role I want guides | Guides 35 / 36; Guides 13, 14, 17, 21, 22, role guides, README of the APIM repo updated | M | 3 | ✅ |
| US-3107 | As OPS I want automatic service callout capture | capture ServiceCallout details without a developer step (Apigee has no post-policy hook; needs a platform feature or a generator-inserted step for portal-generated callouts) | C | 5 | ⬜ |
| US-3108 | As OPS I want callout latency | per-callout timing (start marker before the ServiceCallout) | C | 2 | ⬜ |
| US-3109 | As OPS I want the live payload logging setting in *What is live* | read the `payloadLogging` KVM entry alone (never the IP salt) and compare it with the saved setting | S | 2 | ⬜ |

### E32 – SQL injection protection
| ID | Story | Acceptance criteria | Prio | SP | Status |
|---|---|---|---|---|---|
| US-3201 | As SECURITY I want requests checked for SQL injection at the gateway | `sf-sqli-protection-v1` checks query string, path, headers and payload (JSON, XML, form, text) after decoding; 400 / 413 / 500 through the error framework; fails closed; never logs the matched content | M | 8 | ✅ |
| US-3202 | As a DEVELOPER I want to choose the protection per API | development request: off, general or specific (parameter, header and field names, block or monitor only, patterns left out); nothing named = everything; generator inserts `FC-SqlInjection` and writes the API's KVM entry | M | 5 | ✅ |
| US-3203 | As a DEVELOPER I want to maintain patterns on a page | **Security → SQL Injection**: patterns, general settings, settings per API; unsafe, slow or too broad expressions refused; *Try a request* runs the gateway's script | M | 5 | ✅ |
| US-3204 | As a REVIEWER I want to approve every change | review queue, never the own change, history, audit; deployments use approved versions only | M | 3 | ✅ |
| US-3205 | As a DEVELOPER / OPS I want to deploy per environment | F7 change (source `SQLI`): file, pull request, `apigee-config-platform`; production through `release-prod/apigee-kvm-sqli-protection`; pending changes per environment | M | 3 | ✅ |
| US-3206 | As every role I want guides | Guides 37 / 38; Guides 04, 08, guidelines 05 / 06, role guides, README of the APIM repo updated | M | 2 | ✅ |
| US-3207 | As OPS I want the check measured on the gateway | latency of `JS-SqliScan` for small and maximum payloads in eval; limits adjusted if needed | M | 2 | ⬜ |
| US-3208 | As SECURITY I want findings on a dashboard and an alert | findings per API, pattern and app from the log field `sqlInjection`; alert on a rise | S | 3 | ⬜ |
| US-3209 | As OPS I want the settings checked at promotion | promotion warns when the approved SQL injection settings are not deployed in the target environment | S | 2 | ⬜ |

### E33 – Target response handling
| ID | Story | Acceptance criteria | Prio | SP | Status |
|---|---|---|---|---|---|
| US-3301 | As a DEVELOPER I want to describe the backend's answers with its target details | default target, additional target server, resource: format (JSON, XML, SOAP, other), success codes, error object, status field with success values, error code / description / system field, error system; checked at submit; older requests get defaults | M | 5 | ✅ |
| US-3302 | As the platform I want one check for every backend answer | `sf-target-response-v1`: JSON by HTTP status; XML / SOAP by status, SOAP Fault, error object, status field; success untouched; rules from the KVM `target-responses`, built-in rules without an entry; payload never logged | M | 8 | ✅ |
| US-3303 | As a CONSUMER I want backend errors in the standard error object | raised through `sf-error-handler-v1` with the backend's code and description, catalogue entry wins; 401 / 407 / 5xx never passed on; error system `BACKEND` seeded | M | 3 | ✅ |
| US-3304 | As the platform I want the check on every target endpoint | generator adds `FC-TargetResponse-<endpoint>` to all endpoints; KVM file per environment; completeness check refuses a proxy without its entry | M | 3 | ✅ |
| US-3305 | As OPS I want the KVM files per API applied by the release jobs | `apigee-deploy.sh` applies `kvms/<env>/framework/*/<kvm>.json`; `release-prod` / `release-nonprod` jobs for `target-responses` and `target-auth` | M | 2 | ✅ |
| US-3306 | As every role I want guides | Guides 39 / 40; guidelines 04 / 05 / 06, role guides, README of the APIM repo updated | M | 2 | ✅ |
| US-3307 | As OPS I want the check measured on the gateway | latency of `JS-TrespCheck` for small and large XML payloads in eval; pilot with one JSON and one SOAP backend | M | 2 | ⬜ |
| US-3308 | As a DEVELOPER I want to try an answer against the rules | paste status and payload, see the decision and the error object; same script as the gateway | S | 3 | ⬜ |

### E34 – Confluence design and developer pages, standard headers and payloads
| ID | Story | Acceptance criteria | Prio | SP | Status |
|---|---|---|---|---|---|
| US-3401 | As a DESIGNER I want design pages for every approved API | own folder; overview, Northbound, Mediation with one page per resource, Southbound; target endpoint, security, traffic, field mapping, samples and target errors to complete; only after the approval | M | 8 | ✅ |
| US-3402 | As a DEVELOPER I want developer pages of what was built | own folder; steps, policies, shared flows, KVMs, targets and limits read from the generated proxy; published with the deployment to dev; names only, never values or secrets | M | 8 | ✅ |
| US-3403 | As a DESIGNER / DEVELOPER I want my changes on the pages kept | three-way merge by section, row and cell; people's text never overwritten; places changed on both sides listed on the page and in the portal | M | 8 | ✅ |
| US-3404 | As an ARCHITECT I want the same headers in every API | library 1.1.0; `HDR-001`, `HDR-002` block upload; button *Add standard headers*; generator adds them; gateway returns them, also for errors | M | 5 | ✅ |
| US-3405 | As a DESIGNER I want a standard payload for a standard API | envelopes removed, `{ items, total }`, standard names, `Money` / `Address` / `OperationResult`; mapping to the target kept in the YAML; pass-through unchanged | M | 5 | ✅ |
| US-3406 | As a DESIGNER I want to enter payload fields the target does not describe | tab *Standard payloads*; `SCHEMA-003` blocks the upload until every payload has fields | M | 3 | ✅ |
| US-3407 | As every role I want guides | Guides 41 / 42; guidelines 04, Guides 00, 02–08, role guides, README updated | M | 2 | ✅ |
| US-3408 | As OPS I want the headers checked on the gateway | `sf-trace-context-v1` and `sf-hook-postproxy-v1` deployed to eval; success and error answer with and without client headers | M | 2 | ⬜ |
| US-3409 | As a DESIGNER I want to see on the design which pages still have places to complete | count of *To complete* per page; reminder before the assignment | S | 3 | ⬜ |

### E35 – Standard error object
| ID | Story | Acceptance criteria | Prio | SP | Status |
|---|---|---|---|---|---|
| US-3501 | As a CONSUMER I want the same error object from every API | exactly `code`, `message`, `reason`, `APIMsgRefId`, `timestamp`; `sf-error-handler-v1`, `sf-mtls-cert-binding-v1` and the policies of the generated proxies return it | M | 3 | ✅ |
| US-3502 | As a DESIGNER I want the contract to declare what the gateway returns | library 1.2.0; YAML generator and samples; `RESP-003` refuses missing, optional and additional fields; button *Update error object* | M | 3 | ✅ |
| US-3503 | As a PRODUCT_OWNER I want no new major version because of it | `oas-diff.js` reports `RESP_ERROR_MODEL` as a warning; every other change of an error response is compared as before | M | 2 | ✅ |
| US-3504 | As a TESTER I want the tests to expect the new object | `api-tests.js` checks exactly the five fields, also for suites generated before | M | 1 | ✅ |
| US-3505 | As OPS I want to find a call by the reference the consumer quotes | *Find a call* accepts `APIMsgRefId` | M | 1 | ✅ |
| US-3506 | As every role I want guides | Guides 43 / 44; guidelines 04, Guides 01, 02, 10, 13, 14, 27–29, 39, 40, role guides updated | M | 1 | ✅ |
| US-3507 | As OPS I want the object live on the gateway | shared flows deployed to eval, an error answer checked, existing proxies generated again | M | 3 | ⬜ |

## Release & sprint plan (2-week sprints)

| Sprint | Scope | Outcome |
|---|---|---|
| S1 | E1 (US-101…108) | Foundation, auth, CI, local stack |
| S2 | E2 core (201–205) | Governed YAML upload with blocking lint |
| S3 | E2 review (206–208), E3 (301–305) | Design review + Confluence pages |
| S4 | E4 (401–408), E5 (501–502) | Development request & review |
| S5 | E6 (601–606) | Artifact generators with tests |
| S6 | E7 (701–708) | End-to-end automation to dev (**MVP 1**) |
| S7 | E8, E10 | Catalog + sandbox |
| S8 | E9, E11 | Onboarding + governance admin (**Release 1.0**) |
| S9 | E14 | YAML generator from documents (**Release 1.1**) |
| S10 | E18 (US-1801…1814) | Error framework: shared flow, catalogue, deployments |
| S11 | E19 (US-1901…1914) | Traffic & consumption framework (F4): shared flow, tiers, limits, approvals, deployments |
| S12 | E20 (US-2001…2009) | Observability & logging framework (F5): flow hooks, log standard, dimensions, dashboards and alerts as code |
| S13 | E21 (US-2101…2112) | Configuration, environments & secrets framework (F7): property sets, completeness check, API configuration, drift check, secrets inventory |
| S14 | E22 (US-2201…2210) | CI/CD & release management framework (F8): golden quality gates, secret scan, release record, promotion with approvals, rollback, release policy, DORA metrics |
| S15 | E23 (US-2301…2312) | API security profiles framework (F2): profiles, baseline flow hook, proxy guard, scopes and object checks, deployments, security gate, exceptions, coverage |
| S16 | E24 (US-2401…2411) | Data governance & privacy framework (F3): field catalogue, class policies, field classification and lint, DATA review, debug masks, data class in logs, cache rule, exposures, coverage |
| S17 | E25 (US-2501…2511) | API design governance framework (F1, Next): standards library and bundling, LIB / IDEM / NAME rules, naming registry, rule waivers, review checklist, KPIs |
| S18 | E26 (US-2601…2612) | Reusable mediation & integration patterns framework (F6, Next): catalogue, target-auth / cache / idempotency shared flows, generator integration, pattern hints, proposals with sign-off, KPIs |
| S19 | E27 (US-2701…2712) | API testing & quality framework (F9, Next): generated contract tests, pipeline stage and gate, runs in the portal, promotion check, scenarios, defects, TESTER role, KPIs |
| S20 | E28 (US-2801…2812) | API lifecycle, versioning & deprecation framework (F10, Next): breaking-change detection, version check, compat gate, contracts in the repo, inventory with states, planned APIs, consumer impact, retirement tasks, KPIs |
| S21 | E29 (US-2901…2910) | Configuration management framework: KVM Configuration and Deployments pages, approval of every change, secrets in Secret Manager, copy between environments, `sf-config-lookup-v1`, completeness check of lookup keys, live check |
| S22 | E30 (US-3001…3008) | Target endpoint per resource (TargetEndpoint + RouteRule per resource, several target servers) and traffic limits captured per F4 (proxy / resource defaults and ceilings, checked at submit, seeded at G2) |
| S23 | E31 (US-3101…3106), E32 (US-3201…3206) | F5 target and service callout logging; SQL injection protection: shared flow, choice per API, patterns page, approval, deployments |
| S24 | E33 (US-3301…3306) | Target response handling: rules per backend in the development request, `sf-target-response-v1` on every target endpoint, backend errors through the error framework |
| S25 | E34 (US-3401…3407) | Design and developer pages in Confluence with merge, standard headers in every contract, standard payloads |
| S26 | E35 (US-3501…3506) | One error object in contracts, lint, error framework, proxies and tests |
| S27+ | E12 (rest), E13, US-1915/1916, US-2010…2012, US-2113…2116, US-2211…2216, US-2313…2316, US-2412…2417, US-2512…2516, US-2613…2616, US-2713…2718, US-2813…2816, US-2911…2913, US-3009…3011, US-3107…3109, US-3207…3209, US-3307…3308, US-3408…3409, US-3507 | Production onboarding, SSO hardening, operations, traffic dashboards, SLOs, error-code analytics, SIEM export, feature flags, secret rotation, Terraform environments, production drift, Advanced API Security gate, BOLA library, key rotation, response filtering, data flow register, DLP log scan, residency, API hub sync, re-lint debt report, rule impact simulation, pipeline re-lint, library repository, pattern impact analysis, duplicate-of-pattern lint, pattern regression proxies, planned patterns, ZAP / auth-matrix tests, k6 performance gates, mock backends, JavaScript coverage gate, functional suite runner, Jira defect sync, deprecation headers, notification schedule, retirement runbook pipeline, per-operation impact, KVM entry import / export, KVM key usage index, production approval rules, backend path rewriting, operation-level x-backend, target load balancing |

## Definition of Ready
* Story has acceptance criteria, role, priority; UX sketch for UI stories; dependencies identified (Apigee/GitHub/Jenkins access).

## Definition of Done
* Code reviewed (PR), typed, follows 05-development-guidelines; unit tests for business rules; no high vulnerabilities; docs updated (guidelines/rule mapping);
  demoable in mock mode and verified against the dev Apigee org; audit events emitted for decisions.
