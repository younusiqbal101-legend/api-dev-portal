# APIM Role Guides — Complete

API lifecycle role guides for the enterprise APIM strategy on Apigee X. Version 1.1 · December 2026 · Restricted-Internal.

Markers: **[NOW]** = available today in the portal, GitHub repository and Jenkins jobs; **[TARGET]** = part of the blueprint roadmap.

> **Version 1.1 – aligned with the API Developer Portal.** Changes from 1.0:
> - Nothing is approved automatically. Every onboarding request is reviewed by a person: the product owner and/or Security depending on classification and consumer type, otherwise Security or a design approver.
> - The DPO has no portal role. The DPO agrees outside the portal; **Security records the DPO agreement and contract reference** when approving Restricted designs and onboarding requests.
> - Confluence pages are **not** created at submit. Reviewers use the Confluence preview; the designer publishes the **design pages** when the API is approved.
> - Publishing to the developer portal (API Catalog) is requested by the designer and approved by a **PUBLISHER**.
> - Product owners are named on each design (PRODUCT_OWNER role) and approve onboarding, quota requests and deprecation.
> - Now in the portal **[NOW]**: security review gate on designs, deprecation and retirement, catalog search and environment filter, credential rotation, revocation, app deletion, quota requests and certificate renewal.
> - **Traffic & consumption framework (F4) [NOW]**: tiers (product owner), proxy and operation defaults with ceilings (developer, new **ARCHITECT** role), consumer limits that raise, lower or suspend one app (approved by the API's product owner, plus an architect above a ceiling), temporary limits (max 90 days, reminders), emergency suspension by Security, deployment of limit sets through Jenkins, **My Limits** for consumers. Approved quota requests become consumer limits. Manuals: [Guide 11](../guides/11-traffic-framework.md), [Guide 12](../guides/12-traffic-framework-user-guide.md).
> - **Observability & logging framework (F5) [NOW]**: flow hooks apply trace context (`X-Correlation-ID`, W3C `traceparent`), analytics dimensions and one structured log entry per call (log standard `apim-log v1`, no keys, tokens, payloads or raw IPs) to every proxy; dashboards and alerts as code per API; new **OPS** role with **Observability** (What is live, Settings, Deployments, Log standard, Find a call); runbook links per error code. Manuals: [Guide 13](../guides/13-observability-framework.md), [Guide 14](../guides/14-observability-framework-user-guide.md).
> - **Configuration, environments & secrets framework (F7) [NOW]**: every environment's target servers, KVMs and new **property sets** in git (`targetservers/<env>/`, `kvms/<env>/`, `propertysets/<env>/`), secrets only as Secret Manager references; no proxy is deployed while its configuration is missing or still `CHANGE-ME` (`ci/scripts/config-check.js`); **Configuration & environments** pages: Environments (matrix), API configuration (completeness and editor, changes applied through git), Drift check (git vs Apigee: revert, bring into git, accept), Secrets (age against the rotation policy, set by Security). Manuals: [Guide 15](../guides/15-config-environments-framework.md), [Guide 16](../guides/16-config-environments-user-guide.md).
> - **CI/CD & release management framework (F8) [NOW]**: one golden quality-gate stage in every proxy and shared flow pipeline (`ci/scripts/quality-gates.js`: spec, apigeelint, **secret scan**, JavaScript unit tests, Spectral; settings published from the portal); every deployment writes a **release record** (revision, bundle hash, commit, gate result) that the portal reads; **Releases** pages: overview with DORA metrics, per API what runs where (also deployments made outside the pipeline), **promotion** of the *same revision* to the next environment with the approvals, change ticket and test evidence of the **release policy** (architect; Security owns the security settings), production through the `release-prod` job with a bundle comparison, **rollback** in one action (production: `release-prod/apigee-rollback-platform` with approval and ticket). Manuals: [Guide 17](../guides/17-cicd-release-framework.md), [Guide 18](../guides/18-cicd-release-user-guide.md).
> - **API security profiles framework (F2) [NOW]**: every new API picks one of five approved **security profiles** (`internal-apikey`, `internal-jwt`, `partner-mtls-oauth`, `public-pkce`, `system-gcp`); `sf-security-baseline-v1` applies it to every call from the Pre-proxy flow hook (threat protection + authentication), the proxy has no authentication of its own and refuses calls the baseline did not authenticate; scopes and object checks (token claim = path parameter) per operation are generated; **Security Profiles** pages (Security owns profiles, environment settings and exceptions of at most 180 days; coverage KPIs; OWASP API Top 10 matrix) and a `security` quality gate. Manuals: [Guide 19](../guides/19-security-profiles-framework.md), [Guide 20](../guides/20-security-profiles-user-guide.md).
> - **Data governance & privacy framework (F3) [NOW]**: every API and field carries a **data class** (PUBLIC < INTERNAL < CONFIDENTIAL < RESTRICTED); designers mark fields with catalogue terms (`x-data-term`), `x-data-classification` or `x-pii` (lint DATA-001…004); a new **DATA** role owns the **field catalogue** and the class policies (log retention, DATA review, caching) and reviews CONFIDENTIAL / RESTRICTED designs before approval; sensitive fields are masked in Apigee debug sessions per environment, every log entry carries `dataClass` for retention by class, RESTRICTED APIs are never cached; coverage and exposures ("which APIs expose national ids?"). Manuals: [Guide 21](../guides/21-data-governance-framework.md), [Guide 22](../guides/22-data-governance-user-guide.md).
> - **API design governance framework (F1, Next) [NOW]**: a shared **standards library** (`api-standards/v1/common.yaml`: `Error`, `Money`, `Address`, `Pagination`, `ProblemDetails`, paging / idempotency / correlation parameters, standard error responses) referenced with `$ref` and bundled at upload (lint LIB-001…003); `Idempotency-Key` on every create (IDEM-001); a **naming registry** that warns about duplicate APIs and base paths (NAME-001/002); time-boxed **rule waivers** (≤ 180 days) requested by designers and decided by the rule owner – ARCHITECT, SECURITY or DATA, never the requester; a mandatory 9-item **review checklist** to approve; the **architect** (portal role ARCHITECT) owns the style guide, the ruleset and the library; design KPIs. Manuals: [Guide 23](../guides/23-design-governance-framework.md), [Guide 24](../guides/24-design-governance-user-guide.md).
> - **Reusable mediation & integration patterns framework (F6, Next) [NOW]**: a **pattern catalogue** (**Mediation Patterns**) of approved, versioned shared flows; developers select **backend authentication** (`sf-target-auth-v1`: OAuth client credentials with token cache, Basic or API key – credentials go straight to Secret Manager), a per-consumer **response cache** (`sf-cache-v1`) and **Idempotency-Key** handling (`sf-idempotency-v1`) in the development form and the generator inserts the FlowCallouts with their parameters; the development reviewer blocks hand-written equivalents (pattern hints + checklist item); new patterns are proposed in the portal, decided by the **architect** and signed off by SECURITY / DATA when they touch credentials or classified data. Impact analysis, a "duplicate of pattern" lint and regression proxies per pattern are **[TARGET]**.
> - **API testing & quality framework (F9, Next) [NOW]**: the portal **generates each API's test suite from the approved contract** (`tests/api/<proxy>.json`: a positive test per operation from the examples; missing auth 401, wrong scope 403, unknown id 404, invalid body 400, over-long string 400, oversized payload 413, rate limit 429); every deploying pipeline runs it after the deploy (stage *API tests*, `ci/scripts/api-tests.js`; profile *smoke* in production) and validates every answer against the contract and the standard error model; the results come back to **Testing & Quality**, the gate `apiTests` (off / warn / block) and the stage rule *Passing API tests* make promotions depend on them (F8); a new **TESTER** role writes business scenarios (accepted by the product owner) and runs the **defect register** (escaped defects, segregation of duties) ([Guide 27](../guides/27-testing-quality-framework.md), [Guide 28](../guides/28-testing-quality-user-guide.md)).
> - **API lifecycle, versioning & deprecation framework (F10, Next) [NOW]**: every new design version is **compared with the latest approved version** (`ci/scripts/oas-diff.js`: BREAKING / WARNING / COMPATIBLE / INFO); a breaking change without a new **major** version is refused at upload and submission (VER-001), and the proxy pipeline repeats the check on `contracts/<proxy>.json` (gate `compat`, off / warn / block). **API Inventory & Versions** shows every version with its lifecycle state (Planned → Design → Build → Published → Deprecated → Retired), owner, consumers and compatibility; product owners **plan APIs**, see the **consumer impact** (apps and their calls in the last 30 / 90 days) before deprecating, and retiring a version opens **retirement tasks** for OPS (undeploy, revoke products) and DATA (retention, registrations) ([Guide 30](../guides/30-api-lifecycle-user-guide.md)). Deprecation headers, the 90 / 30 / 7-day notice schedule and a retirement pipeline are **[TARGET]**.
> - **Target endpoint per resource and traffic limits per F4 [NOW]**: the developer declares the API's backends (default target + additional target servers) and chooses the **target server and path of every resource**; the generated proxy has a dedicated TargetEndpoint and a RouteRule per resource, and every new target server gets its own pipeline. The development request also captures the F4 limits (tier, backend protection, proxy and resource default / ceiling per consumer), checked at submit with the framework's rules and seeded as the proxy's draft limits at G2; F4 is preselected wherever the authentication allows it. Manuals: [Guide 33](../guides/33-resource-targets-traffic-framework.md), [Guide 34](../guides/34-resource-targets-traffic-user-guide.md).
> - **Target and service callout logging (F5) [NOW]**: the Pre- and Post-target flow hooks write **one log entry per backend call** (target endpoint, target server, URL, redacted headers, status, latency, fault) and `sf-callout-log-v1` **one per ServiceCallout** – the developer adds it right after each ServiceCallout, and the quality gate `calloutLogging` blocks a bundle without it. All entries carry the call's correlation id. **SECURITY / DATA** decide payload logging per environment (on outside production, off in production by default): bodies masked with the credentials baseline and the API's F3 mask set (`maskFields`), capped, never for RESTRICTED APIs. Manuals: [Guide 35](../guides/35-target-callout-logging-framework.md), [Guide 36](../guides/36-target-callout-logging-user-guide.md).
> - **SQL injection protection [NOW]**: the developer chooses per API **off, general settings or specific settings** (query parameters, path, headers, payload fields; block or monitor only). The shared flow `sf-sqli-protection-v1` checks the requests; patterns and settings are maintained on **Security → SQL Injection**, approved by a second person and deployed per environment ([Guide 37](../guides/37-sql-injection-framework.md) / [38](../guides/38-sql-injection-user-guide.md)).
> - **Target response handling [NOW]**: the developer captures per backend **the response format (JSON, XML, SOAP), the success codes, the error object or status field, and where the error code and description stand**. `sf-target-response-v1` checks every backend answer on every target endpoint: a success is returned as it is, an error becomes the standard error object through the error framework ([Guide 39](../guides/39-target-response-framework.md) / [40](../guides/40-target-response-user-guide.md)).
> - **Confluence design and developer pages, standard headers and payloads [NOW]**: two folders in Confluence – **design pages**, published by the designer after all reviews and completed there with the agreements (target, security, limits, field mapping, samples, error mapping), and **developer pages**, written from the generated proxy with every deployment to dev; people's text is never overwritten, places changed on both sides are listed on the page. Every operation declares `X-Client-Identifier` and `X-Client-CorrelationId`, every response also `X-APIMsgRefId` (lint HDR-001 / HDR-002). A standard API gets a standard payload instead of the target's; the designer enters fields the target does not describe (SCHEMA-003). Manuals: [Guide 41](../guides/41-confluence-pages-standard-contract-framework.md), [Guide 42](../guides/42-confluence-pages-standard-contract-user-guide.md).
> - **Standard error object [NOW]**: every error of every API has exactly `code`, `message`, `reason`, `APIMsgRefId` (reference of the call, also in the header `X-APIMsgRefId`) and `timestamp` (UTC). Specifications must declare it (RESP-003, button **Update error object**), the error framework returns it, the API tests check it, and **Observability → Find a call** finds a call by its `APIMsgRefId`. Manuals: [Guide 43](../guides/43-error-object-framework.md), [Guide 44](../guides/44-error-object-user-guide.md).
> - Still **[TARGET]**: production onboarding as its own request, plans, flagging apps without traffic for 180 days, secret rotation reminders. Certificate expiry reminders (30/14/7 days and on expiry) are **[NOW]**.

## Contents

- RG00 — API Lifecycle Role Guides — Overview, Roles and RACI
- RG01 — API Product Owner Guide
- RG02 — API Designer Guide
- RG03 — API Design Reviewer Guide (Design Authority)
- RG04 — API Developer Guide
- RG05 — API Development Reviewer Guide
- RG06 — API Tester (QA) Guide
- RG07 — Security and Data Governance Guide
- RG08 — DevOps and Platform Engineer Guide
- RG09 — Release and Deployment Guide
- RG10 — Consumer Onboarding Guide

---

# RG00 — API Lifecycle Role Guides — Overview, Roles and RACI

*How designers, developers, testers, DevOps, security, release and consumer teams deliver APIs on Apigee X under the enterprise APIM strategy*

Role Guide 00 · Version 1.0 · December 2026 · Restricted-Internal

## About the role guides

This set of guides turns the enterprise APIM strategy (blueprint, governance standards D2–D7) into day-to-day steps for every role. Each role has its own guide and PDF. This overview explains how the roles fit together, which tools each one uses and who is responsible for what.

| Guide | Role | Main question it answers |
|---|---|---|
| RG00 | Everyone | How does the whole lifecycle work and who does what? |
| RG01 | API Product Owner | Should we build this API, for whom, and is it delivering value? |
| RG02 | API Designer | How do I design a compliant API contract? |
| RG03 | API Design Reviewer (Design Authority) | Is this design right for the enterprise? |
| RG04 | API Developer | How do I turn an approved design into a deployed proxy? |
| RG05 | API Development Reviewer | Is this implementation safe to provision and promote? |
| RG06 | API Tester (QA) | How do I prove the API works — mock, functional, contract, E2E, performance? |
| RG07 | Security and Data Governance | Is the API secure and is the data protected? |
| RG08 | DevOps and Platform Engineer | How are pipelines, environments and the platform run? |
| RG09 | Release Manager (deployment) | How do we promote to preprod and production safely? |
| RG10 | Consumer and Onboarding Approvers | How does a consumer find, request and use an API? |

### Now versus target

The guides describe two layers:

- **[NOW]** — available today in the API Developer Portal, the APIM GitHub repository and the Jenkins jobs.
- **[TARGET]** — part of the blueprint roadmap (for example API hub registration, Spectral in CI, SIT/UAT/preprod environments, Advanced API Security). Follow these steps once the capability is live; until then use the manual or interim step given next to them.

## The end-to-end lifecycle

**Flow:** 1 Plan (Product Owner) → 2 Design (Designer) → G1 Review (Design Reviewer) → 3 Build (Developer) → G2 Dev review (Dev Reviewer) → 4 Test (Tester) → G3 Security (Security) → 5 Deploy (DevOps / Release) → G4/G5 Release (Release Manager) → 6 Consume (Consumer)

| Stage | What happens | Lead role | Tool | Gate |
|---|---|---|---|---|
| 1 Plan | Business need, reuse search in the catalog, consumers, classification, tier | Product Owner | Portal API Catalog **[NOW]**; API hub **[TARGET]** | — |
| 2 Design | OpenAPI contract written or generated; live governance check | Designer | Portal Design governance, YAML Generator **[NOW]** | — |
| 3 Review | Design checked against standards and enterprise fit; approved and assigned | Design Reviewer | Portal design review **[NOW]** | **G1** |
| 4 Build | Development form; artifacts generated; branch work | Developer | Portal development form, GitHub `apigee-apim` **[NOW]** | — |
| 5 Dev review | Configuration and security checked; approval starts provisioning to dev | Dev Reviewer | Portal development review **[NOW]** | **G2** |
| 6 Test | Mock, functional, contract, negative, E2E, performance tests | Tester | generated contract + negative tests in every pipeline, scenarios and defects in **Testing & Quality** (F9) **[NOW]**; Newman / apickli suites, Prism, k6, ZAP **[TARGET]** | — |
| 7 Secure | Security tests, data checks, findings closed | Security | SonarQube, ZAP **[TARGET]**; portal security role **[NOW]** | **G3** |
| 8 Deploy | Promotion through non-prod, preprod and production | DevOps, Release Manager | Jenkins `release-nonprod` and `release-prod` jobs **[NOW]** | **G4** |
| 9 Publish | Confluence pages and catalog listing (designer requests, PUBLISHER approves), consumer onboarding | Designer, Publisher, Product Owner, Consumer, Security | Portal API Publishing, catalog and onboarding **[NOW]** | **G5** |
| 10 Operate / retire | SLOs, analytics, versioning, deprecation | Product Owner, DevOps | Apigee Analytics, Cloud Monitoring | — |

## Status flows in the portal

| Object | Statuses |
|---|---|
| API design | DRAFT → SUBMITTED → APPROVED (or CHANGES_REQUESTED → back to SUBMITTED; or REJECTED) → DEPRECATED → RETIRED. Confidential, Restricted and partner/external designs also need a Security review (Cleared) before approval |
| Publishing request (developer portal) | WAITING FOR PUBLISHER → APPROVED (listed in the API Catalog) or REJECTED; SUPERSEDED when a newer spec of the same major version is approved |
| Development request | ASSIGNED → IN_PROGRESS → SUBMITTED → PROVISIONING → DEPLOYED_DEV (or CHANGES_REQUESTED; FAILED → Retry) |
| Consumer onboarding | SUBMITTED (one approval step per required approver) → PROVISIONING → ACTIVE (or REJECTED; FAILED → Retry) |
| Consumer credential | ACTIVE → REVOKED (one key) or DELETED (app deleted) |
| Quota request | SUBMITTED → APPROVED (becomes an approved consumer limit; the API team deploys it) or REJECTED |
| Proxy limits (F4) | DRAFT → SUBMITTED → APPROVED by an architect (or REJECTED → DRAFT); a change to an approved version is version n+1 |
| Consumer limit (F4) | DRAFT → SUBMITTED → product owner approves (→ architect approves when above a ceiling) → APPROVED → ENDED; REJECTED goes back to the author. Emergency suspension by Security is APPROVED at once |
| Traffic deployment (F4) | PENDING → RUNNING → SUCCEEDED (non-production) or AWAITING MANUAL (production `release-prod` job); FAILED → Retry |
| Certificate renewal | SUBMITTED → PROVISIONING → OVERLAP (old and new certificate work) → FINISHING → COMPLETED (or REJECTED; FAILED → Retry) |
| Release (Jenkins) | `release-nonprod` run to a non-prod environment; `release-prod` run with approval to production |

**[NOW]** **Discover → API Lifecycle** shows these flows together for each API as one graph: the design trunk, a branch per development request and per consumer, publishing, and rework branches that merge back at the resubmission. The step that is waiting is ringed and names the people who can act, how long it has waited and where a rejection sends the work.

## Environments and promotion path

**Flow:** dev (auto after G2) → sandbox (consumer trials) → sit (integration **[TARGET]**) → uat (acceptance **[TARGET]**) → perf (performance **[TARGET]**) → preprod (final check **[TARGET]**) → prod (approved release)

| Environment | Deployed by | How | Who approves |
|---|---|---|---|
| dev | Portal automation | Automatically after development review (G2) | Dev Reviewer |
| sandbox | Portal automation / `release-nonprod` job | Consumer onboarding; branch job | Release Manager for branch runs |
| sit, uat, perf | Portal promotion (`apigee-promote-platform`) **[NOW]** | **Releases → API → Promote**: the revision tested in the previous environment (build once, deploy many) | Release policy (default: uat REVIEWER + test evidence) |
| preprod | Portal promotion **[NOW]** | same, same Apigee org only | Release policy (default: OPS + change ticket + evidence) |
| prod | `release-prod` job after an approved portal promotion **[NOW]** | Default branch only; approval step in Jenkins; the portal compares the bundle with the tested one | Release policy (default: API product owner + change ticket + evidence; Security for sensitive APIs) + Jenkins approver group |

Production values for target servers, KVMs and property sets live in `targetservers/prod/`, `kvms/prod/` and `propertysets/prod/`; the deploy script refuses any file still containing `CHANGE-ME`, and every proxy deployment first checks that the configuration the proxy uses exists in the target environment (F7) **[NOW]**. Fill the values in **Configuration → API configuration**; the daily **drift check** reports changes made in the Apigee console.

The **promotion path** and its approvals are the architect's **release policy** (**Releases → Release Policy**, F8). The `release-nonprod` job stays for trying a branch in a non-production environment; promotions use the portal so the tested revision is what moves on **[NOW]**.

## RACI across the lifecycle

R = Responsible, A = Accountable, C = Consulted, I = Informed.

| Activity | PO | Designer | Design Rev. | Developer | Dev Rev. | Tester | Security | DevOps | Release Mgr | Consumer |
|---|---|---|---|---|---|---|---|---|---|---|
| Business case, reuse search | A/R | C | I | I | I | I | I | I | I | C |
| Data classification | A | R | C | I | I | I | C (DPO for Restricted) | I | I | I |
| API contract (YAML) | C | A/R | C | C | I | C | C | I | I | C |
| Design approval (G1) | C | R | A | I | I | I | C | I | I | I |
| Assign developer | C | I | A/R | I | I | I | I | I | I | I |
| Development form, branch work | I | C | I | A/R | C | C | I | C | I | I |
| Development approval (G2) | I | I | I | R | A | C | C | I | I | I |
| Provisioning to dev | I | I | I | R | A | I | I | C (pipelines) | I | I |
| Mock and contract tests | I | C | I | C | I | A/R | I | I | I | I |
| Functional, E2E, regression tests | I | I | I | C | I | A/R | I | C | I | C (UAT) |
| Performance tests | I | I | I | C | I | A/R | I | C | C | I |
| Security tests and sign-off (G3) | I | I | I | R (fixes) | I | C | A/R | I | I | I |
| Pipelines, environments, IaC | I | I | I | I | I | I | C | A/R | C | I |
| Shared flows (platform) | I | I | C | C | C | C | C | A/R | I | I |
| Promotion to sit/uat/perf | I | I | I | C | I | R | I | C | A | I |
| Preprod and production release (G4) | C | I | I | C | I | C | C | R | A | I |
| Publish and catalog (G5) | A | C | I | C | I | I | I | R | I | I |
| Consumer onboarding approval | A (Confidential, Restricted, partner) | I | I | I | I | I | A (Partner/Restricted; Security or design approver for the rest) | R (automation) | I | R |
| Tiers (F4) | A/R | I | I | C | I | I | I | I | I | I |
| Proxy defaults and ceilings (F4) | C | C (heavy operations) | I | R (defaults) | C | C | I | C | I | I |
| Consumer limits and quota requests (F4) | A | I | I | R | I | C | C | R (deploy) | I | R (request) |
| Emergency suspension (F4) | I | I | I | I | I | I | A/R | R (deploy) | I | I |
| Monitoring and incidents | C | I | I | C | I | I | C | A/R | C | I |
| Log standard, F5 shared flows and flow hooks (F5) | I | I | I | C | I | I | C | R (deploy) | I | I |
| Dashboards, alerts, runbooks (F5) | I | I | I | R (own API, runbooks) | C | I | C (security alerts) | R (OPS) | I | I |
| Configuration per environment, property sets (F7) | I | I | I | R | C | I | C (secret references) | R (OPS) | I | I |
| Environment matrix, drift check and resolution (F7) | I | I | I | C | I | I | C | R (OPS) | I | I |
| Secret handling and rotation policy (F7) | I | I | I | R (references) | I | I | A/R | C | I | I |
| Release policy and quality gates (F8) | C | I | I | I | C | C | R (security gates) | R (agents, jobs) | C | I |
| Promotion and production approval (F8) | A (production, own APIs) | I | I | R (request) | R (uat by default) | R (evidence) | R (sensitive APIs) | R (OPS: preprod, production run) | A | I |
| Rollback (F8) | I | I | I | R (non-prod) | I | I | I | R (OPS) | A | I |
| Security profiles, environment settings, OWASP mapping (F2) | I | I | I | C | I | I | A/R | R (deploy) | I | I |
| Profile choice, object checks per operation (F2) | I | C (scopes, consumer type) | I | R | C | C (negative tests) | C | I | I | I |
| Security exceptions (F2) | I | I | I | R (request) | I | I | A/R (decide) | R (request) | I | I |
| Field catalogue, class policies, retention (F3) | C | C | I | I | I | I | C | C (retention buckets) | I | I |
| Field classification in the spec (F3) | I | R | C | I | I | I | C | I | I | I |
| Data review of Confidential / Restricted designs (F3) | I | R (fixes) | C (approval waits) | I | I | I | C | I | I | I |
| Mask sets and log retention per environment (F3) | I | I | I | R (registration in dev) | C | I | C | R (deploy, buckets) | I | I |
| Style guide, ruleset, standards library (F1) | I | C | C | C | I | I | C (security rules) | I | I | I |
| Library reuse, registry check, fixing findings (F1) | C (consumer fit) | R | C | C (feasibility) | I | I | I | I | I | I |
| Rule waivers (F1) | I | R (request) | I | I | I | I | A/R (security rules) | I | I | I |
| Design review checklist (F1) | C (consumer fit) | I | A/R | I | I | I | C | I | I | I |
| Pattern library, versions, new patterns (F6) | I | I | I | C (propose, contribute) | C | C (regression tests, [TARGET]; generated suites run after every deployment, F9) | C (sign-off: credentials) | C (deploy, propose) | I | I |
| Pattern use in proxies, no hand-written equivalents (F6) | I | C (idempotency header) | I | R | A/R (review) | I | I | I | I | I |
| Test strategy, scenarios, evidence (F9) | R (accept scenarios) | I | I | C (scenarios) | I | A/R | C (security test set) | C (test stages, data) | C (evidence) | I |
| Generated tests green, defects fixed (F9) | I | R (examples) | C (examples) | R | C | A/R (verify) | C (security defects) | C (hosts, credentials) | I | I |
| Versioning policy, breaking-change rules (F10) | I | C | C | C | I | I | C (security changes) | C (gate `compat`) | I | I |
| Compatible change or new major version (F10) | C | R | A (decides WARNINGs) | R (v2 beside v1) | C | C (new suite) | I | I | I | I |
| Planned APIs, deprecation, sunset dates, consumer impact (F10) | A/R | C (migration note) | C (may deprecate) | I | I | I | I | I | C | C (migrate) |
| Retirement: undeploy, revoke products, retention (F10) | A (retire) | I | I | I | I | I | I | R (OPS task) | C | I |

For F4 the **architect** (portal role ARCHITECT) is accountable for ceilings and approves proxy defaults and every consumer limit above a ceiling; that column is not shown above.

For F5 the **architect** is accountable for the log standard, the F5 shared flows and the flow-hook configuration; **operations / SRE** (portal role OPS, part of the DevOps column) run dashboards, alerts, alert routing and retention; the **DPO / data governance** approves the logged fields and retention outside the portal ([Guide 14](../guides/14-observability-framework-user-guide.md)).

For F7 **Security** is accountable for secret handling (references only, rotation policy, secret findings); **operations** (OPS) run the environment matrix and the drift check; **developers** own their API's configuration per environment; the **architect** is consulted on what goes in a property set, a KVM or a product attribute ([Guide 16](../guides/16-config-environments-user-guide.md)).

For F8 the **architect** is accountable for the release policy (promotion path, approvals, gates – not shown as a column above); **Security** owns the secret-scan gate and the Security approval of sensitive APIs (only Security relaxes them); **operations** (OPS) own agents and jobs, run production promotions and rollbacks and watch deployments made outside the pipeline; the **product owner** approves production releases of their own APIs; nobody approves their own request ([Guide 18](../guides/18-cicd-release-user-guide.md)).

For F2 **Security** is accountable for the profiles, the environment settings, the exceptions (never their own request, at most 180 days) and the `security` gate setting (only Security weakens it); the **architect** builds and versions `sf-security-baseline-v1`, `sf-authz-claim-match-v1` and the Pre-proxy flow hook (not shown as a column above); **operations** (OPS) and architects deploy the security configuration per environment; the **developer** picks the profile and adds object checks ([Guide 20](../guides/20-security-profiles-user-guide.md)).

For F3 **data governance** (new portal role DATA, not shown as a column above) is accountable for the field catalogue, the class policies (log retention, DATA review, caching), the data review of CONFIDENTIAL / RESTRICTED designs and approval of every restricted exposure; the **designer** classifies fields in the spec; **Security** aligns masking with its controls and keeps its own review; **operations** (OPS) deploy mask sets and run the log buckets per class; the **developer** keeps cache shared flows off restricted data and never logs payloads ([Guide 22](../guides/22-data-governance-user-guide.md)).

For F1 the **architect** (portal role ARCHITECT, not shown as a column above) is accountable for the style guide, the ruleset, the standards library and the waivers of design rules; **Security** decides waivers of security rules and **data governance** (DATA) of `DATA-*` rules – never their own request; the **designer** reuses the library, checks the naming registry and fixes findings or requests a waiver; the **design reviewer** confirms the 9-item checklist; the **product owner** confirms consumer fit; the **developer** gives feasibility feedback ([Guide 24](../guides/24-design-governance-user-guide.md)).

For F6 the **architect** (portal role ARCHITECT, not shown as a column above) owns the pattern library, its versions and compatibility, and decides and publishes new patterns (never their own proposal); **Security** signs off patterns that handle credentials and **data governance** (DATA) those that handle classified data; the **developer** selects patterns in the development form and proposes new ones; the **development reviewer** blocks hand-written equivalents; **operations** (OPS) deploy the pattern shared flows and fill the environment KVMs; the **tester** (portal role TESTER, F9) owns regression tests per pattern version ([Guide 26](../guides/26-mediation-patterns-user-guide.md)).

For F9 the **tester** (new portal role TESTER) is accountable for the test strategy, the business scenarios, the defect register and the test evidence; the **developer** keeps the generated tests green and fixes defects (a tester never closes a defect they fixed); the **designer** writes the examples the positive tests are generated from; **Security** defines the security test set and reviews security defects; **operations** (OPS) own the test stage, the test hosts and the Jenkins test credentials; the **product owner** accepts business scenarios (never their own); the **architect** sets the `apiTests` gate and the *Passing API tests* stage rule ([Guide 27](../guides/27-testing-quality-framework.md), [Guide 28](../guides/28-testing-quality-user-guide.md)).

For F10 the **product owner** is accountable for the lifecycle of their APIs: plans, versions, deprecation with a sunset date, consumer communication and retirement. The **architect** (not shown as a column above) owns the versioning policy, the breaking-change rules in `oas-diff.js` and the `compat` gate setting. The **designer** keeps changes compatible or creates a new major version (VER-001 is never waived). The **design reviewer** decides the WARNING findings. The **developer** builds a new major as a new proxy next to the old one. On retirement **operations** (OPS, part of the DevOps column) undeploy and revoke the products, and **data governance** (DATA, not shown) checks retention and closes the data registrations; each completes only their own task.

In the portal the **designer requests publishing** and a user with the **PUBLISHER** role approves the catalog listing (G5). The DPO is consulted outside the portal; Security records the DPO agreement in the portal.

## Portal roles

| Portal role | Who | Main actions in the portal |
|---|---|---|
| CONSUMER | Consumer teams, partners | Catalog, onboarding requests, My Apps (credentials, rotate, revoke, delete app, quota and certificate requests), My Limits, sandbox |
| DESIGNER | API Designer | Designs, YAML Generator, choose the product owner, submit, publish (Confluence and developer portal); standards library, naming registry, rule waiver requests (F1) |
| APPROVER | API Design Reviewer (Design Authority) | Design review (G1) with the mandatory checklist (F1), change the product owner, assign developer, deprecate and retire, rulesets, templates |
| SECURITY | Security reviewer / approver | Security review of designs, onboarding approvals, DPO confirmation, certificate renewals, revoke any credential, emergency suspension of a consumer (F4), audit log; secret rotation policy and secret drift findings (F7); secret-scan gate and production approval of sensitive APIs (F8); security profiles, environment settings, decision on security exceptions, security gate setting (F2); decision on waivers of security rules, rulesets (F1); sign-off of patterns that handle credentials (F6) |
| DATA | Data governance | Field catalogue (terms, classes, purposes, retention, aliases), class policies, data review of designs (cleared / concerns – approval waits for it), data deployments, coverage and exposures (F3); decision on waivers of `DATA-*` rules (F1); sign-off of patterns that handle classified data (F6); DATA retirement tasks: retention, data registrations (F10) |
| PRODUCT_OWNER | API Product Owner | Onboarding approvals and quota requests for their APIs; deprecate, remind consumers and retire their APIs; tier catalogue and approval of consumer limits (F4); approval of production releases of their APIs (F8); plan APIs, inventory, consumer impact and retirement tasks of their APIs (F10) |
| ARCHITECT | Solution / platform architect | Ceilings and approval of proxy traffic defaults; second approval of consumer limits above a ceiling; can raise consumer limits and deploy limit sets (F4); owns the log standard and flow hooks, observability settings and deployments (F5); same rights as OPS for configuration (F7); release policy and gate settings, promotions and rollbacks (F8); security deployments and exception requests (F2); data deployments (F3); style guide and rulesets, standards library, decision on waivers of design rules, design KPIs (F1); pattern library, decision and publication of pattern proposals, pattern KPIs (F6); versioning policy, breaking-change rules and the `compat` gate setting (F10); owner of `sf-config-lookup-v1` and KVM naming, KVM configuration like OPS |
| OPS | Operations / SRE | Observability settings and deployments per environment, What is live, Find a call, runbook links in the error catalogue, read access to the error catalogue (F5); environment matrix, drift checks and their resolution, configuration changes (F7); promotions, rollbacks, production runs and checks, approvals the release policy gives OPS (F8); security deployments, What is live, exception requests (F2); data deployments, What is live, log buckets per class (F3); deployment of the pattern shared flows, environment target-auth KVMs, pattern proposals (F6); OPS retirement tasks: undeploy, revoke products, check zero traffic (F10); KVM configuration: author, review (never their own change), deploy, production `release-prod` runs, live check |
| DEVELOPER | API Developer | Development form, provisioning; proxy traffic defaults, consumer limits and deployment of limit sets (F4); runbook links, API monitoring links and Find a call (F5); property sets and the API's configuration per environment (F7); promotion and rollback requests, test evidence (F8); security profile and object checks in the development form, exception requests (F2); patterns tab (backend authentication, cache, idempotency) and pattern proposals (F6); **KVM Configuration**: enter environment KVM values (environment, APIM task, KVM, key, value, *Secret* → Secret Manager), submit, copy to other environments, deploy approved values, read them with `sf-config-lookup-v1` |
| REVIEWER | API Development Reviewer | Development review (G2), retry provisioning; approval of promotions into uat (default) and test evidence (F8); pattern hints and the checklist item against hand-written equivalents, pattern proposals (F6); approval / rejection of KVM configuration changes (never their own) |
| TESTER | API Tester (QA) | Testing & Quality: generated suites and coverage, runs (sync), business scenarios (write, submit), defect register (report, verify / close / reopen / reject – never their own fix or report), KPIs (F9); release pages and test evidence (F8) |
| PUBLISHER | Catalog publisher | Approve or reject publishing requests to the developer portal |
| ADMIN | Portal administrators | Users and roles, integration health, everything above |

Testers, DevOps and Release Managers work mainly in GitHub, Jenkins and Apigee; give them portal roles only where they need them. Every staff role can read **Observability** (F5), **Configuration & environments** (F7), **Releases** (F8), **Security Profiles** (F2), **Data Governance** (F3), **Design Standards & Waivers** (F1) **Mediation Patterns** (F6) and **Testing & Quality** (F9); **KVM Configuration** is read by DEVELOPER, OPS, ARCHITECT, REVIEWER, SECURITY and TESTER. Testers have their own portal role TESTER (F9).

## Tool map

| Tool | Used by | For | Status |
|---|---|---|---|
| API Developer Portal (React, Node.js, PostgreSQL) | All roles | Designs, reviews, development requests, provisioning, catalog, onboarding, audit | **[NOW]** |
| Portal YAML Generator | Designer | YAML from BRD, user stories, solution design and target specifications; standard or pass-through | **[NOW]** |
| Confluence (two folders) | Designer, Developer, reviewers | **Design pages** (what was agreed): published by the designer after the approval and completed there. **Developer pages** (what was built): published with the deployment to dev. What people write stays | **[NOW]** |
| GitHub `apigee-apim` | Developer, Dev Reviewer, DevOps, Release | Proxy bundles, target servers, KVMs, products, apps, tests; PRs to `develop`; default branch for prod | **[NOW]** |
| Jenkins folder `apigee` | DevOps, Release, Developer | Per-artifact jobs: auto and `apigee-truststore` in `apigee/deploy-portal`, manual branch jobs in `apigee/release-nonprod`, manual production jobs in `apigee/release-prod` (same job name in each folder) | **[NOW]** |
| Apigee X (orgs, environments, products, apps) | Developer, DevOps, Release | Runtime and management | **[NOW]** |
| Google Secret Manager | Developer, DevOps | KVM secrets and client secrets | **[NOW]** |
| apigeelint | Developer, Dev Reviewer, pipelines | Proxy static checks | **[NOW]** |
| `ci/scripts/api-tests.js`, `tests/api/<proxy>.json` (generated) | Tester, Developer, DevOps | Contract and negative tests after every deployment (F9) | **[NOW]** |
| `ci/scripts/oas-diff.js`, `contracts/<proxy>.json` (generated) | Designer, Developer, DevOps, Architect | Breaking-change detection and version check; the approved contract of every proxy (F10) | **[NOW]** |
| Postman / Newman, apickli, smoke scripts `tests/smoke/<proxy>.sh` | Tester, Release | Functional and smoke tests | **[NOW]** (smoke) / **[TARGET]** (functional suites in pipeline) |
| Stoplight Prism | Tester, Designer, Consumer | Mock servers from the spec | **[TARGET]** |
| Spectral, oasdiff | Designer, pipelines | Lint in IDE/CI, breaking-change check | **[NOW]** Spectral ruleset download from the portal; breaking-change check by `ci/scripts/oas-diff.js` at upload / submission and as gate `compat` in the proxy pipeline (F10); **[TARGET]** Spectral as a CI gate |
| k6 or JMeter | Tester | Performance tests | **[TARGET]** |
| SonarQube, Gitleaks, Trivy/Snyk, OWASP ZAP | Security, pipelines | SAST, secrets, dependencies, DAST | **[TARGET]** |
| Apigee API hub | All | Catalog and system of record across gateways | **[TARGET]** |
| Advanced API Security, Cloud Armor | Security, DevOps | Risk scoring, abuse detection, WAF | **[TARGET]** |
| Cloud Monitoring and Logging, SIEM | DevOps, Security | Dashboards, alerts, security events | **[NOW]** (logging) / **[TARGET]** (SLO dashboards) |
| ITSM, Jira | All | Change records, incidents, tasks | **[NOW]** |
| Portal API Lifecycle (journey graph) | All portal staff roles | Where every API is stopped, who has to act next, for how long, and where rejected work goes back to; Journey tab on each design | **[NOW]** |
| Portal KVM Configuration / KVM Deployments, `sf-config-lookup-v1` | Developer, reviewer, OPS, architect | Environment KVM values with APIM task, approval of every change, deployment per environment through git + `apigee-config-platform`; proxies read values with the shared flow (Guide 31 / 32) | **[NOW]** |
| Portal Security → SQL Injection, `sf-sqli-protection-v1` | Developer, reviewer, Security, OPS, tester | SQL injection check per API (off, general, specific), patterns with approval, deployment per environment through git + `apigee-config-platform` (Guide 37 / 38) | **[NOW]** |
| Development request → Targets → Backend response, `sf-target-response-v1` | Developer, reviewer, OPS, tester | Success and error rules per backend and resource; backend errors in the standard error object (Guide 39 / 40) | **[NOW]** |
| Portal API Inventory & Versions | Product owner, architect, all staff | Every version with lifecycle state, owner, consumers, compatibility; planned APIs, deprecations, consumer impact, retirement tasks, KPIs (F10) | **[NOW]** |

## How the strategy areas are covered

| Strategy area | Where in the guides |
|---|---|
| Design governance | RG02 Designer, RG03 Design Reviewer |
| Security governance | RG07 Security, plus security sections in RG02, RG04, RG05, RG06, RG10 |
| Data governance | RG01 (classification), RG02 (tagging), RG07 (controls), RG06 (test data) |
| API lifecycle | This overview, RG01 (plan, versioning, retirement), RG09 (release) |
| API discovery | RG01 (reuse search), RG10 (consumer discovery) |
| API development | RG04 Developer, RG05 Dev Reviewer |
| Mock testing | RG06 Tester (mock strategy), RG02 (examples), RG10 (sandbox) |
| E2E API testing | RG06 Tester |
| Deployment (preprod, production) | RG08 DevOps, RG09 Release Manager |
| Consumer onboarding | RG10 Consumer and Approvers |

## Ruleset alignment items

The portal's active ruleset (Discover → Guidelines & Rules) is the enforced design check today. A few rules differ from the target standard in D6 API Design Guidelines. Until the CoE decides, follow the portal ruleset and raise exceptions only through the Design Authority.

| Topic | Portal ruleset today | D6 target standard | Decision owner |
|---|---|---|---|
| Error body | `Error` schema with `code`, `message`, `reason`, `APIMsgRefId`, `timestamp` ([Guide 43](../guides/43-error-object-framework.md)) | RFC 9457 problem details with `code` and `traceId` | Design Authority |
| Pagination | `limit` + `offset` or `pageSize` + `pageToken` | Cursor (`limit`, `cursor`) by default | Design Authority |
| OpenAPI version | 3.0.x or 3.1.x | 3.1 | Design Authority |
| Base path | `/{api-name}/v{major}` | `/<domain>/<api-name>/v<major>` | Design Authority |

## Where to get help

| Need | Go to |
|---|---|
| Rules and their meaning | Portal → Discover → Guidelines & Rules |
| A blocked provisioning step | Portal → Provisioning tab error, then DevOps |
| Pipeline or environment problem | DevOps / platform team (ITSM queue) |
| Security question or exception | Security office through the exceptions register |
| Standard interpretation | Design Authority weekly session |


---

# RG01 — API Product Owner Guide

*Plan the API, prove reuse, set classification and tier, approve consumers, and manage versions and retirement*

Role Guide 01 · Version 1.0 · December 2026 · Restricted-Internal

## Your role

You are accountable for the API as a **product**: why it exists, who uses it, the value it delivers and how long it lives. You do not write the YAML or the proxy, but you make the decisions that shape them.

| You own | You approve | You are consulted on |
|---|---|---|
| Business case and consumers | Consumer access to Confidential and Restricted products and all partner access | Design (domain fit, data exposure) |
| Data classification and API tier (with the DPO for Restricted) | Major versions, deprecation and higher quota requests | Plans |
| Product definition, plans and SLAs | Go-live readiness from the business side | Release dates and communication |
| KPIs and value reporting | Retirement | Incidents affecting consumers |

**Portal access (role PRODUCT_OWNER) [NOW]:** catalog; designs where you are the named product owner (the designer picks you, the design reviewer can change it); development requests (read); onboarding approvals and quota requests for your APIs; deprecate, remind consumers and retire your APIs; tiers and consumer-limit approvals (Traffic & consumption, F4). Analytics are in Apigee. **Other tools:** Jira, ITSM, Confluence, Apigee Analytics dashboards **[NOW]**; API hub **[TARGET]**.

## Step by step: plan a new API (stage 1)

### Step 1 — Describe the need

1. Write a one-page **product brief** in Confluence: problem, target consumers (internal, partner, public, subsidiary, AI agent), expected volumes, business value and the KPI you will track.
2. Name the **owning tenant/domain** (for example Customer, Enterprise, Wholesale) and the owning team.
3. Register the API in the portal **[NOW]**: **API Inventory & Versions → Planned → Plan an API** (name, purpose, consumer type, target date). It shows as *Planned* until the designer uploads the first design with that name; then it turns *Started* and you become the design's product owner (F10, [Guide 30](../guides/30-api-lifecycle-user-guide.md), section 1).

### Step 2 — Search before you build (API discovery)

1. Search the portal **API Catalog** **[NOW]** by business capability, domain and data entities (for example "customer address", "order status").
2. Search API hub across all gateways, including third-party ones **[TARGET]**.
3. Check Confluence design pages for APIs still in design.
4. Record the result in the brief: *reuse as-is*, *extend existing API (minor version)*, or *new API — reason*.

> **Rule:** A new API that duplicates an existing capability is rejected at design review unless the brief explains why reuse or extension does not work.


### Step 3 — Classify data and set the tier

| Decision | Values | Drives |
|---|---|---|
| Data classification | PUBLIC, INTERNAL, CONFIDENTIAL, RESTRICTED | Authentication, masking, caching, approvals (see RG07) |
| Consumer type | INTERNAL, EXTERNAL, PARTNER, BROWSER_APP | Security model enforced by the portal |
| API tier | Tier 1 (revenue/customer-facing), Tier 2 (internal critical), Tier 3 | SLOs, performance tests, DR, support hours |

For RESTRICTED data (personal data, CPNI, payment data, national ID) get the **DPO's agreement** before design starts and record it in the brief.

### Step 4 — Define the product

| Item | Decide |
|---|---|
| Product name | `{apiName}-v{major}-product` (portal default) |
| Operations included | Which operations each consumer group needs |
| Plans / tiers | Product-level quota and spike rate per tier. **[NOW]** keep them in **Traffic & consumption → Tiers** (seeded BRONZE, SILVER, GOLD, INTERNAL); the developer picks one per API product |
| Access approval | Always reviewed by a person in the portal: you (Confidential, Restricted, partner), Security (partner, Restricted), otherwise Security or a design approver. Nothing is approved automatically |
| SLA | Availability and support hours from the tier |

### Step 5 — Hand over to the designer

Create the design task in Jira with the brief, classification, consumer type, tier, known backend, first consumers and target dates. Agree the design review slot with the Design Authority.

## During design and build

| When | You do |
|---|---|
| Design draft ready | Check resource names reflect the business language; data exposure is the minimum needed |
| Design review (G1) | Attend for new APIs and major versions; confirm consumers and value |
| Development | Confirm the tier with the developer; the architect sets ceilings from backend capacity (F4) |
| Testing | Join UAT; confirm acceptance criteria with the tester |
| Release (G4) | Confirm business readiness, communication and support model |
| Publish (G5) | Check the catalog entry, documentation and plans before consumers see them |

## Approving consumer access

You receive onboarding requests for your products in the portal work queue (RG10 has the full journey).

1. Open the request: consumer type, organisation, application, requested product and environment, business justification.
2. Check: Is the purpose legitimate? Is this the right product and plan? Is the volume realistic?
3. For PARTNER or RESTRICTED products, confirm a contract exists; Security approves the technical part and, for RESTRICTED, records the DPO agreement and contract reference.
4. Approve or reject with a comment (a rejection needs a reason). You decide one step only and never your own request. Targets: internal Confidential 1 working day; partner 3 working days; Restricted 5 working days (including Security and DPO).

### Approving higher quota requests [NOW]

Consumers ask for a higher quota from **My Apps → Manage → Request higher quota** with the limit, the expected volume and a justification. You get *"Approve quota: <app>"* in your work queue (**Consumers → Quota & Certificate Requests**).

1. Check the volume against the contract, the tier and the backend capacity (ask the developer and the architect when in doubt). A request can be **temporary** (*Needed until*, at most 90 days).
2. Approve, or reject with a reason.
3. **[NOW]** For APIs that use the traffic framework, approval creates an **approved product-level consumer limit** for the app. The API team deploys the set `consumer-<app>`; then the limit is live. For older APIs without the framework, the team changes the product or the development request as before.

### Approving consumer limits [NOW]

The API team (or you) can raise, lower or suspend the limit of one app at product, proxy or operation level (**Traffic & consumption → Consumer Limits**). You get *"Approve consumer limit: <app>"* for the APIs where you are the named product owner.

1. Read the limit, validity, reason and APIM task, and the warnings (above a ceiling → an architect approves after you; *can never be reached* → a higher-level limit is lower).
2. Approve or reject. You never approve your own change; when you raised it yourself, another product owner approves.
3. Seven days before a temporary limit ends you are reminded: renew it (new end date) or let it end.
4. When Security suspended an app during an incident you are informed; end the suspension when the incident is closed.

Step by step: [Guide 12, section 1](../guides/12-traffic-framework-user-guide.md#1-api-product-owner-product_owner).

## Approving production releases (F8) **[NOW]**

You are the named product owner of your APIs, so production promotions of them wait for **your** approval (notification *Approve: Promotion to prod – <api>*). Open the request: release notes, change ticket, test evidence, and whether the timing suits your consumers. **Approve** or **Reject** with a reason. **Releases** shows which revision of your API runs where. Step by step: [Guide 18](../guides/18-cicd-release-user-guide.md), section 6.

## Accepting business scenarios (F9) **[NOW]**

Testers write the business scenarios of your APIs (Given / When / Then). You are notified (*Scenario to accept*); in **Testing & Quality → Scenarios**, **Accept** or **Reject** with a comment – never a scenario you wrote yourself. **Overview** shows escaped defects (found in production) of your APIs ([Guide 28](../guides/28-testing-quality-user-guide.md), section 6).

## Operate: measure value

Review monthly in Apigee Analytics, with the portal's quality grade per API (catalog → Quality tab) **[NOW]** (and API hub scorecards **[TARGET]**):

| KPI | Healthy signal |
|---|---|
| Active consumer apps | Growing, more than one app (reuse) |
| Traffic and error rate | Stable; 5xx under 0.5% |
| SLO attainment | At or above tier target |
| Onboarding time | Within targets |
| Business KPI from the brief | Trending to target |

Per consumer and operation **[NOW]** (F5): Apigee Analytics custom reports with the dimensions `dc_apim_tenant`, `dc_apim_consumer`, `dc_apim_tier`, `dc_apim_operation` and `dc_apim_error_code` (e.g. *which error codes did partner X get yesterday*); the API's dashboard via the catalogue → **Monitoring (F5)**. [Guide 14, section 7](../guides/14-observability-framework-user-guide.md#7-api-product-owner-product_owner).

Flag apps with no traffic for 180 days for review; they are revoked after notice (manual review in Apigee Analytics today; automatic flag in the portal **[TARGET]**).

## Versioning decisions

| Change | Version | Your action |
|---|---|---|
| Docs or examples only | Patch (1.0.0 → 1.0.1) | None |
| New optional field or new operation | Minor (1.0 → 1.1), new design in the portal | Inform consumers via changelog |
| Remove/rename field, change type, make optional field required, change security | Major (`/v2`, new proxy) | Approve; plan migration and deprecation of v1 |

At most **two major versions** of an API may run in production at once.

The portal enforces this table **[NOW]** (F10): every new version is compared with the latest approved one, and a breaking change without a new major version is refused at upload (VER-001). Watch **API Inventory & Versions → Overview** for *APIs past their sunset date*, *% with an owner* and the median migration time.

## Deprecation and retirement

1. Decide deprecation with the replacement named; create the plan in Jira. Check **API Inventory & Versions → (API) → Consumer impact** **[NOW]** first: every app with its owner and calls in the last 30 / 90 days, plus apps with traffic the portal does not know (F10).
2. On the design click **Deprecate** **[NOW]**: sunset date, replacement API and reason. The portal enforces the notice — **6 months** for partner and public APIs, **3 months** for internal — notifies every consumer app owner and marks the API *Deprecated* in the catalog. You, a design approver or an admin can do this.
3. Ask the developer to add `Deprecation` and `Sunset` headers **[TARGET]** or a release note **[NOW]**.
4. Click **Remind consumers** at 50% and 90% of the notice period **[NOW]**.
5. After the sunset date (or earlier when no consumer is left) click **Retire** **[NOW]**: the API leaves the catalog and onboarding, and you get the list of deployments. Retiring opens two **retirement tasks** **[NOW]** (F10): OPS undeploys and revokes the products, DATA checks retention and closes the data registrations; you are notified as each is done (**API Inventory & Versions → Retirement tasks**). Archive the Confluence pages. The contract stays archived in the APIM repo (`contracts/<proxy>.json`).

## Checklist

- [ ] Brief written with consumers, value and KPI
- [ ] Catalog search done and recorded
- [ ] Classification, consumer type and tier set (DPO agreement for Restricted)
- [ ] Named as product owner on the design in the portal
- [ ] Product, plans and SLA defined
- [ ] Design review attended for new and major versions
- [ ] Business readiness confirmed before production
- [ ] Monthly value review in place
- [ ] Planned APIs registered; every version you own has you as product owner; no API past its sunset date (**API Inventory & Versions**, F10)


---

# RG02 — API Designer Guide

*Design a compliant OpenAPI contract, pass the governance checks, publish a mock and submit for design review*

Role Guide 02 · Version 1.0 · December 2026 · Restricted-Internal · Portal role: DESIGNER

## Your role

You own the **API contract**: an OpenAPI specification that follows the enterprise design guidelines (D6) and the portal's active ruleset. The contract drives everything after it — the proxy, the tests, the documentation and the catalog entry.

| Responsibility | Output |
|---|---|
| Model resources from the consumer's point of view | Paths, operations, schemas |
| Apply the security model for the consumer type | Security schemes and scopes |
| Tag sensitive data | Data classification on the API and its fields |
| Provide examples and a mock | Realistic synthetic examples; Prism mock **[TARGET]** |
| Pass the governance check | Zero error-level violations |
| Submit and respond to review | Approved design (G1) |

**Flow:** Brief (from PO) → Write / generate YAML → Fix violations (live check) → Save (DRAFT) → Self-check (tabs + mock) → Submit (to G1) → APPROVED

## Before you start

1. Read the product brief: consumers, consumer type, data classification, tier, backend.
2. Read **Discover → Guidelines & Rules** in the portal: every active rule, category and severity.
3. Check the catalog once more for an API you should extend instead (RG01 step 2), and search **Design Standards & Waivers → Naming registry** by business object; the lint warns about similar names and reused base paths (NAME-001/002) **[NOW]**.
4. Open the **Standards library** (button in the editor): `Error`, `Money`, `Address`, `Pagination`, the paging / idempotency / correlation parameters and the standard error responses are reused with `$ref`, never redefined (F1, design guidelines §12) **[NOW]**.
5. Check the domain model: TM Forum Open API for the domain if one exists, or the stc canonical model.

## Step by step

### Step 1 — Create the design

Menu **Design governance → API Designs → New design**. Choose one starting point:

| Option | When |
|---|---|
| **Generate from documents** (YAML Generator) | You have a BRD, user stories, solution or target design document, or the target's OpenAPI / Swagger file. Choose standard or pass-through; without a target specification you confirm the resources first |
| **Load reference sample** | You want a fully compliant example to adapt |
| **Load blank template** | You prefer a commented skeleton |
| **Upload YAML** | You wrote the spec in VS Code (`.yaml`, `.yml`, `.json`, max 2 MB) |

### Step 2 — Fill the mandatory header

| Element | Rule |
|---|---|
| `openapi` | 3.0.x or 3.1.x (OAS-001); prefer 3.1 |
| `info.title`, `info.version`, `info.description` (≥ 20 chars), `info.contact` | INFO-001; semantic version |
| `info.x-api-metadata` | `apiName` (kebab-case), `domain`, `ownerTeam`, `consumerType`, `dataClassification` (INFO-002) |
| `x-mtls-required: true` | Required for EXTERNAL and PARTNER (SEC-003) |
| `x-backend` | Optional; pre-fills the Southbound page and the developer form |
| `servers[].url` | https (SRV-001), ends with `/v{major}` (SRV-002) |

### Step 3 — Apply the security model

| consumerType | Required scheme |
|---|---|
| EXTERNAL, PARTNER | `oauth2` client credentials **and** `x-mtls-required: true` |
| BROWSER_APP | `oauth2` authorization code (PKCE) or `openIdConnect` |
| INTERNAL | `oauth2`, `openIdConnect`, http bearer (JWT) or `apiKey` in header |
| Never | http basic, apiKey in query, oauth2 implicit or password flows |

Give every operation a security requirement with the **least-privilege scopes** (`<domain>.<resource>.<action>` style, for example `accounts.read`).

### Step 4 — Model resources and operations

- Plural nouns, kebab-case paths, no verbs, no trailing slash, version only in the server URL (PATH-001/002/003).
- Unique camelCase `operationId`, `summary`, `description`, a tag (OP-001/002/003).
- Request body for POST/PUT/PATCH only (OP-004).
- 2xx response with schema (RESP-001) and examples (RESP-004).
- Error responses: 400 (inputs), 401/403 (secured), 404 (path parameter), 429 and 500 always (RESP-002), all referencing the standard `Error` schema, which has exactly `code`, `message`, `reason`, `APIMsgRefId`, `timestamp` (RESP-003; button **Update error object** for older specifications).
- Pagination on collection GETs (PAG-001).
- Standard headers on every operation (HDR-001) and every response (HDR-002): button **Add standard headers**.
- A standard API has a business payload, never the target's; every payload has fields (SCHEMA-003).
- No personal data in paths or query strings (SEC-005); use opaque IDs or POST search.

### Step 5 — Schemas and data governance tagging

- camelCase properties (SCHEMA-001); reusable schemas in `components` (SCHEMA-002).
- `maxLength` on strings and `maxItems` on arrays (SEC-006).
- Set `x-api-metadata.dataClassification` to the **highest** class of any field.
- Tag each field carrying personal or sensitive data with `x-data-classification: RESTRICTED` or `CONFIDENTIAL` **[TARGET]** — reviewers use this to decide masking and approvals. Until the rule is enforced, list such fields in the design description.
- Return only fields consumers need (data minimisation).
- Examples use **synthetic data only** — never real MSISDNs, national IDs, names or addresses.

### Step 6 — Fix violations in the live governance panel

The panel re-checks about a second after you stop typing:

| Panel | Meaning | Action |
|---|---|---|
| Red | Blocking errors | **Save** is disabled; fix every error row |
| Yellow | Warnings only | Save allowed; fix where you can (reviewers see them) |
| Green | Fully compliant | Continue |

Common fixes: add `x-api-metadata` (INFO-002); end server URL with `/v1` (SRV-002); rename verb paths to nouns (PATH-003); camelCase `operationId` (OP-001); add missing 401/403/429 (RESP-002); `account_id` → `accountId` (SCHEMA-001).

**Now** **[NOW]**: *Guidelines & Rules → Download Spectral ruleset* gives the active rules as `.spectral.yaml` for the Spectral extension in VS Code; the portal check on upload stays the gate.

**Target state** **[TARGET]**: the same ruleset runs as Spectral in CI, and `oasdiff` blocks undeclared breaking changes against the previous version.

### Step 7 — Save and self-check

Click **Save design** (status DRAFT). Then check each tab:

| Tab | Check |
|---|---|
| Overview | Consumer type, classification, domain; Resources table (method, path, operation, scopes) |
| Specification | Read it as a consumer would — is it understandable without backend knowledge? |
| Governance report | Remaining warnings |
| Confluence pages | Preview of the design pages: Overview, Northbound, Mediation per resource, Southbound (the real pages are created when you publish the approved API) |

### Step 8 — Publish a mock for early feedback

| Option | How | Status |
|---|---|---|
| Prism mock from the spec | `npx @stoplight/prism-cli mock spec.yaml` (local) or shared mock service | **[TARGET]** |
| Portal specification tab | Share the rendered spec with first consumers for comment | **[NOW]** |

Use consumer feedback to adjust names and fields **before** submitting — changes after approval cost a new review.

### Step 9 — Submit for review

1. On the **Overview** tab choose the **Product owner** (a user with the PRODUCT_OWNER role, from the brief). Submit is refused without one.
2. Click **Submit for review**. The portal re-checks against the current ruleset and sets status SUBMITTED. No Confluence pages are created yet; the reviewer uses the preview. The Design Authority and the product owner are notified.
3. For CONFIDENTIAL and RESTRICTED designs and for EXTERNAL/PARTNER consumers, **Security** also reviews the design; the reviewer cannot approve until Security has cleared it (RG07).

Register the API in API hub with owner, domain, classification and lifecycle state *Design* **[TARGET]** (the pipeline will do this automatically later).

### Step 10 — Handle the decision

| Decision | You do |
|---|---|
| Approved | The reviewer assigns a developer; follow it under *Development requests* on the design page. Then click **Publish**: **Confluence** (creates the design pages; complete target, security, limits, field mapping, samples and error mapping there, see [Guide 42](../guides/42-confluence-pages-standard-contract-user-guide.md#1-api-designer-designer)) and/or **Developer portal** with the audience (internal, public or both). A **PUBLISHER** approves the catalog listing (see the API Publishing guide) |
| Security concerns | Read the Security comment in **Review history**, fix the design and save; Security reviews again |
| Changes requested | Read **Review history** → **Edit YAML** → fix → **Save** → **Submit** again |
| Rejected | Discuss with the Design Authority; start a new design if the approach changes |

## Versioning your design

| Change | New version | Portal action |
|---|---|---|
| Docs/examples only | Patch | New design version |
| Additive (optional field, new operation) | Minor | New design with raised minor version |
| Breaking | Major (`/v2`) | New design; becomes a new proxy |

`apiName` and `info.version` cannot change on an existing design. If save fails with *"API … version … already exists"*, raise the version or edit the existing design.

**Compatibility check (F10) [NOW].** The portal compares every new version with the latest approved version below it. A breaking change (removed operation or field, new required field, changed type, narrower request enum, new scope, changed base path) without a new major version is refused (**VER-001**); an additive change as a patch gets **VER-002** (use a minor); a version that is not higher is refused (**VER-003**). The findings are on the design page under *Compatibility (F10)*; compare any two versions in **API Inventory & Versions**. For a new major, set `2.0.0` and the `/v2` server URL, keep the API name, and write a short migration note in the description ([Guide 30](../guides/30-api-lifecycle-user-guide.md), section 3).

## Examples become tests (F9) **[NOW]**

The portal generates the positive test of every operation from your **examples** (path parameters, request body, success response) and the negative tests from `required`, `maxLength` and the security of the API. An operation without an example for a path parameter has no positive test – check **Testing & Quality → APIs → Missing examples** after approval. Use example ids that exist in the test environments (agree them with the tester) and values that match the schema ([Guide 28](../guides/28-testing-quality-user-guide.md), section 3).

## Designer checklist (before Submit)

- [ ] Catalog searched; no duplicate
- [ ] Every operation has examples for its path parameters, request body and success response (F9: they become the tests)
- [ ] Version raised correctly: no VER-001 / VER-002 under *Compatibility (F10)*; a new major has `/vN` in the server URL and a migration note
- [ ] `x-api-metadata` complete; correct consumer type and classification
- [ ] Security scheme matches the consumer type; least-privilege scopes on every operation (they become the operation's required scopes in the gateway, F2); owner ids of single-owner objects in the path so an object check can be added
- [ ] Nouns, plural, kebab-case paths; camelCase fields; version only in the server URL
- [ ] Standard errors on every operation; pagination on collections; limits on strings and arrays
- [ ] Sensitive fields identified and marked (`x-data-term` from the field catalogue, `x-pii`, `x-data-classification`); no field above the API class; **Data** tab without *looks personal* hints (F3) **[NOW]**; minimum data returned; no personal data in URLs
- [ ] Synthetic, realistic examples for every request and response
- [ ] Library components used by `$ref` and left unchanged (no LIB-001 / LIB-002); `Idempotency-Key` on every create (IDEM-001) (F1) **[NOW]**
- [ ] Findings you cannot fix now covered by an approved rule waiver, not left for the reviewer (F1) **[NOW]**
- [ ] `x-backend` filled in if known
- [ ] `X-Correlation-ID` documented as optional request header and as response header (F5)
- [ ] Product owner chosen on the design
- [ ] Confluence preview reviewed; mock shared with first consumers
- [ ] Governance panel green or justified warnings only


---

# RG03 — API Design Reviewer Guide (Design Authority)

*Review designs against enterprise standards, decide at gate G1, assign development and maintain the ruleset*

Role Guide 03 · Version 1.0 · December 2026 · Restricted-Internal · Portal role: APPROVER

## Your role

You run **gate G1 — Design approved**. Machines have already checked syntax and rules; you judge what machines cannot: domain fit, reuse, naming meaning, data exposure and whether the API will be usable and long-lived.

| Responsibility | Detail |
|---|---|
| Review submitted designs | Within **3 working days**; complex designs in the weekly Design Authority session |
| Decide | Approve, request changes or reject — with written reasons |
| Assign | Hand approved designs to a developer with notes and a due date |
| Maintain standards | Propose ruleset changes; rule on interpretation; approve design exceptions |
| Report | Design review turnaround and quality trends to the CoE |

## Step by step: review a design

### Step 1 — Pick up the work

**Dashboard → work queue** shows *"Review design: <API> v<version>"*. You are also notified by bell icon and email. Open the design.

### Step 2 — Read the context

1. Product brief link (from the description or Jira): consumers, value, tier, classification, reuse search result.
2. **Overview** tab: consumer type, data classification, domain, product owner (you can change it), Security review status, resources table with scopes.
3. **Governance report** tab: remaining warnings — each must be fixed or justified.

### Step 3 — Review against the checklist

| # | Question | Where to look | Typical finding |
|---|---|---|---|
| 1 | Is this the right domain and tenant? Is there an existing API to extend? | Brief, catalog, API hub **[TARGET]** | Duplicate of an existing capability |
| 2 | Do names reflect business language (TM Forum / canonical), not backend terms? | Specification, schemas | `custAcctTbl`, `sapPartnerId` |
| 3 | Is the security scheme right for the consumer type, with least-privilege scopes? | Security schemes, operations | One broad scope for read and write |
| 4 | Is data exposure minimal? Are sensitive fields identified and justified? | Schemas, classification | Full customer record returned to a partner needing only status |
| 5 | Is personal data kept out of paths and query strings? | Paths, parameters | `/customers/{msisdn}` |
| 6 | Are errors, pagination and versioning consistent? | Responses, collections, server URL | Custom error bodies; unpaginated lists |
| 7 | Can a consumer use it from the spec alone? | Specification tab | Missing descriptions or examples |
| 8 | Are examples realistic and synthetic? | Examples | Real-looking personal data |
| 9 | Are non-functional needs stated (tier, volume, latency)? | Brief, description | Tier 1 API with no volume estimate |
| 10 | Is the version change correct (patch/minor/major)? | *Compatibility (F10)* on the design: baseline, required vs actual bump, findings **[NOW]** | WARNING findings (new response enum value, new success code) accepted without checking the consumers – look at **Consumer impact** |

For **CONFIDENTIAL** and **RESTRICTED** APIs and for **EXTERNAL/PARTNER** consumers the portal requires a **Security review** **[NOW]**: Security is notified on submit and **Approve** stays blocked until Security has recorded *Cleared* (RG07). For RESTRICTED, Security records the DPO agreement reference with its review. For public APIs of other classifications, ask Security yourself when in doubt.

### Step 4 — Decide

Click **Review design** and choose:

| Decision | Use when | Comment must contain |
|---|---|---|
| **Approve** | All checklist items pass – the portal requires every item of the 9-item checklist to be ticked (F1) **[NOW]** | Any conditions to carry into development |
| **Request changes** | Fixable issues | Numbered list of changes, each linked to a rule or guideline |
| **Reject** | Wrong approach, duplicate, or not justified | Reason and the recommended alternative |

The designer is notified; the decision is stored in **Review history** and the audit log. Approving is refused while a required Security review is missing or has concerns. The same applies to the **Data review** (F3) **[NOW]**: for CONFIDENTIAL / RESTRICTED designs (per class policy) and designs with a RESTRICTED field, Data Governance (DATA) must record *Cleared* first; the **Data** tab shows the class and masking of every field.

### Step 5 — Assign to a developer

On an approved design click **Assign to developer**:

| Field | Guidance |
|---|---|
| Developer | From the owning tenant team |
| Due date | Agreed with the team lead |
| Notes | Backend team and contact, first consumer, special mediation needs, conditions from your approval |

The development request opens with status **ASSIGNED** and appears in the developer's queue.

After approval the designer publishes the API (Confluence pages and/or developer portal; a PUBLISHER approves the catalog listing). You can also **Deprecate**, **Remind consumers** and **Retire** an API (RG01).

## Fast track

Patch and minor versions that do not change the security scheme or classification may be approved after a quick check of the diff; full review is required for new APIs and major versions.

## Maintaining the standards

1. Collect recurring findings each month; if the same human finding appears three times, propose an automated rule.
2. Ruleset changes are versioned; announce them two weeks before activation because submitted designs are re-checked against the **active** ruleset.
3. Keep the alignment items between the portal ruleset and D6 on the agenda until resolved (error body format, pagination style, OpenAPI version, base path pattern — see RG00).
4. Design exceptions are **rule waivers** in the portal (**Design Standards & Waivers → Rule waivers**) **[NOW]**: one rule, one API, optional location, justification, compensating controls, end date at most 180 days; decided by the rule owner (ARCHITECT, SECURITY for security rules, DATA for `DATA-*`), never the requester. A waived finding shows as *waived* in the report and does not count. Do not approve around an unwaived finding.
5. The **Overview** tab shows first-time-right, review lead time, findings per spec, library use and waivers (F1).

## Metrics you watch

| Metric | Target |
|---|---|
| Median review turnaround | ≤ 3 working days |
| Designs approved first time | Rising trend |
| Designs with justified-only warnings | 100% |
| Duplicates caught at review | Reported monthly |

## Reviewer checklist

- [ ] Brief read; reuse confirmed (naming registry, product owner)
- [ ] Library components reused unchanged; idempotent creates (F1)
- [ ] Domain and names meaningful
- [ ] Security scheme and scopes correct for the consumer type
- [ ] Data minimised; sensitive fields known; Security/DPO consulted where required
- [ ] Errors, pagination, versioning consistent
- [ ] Examples synthetic and complete
- [ ] Decision comment clear and actionable
- [ ] Developer assigned with notes and due date


---

# RG04 — API Developer Guide

*Turn an approved design into a deployed Apigee X proxy: development form, provisioning, branch work, tests and hand-over for release*

Role Guide 04 · Version 1.0 · December 2026 · Restricted-Internal · Portal role: DEVELOPER

## Your role

You implement the approved contract on Apigee X. The portal generates most of the proxy from your development form; you complete what the specification cannot know (security details, traffic limits, backend, secrets, shared flows, consumers, product) and you own the code on the branch after provisioning.

**Flow:** ASSIGNED → Development form (IN_PROGRESS) → Validate → Submit (to G2) → PROVISIONING (automatic) → DEPLOYED_DEV → Branch work (tests, PR)

| Responsibility | Output |
|---|---|
| Complete the development form | Validated request submitted to the development reviewer |
| Keep secrets out of code | Secret entries in encrypted KVMs, values in Secret Manager |
| Follow the development guidelines (D7) | Naming, policies, error handling, logging, timeouts |
| Write tests | Unit (JavaScript), functional and negative tests, smoke script |
| Fix findings | Lint, test, security findings before promotion |
| Prepare release files | Production target server and KVM files, release notes |

## Before you start

1. Open the request from **Dashboard → My work queue** ("Develop: <API> v<version>") or **Development governance → Development Requests**.
2. Read the approved spec, the designer's and reviewer's notes, and the **design pages** in Confluence: per resource the target, authentication, limits, field mapping, samples and error mapping agreed by the designer. Ask the designer to complete what is missing.
3. Contact the backend team: host, port, base path, authentication, timeouts, capacity and test data.
4. Confirm quotas and spike arrest with the product owner and backend owner.

## Step by step: development form **[NOW]**

Click **Open development form**. It is pre-filled from the YAML. Complete each tab:

| Tab | What you do | Key rules |
|---|---|---|
| General | Keep proxy name `{apiName}-v{major}` and base path `/{api-name}/v{major}`; add a short description | Consumer type is locked from the design |
| Resources | Disable operations not to expose yet; write mediation notes; quota overrides for expensive operations only without the traffic framework | Cannot add operations not in the approved spec |
| Security | Choose authentication; scopes; IP allowlist; CORS origins | EXTERNAL/PARTNER: OAuth client credentials + mTLS (locked); BROWSER_APP: auth code + PKCE and explicit CORS origins (no `*`); JWT options need issuer, audience, JWKS URI |
| Traffic & protection | **[NOW]** **Framework (sf-traffic-policy-v1)** (preselected, F4): pick the **tier** (product quota and spike), the backend protection rate, the **proxy default / ceiling** and the **resource default / ceiling** of each operation (quota and spike, per consumer); keep JSON threat protection and OAS validation on; max payload. Without F4: spike arrest and quota per app | Size to backend capacity and consumer contract. The traffic framework needs API key or OAuth client credentials; heavy operations need a resource quota; a default never above its ceiling ([Guide 34](../guides/34-resource-targets-traffic-user-guide.md)) |
| Target & KVM | Default target (create or reuse), host, port, base path, TLS on, timeouts, backend authentication; **additional target servers**; **the target endpoint of every resource** (target server, target path, optional timeouts) **[NOW]**; KVMs and entries | Every resource gets a dedicated TargetEndpoint and a RouteRule; every server TLS on and used; secret entries marked **secret** in an **encrypted** KVM |
| Shared flows | Attach platform shared flows (for example `sf-logging-v1` in Proxy PostFlow); request new ones with purpose | New shared flows are built by the platform team |
| Consumers | Add apps that need dev credentials; partner certificate fingerprints | Partner: SHA-256 fingerprint from `openssl x509 -noout -fingerprint -sha256 -in client.crt` |
| API product | Name, display name, key approval (`manual` for external), environments | Default `{apiName}-v{major}-product` |

Use **Save draft** any time. Click **Validate** until you see *"All checks passed – ready to submit"*, then **Submit for review**. Secret values move to Secret Manager on submit and are never stored in git, the portal database or Jenkins logs.

## What provisioning does after approval **[NOW]**

After the development reviewer approves (G2), the **Provisioning** tab shows 14 automated steps: validate → create developers/AppGroups → create apps → generate artifacts → commit to `portal/<proxy>` → create Jenkins jobs → deploy target servers (one per new server) → KVMs → shared flows → proxy to **dev** → create product → grant apps → publish the developer pages in Confluence (only when the design pages were published; otherwise skipped) → record deployment and open a PR to `develop`.

If a step fails, read the error on the failing step, fix the cause (often permissions, agent or configuration) with DevOps, then **Retry provisioning** — completed steps are not repeated.

## Traffic limits (F4) **[NOW]**

With the traffic framework the generated proxy calls `sf-traffic-policy-v1` in every operation flow; limits live in the portal, not in the proxy.

1. After G2 you get *"Complete the traffic limits of <proxy>"*: open **Traffic & consumption → Proxy Limits → <proxy>**, set the backend protection rate, proxy default and operation defaults (every `x-traffic-class: heavy` operation needs a quota default), then **Submit for approval**. An architect approves and sets the ceilings.
2. Deploy approved limits from **Traffic Deployments** (set `proxy-<proxy>`, `consumer-<app>` …) to each non-production environment; prepare production for the release manager.
3. Raise, lower or suspend one consumer's limit under **Consumer Limits** when agreed; the product owner approves.

Step by step: [Guide 12, section 5](../guides/12-traffic-framework-user-guide.md#5-api-developer-developer).

## Observability (F5) **[NOW]**

You write no logging code: the flow hooks add trace context, analytics dimensions and the standard log entry to every proxy.

1. The generator adds `AM-Op-<operationId>` to each operation flow and `FC-sf-hook-postproxy-v1` to the `DefaultFaultRule`, plus your API's dashboard and alerts (`observability/monitoring/proxies/<proxy>/`). Do not pick `sf-logging-v1` as a shared flow and do not add MessageLogging or DataCapture.
2. Your backend reads `X-Correlation-ID` and `traceparent`, logs the correlation id and passes both on.
3. After deployment: catalogue → API → **Monitoring (F5)** (dashboard, logs, failed calls); **Observability → Find a call** for one call.
4. Add **runbook** links to your API's error codes (Error Catalogue → error → Runbook).
5. APIs built before F5: regenerate them so failed calls and the operation are logged.

Step by step: [Guide 14, section 3](../guides/14-observability-framework-user-guide.md#3-api-developer-developer).

## Configuration per environment (F7) **[NOW]**

1. In the development form (Target & KVM tab) add **Property sets (F7)** for non-secret settings that differ per environment; read them as `propertyset.<name>.<key>`. Secrets stay in encrypted KVM entries.
2. Before the API goes to an environment: **Configuration → API configuration → <API> → <environment>**. Fix every `MISSING`, `PLACEHOLDER` and `MISSING_KEYS`, then **Commit and apply** (non-production) or **Commit for production** (the release manager runs the `release-prod` jobs). A proxy is not deployed while its configuration is incomplete.
3. Never change configuration in the Apigee console: the daily drift check reports it.

Step by step: [Guide 16](../guides/16-config-environments-user-guide.md), section 3.

## KVM configuration values **[NOW]**

1. Values your proxy reads from an environment KVM (timeouts, switches, partner ids, partner API keys) are entered on **Configuration & environments → KVM Configuration → New entry**: environment, APIM task, KVM name, key name, value; tick **Secret** for passwords / keys / tokens (the value goes to Secret Manager, never shown again).
2. **Submit for review** – another person (REVIEWER, OPS or ARCHITECT) approves; you cannot approve your own change.
3. **KVM Deployments**: choose the environment and the KVMs / APIM tasks / entries, **Preview**, **Deploy**. Production stops for the `release-prod/apigee-kvm-<kvm>` job. Take values on with **Copy to another environment** (secrets need the target environment's value).
4. In the proxy use the FlowCallout shown on the entry (**Use in a proxy**): `sf-config-lookup-v1` with `config.input.kvm` and `config.input.key`; the value is in `config.value` (secrets in `private.config.value`, or `assignTo` starting with `private.`). No KeyValueMapOperations or literals in the proxy.

Step by step: [Guide 32](../guides/32-kvm-configuration-user-guide.md), section 1.

## Backend response rules **[NOW]**

1. Get one success answer and one error answer from the backend's team, and ask whether errors come with status 200.
2. In the development request, **Targets → Backend response**: format, success codes, for XML and SOAP the error object or status field, and the error code and description fields. Choose *Own rules* for a target server or resource that answers differently.
3. Do not add fault rules or JavaScript for backend errors to the proxy.
4. Before an existing proxy is generated again, tell its consumers: backend 4xx bodies become the standard error object. Step by step: [Guide 40](../guides/40-target-response-user-guide.md) §1.

## SQL injection protection **[NOW]**

1. In the development request, **Traffic & protection → SQL injection protection**: *Off*, *General settings* (whole query string, path and payload) or *Specific to this API* (named query parameters, headers, payload fields).
2. Start with *Monitor only* when you do not know the real traffic, then change to *Block*.
3. After go-live, change the settings of the API or add patterns on **Security → SQL Injection**; another person approves, then deploy per environment. Make the same change in the development request: provisioning again uses the request's settings.
4. Your backend still uses parameterised queries. Step by step: [Guide 38](../guides/38-sql-injection-user-guide.md) §1.

## Quality gates, promotion and rollback (F8) **[NOW]**

1. Every build of your proxy runs the quality gates (spec, apigeelint, secret scan, unit tests, Spectral). Run them locally before you push: `node ci/scripts/quality-gates.js gates --kind proxy --artifact <proxy> --bundle proxies/<proxy>/apiproxy`. JavaScript resources need tests in `tests/unit/<proxy>/*.test.js`.
2. A secret finding stops the build and names file, line and rule: move the value to Secret Manager and tell Security.
3. Take the tested revision to the next environment with **Releases → <API> → Promote from …** (change ticket and test evidence as the release policy asks). You cannot approve your own request.
4. A bad revision in a non-production environment: **Roll back** there; it runs at once.

Step by step: [Guide 18](../guides/18-cicd-release-user-guide.md), section 3.

## Security profile (F2) **[NOW]**

1. In the development form, **Security** tab → **Security profile (F2)**: keep the profile pre-selected from the consumer type (or pick another allowed one). Enter the audience (JWT / Google ID token profiles), the allowed service accounts (`system-gcp`) or the exact CORS origins (`public-pkce`).
2. In **Resources**, add an **Object check** (token claim = path parameter) to every operation on a single owner's object. Keep the ownership check in the backend too; it receives `X-Apim-Subject` / `X-Apim-Client-Id`.
3. Do not add VerifyAPIKey, OAuthV2, VerifyJWT or SF-AUTH to a profile proxy: the baseline authenticates and the `security` gate reports it.
4. An API that must keep its own authentication: **Security Exceptions → Request exception** (`NO_PROFILE`, at most 180 days); Security decides.

Step by step: [Guide 20](../guides/20-security-profiles-user-guide.md), section 4.

## Mediation patterns (F6) **[NOW]**

1. Before you write policies, check **Mediation Patterns → Catalogue**. An *available* pattern is selected, never copied.
2. Development form → **Patterns** tab:
   * **Backend authentication** (`sf-target-auth-v1`): OAuth client credentials (https token URL, client ID / secret), Basic or API key. Set *Target → Backend authentication* to NONE. Credentials go to Secret Manager when you save; only the reference stays.
   * **Response cache** (`sf-cache-v1`): GET operations with a TTL. The cache is private per consumer, and a hit skips the backend (`X-Cache: HIT`).
   * **Idempotency** (`sf-idempotency-v1`): POST create operations. A retry with the same key and body gets the first answer; another body gets 422.
3. **Validate** shows pattern hints (hand-written equivalents). Follow them or justify in the notes – the reviewer checks them.
4. Not allowed for RESTRICTED data (F3): cache and idempotency.
5. Need something the catalogue lacks? **Proposals → Propose a pattern**; the architects decide.

Step by step: [Guide 26](../guides/26-mediation-patterns-user-guide.md), section 2.

## Step by step: work on the branch

1. Clone and check out the branch:

    ```
    git clone <apigee-apim repo>
    git checkout portal/<proxy-name>
    ```

2. Read `proxies/<proxy>/README.md`. Layout: `proxies/<proxy>/apiproxy/`, `targetservers/<env>/`, `kvms/<env>/`, `products/`, `apps/dev/`.
3. Put custom logic in **shared flows** or policies prefixed `X-`; generated files are overwritten if the request is provisioned again. Document custom logic in the README.
4. Lint locally: `npx apigeelint -s proxies/<proxy>/apiproxy -f table.js --profile apigeex` — zero errors.
5. Write tests (see section 7) under `tests/`.
6. Push and deploy your branch to a non-prod environment with **`release-nonprod/apigee-proxy-<proxy>`** (BRANCH = your branch, TARGET_ENV = dev or sandbox). It lints, imports, deploys and runs the smoke test.
7. Open or update the PR to `develop`; request review from the development reviewer and a peer.

## Development standards you must follow (D7 summary)

| Area | Rule |
|---|---|
| Naming | Proxy `{apiName}-v{major}`; policies `<Type>-<Purpose>` (for example `AM-SetHeaders`, `RF-NotFound`); KVM kebab-case; target server `{system}-backend` |
| Gateway vs backend | Security, threat protection, quotas, light mediation in the proxy; no business logic or orchestration of more than two calls |
| Security | Never skip platform authentication; validate JWT `iss`, `aud`, `exp`; strip incoming auth headers before the backend; target URLs only from target servers |
| Secrets | Only via encrypted KVMs backed by Secret Manager; never in code, properties, property sets or logs |
| Configuration | Per-environment values in target servers, KVMs or property sets (`propertyset.<name>.<key>`), never hard-coded; changed through git, never in the console (F7) |
| Errors | Standard error schema with correlation ID; no backend stack traces or hostnames |
| Logging | Only through the F5 flow hooks (log standard `apim-log v1`); no MessageLogging / DataCapture in proxies; never payloads, tokens, keys or raw paths; correlation id passed to the backend |
| Resilience | Explicit connect/IO timeouts (typical 5000/30000 ms or backend SLA); retries only for idempotent calls |
| JavaScript | Minimal, time-limited, unit-tested (≥ 80% coverage) |

## Testing you own

| Test | Minimum | Where |
|---|---|---|
| Unit | Every JavaScript resource | `tests/unit/<proxy>/` **[NOW]** in the quality gates (F8); ≥ 80 % coverage gate **[TARGET]** |
| Smoke | Happy path per proxy | `tests/smoke/<proxy>.sh` **[NOW]** — run by branch and prod jobs |
| Contract + negative (F9) | Each operation: a positive test from the examples and its negatives (401 / 403 / 404 / 400 / 413); every answer valid against the contract | **generated** `tests/api/<proxy>.json`, run after every deployment **[NOW]** – keep it green; never edit it |
| Functional | Business scenarios accepted by the product owner | `tests/functional/<proxy>/` (with the tester) |
| Negative checks on dev | Anything the generated suite does not cover (BOLA, backend faults) | Manual with curl or Newman |

Testing & Quality (F9) **[NOW]**: you are notified of a failed run of your API (**Runs**: failed tests with status and violation path / rule); fix the API – or ask the designer for a new contract version – and redeploy. Defects of your APIs: **Mark fixed** with the revision; the tester verifies. Run the suite locally with `node ci/scripts/api-tests.js run --suite tests/api/<proxy>.json --env <env> --base-url https://<host>` ([Guide 28](../guides/28-testing-quality-user-guide.md), section 2).

Example dev call (partner, OAuth + mTLS):

```
TOKEN=$(curl -s --cert c.crt --key c.key -u $CLIENT_ID:$SECRET \
  -d grant_type=client_credentials https://api-dev.<domain>/oauth/v1/token | jq -r .access_token)
curl --cert c.crt --key c.key -H "Authorization: Bearer $TOKEN" \
  https://api-dev.<domain>/customer-accounts/v1/accounts
```

## Prepare for release

1. Fill in production files: `targetservers/prod/<name>.json`, `kvms/prod/<name>.json` and `propertysets/prod/<name>.properties` – easiest in **Configuration → API configuration → prod** (F7). Replace every `CHANGE-ME`; create the production Secret Manager secrets first and reference them.
2. Do the same for any non-prod environment you will deploy to (sit, uat, perf, preprod) **[TARGET]**.
3. Write release notes in the PR: changes, new configuration, run order (target server → KVMs → property sets → shared flows → proxy), smoke test, rollback revision.
4. Merge to `develop` after review; promote the revision through the non-production environments in **Releases** (F8); the Release Manager takes it to the default branch and production (RG09).

## Changing an existing API

| Change | Path |
|---|---|
| Policy or mediation change, same contract | Branch from `develop`, change, lint, test, PR; no new design |
| New optional field or operation | New minor design (designer) → new development request |
| Breaking change | New major design → new proxy `{apiName}-v2`; the portal refuses it as a minor (VER-001) and the gate `compat` warns about a major change inside one proxy (F10) **[NOW]** |
| New KVM key | Add to `kvms/<env>/` files for every environment (the portal does not touch existing prod files) – **Configuration → API configuration** does it per environment (F7) |
| Change a backend host, a setting or a secret reference | **Configuration → API configuration** → environment → commit (F7) |

## Developer checklist

- [ ] Backend details, timeouts and auth confirmed with the backend team
- [ ] Security matches the consumer type; scopes correct; CORS explicit
- [ ] Quotas and spike arrest agreed (traffic framework: tier chosen, proxy limits submitted after G2, heavy operations have defaults)
- [ ] Secret entries are secret, in an encrypted KVM
- [ ] Only approved shared flows; custom logic outside generated files
- [ ] **Validate** green; apigeelint zero errors
- [ ] Smoke script and functional/negative tests present
- [ ] Production and other env files filled, no `CHANGE-ME` (Configuration → API configuration all green, F7)
- [ ] Settings that differ per environment in property sets / KVMs / target servers; no secrets in property sets
- [ ] Release notes and run order in the PR


---

# RG05 — API Development Reviewer Guide

*Decide at gate G2: check configuration, security and code, approve provisioning to dev, review pull requests and handle failures*

Role Guide 05 · Version 1.0 · December 2026 · Restricted-Internal · Portal role: REVIEWER

## Your role

You run **gate G2 — Build verified**. Your approval in the portal starts automated provisioning that creates real Apigee resources, commits code and runs pipelines — so you check the request carefully before you approve. You also review the pull requests developers raise on their branches.

| Responsibility | Detail |
|---|---|
| Review development requests | Configuration, security, traffic, target, KVMs, shared flows, consumers, product |
| Approve or request changes | Approve & provision, or request changes with clear comments |
| Watch provisioning | Ensure it reaches DEPLOYED_DEV; coordinate fixes for failures |
| Review PRs | Code, policies, tests and release files on `portal/*` and feature branches |
| Uphold D7 | Development guidelines and naming |

## Step by step: review a development request **[NOW]**

### Step 1 — Open the request

**Dashboard → work queue** shows *"Review development: <proxy>"*. Open it; check the linked approved design and its review comments.

### Step 2 — Configuration tab

| Area | Check | Red flag |
|---|---|---|
| General | Proxy name and base path follow `{apiName}-v{major}` | Custom names that break conventions |
| Resources | Only approved operations; disabled ones justified; quota overrides sensible (Policy mode) | Expensive search without a stricter quota |
| Security | Auth matches consumer type; scopes match the spec; mTLS for external/partner; CORS explicit | API key for a partner; `*` origins; missing JWT issuer/audience |
| Traffic | Traffic framework (F4) for API key / OAuth CC APIs; tier and product quota agreed with the product owner; backend protection fits capacity; proxy and resource limits per consumer (resource quota on heavy operations, ceilings sensible) | Quotas far above backend capacity; API key / OAuth API without the traffic framework; heavy operation without a resource quota |
| Protection | JSON threat protection and OAS validation on; sensible payload limit | Validation switched off without reason |
| Target | Default target and additional servers: host/port correct, TLS on, backend auth suitable; **per resource**: right target server and path, timeouts set (table *Target endpoint and limits per resource*) **[NOW]** | Public host for an internal backend; TLS off; a resource left on the default target that belongs to another backend |
| KVMs | Encrypted where any entry is secret; entries named clearly | Secrets in a plain KVM |
| Shared flows | Approved platform flows; new ones justified | Re-implementing logging or auth |
| Patterns (F6) | Backend auth, cache and idempotency through the catalogue patterns; pattern hints resolved or justified | `BASIC_FROM_KVM` / `API_KEY_FROM_KVM`, own LookupCache / PopulateCache, own token calls, a new shared flow that duplicates a pattern |
| Consumers | Correct app type (AppGroup for organisations); fingerprints for partners | Missing fingerprint with cert binding on |
| Product | Key approval `manual` for external; correct environments | `auto` approval on a partner product |

### Step 3 — Raw JSON tab

Check timeouts, `resources[].target`, `traffic.proxyLimits` / `resources[].limits` (or quota overrides without F4) and that secret entries show only a `secretRef` (never a value).

### Step 4 — Decide

In **Development review** choose:

| Decision | Then |
|---|---|
| **Approve & provision** | Tick all checklist items, comment, **Submit review**. Status → PROVISIONING |
| **Request changes** | Numbered comments with the field path and the rule (D7 ID where possible) |

### Step 5 — Watch provisioning

Open the **Provisioning** tab (refreshes every few seconds). When all 14 steps are green the status is **DEPLOYED_DEV**; the run variables show commit, branch, revision, PR and client IDs.

| If it fails at | Likely cause | Who fixes |
|---|---|---|
| Create developers/apps | Apigee permissions, wrong org | DevOps |
| Commit to GitHub | Token or branch protection on `portal/*` | DevOps |
| Jenkins jobs / deploy steps | Agent offline, credential missing, deployer cannot act as runtime SA | DevOps |
| Deploy proxy | Missing shared flow, lint failure, configuration error | Developer / platform team |
| Confluence (only for designs published to Confluence) | Auth or permissions | DevOps |

After the cause is fixed, click **Retry provisioning** (resumes from the failed step).

## Step by step: review a pull request

1. Confirm the PR targets `develop` and is linked to the development request or Jira story.
2. Check automated results: apigeelint zero errors; smoke and functional tests green; SAST/secret scan **[TARGET]**.
3. Review the diff:

| Look for | Standard |
|---|---|
| Policy names and flow order | D7 naming; security first, logging in PostClientFlow via shared flow |
| Custom logic placement | In shared flows or `X-` policies, documented in README |
| Hard-coded values | None — hosts in target servers, values in KVMs, secrets in Secret Manager |
| Error handling | Standard error schema; no backend details leaked |
| JavaScript | Small, time-limited, unit-tested |
| Timeouts and retries | Explicit; retries only on idempotent calls |
| Logging | No payload logging of Confidential/Restricted fields |
| Tests | Positive, validation-negative and authorization-negative per operation |
| Release files | `targetservers/prod/`, `kvms/prod/` filled; no `CHANGE-ME`; run order and rollback revision in notes |

4. Approve only with two approvals (you + a peer or CODEOWNER).

## Red flags that always block

- A secret value anywhere in git, the request JSON or logs.
- Security weaker than the consumer type requires.
- Removing or bypassing platform shared flows.
- A hand-written equivalent of a catalogue pattern without a justification (F6).
- A target URL built from client input.
- Business logic or multi-call orchestration in the proxy.
- No tests for a changed operation.

## Reviewer checklist

- [ ] Design approved and request matches it
- [ ] Security, traffic and protection settings correct
- [ ] Target, TLS, timeouts and backend auth verified
- [ ] Backend response rules match what each backend really answers (all success codes; error object or status field for XML / SOAP errors with status 200) – [Guide 40](../guides/40-target-response-user-guide.md), section 2
- [ ] Secrets only as references; KVMs encrypted
- [ ] Consumers and product correct
- [ ] Configuration (F7): per-environment settings in property sets / KVMs / target servers, no secret in a property set, reused target servers / KVMs exist in dev, next environment's configuration complete
- [ ] KVM values read through `sf-config-lookup-v1` (no own KeyValueMapOperations or literal values); the keys are approved and deployed on **KVM Configuration** for dev; secrets only into `private.*`. Approve KVM configuration changes in **KVM Configuration → Review queue** (never your own) – [Guide 32](../guides/32-kvm-configuration-user-guide.md), section 2
- [ ] SQL injection protection is on when the API takes free text or search values and its backend uses a SQL database; excluded patterns and *Monitor only* have a reason. Approve changes in **Security → SQL Injection → Review queue** (never your own) – [Guide 38](../guides/38-sql-injection-user-guide.md), section 2
- [ ] Observability (F5): `AM-Op-<op>` in every operation flow, `FC-sf-hook-postproxy-v1` last in the `DefaultFaultRule`, no hand-made logging, dashboard and alerts in the commit
- [ ] Provisioning reached DEPLOYED_DEV
- [ ] Quality gates (F8): the dev release in **Releases → API → Releases** shows *pass*; a *warn* on unit tests or Spectral is discussed
- [ ] Security profile (F2): fits the consumer type; audience / service accounts right; object checks on single-owner operations; the proxy has `FC-SecurityGuard` and no own authentication; gate `security` *pass*
- [ ] Mediation patterns (F6): no hand-written equivalent of a catalogue pattern; cached operations hold no per-request data that must not be reused
- [ ] Testing (F9): every operation has a positive test (no missing examples – **Testing & Quality → Tests**); a re-submission fixes the failed API test runs of the previous revision
- [ ] PR: lint and tests green, standards met, release files ready


---

# RG06 — API Tester (QA) Guide

*Test strategy and step-by-step testing: mock, contract, functional, negative, security, end-to-end, performance, migration parity and UAT*

Role Guide 06 · Version 1.0 · December 2026 · Restricted-Internal

## Your role

You prove that the API does what the contract says, rejects what it should, performs within its SLO and works end to end with real consumers and backends. You decide whether a build may enter the next environment from a quality point of view.

| Responsibility | Output |
|---|---|
| Test plan per API | Scope, environments, data, entry/exit criteria |
| Mock and contract testing | Early tests against the spec, before the backend is ready |
| Functional and negative tests | Newman/Postman collections in the repo |
| End-to-end tests | Consumer → gateway → backend flows in SIT/UAT |
| Performance tests | Results against the SLO for Tier 1–2 APIs |
| Security test support | Authorization negative tests; DAST coordination with Security |
| Defects and reports | Jira defects; test summary for release (G4 input) |

## Test levels and where they run

**Flow:** Mock (design time) → Contract (dev) → Functional (dev / sit) → Negative & security (sit / uat) → E2E (sit / uat) → Performance (perf) → Smoke (preprod / prod)

| Level | Purpose | Tool | Environment | Status |
|---|---|---|---|---|
| Mock | Test consumer flows and spec quality before the backend exists | Prism mock from spec; portal sandbox; example responses on the catalog API page | Local / shared mock | **[TARGET]** Prism, **[NOW]** sandbox and example responses |
| Contract | Responses match the OpenAPI schema and the standard error model | generated suite `tests/api/<proxy>.json`, `ci/scripts/api-tests.js` (F9) | every deployment (dev, promotions; smoke in prod) | **[NOW]** |
| Functional | Each operation behaves as specified | Postman/Newman, apickli | dev, sit | **[NOW]** manual / **[TARGET]** pipeline |
| Negative | Errors, limits, validation, auth failures | generated suite (401 / 403 / 404 / 400 / 413; 429 in profile *traffic*) **[NOW]**; Newman for the rest | dev, sit | **[NOW]** |
| Security | Authorization (BOLA/BFLA), injection, DAST | Newman, OWASP ZAP | uat | **[TARGET]** ZAP |
| End-to-end | Real consumer journeys through LB, Apigee and backend | Newman / consumer test harness | sit, uat | **[TARGET]** sit/uat |
| Performance | SLO at 1.5× forecast peak | k6 or JMeter | perf | **[TARGET]** |
| Smoke | Release health check | `tests/smoke/<proxy>.sh` | every deploy incl. prod | **[NOW]** |
| Parity (migration) | OPDK and Apigee X give the same responses | Replay tool | migration waves | **[TARGET]** |

## Step 1 — Plan the tests

Start when the design is submitted (not when the code is ready).

1. Read the spec, product brief (tier, volumes, classification) and the design pages in Confluence (mediation page per resource: field mapping, samples, error mapping).
2. Write the test plan in Confluence or Jira with: operations in scope, environments, test data, entry/exit criteria, performance target, security cases.
3. Agree **test data** with the backend team: synthetic only; never production personal data. For Restricted APIs use generated MSISDNs/IDs in reserved test ranges.

| Entry criteria | Exit criteria |
|---|---|
| Design approved (G1); dev deployment done (DEPLOYED_DEV); test data ready | All planned tests executed; no open critical/high defects; performance within SLO (Tier 1–2); security findings closed or accepted |

## Step 2 — Mock testing strategy

| Situation | Mock approach |
|---|---|
| Backend not ready; consumers want to start | **Prism mock** from the approved spec serves the examples; dynamic mode (`--dynamic`) for broader data **[TARGET]** |
| Proxy ready, backend not ready | **Backend virtualisation**: WireMock (or a mock target in sandbox) behind a temporary target server; proxy policies, security and quotas are real **[TARGET]** |
| Consumer onboarding trials | **Portal sandbox** environment and Sandbox console with sandbox credentials **[NOW]** |
| Hard-to-create backend errors (timeouts, 5xx) | Fault injection in WireMock: delays, 500/503, malformed bodies **[TARGET]** |

Steps for a Prism mock:

1. `npx @stoplight/prism-cli mock spec.yaml -p 4010`
2. Run the functional collection against `http://localhost:4010` — failures here are spec problems (missing examples, wrong schemas); report them to the designer.
3. Share the mock URL with the first consumer for early integration.

> **Rule:** Mocks prove the contract and consumer flows, not the backend. Every test passed on a mock must be re-run against the real backend in SIT before release.


## Step 3 — Generated tests and the test collection

**Generated tests (F9) [NOW].** The portal generates the suite of every API from the approved contract and commits it as `tests/api/<proxy>.json`; the pipeline runs it after each deployment. In **Testing & Quality → APIs & generated tests**, check the coverage (operations with a positive and a negative test) and the **missing examples** – ask the designer to add them; never edit the generated file. The generated suite covers the first seven rows of the table below and the contract check of every answer. Write the rest (BOLA, suspended consumer, backend faults, journeys) as **business scenarios** (**Scenarios → New scenario**, Given / When / Then), submit them to the product owner for acceptance, and keep their executable version in `tests/functional/<proxy>/` ([Guide 28](../guides/28-testing-quality-user-guide.md), section 1).


Store your own tests in the API repository: `tests/functional/<proxy>/` (for example `<proxy>.postman_collection.json` or apickli features) and environment files per environment (no secrets in them — use variables injected by Jenkins).

Minimum cases per operation:

| Case | Expected |
|---|---|
| Valid request | 2xx, schema-valid body, correlation ID header |
| Missing/invalid token or key | 401 |
| Valid token, missing scope | 403 |
| Another customer's/partner's ID (BOLA) | 403 or 404, never data |
| Invalid body / parameter | 400 with the standard error body (`code`, `message`, `reason`, `APIMsgRefId`, `timestamp`) |
| Unknown path | 404 |
| Oversized payload | 413 |
| Quota/spike exceeded | 429 with `Retry-After`; traffic framework: error code `QUOTA_PRODUCT` / `QUOTA_PROXY` / `QUOTA_RESOURCE` / `SPIKE` and `X-RateLimit-*` headers on every response |
| Suspended consumer (traffic framework) | 403 `SUSPENDED` |
| Backend timeout or 5xx (mocked) | 502/503/504 with standard error, no backend details |
| Backend error answer: 4xx, or 200 with a SOAP Fault, error object or failed status value | Standard error object with the backend's code and description ([Guide 40](../guides/40-target-response-user-guide.md) §5) |
| Partner without client certificate (mTLS) | Rejected at the load balancer |

The generated suite asserts the schema of every 2xx and error response (contract check); add the same assertions to your own collection.

## Step 4 — Test in dev

1. Wait for **DEPLOYED_DEV** (developer is notified with run variables and client IDs).
2. Get dev credentials from the developer or **My Apps & Sandbox**; for partner APIs use the test client certificate.
3. **Testing & Quality → Runs**: the result of the generated suite for the revision in dev (click **Sync runs** to fetch it at once). A failed test shows its status and violations (path + rule). You are notified of every failed run.
4. Run your collection: `newman run tests/functional/<proxy>/<proxy>.postman_collection.json -e env/dev.json`.
5. Report defects in **Testing & Quality → Defects → Report a defect** (category, severity, found in, revision, test id, Jira key as link) with the correlation ID – no personal data and no secrets in the description. The developer marks it fixed; you verify and close it, or reopen it.
6. Observability (F5) **[NOW]**: the response has `X-Correlation-ID` (your value back when valid); **Observability → Find a call** finds the call; a failed call has exactly one log entry with its error code; no keys, tokens, query strings or personal data in the entry. Full list: [Guide 14, section 9](../guides/14-observability-framework-user-guide.md#9-tester).
7. Configuration (F7) **[NOW]**: before testing in an environment, **Configuration → API configuration** shows the API complete there; a proxy deployment with a missing or `CHANGE-ME` item stops before import; drift tests in non-production only. Full list: [Guide 16](../guides/16-config-environments-user-guide.md), section 7.

## Step 5 — End-to-end testing (SIT/UAT)

E2E tests follow real consumer journeys through every layer:

**Flow:** Consumer app → Load balancer (TLS / mTLS, WAF) → Apigee proxy (auth, quota, mediation) → Backend (real system) → Side effects (DB, events, logs)

1. The developer promotes the revision tested in dev to **sit** in **Releases** (F8) **[NOW]** (until sit exists, use dev).
2. Run journey tests that chain operations (for example create account → get account → update contact → list accounts) and verify backend side effects.
3. Verify cross-cutting behaviour: correlation ID appears in logs; masked fields are masked in logs and debug sessions; analytics records the call.
4. In **uat**, run consumer acceptance with the product owner and, for partner APIs, the partner's certification suite.

## Step 6 — Security tests (with Security)

| Test | How |
|---|---|
| Authorization (BOLA, BFLA) | wrong scope generated (F9, needs the `limited` test credential) **[NOW]**; other users' IDs as scenarios / Newman cases |
| Injection and threat protection | Deep JSON, long strings, large arrays, SQL/script patterns |
| SQL injection protection **[NOW]** | For APIs that use it: an attack in each checked parameter, header and field → 400 `SQLI.INJECTION_DETECTED`; normal values such as `O'Brien` pass; expected result on **Security → SQL Injection → Try a request** ([Guide 38](../guides/38-sql-injection-user-guide.md) §4) |
| Security profile negative tests (F2) **[NOW]** | Missing / invalid / expired credentials, wrong audience or algorithm, missing scope, another owner's id in the path, no client certificate, payload too large, injection patterns, forged `X-Apim-*` headers – expected `AUTH.*` codes in [Guide 20](../guides/20-security-profiles-user-guide.md), section 6 |
| DAST | OWASP ZAP API scan with the spec against uat **[TARGET]** |
| Data exposure | Responses contain only documented fields; no personal data beyond need |
| Error leakage | No stack traces, hostnames or internal codes |

Critical and high findings block promotion (gate G3).

## Step 7 — Performance tests (Tier 1–2, new or changed)

1. Target: 1.5× forecast peak from the brief; ramp-up, steady state 30 minutes, spike.
2. Measure gateway overhead p95 (Tier 1 < 50 ms, Tier 2 < 80 ms) separately from backend time, error rate, 429 behaviour at quota.
3. Run in **perf** **[TARGET]** with the backend team informed; never against production.
4. Report results and bottlenecks; failing the SLO blocks preprod.

## Step 8 — Regression and smoke

- The generated suite runs on every deployment and follows the contract by itself (F9). Keep your collection current; run it on every change in dev/sit.
- Production runs the generated suite with the **smoke** profile (read-only positives and missing auth) after every release (`Jenkinsfile.release-prod`, credential `apim-test-<proxy>-prod`).
- Maintain `tests/smoke/<proxy>.sh` with the developer: fast, read-only where possible, safe to run in production.

## Step 9 — Test summary for release

Before a promotion, check **Runs** for the revision in the source environment: with the stage rule *Passing API tests* or the gate `apiTests: block` (F8 release policy), a missing or failed run blocks the promotion; the result is stored with the request as the **API tests** check **[NOW]**.


Attach to the release record – in the portal as **test evidence** on the promotion request (**Releases → Release Requests → Test evidence → Add**, F8 **[NOW]**): scope, environments, pass/fail counts, open defects with severity and agreed workarounds, performance results, security results, recommendation (go / no-go). This is your input to gate G4.

## Migration parity testing **[TARGET]**

For APIs moving from OPDK to Apigee X: replay sanitised production requests to both gateways, compare status, headers and bodies (ignoring timestamps and IDs), and report differences per wave.

## Defect severity

| Severity | Definition | Release impact |
|---|---|---|
| Critical | Security breach, data exposure, outage of core function | Blocks |
| High | Major function fails, no workaround | Blocks |
| Medium | Function fails with workaround | Product owner decides |
| Low | Cosmetic or documentation | Does not block |

In the portal **[NOW]**: the defect register (**Testing & Quality → Defects**) with category FUNCTIONAL / CONTRACT / SECURITY / PERFORMANCE / MEDIATION; a defect found in production is **escaped**; SECURITY is notified of security defects. **Overview** shows coverage, contract violations per release, escaped defects and security findings by severity (the F9 KPIs).

## Tester checklist

- [ ] Test plan with entry/exit criteria and synthetic data
- [ ] Mock tests run; spec issues reported to the designer
- [ ] Generated suite: no missing examples, coverage 100 %, latest run green in the source environment (F9)
- [ ] Business scenarios submitted and accepted by the product owner
- [ ] Own collection covers the cases the generated suite does not (BOLA, faults, journeys)
- [ ] Defects in the register; fixed ones verified and closed
- [ ] E2E journeys verified including logs, masking and analytics
- [ ] Performance within SLO (Tier 1–2)
- [ ] Security findings closed or accepted
- [ ] Smoke script current
- [ ] Test summary attached to the release


---

# RG07 — Security and Data Governance Guide

*Security reviewer, security approver and data protection activities across design, build, test, onboarding and operations*

Role Guide 07 · Version 1.0 · December 2026 · Restricted-Internal · Portal role: SECURITY

## Your role

You make sure every API is secure by default and that data is handled according to its classification. You act at several points in the lifecycle rather than once at the end.

| Role | Responsibilities |
|---|---|
| Security reviewer / approver (portal SECURITY role) | Security review of Confidential/Restricted and partner/external designs (design approval waits for it); consumer onboarding approvals for partner and restricted products; recording the DPO agreement; certificate checks and renewals; revoking credentials |
| Security engineer | Security tests (G3), Advanced API Security, Cloud Armor rules, findings management |
| Data Protection Officer (DPO) | Classification rules; approval of Restricted data exposure; cross-border decisions (default: none). No portal role: Security records the DPO agreement reference in the portal |
| SOC | Monitoring security events and responding to incidents |
| Data governance (portal DATA role, F3) | Field catalogue, class policies (log retention, DATA review, caching), data review of Confidential / Restricted designs, approval of restricted exposure, data deployments, coverage and exposures |

| Stage | Activities |
|---|---|
| Plan | Confirm classification; DPO agreement for Restricted |
| Design | Security scheme vs consumer type; Scopes; Data minimisation; **Input to G1** |
| Build | Secrets in Secret Manager; mTLS, CORS, IP allowlist; Masking config |
| Test | SAST / secrets scan; Authorization tests; DAST; **G3 Security cleared** |
| Onboard | Partner / Restricted approvals; Certificate validation; Credential reveal audit |
| Operate | Risk scores; Abuse detection; SIEM alerts; Access reviews; Key/cert rotation |

## Data classification and required controls

| Control | PUBLIC | INTERNAL | CONFIDENTIAL | RESTRICTED |
|---|---|---|---|---|
| Authentication | API key + quota | OAuth CC / JWT / API key in header | OAuth + scopes | OAuth + mTLS (FAPI-style for high value), step-up for users |
| Logging and debug | Allowed | Allowed | Masked fields (debug mask per environment, F3 **[NOW]**); logs kept 30 days | Masked; no payload logging; prod debug only with approval; logs kept 30 days |
| Response cache | Allowed | Allowed | Per-user keys (private caches only) | Not allowed (development request refuses cache shared flows, F3 **[NOW]**) |
| Analytics dimensions | Any | Any | No personal data | No personal data |
| Residency | KSA preferred | KSA | KSA | KSA only; cross-border blocked |
| Consumer approval (portal; never automatic) | Security or design approver | Security or design approver | Product owner | Product owner + Security (Security records the DPO agreement) |
| Test data | Any | Synthetic/masked | Synthetic | Synthetic only |

## Step by step: security review of a design

Triggered when a CONFIDENTIAL or RESTRICTED design, or a design for EXTERNAL/PARTNER consumers, is submitted **[NOW]**: you are notified and **Dashboard → work queue** shows *"Security review: <API> v<version>"*. For other public APIs the Design Reviewer asks you.

1. Open the design (Overview, Specification, Governance report).
2. Check:

| Check | Pass when |
|---|---|
| Consumer type vs security scheme | EXTERNAL/PARTNER: OAuth client credentials + `x-mtls-required: true`; BROWSER_APP: auth code + PKCE/OIDC; no basic, no query keys, no implicit/password |
| Scopes | Least privilege; read and write separated; admin operations separate |
| Personal data in URLs | None (no MSISDN, national ID, email in paths/query) |
| Data exposure | Only fields the consumer needs; sensitive fields identified |
| Object-level authorization | Description states how the backend checks ownership |
| Limits | `maxLength`, `maxItems`, pagination present |

3. Click **Security review** and choose **Cleared** or **Concerns – needs changes** (concerns need a description). For RESTRICTED, enter the **DPO agreement reference** — clearing is refused without it. The Design Reviewer cannot approve (G1) until you have cleared the design; the designer and the reviewer are notified of your decision.

## Step by step: security checks in build (with the development reviewer)

| Item | Expectation |
|---|---|
| Secrets | Secret KVM entries are `secretRef` only; values in Secret Manager |
| Northbound | mTLS locked on for external/partner; cert binding on where fingerprints exist |
| CORS | Explicit origins; never `*` on authenticated APIs |
| IP allowlist | Used where partner contracts require it |
| Southbound | TLS on; certificate validation on; mTLS to backends where required |
| Masking | Debug data masking covers all classified fields **[TARGET]** (configured by DevOps per environment) |
| Logging | Only via the platform logging shared flow; no Restricted payloads |

## Step by step: gate G3 — Security cleared

1. Confirm pipeline security results: the release's **secret scan** passed (F8 quality gates, **[NOW]**; findings name file, line and rule only); SonarQube quality gate and Trivy/Snyk (no critical/high dependencies) **[TARGET]**.
2. Review the tester's authorization and threat tests (BOLA, BFLA, injection, oversized payloads).
3. Run or review **OWASP ZAP** API scan against uat **[TARGET]**.
4. Classify findings and set due dates:

| Severity | Production fix | Before promotion |
|---|---|---|
| Critical | 7 days (compensating control in 24 h) | Must be fixed |
| High | 30 days | Must be fixed |
| Medium | 90 days | May proceed with ticket |
| Low | Next release | May proceed |

5. Sign off G3 in the release record, or block with reasons.

## Step by step: security gates and production approval (F8) **[NOW]**

1. **Releases → Release Policy**: keep the **secret scan** on *block* and **Security for sensitive APIs** on for production. Only Security can relax either.
2. Production promotions of partner / external APIs and of Confidential / Restricted data wait for your approval: check the gate results (secret scan *pass*), the security test evidence and that production secrets are Secret Manager references; **Approve** or **Reject** with the reason.
3. A secret finding in a pipeline means the value reached a branch: rotate it, have it replaced with a reference.

Step by step: [Guide 18](../guides/18-cicd-release-user-guide.md), section 5.

## Step by step: security profiles and exceptions (F2) **[NOW]**

1. **Security Profiles → Profiles**: keep the five profiles' parameters current (IdP issuer and JWKS per environment, RS256 / ES256, threat ceilings); every change needs a reason and is kept in the history.
2. **Environments**: save the settings per environment and deploy (**Deploy to <env>**, production **Prepare production deployment** + the `release-prod` job). Switch on *Require a security profile* only when Coverage shows no legacy proxy without an exception.
3. **Security Exceptions**: **Decide** requests (never your own; you may shorten the end date, never extend it), **Revoke** when no longer needed; redeploy the environments concerned.
4. **Releases → Release Policy → Security profiles (F2)**: move the gate from *warn* to *block* when coverage allows; only you can weaken it.
5. Weekly: **Coverage** (% with a profile, exceptions ending in 14 days, client certificates expiring in 30 days) and **Standard & OWASP** for audits.

Step by step: [Guide 20](../guides/20-security-profiles-user-guide.md), section 1.

## Step by step: SQL injection protection **[NOW]**

1. **Security → SQL Injection → Review queue**: approve or reject changes to patterns, general settings and API settings (never your own).
2. **APIs → APIs without the protection**: ask the owners for a reason.
3. Findings in Logs Explorer: `jsonPayload.sqlInjection:*`. Agree an end date for every API on *Monitor only*. Details: [Guide 38](../guides/38-sql-injection-user-guide.md) §5.

## Step by step: security tests and findings (F9) **[NOW]**

1. The generated suite of every API includes *missing auth* (401; 401 / 403 with mTLS) and *wrong scope* (403, needs a `limited` test credential – ask OPS to create one for sensitive APIs). **Runs** shows security failures per run; a failure in production (smoke profile) is an incident.
2. You are notified of every defect with the category SECURITY; set its severity with the tester and follow the fix. **Overview** shows security findings by severity.
3. Ask the architect to set *Passing API tests* on the stages before production for sensitive APIs. ZAP and the auth matrix (BOLA, another customer's token) are **[TARGET]** (F9 Advanced) – until then, scenarios with the tester ([Guide 28](../guides/28-testing-quality-user-guide.md), section 4).

## Step by step: data governance (F3, DATA role) **[NOW]**

1. **Data governance → Field Catalogue**: keep the business terms current (class, personal data, purposes, retention, owner, aliases); every change needs a reason and is kept in the history.
2. **Classes & retention**: log retention, DATA review and caching per class (RESTRICTED always reviewed and never cached).
3. Data review: open the design's **Data** tab (class and masking per field, *looks personal*, suggestions), then **Data review** → *Cleared* or *Concerns*; the design reviewer cannot approve before. Never your own design.
4. **Deployments → Deploy to <env>** after setup, policy / term changes and regularly; production through `release-prod/apigee-datagov-platform`. OPS creates the log buckets per class from `data/logging/retention.json`.
5. Weekly: **Coverage** (classified, suspected unmarked personal data, restricted without approval, mask coverage) and **Exposures** for questions like "which APIs expose national ids?".

Security keeps its own review and the DPO reference for RESTRICTED. Step by step: [Guide 22](../guides/22-data-governance-user-guide.md), section 1.

## Step by step: approve consumer onboarding **[NOW]**

1. **Dashboard → work queue**: *"Approve onboarding: <organisation>"*.
2. Check type (PARTNER, EXTERNAL…), requested API product and environment, business justification and the **Approvals** card (which steps are needed and who decided them; the product owner approves Confidential, Restricted and partner access).
3. For partners check the **certificate**: it is a leaf (not CA) certificate, subject matches the organisation and application, validity period is reasonable, key size ≥ 2048 RSA (or equivalent), SHA-256 fingerprint shown.
4. For RESTRICTED products tick **DPO approval and contract confirmed** and enter the reference — approval is refused without it.
5. Choose **Approve** (or reject with reason). When the last required step is approved, automation registers the certificate in the mTLS trust store (`apigee-truststore` job), creates the developer/AppGroup, app, credentials and access. Status → ACTIVE. You decide one step only and never your own request.

## Step by step: approve a certificate renewal **[NOW]**

Partners renew their client certificate from **My Apps → Manage → Renew client certificate**. You get *"Approve certificate renewal: <app>"* (**Consumers → Quota & Certificate Requests**).

1. Check the new certificate as in onboarding step 3 (leaf, subject, validity, key size, fingerprint).
2. Approve, or reject with a reason. On approval automation trusts the **old and the new** certificate (trust store and app binding): status OVERLAP. The partner switches and clicks **Finish renewal**, which removes the old certificate: status COMPLETED.
3. If a step fails, fix the cause with DevOps and click **Retry**.

Renewal needs the platform shared flow `sf-mtls-cert-binding-v1` version that accepts several fingerprints and the portal setting `APIGEE_CERT_BINDING_MULTI=true` (RG08); until then renewals can only be rejected.
6. Secret reveals by consumers are audited (SECRET_REVEALED) — review them in the audit log.

## Operate: monitoring and response

| Activity | Frequency | Tool |
|---|---|---|
| Advanced API Security risk scores per proxy | Weekly | Apigee Advanced API Security **[TARGET]** |
| Abuse detection incidents (bots, credential stuffing, unusual access) | Continuous | AAS alerts → SIEM/SOC **[TARGET]** |
| WAF events | Continuous | Cloud Armor logs → SIEM **[TARGET]** |
| Audit log review (approvals, secret reveals, admin actions) | Weekly | Portal Administration → Audit Log **[NOW]** |
| Authentication / authorisation failures per environment | Continuous | F5 platform alert (`AUTH.*` errors) → Logs Explorer filter `jsonPayload.errorSystem="AUTH"`, grouped by `app` / `clientIpHash` **[NOW]** |
| Log content: nothing secret or personal in API logs | Per change of the log standard | **Observability → Log standard**; consulted by the architect **[NOW]** |
| Secret references and rotation (F7) | Per change; monthly | Notification for every new secret reference; **Configuration → Secrets** (age against the rotation policy you set in **Environments**); secret drift findings **[NOW]** |
| Console changes in Apigee (drift) | Daily (automated) | **Configuration → Drift check**; production console access read-only for people **[NOW]** |
| SIEM export of security events | Continuous | Log sink on `apigee-api-transactions` **[TARGET]** |
| Access review: apps on Restricted products | Quarterly | Portal / Apigee |
| Partner certificate expiry | Monthly | Days left shown to the partner in My Apps and reminders at 30/14/7 days and on expiry **[NOW]**; trust config / alerts |
| Credential rotation and certificate expiry reminders | 60/30/7 days | Portal **[TARGET]**; automatic secret rotation with KVM refresh **[TARGET]** (F7 Advanced) |

**Suspend a consumer [NOW]:** **Traffic & consumption → Consumer Limits → Emergency suspension** (app, level, incident id). It is approved at once and the product owner is informed; deploy `consumer-<app>` straight away (403 `TRAFFIC.SUSPENDED` within 5 minutes). End it when the incident is closed. A suspension keeps the keys and is reversible; for compromised credentials revoke them (below). [Guide 12, section 7](../guides/12-traffic-framework-user-guide.md#7-security-security).

**Incident response:** revoke the app's credentials immediately — in the portal open the onboarding request → **Credentials** → **Revoke** **[NOW]** (works on any key, the owner is notified, the action is audited); block the source in Cloud Armor if needed, open the security incident in ITSM, involve the DPO for any personal data exposure (regulatory notification timelines apply).

## Exceptions

Security exceptions need: rule, API, reason, risk, compensating control, owner, expiry (max 6 months). CISO office approves; DPO co-approves for Restricted data. Security-profile exceptions (`NO_PROFILE`, `OWN_AUTH`, `OTHER`) are requested and decided in **Security Exceptions** with the APIM task, justification, compensating controls and an end date of at most 180 days; the `security` gate and the baseline stop honouring them at the end date **[NOW]** (F2). Other exceptions: record in the exceptions register **[TARGET]**.

## Compliance evidence

Keep evidence (design reviews, G3 sign-offs, approvals, audit logs, scan results) linked from the release record, mapped to NCA ECC, NCA CCC, PDPL and OWASP API Security Top 10. Review the evidence pack every six months.

## Security checklist

- [ ] Classification confirmed; DPO agreement for Restricted
- [ ] Security scheme, scopes and data exposure reviewed (Confidential/Restricted/partner)
- [ ] Secrets only in Secret Manager; KVMs encrypted
- [ ] mTLS/CORS/IP allowlist correct
- [ ] G3: scans clean, authorization tests passed, findings handled
- [ ] Onboarding approvals with certificate validation; DPO reference recorded for Restricted
- [ ] Certificate renewals reviewed; leaked credentials revoked at once
- [ ] Monitoring, audit and access reviews running


---

# RG08 — DevOps and Platform Engineer Guide

*Run the delivery platform: repositories, Jenkins jobs, environments, secrets, shared flows, tenant onboarding, provisioning support and monitoring*

Role Guide 08 · Version 1.0 · December 2026 · Restricted-Internal

## Your role

You own the machinery that turns approved designs into running APIs: the APIM repository, Jenkins jobs, Apigee environments and configuration, secrets, platform shared flows, the portal's integrations and the monitoring of all of it. Developers and release managers use what you build; you keep it reliable, secure and repeatable.

| Area | You own |
|---|---|
| Source control | `apigee-apim` repository, branch protection, CODEOWNERS, bot access |
| CI/CD | Jenkins folder `apigee`, shared scripts, agents, credentials, per-artifact jobs |
| Platform | Apigee orgs, environments, env groups, hostnames, load balancers, mTLS trust config |
| Platform artifacts | `oauth-token-v1`, `sf-mtls-cert-binding-v1`, `sf-error-handler-v1`, `sf-traffic-policy-v1` (F4), the F5 shared flows `sf-trace-context-v1`, `sf-analytics-dimensions-v1`, `sf-logging-v1`, `sf-hook-preproxy-v1`, `sf-hook-postproxy-v1`, the F2 shared flows `sf-security-baseline-v1`, `sf-authz-claim-match-v1` and future shared flows; each has manual `release-prod` and `release-nonprod` jobs **[NOW]** |
| Traffic limit sets (F4) | Jobs `apigee-traffic-<set>` (portal, non-prod) and `release-prod/apigee-traffic-<set>`; KVM `traffic-limits`; IAM for KVM writes and app lookups ([Guide 11, section 7](../guides/11-traffic-framework.md#7-setup-checklist-go-live)) **[NOW]** |
| Security profiles (F2) | `sf-security-baseline-v1`, `sf-authz-claim-match-v1` before `sf-hook-preproxy-v1` (Pre-proxy hook with continueOnError=false), `apigee-security-platform` (+ `release-prod`), KVM `security-profiles`, AUTH error set, IAM for KVM entries ([Guide 19, section 10](../guides/19-security-profiles-framework.md#10-setup-checklist-go-live)) **[NOW]** |
| Mediation patterns (F6) | `sf-target-auth-v1`, `sf-cache-v1`, `sf-idempotency-v1` after `sf-error-handler-v1` (bootstrap PR + deploy), KVM `target-auth` per environment (`kvms/<env>/framework/<proxy>/target-auth.json`, KVM job created at provisioning, CHANGE-ME placeholders filled before the first deployment), migration `018_mediation_patterns.sql` ([Guide 25, section 7](../guides/25-mediation-patterns-framework.md#7-setup-checklist-go-live)) **[NOW]** |
| Design governance (F1) | No cloud or Jenkins change: migration `017_design_governance.sql`, the standards library `templates/api-standards/` shipped with the portal under `TEMPLATES_DIR` ([Guide 23, section 9](../guides/23-design-governance-framework.md#9-setup-checklist-go-live)) **[NOW]** |
| Data governance (F3) | `sf-logging-v1` with `AM-DataKey` / `KVM-DataGetClass` (redeploy), `apigee-datagov-platform` (+ `release-prod`), KVM `data-governance`, debug mask per environment, Cloud Logging bucket + sink per class from `data/logging/retention.json`, IAM for the debug mask ([Guide 21, section 10](../guides/21-data-governance-framework.md#10-setup-checklist-go-live)) **[NOW]** |
| CI/CD & releases (F8) | `ci/scripts/quality-gates.js` (golden gate stage) and `ci/quality-gates.json`, `apigee-promote-platform`, `apigee-rollback-platform` (+ `release-prod`), agents with Node 18+ / `unzip`, release records in build descriptions ([Guide 17, section 10](../guides/17-cicd-release-framework.md#10-setup-checklist-go-live)) **[NOW]** |
| KVM configuration | Deploy `sf-config-lookup-v1` after `sf-error-handler-v1` in every environment; KVM Configuration deployments run `apigee-config-platform` (non-prod) and `release-prod/apigee-kvm-<kvm>` (production, after the merge); review changes (never your own), live check ([Guide 31](../guides/31-kvm-configuration-framework.md)) **[NOW]** |
| SQL injection protection | Deploy `sf-sqli-protection-v1` after `sf-error-handler-v1` in every environment, then the settings (**Security → SQL Injection → Deployments**) before an API that uses them is promoted; production through `release-prod/apigee-kvm-sqli-protection` after the merge ([Guide 37](../guides/37-sql-injection-framework.md)) **[NOW]** |
| Target response handling | Deploy `sf-target-response-v1` after `sf-error-handler-v1` and `sf-target-logging-v1` in every environment, before any newly generated proxy; per release `release-prod/apigee-kvm-target-responses` before the proxy's job ([Guide 39](../guides/39-target-response-framework.md)) **[NOW]** |
| Configuration (F7) | `ci/scripts/config-check.js` before every proxy deployment, `apigee-config-platform` (non-prod), `apigee-propertyset-<name>` (+ `release-prod`, `release-nonprod`), daily drift check with OPS, IAM ([Guide 15, section 10](../guides/15-config-environments-framework.md#10-setup-checklist-go-live)) **[NOW]** |
| Secrets and identities | Secret Manager, service accounts and roles, key rotation |
| Portal integrations | Apigee, GitHub, Jenkins, Confluence, SMTP; Integration Health |
| Observability | Pipeline health, provisioning failures; F5 (with OPS): flow hooks, data collectors, IP-hash salt, trace config, dashboards and alerts as code through `apigee-observability-platform` (+ `release-prod`), IAM for Monitoring / Logging ([Guide 13, section 8](../guides/13-observability-framework.md#8-setup-checklist-go-live)) **[NOW]** |
| Infrastructure as code | Terraform for the platform **[TARGET]** |

## The delivery platform at a glance

| Component | Detail |
|---|---|
| Repository | `apigee-apim`; base branch `develop`; default branch `main`; portal pushes `portal/<proxy>` branches |
| Layout | `proxies/<name>/apiproxy/`, `sharedflows/<name>/sharedflowbundle/`, `targetservers/<env>/`, `kvms/<env>/`, `propertysets/<env>/`, `products/`, `apps/<env>/`, `tests/smoke/`, `ci/` |
| Jenkins jobs per artifact | Auto job (used by portal provisioning to dev), `release-nonprod` (any branch → any non-prod env), `release-prod` (default branch → production, approval) |
| Kinds | `proxy`, `sharedflow`, `targetserver`, `kvm`, `propertyset`; plus `apigee-truststore` for partner certificates, `apigee-config-platform` (F7, non-prod) and `apigee-promote-platform` / `apigee-rollback-platform` (+ `release-prod`) (F8, kind `revision`) |
| Service accounts | `portal-api`, `apigee-deployer`, `apigee-network`, `apigee-proxy-runtime` |
| Jenkins credentials | `apigee-deployer-sa`, `apigee-network-sa`, `github-apim` |
| Global properties | `APIGEE_PROD_ENV` (required for prod jobs), `APIGEE_PROD_ORG`, `APIGEE_PROD_CREDENTIALS_ID`, `APIGEE_PROD_PROXY_SERVICE_ACCOUNT`, `APIGEE_PROD_APPROVERS` |
| Portal settings | `APIGEE_NONPROD_ENVS`, `JENKINS_MANUAL_PIPELINES=true`, `JENKINS_BRANCH_PICKER=auto` |

## Step by step: set up or extend an environment

1. Create the Apigee environment and attach it to the instance; add it to an environment group with its hostname (Terraform **[TARGET]**; console/gcloud with change record **[NOW]**).
2. Configure DNS and the load balancer route; for partner hosts configure the ServerTlsPolicy and TrustConfig `apigee-<env>-partners`.
3. Deploy platform artifacts to the new environment: `npm run bootstrap:apim -- --deploy --envs <env>`.
4. Add the environment to `APIGEE_NONPROD_ENVS` (non-prod) so the `release-nonprod` job offers it.
5. Configure debug data masking for classified fields **[TARGET]**.
6. Observability (F5): OPS saves the environment's settings and deploys them (**Observability → Settings / Deployments**); this attaches the flow hooks and creates the dashboards and alerts **[NOW]**.
7. Configuration (F7): add the environment to the matrix (**Configuration → Environments**: stage, region, owner, daily drift check), fill `targetservers/<env>/`, `kvms/<env>/`, `propertysets/<env>/` for the APIs going there, run a first drift check **[NOW]**.
8. Run `npm run preflight` / **Administration → Integration Health** — all green.

## Step by step: onboard a tenant (department) **[TARGET]**

1. ITSM request with domain, product owner, isolation tier.
2. Create the Apigee Space, IAM groups and bindings, budget alert, naming prefix (Terraform).
3. Create portal users and roles (CONSUMER, DESIGNER, APPROVER, SECURITY, PRODUCT_OWNER, DEVELOPER, REVIEWER, PUBLISHER, ADMIN — see RG00) mapped from IdP groups (SSO **[TARGET]**; portal accounts today).
4. Run the tenant enablement session and point the team to these role guides.

## Step by step: support provisioning

When a development request shows **FAILED**:

| Failed step | Check | Fix |
|---|---|---|
| Create developers / apps | Apigee 403/404 | `portal-api` roles; correct `APIGEE_ORG` |
| Commit to GitHub | 403/422 | Token permissions; allow pushes to `portal/*` |
| Create Jenkins jobs | 403 on createItem | Bot permissions on folder `apigee` |
| Deploy steps wait forever | No agent | Agent with label `apigee` online |
| Deploy fails at auth | Credential | `apigee-deployer-sa` secret file |
| Deploy fails: act as service account | IAM | `iam.serviceAccountUser` on `apigee-proxy-runtime` |
| Shared flow not found | Platform artifacts | `bootstrap:apim -- --deploy` for the env |

After fixing, ask the developer or reviewer to click **Retry provisioning**.

## Step by step: maintain platform shared flows

1. Change in `sharedflows/<name>/` on a feature branch; version name changes for breaking behaviour (`sf-<purpose>-v2`).
2. Lint; deploy to dev with `release-nonprod/apigee-sharedflow-<name>`.
3. Regression: redeploy and test a set of reference proxies that use the flow.
4. PR review by the CoE; merge; release to production with `release-prod/apigee-sharedflow-<name>` **before** proxies that need the new version.
5. Announce changes to tenants.

**Partner certificate renewal** needs the version of `sf-mtls-cert-binding-v1` that accepts a comma-separated list of fingerprints in the app attribute `certFingerprint` (it fails closed when none matches). Deploy it to every environment that serves partners (`npm run bootstrap:apim -- --deploy` for dev and sandbox; the `release-prod` job for production), then set `APIGEE_CERT_BINDING_MULTI=true` in the portal and restart it. Until then Security can only reject renewal requests.

## Step by step: production configuration readiness

Before any first production release:

1. `APIGEE_PROD_ENV` (and optional prod properties) set in Jenkins global properties; `release-prod` jobs refuse to run until then.
2. Production service account and credentials (`APIGEE_PROD_CREDENTIALS_ID`) created with least privilege.
3. `APIGEE_PROD_APPROVERS` set to the release approver group.
4. Production secrets created in Secret Manager; teams reference them in `kvms/prod/` files.
5. Production hostnames, certificates, mTLS trust config and Cloud Armor policy **[TARGET]** in place.
6. Platform artifacts released to production with their `release-prod` jobs (shared flows, then `oauth-token-v1`), and the error set `all` with `release-prod/apigee-errors-all`, before the first API release **[NOW]**. F5: OPS prepares the production observability deployment, you merge its PR and run `release-prod/apigee-observability-platform` (data collectors before `sf-analytics-dimensions-v1`; again after the hook wrappers to attach the hooks) **[NOW]**. With the traffic framework: `sf-traffic-policy-v1` after `sf-error-handler-v1`, then the traffic sets with `release-prod/apigee-traffic-<set>` (merge the portal's PR first) **[NOW]**.
7. Configuration (F7): production configuration of each API merged (no `CHANGE-ME`); run `release-prod/apigee-targetserver-…` → `release-prod/apigee-kvm-…` → `release-prod/apigee-propertyset-…` before the proxy's `release-prod` job, which checks the configuration first. `SKIP_CONFIG_CHECK=true` only with an approved change ticket **[NOW]**.

## Pipelines: current and target

| Stage | Today **[NOW]** | Target **[TARGET]** |
|---|---|---|
| Lint | Quality gates in every build (F8): apigeelint, Spectral (policy) | + oasdiff (F10), ESLint on every PR |
| Tests | Generated contract + negative tests after every deploy (stage *API tests*, `ci/scripts/api-tests.js`, gate `apiTests`; smoke profile in prod – F9); smoke script; unit tests `tests/unit/<artifact>/` in the gates (F8) | + functional suites (Newman / apickli), k6 performance gates, ZAP (F9 Advanced) |
| Security | Secret scan in the gates and on configuration files (F8) | SonarQube, Trivy/Snyk on PR; ZAP in uat |
| Environments | dev (auto), sandbox, branch job to any non-prod, portal promotion of the same revision along the path, prod job, one-action rollback (F8) | sit / uat / perf / preprod environments created |
| Catalog | Portal catalog | API hub registration step after each release |
| Evidence | Jenkins logs, portal audit | Evidence bucket per run (KSA) |
| Infrastructure | Manual with change record | Terraform with OPA/Conftest policy checks and drift detection |

Plan the target items as a backlog in this order: PR checks (lint, unit, secrets – in the build since F8) → functional tests in pipeline → sit/uat/preprod environments → security scans → API hub step → Terraform.

## API tests in the pipelines (F9) **[NOW]**

1. The stage *API tests* arrives with the bootstrap PR (`ci/scripts/api-tests.js`, `Jenkinsfile.proxy` / `.promote` / `.release-prod`); it runs when `tests/api/<proxy>.json` exists.
2. Hosts: the first hostname of the environment's environment group (the deployer needs read access to environment groups), or `ci/test-hosts.json`.
3. Test credentials (with the owner's OK): a test app per API and environment, Jenkins *secret text* `apim-test-<proxy>` / `apim-test-<proxy>-prod` with its JSON (including a `limited` credential for the 403 tests). Values only in Jenkins.
4. *Unstable – API tests could not run*: no host, invalid credentials JSON or the script missing; the deployment stays ([Guide 28](../guides/28-testing-quality-user-guide.md), section 5).

## Breaking-change gate and retirement (F10) **[NOW]**

1. The bootstrap PR brings `ci/scripts/oas-diff.js`, the gate `compat` in `quality-gates.js` and the default-branch fetch in `Jenkinsfile.proxy` (merging needs the owner's OK). The gate compares `contracts/<proxy>.json` with the default branch: SKIP for new APIs and proxies generated before F10, FAIL / WARN for VER-001 depending on `breakingChanges` in the release policy.
2. If the fetch of the default branch fails, the gate is skipped – check the agent's Git access.
3. Retirement tasks (OPS): undeploy every listed deployment (production only through the `release-prod` job), remove the products from the remaining apps and delete them, check zero traffic under **Consumer impact**, then **Mark done** with a note.
4. Consumer impact traffic needs `apigee.environments.getStats` (*Apigee Analytics Viewer*) for the portal's service account – an IAM change, with the owner's OK ([Guide 29](../guides/29-api-lifecycle-framework.md), section 12).

## Operate the platform

| Activity | Frequency |
|---|---|
| Integration Health / preflight | Daily (automated) and after every change |
| Failed provisioning runs and failed jobs | Alert on every failure; triage same day |
| Jenkins agents, plugins, credentials | Patch monthly; rotate credentials per policy |
| Certificate expiry (LB, keystores, partner trust) | Alerts at 60/30/7 days |
| Platform dashboards (traffic, errors, latency, quota) | Continuous; weekly review. Per-API dashboards `APIM – <proxy>` and alerts come from F5 (OPS) **[NOW]** |
| Drift between git and Apigee (F7) | Daily (automated); OPS resolves or accepts every finding **[NOW]** |
| Deployments outside the pipeline, DORA metrics (F8) | Daily check of **Releases** (OUTSIDE_PIPELINE rows); DORA review monthly with the architect **[NOW]** |
| Portal database backups and restore test | Daily backups; quarterly restore test |
| Capacity vs entitlements | Monthly |

## DevOps checklist

- [ ] Branch protection on `develop` and `main`; pushes allowed to `portal/*` only for the bot
- [ ] Jenkins credentials and agents healthy; Integration Health green
- [ ] Every environment has platform artifacts, masking and monitoring
- [ ] Production properties, approvers and secrets ready before first release
- [ ] Shared flows regression-tested before release
- [ ] Failed runs triaged the same day
- [ ] Target pipeline backlog prioritised and tracked


---

# RG09 — Release and Deployment Guide

*Promote APIs through SIT, UAT, performance, preprod and production: entry criteria, change control, run order, smoke tests, rollback and post-release steps*

Role Guide 09 · Version 1.0 · December 2026 · Restricted-Internal

## Your role

The Release Manager owns **gate G4 — Release ready** and runs promotions beyond dev. You make sure only tested, approved code from the right branch reaches each environment, in the right order, with a way back.

| You own | You coordinate with |
|---|---|
| Release calendar and freeze periods | Product owner (business readiness, communication) |
| Promotion to sit, uat, perf, preprod and prod | Tester (test summary), Security (G3), DevOps (environments) |
| Change records in ITSM | Developer (release notes, run order, rollback revision) |
| Running the `release-nonprod` and `release-prod` jobs (or approving them) | Operations (hyper-care) |
| Rollback decisions | Consumers (notices for changes and outages) |

## Promotion path and rules

**Flow:** dev (auto after G2) → sit (develop) → uat (develop) → perf (develop) → preprod (main) → prod (main + approval)

| Target | Job | Branch | Entry criteria | Approver |
|---|---|---|---|---|
| sit | portal promotion (`apigee-promote-platform`) **[NOW]** | – (the dev revision) | DEPLOYED_DEV; PR merged; dev tests green | release policy (default: none) |
| uat | portal promotion **[NOW]** | – (the sit revision) | SIT tests green; no open critical/high; test evidence | release policy (default: REVIEWER) |
| perf | portal promotion **[NOW]** | – | Tier 1–2, new or changed | release policy |
| preprod | portal promotion **[NOW]** (same Apigee org) | – | UAT accepted; G3 cleared; change ticket; evidence | release policy (default: OPS) |
| prod **[NOW]** | approved portal promotion, then `release-prod/apigee-<kind>-<name>` | default branch only | G4 met; change approved; release merged to the default branch | release policy (default: API product owner, + Security for sensitive APIs) and the `APIGEE_PROD_APPROVERS` group |

The environments sit, uat, perf and preprod are **[TARGET]** until they exist in the environment matrix; the promotion path follows whatever environments exist.

Until sit/uat/perf/preprod exist, use **dev** and **sandbox** for the equivalent checks and record that in the release record. The portal keeps the release record itself (F8): revision, bundle hash, commit, gate result, approvers and evidence per environment.

> **Preprod note.** In the target topology preprod lives in the production Apigee organization. The current `release-nonprod` job deploys to environments listed in `APIGEE_NONPROD_ENVS` within the job's org. Running preprod in the prod org needs an org parameter or a dedicated preprod job — raise this with DevOps (RG08) before the first preprod release.


## Gate G4 — Release readiness checklist

- [ ] Design approved (G1) and development approved (G2)
- [ ] Test summary attached: functional, E2E, performance (Tier 1–2) — no open critical/high defects (RG06)
- [ ] Security cleared (G3) (RG07)
- [ ] Release PR merged to the default branch (`main`); commit hash recorded
- [ ] Production files present: `targetservers/prod/…`, `kvms/prod/…` — **no `CHANGE-ME`**; prod secrets exist in Secret Manager
- [ ] Run order, smoke test and rollback revision in the release notes
- [ ] Runbook and monitoring/alerts configured; support team informed
- [ ] Change record approved in ITSM (standard, normal or emergency)
- [ ] Consumers notified where behaviour changes (4 weeks for partner-visible changes)
- [ ] Product owner confirms business readiness

## Step by step: deploy to a non-prod environment (sit, uat, perf, preprod)

1. Confirm entry criteria for the target environment; the target's configuration must be complete (**Configuration → API configuration**, F7) – otherwise the request is refused.
2. **Releases → <API> → Promote from <previous>** (or the developer requests it): change ticket and test evidence as the policy asks.
3. Approvers approve in the portal; the run deploys the **same revision** that was tested before (`apigee-promote-platform`), checks Apigee and records it **[NOW]**.
4. Shared flows, target servers and KVMs of a new API are still deployed with their `release-nonprod` jobs first (target server → KVMs → property sets → shared flows).
5. Hand over to the tester; the portal keeps environment, revision, build URL and approvers in the release record.

The `release-nonprod` job (any branch → a non-production environment) stays for trying a branch.

## Step by step: production release **[NOW]**

### Before the window

1. Verify G4 checklist and approved change; the production promotion request in **Releases** is approved (status *AWAITING MANUAL*, F8).
2. Confirm `APIGEE_PROD_ENV` is set (otherwise the prod jobs stop with *"production environment is not configured yet"*).
3. Note the **current production revision** of each artifact — the API's page in **Releases** shows it (F8); this is your rollback target.
4. Brief the on-call engineer and product owner.

### During the window

1. Open `release-prod/apigee-<kind>-<name>` → **Build with Parameters** (no branch or environment choice — it always uses the latest commit of the default branch).
2. The job checks out the default branch and verifies it is the latest commit; if someone pushed meanwhile it stops — re-run.
3. **Approval step**: check artifact, org, environment and commit hash against the change record; an approver from `APIGEE_PROD_APPROVERS` approves (30-minute timeout).
4. Run order for a new API: **target server → KVMs → shared flows → proxy**. For KVMs leave **PRUNE_ENTRIES** off unless deleting keys is intended (the approval step warns when on).
5. The job deploys and runs `tests/smoke/<proxy>.sh <env>`.
6. In the portal press **Check production run** on the request: it records the deployment and compares the bundle with the tested release (F8).
7. Verify for 15 minutes: error rate, latency, 401/403 spikes, backend errors on the API's dashboard `APIM – <proxy>` (F5) and in Apigee Analytics; quote correlation ids from **Observability → Find a call** in the release record when something fails.

### After the window

1. The portal holds the release record (commit, revision, bundle, build URL, approvers); add the smoke result to the change record.
2. Update the product's environments to include production (developer or portal) and grant production apps.
3. Publish (G5): catalog entry and docs updated; API hub lifecycle state *Production* **[TARGET]**; consumers notified.
4. Close the change record; start hyper-care (Tier 1: 2 weeks of daily checks).

## Rollback

| Trigger | Action |
|---|---|
| Smoke test fails | Job fails; redeploy the previous revision (below) |
| Error rate or latency above threshold in the first 15 minutes | Roll back immediately; then investigate |
| Wrong configuration value | Fix the `prod` file on `main` and re-run the KVM/target job, or roll back |

**How (F8) [NOW]:** **Releases → <API> → Roll back** in the environment, pick the previous revision. Non-production runs at once. Production: give the change / incident ticket, then run `release-prod/apigee-rollback-platform` with the parameters shown on the request (Jenkins approval, `CHANGE_TICKET` required) and press **Check production run**. Never roll back in the Apigee console – it shows up as a deployment outside the pipeline. Alternatively revert the commit on `main` and re-run the `release-prod` job. Restore previous target server/KVM values from the previous commit. Record the rollback in the change and open a problem ticket.

## Emergency changes

Security or outage fixes follow the same pipeline with an emergency change approval. Never deploy from a laptop or the Apigee console in production; post-implementation review within 5 working days.

## Release types

| Type | Example | Approval |
|---|---|---|
| Standard (pre-approved) | Minor/patch version that passed all gates | Standard change |
| Normal | New API, major version, partner-visible change, new shared flow | Change advisory |
| Platform | Environments, hostnames, trust config, flow hooks | Architecture Review Board + CAB |
| Emergency | Security or incident fix | Emergency CAB |

## Release checklist

- [ ] Entry criteria met for each environment
- [ ] Correct branch per environment (`develop` non-prod, `main` preprod/prod)
- [ ] Run order followed; KVM prune decided deliberately
- [ ] Rollback revision recorded before prod (Releases shows it)
- [ ] Quality gate `compat` not FAIL / WARN with VER-001 – a breaking change needs a new major proxy (F10)
- [ ] Production promotion approved in the portal; **Check production run** done (same bundle as tested)
- [ ] Smoke and 15-minute verification passed
- [ ] Product, catalog and consumer communication updated
- [ ] Change closed; hyper-care started


---

# RG10 — Consumer Onboarding Guide

*For consumers (internal teams, partners, public developers, subsidiaries, AI agents) and their approvers: discover, request, test, go live, rotate and offboard*

Role Guide 10 · Version 1.0 · December 2026 · Restricted-Internal · Portal role: CONSUMER

## Who this guide is for

| Persona | Identity | Approval for access |
|---|---|---|
| Internal team | Enterprise SSO | Security or a design approver for Public/Internal; product owner for Confidential |
| Subsidiary | Federated SSO | Product owner |
| Partner / B2B | Portal account + organisation (AppGroup); client certificate (mTLS) | Product owner + Security; Security records the DPO agreement for Restricted |
| Public developer | Verified portal account | Security or a design approver; free plan **[TARGET]** |
| AI agent | Registered app owned by a team | Product owner; token budget for AI gateway products **[TARGET]** |

**Flow:** Discover → Register → Request access → Approve → Credentials → Sandbox test → Go live → Operate / offboard

## Step 1 — Discover

1. Sign in to the portal and open the **API Catalog** **[NOW]**. Search by name, domain or capability; filter by environment tags (dev, sandbox, prod).
2. Open an API: overview, specification (Swagger UI), authentication, quotas, environments, contact.
3. Try it against the mock or sandbox where available **[TARGET]** (Prism mock) / **[NOW]** (Sandbox console).
4. If nothing fits, contact the domain's product owner rather than building point-to-point integrations.

## Step 2 — Prepare (partners only): client certificate

Partners call APIs with mutual TLS. Create a key pair and get a **leaf** certificate signed by your CA (not a CA certificate). For testing:

```
openssl req -newkey rsa:2048 -nodes -keyout client.key -out client.csr \
  -subj "/O=Partner Inc/CN=partner-inc-orders"
# have it signed by your CA → client.crt
openssl x509 -noout -fingerprint -sha256 -in client.crt
```

Keep `client.key` private. You will paste only `client.crt` (public certificate) into the portal.

## Step 3 — Request access **[NOW]**

On the API page click **Request access** and complete the wizard:

| Step | Fill in |
|---|---|
| Consumer | Consumer type, organisation, application name (kebab-case), contact details |
| APIs | API product (pre-selected), environment (sandbox first), **business justification** |
| Security | Partners: paste the client certificate (PEM); the portal rejects CA certificates |
| Review | Check certificate subject and SHA-256 fingerprint → **Submit request** |

Status becomes **SUBMITTED** and the approvers are notified.

## Step 4 — Approval (for approvers)

| Product | Approver | Target time |
|---|---|---|
| Public / Internal | Security or a design approver (one review; nothing is approved automatically) | 1 working day |
| Confidential (internal) | Product owner | 1 working day |
| Any product for a partner / external consumer | Product owner + Security | 3 working days |
| Restricted | Product owner + Security (Security confirms the DPO agreement and contract) | 5 working days |

The strictest classification of the requested products decides. Approvers open the request from **Dashboard → work queue**, check purpose, product, plan and (for partners) the certificate, then choose **Approve** or reject with a reason. Each approver decides one step; nobody approves their own request. When every step is approved, automation registers the certificate in the trust store, creates the developer or AppGroup, the app and credentials, and grants access. Status → **ACTIVE**.

## Step 5 — Get your credentials

1. You receive *"Credentials ready: <app>"*.
2. **My Apps & Sandbox** lists the app with its **Client ID**. Click **Show secret** — the reveal is audited. Store the secret in your own secret store immediately; never email it or commit it.

## Step 6 — Call the API

**Partner / external (OAuth client credentials + mTLS):**

```
TOKEN=$(curl -s --cert client.crt --key client.key -u $CLIENT_ID:$CLIENT_SECRET \
  -d grant_type=client_credentials https://<host>/oauth/v1/token | jq -r .access_token)
curl --cert client.crt --key client.key -H "Authorization: Bearer $TOKEN" \
  https://<host>/customer-accounts/v1/accounts
```

**Internal with API key:** send `x-api-key: <client id>` in a header (never in the URL).

**Good-citizen rules:** cache tokens until expiry; respect `429` and `Retry-After`; send a correlation ID (`X-Correlation-ID`, 1–64 characters: letters, digits, `.` `_` `:` `-`; you get it back on every response, otherwise the gateway creates one); ignore unknown response fields (tolerant reader); handle the standard error body.

## Step 7 — Test in sandbox, then go live

1. Run your integration tests in **sandbox** with sandbox credentials and test data.
2. Partners: run the certification suite provided by the product owner against uat **[TARGET]** and share the results.
3. Request **production** access (new request or environment upgrade); approvers check certification and contract. A separate, stricter production onboarding flow is **[TARGET]**; until then contact the product owner.
4. Use production credentials only from production systems.

## Step 8 — Operate

| Task | How |
|---|---|
| Monitor usage and errors | App usage dashboard **[TARGET]**; contact product owner for reports **[NOW]** |
| Higher quota | **My Apps → Manage → Request higher quota** with justification and expected volume, optionally **Needed until** (temporary, max 90 days); the product owner decides, the API team deploys it **[NOW]**. **Consumers → My Limits** shows the limits that apply to each app and API **[NOW]** |
| Rotate secrets | **My Apps → Manage → Rotate secret** creates a new credential on the same app; deploy it, then **Revoke** the old one (overlap avoids downtime) **[NOW]**; rotate at least every 12 months (partners) |
| Renew certificates | **My Apps → Manage → Renew client certificate** at least 30 days before expiry (days left are shown); Security approves; both are trusted during the overlap; switch, then **Finish renewal** **[NOW]** |
| Changes and deprecations | Watch portal notifications; migrate before the sunset date (6 months' notice for partner/public, 3 months internal). Minor and patch versions never need a change from you – the portal refuses breaking changes without a new major version (F10) **[NOW]** |
| Incidents | Raise a ticket with the `X-Correlation-ID` **returned in the response**, time, endpoint and response |

## Step 9 — Offboard

Delete apps you no longer use (**My Apps → Manage → Delete app** **[NOW]**); partner admins remove leavers. Apps without traffic for 180 days are flagged and revoked after notice **[TARGET]**. Contract termination revokes all partner credentials immediately (Security revokes them in the portal).

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| TLS handshake fails | Missing or wrong client certificate | Use the certificate registered in the portal with its key |
| 401 | Missing/expired token or wrong key | Get a new token; check header name |
| 403 | Missing scope or no access to product | Request the right product/scope |
| 404 | Wrong path or version | Check the base path `/…/v1` and environment host |
| 413 | Payload too large | Reduce size or paginate |
| 429 | Quota or spike limit (the body names the level: `QUOTA_PRODUCT`, `QUOTA_PROXY`, `QUOTA_RESOURCE`, `SPIKE`) | Back off per `Retry-After`; check My Limits; request a higher quota (My Apps → Manage) |
| 403 `SUSPENDED` | Your app is suspended for this API | Contact the API team |
| 5xx with correlation ID | Platform or backend issue | Raise a ticket with the correlation ID |

## Consumer checklist

- [ ] Searched the catalog; chose the right product and plan
- [ ] Partner certificate is a leaf certificate; key kept private
- [ ] Secret stored in a secret store; never in code or email
- [ ] Sandbox tests passed; certification done (partners)
- [ ] Token caching, retries with back-off and correlation IDs in place
- [ ] Rotation and certificate renewal dates planned
