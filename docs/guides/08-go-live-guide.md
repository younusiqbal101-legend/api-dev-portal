# Go-Live Guide: Switching the Portal from Mock to Real Integrations

**Connect the API Developer Portal to the real Apigee X, Secret Manager, GitHub, Jenkins, Confluence, SMTP and Claude**

Audience: platform administrators · Version 1.0

---

## 1. Approach

So far the portal has run with `INTEGRATIONS_MODE=mock`, which simulates every external system. Go live **one integration at a time**:

```
INTEGRATIONS_MODE=live
MOCK_INTEGRATIONS=confluence,mail      # integrations not ready yet stay simulated
```

After each change run **`npm run preflight`** (or **Administration → Integration Health**). It checks every system with the real credentials and tells you exactly what is missing.

Recommended order:

| Step | Integration | Why this order |
|---|---|---|
| 1 | Portal database (UTF8) + hosting | Everything depends on it |
| 2 | Google Cloud: Apigee X + Secret Manager | Developers, apps, products, secrets |
| 3 | GitHub APIM repository | Generated artifacts land here |
| 4 | Jenkins | Builds and deploys the artifacts |
| 5 | **Bootstrap**: pipelines + platform proxy and shared flows | Required by every generated proxy |
| 6 | Confluence | Design documentation |
| 7 | SMTP e-mail | Notifications (in-app notifications already work) |
| 8 | Claude (optional) | AI analyzer for the YAML generator |
| 9 | End-to-end test, then SSO and production hardening | |

---

## 2. What each team must provide

| Team | Deliverable | Used for |
|---|---|---|
| GCP / Apigee platform | Apigee org (project id), env names (`dev`, `sandbox`), env-group hostnames, 4 service accounts (section 4), northbound LB with mTLS trust config | Apigee calls, deployments, partner mTLS |
| Source control | Repository `apigee-apim` with base branch `develop`; token / GitHub App for the portal | Artifact commits, PRs |
| CI/CD | Jenkins folder `apigee`, bot user + API token, agent label `apigee`, 3 credentials | Pipelines |
| Collaboration | Confluence space, technical user + token, parent page | Design pages |
| Messaging | SMTP relay account | E-mail notifications |
| Security | Approval of service account roles, AI data-handling decision, SSO app registration | Sign-off |

---

## 3. Portal database and hosting

1. Create the database as **UTF8**:
   ```bash
   psql -U postgres -f services/portal-api/scripts/create-database.sql
   cd services/portal-api && npm run seed
   ```
2. Production: Cloud SQL (PostgreSQL 16) with UTF8 encoding, the portal on Cloud Run or GKE (`ci/Jenkinsfile` deploys to Cloud Run).
3. Store every secret (JWT_SECRET, GITHUB_TOKEN, JENKINS_API_TOKEN, CONFLUENCE_API_TOKEN, SMTP_PASSWORD, ANTHROPIC_API_KEY) in Secret Manager and inject them as environment variables. Never put them in git.
4. Set `JWT_SECRET` to a random value of 32+ characters: `openssl rand -base64 48`.

---

## 4. Google Cloud: Apigee X and Secret Manager

### 4.1 Enable APIs
```bash
PROJECT=<apigee-project-id>
gcloud services enable apigee.googleapis.com secretmanager.googleapis.com \
  certificatemanager.googleapis.com logging.googleapis.com --project $PROJECT
```

### 4.2 Service accounts
| Service account | Used by | Roles |
|---|---|---|
| `portal-api` | Portal backend | `roles/apigee.developerAdmin`, `roles/apigee.apiAdminV2` (products, deployment status), `roles/secretmanager.admin` |
| `apigee-deployer` | Jenkins pipelines (credential `apigee-deployer-sa`) | `roles/apigee.apiAdminV2`, `roles/apigee.environmentAdmin`, `roles/secretmanager.secretAccessor`, `roles/iam.serviceAccountUser` on `apigee-proxy-runtime` |
| `apigee-network` | Jenkins truststore pipeline (credential `apigee-network-sa`) | `roles/certificatemanager.editor` |
| `apigee-proxy-runtime` | Proxies at runtime (`APIGEE_PROXY_SERVICE_ACCOUNT`) | `roles/logging.logWriter`, plus `roles/run.invoker` for Cloud Run backends. On this service account: `roles/iam.serviceAccountTokenCreator` for the Apigee service agent `service-<PROJECT_NUMBER>@gcp-sa-apigee.iam.gserviceaccount.com` |

**Apigee service agent → `apigee-proxy-runtime` (required for logging).** Apigee writes these entries by having its service agent `service-<PROJECT_NUMBER>@gcp-sa-apigee.iam.gserviceaccount.com` act as the proxy service account, so that agent needs `roles/iam.serviceAccountTokenCreator` **on** `apigee-proxy-runtime` (Apigee Google authentication, step 3). Orgs created with the newer `roles/apigee.coreServiceAgent` have no impersonation right of their own. Without the grant every Cloud Logging write fails **silently**: Debug shows the logging policies as successful and calls work, but no entry appears.

**Observability (F5)** adds, for `apigee-deployer`: `roles/monitoring.dashboardEditor`, `roles/monitoring.alertPolicyEditor` and `roles/logging.configWriter` on the monitoring project; `roles/apigee.analyticsEditor` (for `apigee.datacollectors.create`; `roles/apigee.environmentAdmin` already holds the flow-hook and trace-config permissions); `roles/secretmanager.secretAccessor` on the IP-salt secret. For `portal-api`: read access to flow hooks, data collectors and trace config (e.g. `roles/apigee.readOnlyAdmin`). Check a role's permissions with `gcloud iam roles describe <role>` before granting it. Details: Guide 13, section 8.1.

**Configuration & environments (F7)** adds nothing new for `apigee-deployer` (property sets are resource files: `apigee.resourcefiles.create` / `update`, already in `roles/apigee.environmentAdmin`). `portal-api` needs read access to target servers, KVMs, resource files and environment groups (`roles/apigee.readOnlyAdmin`, also used by F5) and Secret Manager version metadata (its `roles/secretmanager.admin` covers it; a narrower setup uses `roles/secretmanager.viewer`). Jenkins agents need Node 18+ for the configuration check. Details: Guide 15, section 10.1.

```bash
for SA in portal-api apigee-deployer apigee-network apigee-proxy-runtime; do
  gcloud iam service-accounts create $SA --project $PROJECT
done
bind() { gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$1@$PROJECT.iam.gserviceaccount.com" --role="$2" --condition=None; }
bind portal-api roles/apigee.developerAdmin
bind portal-api roles/apigee.apiAdminV2
bind portal-api roles/secretmanager.admin
bind apigee-deployer roles/apigee.apiAdminV2
bind apigee-deployer roles/apigee.environmentAdmin
bind apigee-deployer roles/secretmanager.secretAccessor
bind apigee-network roles/certificatemanager.editor
bind apigee-proxy-runtime roles/logging.logWriter
gcloud iam service-accounts add-iam-policy-binding apigee-proxy-runtime@$PROJECT.iam.gserviceaccount.com \
  --member="serviceAccount:apigee-deployer@$PROJECT.iam.gserviceaccount.com" --role=roles/iam.serviceAccountUser --project $PROJECT
# Apigee service agent may act as the proxy runtime SA (without it, Cloud Logging writes fail silently)
PROJECT_NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
gcloud iam service-accounts add-iam-policy-binding apigee-proxy-runtime@$PROJECT.iam.gserviceaccount.com \
  --member="serviceAccount:service-$PROJECT_NUMBER@gcp-sa-apigee.iam.gserviceaccount.com" --role=roles/iam.serviceAccountTokenCreator --project $PROJECT
```

Portal credentials:
* **Cloud Run / GKE**: run the portal **as** `portal-api` (Workload Identity); no key file is needed.
* **Elsewhere**: create a key and point `GOOGLE_APPLICATION_CREDENTIALS` at it. Store the key securely and rotate it.

### 4.3 Apigee settings
| Setting | Example |
|---|---|
| `APIGEE_ORG` | GCP project id of the Apigee org |
| `APIGEE_DEV_ENV`, `APIGEE_SANDBOX_ENV` | `dev`, `sandbox` (must exist; checked by preflight) |
| `APIGEE_HOSTNAME_DEV`, `APIGEE_HOSTNAME_SANDBOX` | env-group hostnames, e.g. `api-dev.company.com` |
| `APIGEE_PROXY_SERVICE_ACCOUNT` | `apigee-proxy-runtime@<project>.iam.gserviceaccount.com` |
| `SECRETS_PROJECT` | only if secrets live in another project |

### 4.4 Partner mTLS at the load balancer
Partner APIs require mTLS on the northbound HTTPS load balancer:
* a **ServerTlsPolicy** with `clientValidationMode: REJECT_INVALID` (in `ALLOW_INVALID_OR_MISSING_CLIENT_CERT`, "present" does **not** mean "trusted")
* a Certificate Manager **TrustConfig** named `apigee-<env>-partners`
* custom request headers `X-Client-Cert-Present: {client_cert_present}` and `X-Client-Cert-Hash: {client_cert_sha256_fingerprint}`

> **Mandatory — do not skip, even for internal-only rollouts if any partner profile exists.**
> The baseline (`sf-security-baseline-v1`) and every generated partner proxy (`RF-mTLS-Required`) decide "a client
> certificate was presented" purely from the `X-Client-Cert-*` request headers. A GCLB custom request header
> *overwrites* any header of the same name sent by the caller, so setting these on the backend services is what makes
> the headers trustworthy. Without them: a caller can forge `X-Client-Cert-Present: true` and bypass mTLS on the
> non-mTLS port, **and** a real partner on the mTLS port is refused (the proxy never sees the handshake result).
> The proxy does **not** strip inbound copies — do not try to fix this inside the proxy; it cannot tell the LB's header
> from a forged one and would refuse real partners.

Set the headers on **every backend service** the url-map `apigee-proxy-url-map` routes to. The update **replaces the
whole custom-header list**, so first read the existing headers and repeat any you need to keep:

```bash
# 1. list the backend services the url-map uses
gcloud compute url-maps describe apigee-proxy-url-map --global \
  --format="value(defaultService, pathMatchers[].defaultService, pathMatchers[].pathRules[].service)" | tr ';' '\n' | sort -u

# 2. for EACH backend service, see what custom headers it already has
gcloud compute backend-services describe BACKEND_SERVICE --global --format="yaml(customRequestHeaders)"

# 3. set both cert headers (repeat any existing header from step 2 in the same command)
gcloud compute backend-services update BACKEND_SERVICE --global \
  --custom-request-header='X-Client-Cert-Present:{client_cert_present}' \
  --custom-request-header='X-Client-Cert-Hash:{client_cert_sha256_fingerprint}'
```

Then verify (see the test matrix in `mtls-problem-statement.md` / the mTLS PR): a forged `X-Client-Cert-Present: true`
on the non-mTLS port must still return `401 CERT_REQUIRED`, and a trusted certificate on the mTLS port must reach the
proxy. Make sure Apigee cannot be reached by a path that skips this load balancer, or the headers could be forged there.

The `apigee-truststore` pipeline keeps the TrustConfig up to date with every approved partner certificate.

---

## 5. GitHub: APIM repository

1. Create the repository (e.g. `my-org/apigee-apim`) with an initial commit and the branch **`develop`**.
2. Create a **fine-grained personal access token** (or a GitHub App) for the portal with:
   * repository access to `apigee-apim` only
   * *Contents: Read and write*, *Pull requests: Read and write*, *Metadata: Read*

   For organisations with SSO, authorise the token for the org.
3. Branch protection: protect `develop` and `main` (PR + review), but **allow pushes to `portal/*` branches**.
4. Settings: `GITHUB_TOKEN`, `GITHUB_APIM_OWNER`, `GITHUB_APIM_REPO`, `GITHUB_APIM_BASE_BRANCH=develop`. For GitHub Enterprise also set `GITHUB_API_URL=https://<host>/api/v3`.
5. Jenkins needs read access to the same repository (credential `github-apim`: username + token).

---

## 6. Jenkins

| Item | Requirement |
|---|---|
| Plugins | Pipeline, Pipeline: Groovy, Git (4.8+), Credentials Binding, Folders, Timestamper (all standard); **Git Parameter** (optional, gives the branch dropdown in the manual `release-nonprod` jobs) |
| Folder | Create a Folder item **`apigee`** (`JENKINS_FOLDER`). The portal creates the folders `deploy-portal`, `release-nonprod` and `release-prod` inside it (`JENKINS_PORTAL_FOLDER`, `JENKINS_BRANCH_FOLDER`, `JENKINS_PROD_FOLDER`; Guide 09, section 8) |
| Bot user | e.g. `portal-bot`, with an **API token** (`JENKINS_USER`, `JENKINS_API_TOKEN`) |
| Permissions (bot, on folder `apigee`) | Job: Create, Configure, Build, Read, Discover; Overall: Read |
| Credentials | `apigee-deployer-sa` (Secret file: key of apigee-deployer), `apigee-network-sa` (Secret file), `github-apim` (Username + token) |
| Agent | Label **`apigee`** with `gcloud`, `jq`, `zip`, `unzip`, `curl`, `openssl`, `git`, Node 18+ (`npx apigeelint`, `node --test`, F7/F8 scripts) and outbound HTTPS to `apigee.googleapis.com` and npm |
| Jenkins URL | *Manage Jenkins → System → Jenkins URL* set correctly (the portal tolerates internal/external host differences) |
| Network | The portal must reach `JENKINS_URL`; Jenkins must reach GitHub and Google APIs |
| Global properties | *Manage Jenkins → System → Global properties → Environment variables*: `APIGEE_PROD_ENV` (set once production is known; until then the `release-prod` jobs refuse to run). Optional: `APIGEE_PROD_ORG`, `APIGEE_PROD_CREDENTIALS_ID`, `APIGEE_PROD_PROXY_SERVICE_ACCOUNT`, `APIGEE_PROD_APPROVERS` – see Guide 09 |

---

## 7. Bootstrap: pipelines and platform artifacts (one-time)

With Apigee, GitHub and Jenkins green in preflight:

```bash
cd services/portal-api
npm run bootstrap:apim              # commit templates/apim-repo to branch portal/bootstrap, open PR, create Jenkins jobs
# review and MERGE the pull request into develop
npm run bootstrap:apim -- --deploy  # create the F5 data collectors, then deploy oauth-token-v1 and the platform shared flows to dev and sandbox
npm run preflight                   # Apigee check should now be OK (no missing platform artifacts)
```

Options: `--envs dev,sandbox` and `--branch <branch>`. Re-running is safe.

**Deploying from the portal instead.** After the bootstrap PR is merged, an admin can deploy the platform artifacts from
**Admin → Integration Health → Platform artifacts**. The card shows, for each artifact, whether it is on the APIM repo base
branch and which revision is deployed in each non-production environment (`APIGEE_NONPROD_ENVS`). Select artifacts
(or *Select not deployed*), pick the environment and click **Deploy selected**. The portal runs the same Jenkins jobs as
`--deploy`, from the base branch, one step per artifact (shared flows first), then checks the deployment in Apigee. A
failed run can be retried and resumes at the failed artifact. Committing new template files still needs
`npm run bootstrap:apim` + PR merge, and production is still deployed in Jenkins only.

**Production and branch releases of the platform artifacts.** Bootstrap also creates, for each platform artifact, the
manual jobs `release-prod/apigee-<kind>-<name>` (latest default-branch commit to production, with approval) and
`release-nonprod/apigee-<kind>-<name>` (any branch to a non-production environment). The portal never runs them. If you
bootstrapped before these jobs existed, run `npm run bootstrap:apim` once more: with no template changes it opens no PR
and only creates the jobs. The order of the first production release is in Guide 09, section 6.

**Certificate renewal (consumer self-service).** Partners renew their client certificate with an overlap: for a while the app accepts the old and the new certificate. This needs the version of `sf-mtls-cert-binding-v1` that accepts a list of fingerprints. If you bootstrapped before it existed, run `npm run bootstrap:apim` again, merge the PR and run `npm run bootstrap:apim -- --deploy` (dev and sandbox), then set `APIGEE_CERT_BINDING_MULTI=true` in `.env` and restart the API. Until then Security can only reject renewal requests.

**Traffic & consumption framework (F4).** Bootstrapped before it existed? Run `npm run bootstrap:apim` again and merge the PR (it adds `sf-traffic-policy-v1`, `ci/Jenkinsfile.traffic` and `traffic` support in the release scripts), deploy `sf-traffic-policy-v1` after `sf-error-handler-v1`, deploy the `TRAFFIC` error set, and assign the **ARCHITECT** role. Full checklist, including the IAM needed for app lookups: Guide 11, section 7.

**Observability & logging framework (F5).** Bootstrapped before it existed? Run `npm run bootstrap:apim` again and merge the PR (it extends `sf-logging-v1`, adds `sf-trace-context-v1`, `sf-analytics-dimensions-v1`, the flow-hook wrappers `sf-hook-preproxy-v1` / `sf-hook-postproxy-v1`, `ci/Jenkinsfile.observability`, `observability/datacollectors.json` and `observability` support in the release scripts), grant the IAM above, run `npm run bootstrap:apim -- --deploy` (data collectors first, then the shared flows), assign the **OPS** role, and let OPS attach the flow hooks from **Observability → Settings / Deployments**. Attaching the hooks affects every proxy in the environment. Full checklist: Guide 13, section 8; steps per role: Guide 14.

**Configuration, environments & secrets framework (F7).** Bootstrapped before it existed? Back up the database, restart the API (migration `013_config_environments.sql`), run `npm run bootstrap:apim` again and merge the PR (it adds `ci/scripts/config-check.js`, `ci/Jenkinsfile.config`, `ci/Jenkinsfile.propertyset`, the configuration check in `Jenkinsfile.proxy` and before every proxy import in `apigee-deploy.sh`, and `propertyset` in the release scripts; it creates `apigee-config-platform`). From then on a proxy is not deployed while its target servers, KVMs or property sets are missing in the environment. OPS fills the environment matrix and runs a first drift check per non-production environment; Security sets the rotation policy. Full checklist: Guide 15, section 10; steps per role: Guide 16.

**CI/CD & release management framework (F8).** Bootstrapped before it existed? Back up the database, restart the API (migration `014_releases.sql`), run `npm run bootstrap:apim` again and merge the PR into `develop` **and** the default branch (it adds `ci/scripts/quality-gates.js`, `ci/quality-gates.json`, `ci/Jenkinsfile.promote`, `ci/Jenkinsfile.rollback`, the quality-gate stage and the release record in every proxy / shared flow pipeline and in `apigee-deploy.sh`; it creates `apigee-promote-platform`, `apigee-rollback-platform` and `release-prod/apigee-rollback-platform`). Agents need `unzip` and Node 18+. Before the first gated build, run the secret scan over the repository once (`node ci/scripts/quality-gates.js scan proxies sharedflows kvms targetservers propertysets`) and fix every finding – otherwise the next deployment of that API stops. The architect then saves the release policy (Releases → Release Policy), Security checks the secret-scan setting, and the gate settings are published and merged. No new IAM. Full checklist: Guide 17, section 10; steps per role: Guide 18.

**API security profiles framework (F2).** Bootstrapped before it existed? Back up the database, restart the API (migration `015_security_profiles.sql`), run `npm run bootstrap:apim` again and merge the PR into `develop` **and** the default branch. The PR adds `ci/Jenkinsfile.security`, kind `security` in `apigee-deploy.sh`, the `security` quality gate, `sf-security-baseline-v1`, `sf-authz-claim-match-v1` and the updated `sf-hook-preproxy-v1`. Bootstrap also creates `apigee-security-platform` (and `release-prod` / `release-nonprod` with manual pipelines). Then:
1. Deploy the shared flows in this order: `sf-error-handler-v1`, `sf-mtls-cert-binding-v1` → baseline → authz → `sf-hook-preproxy-v1` (`npm run bootstrap:apim -- --deploy`).
2. Deploy the AUTH errors (**Error Deployments**).
3. Security enters the IdP per environment for the JWT profiles, saves the settings of each environment (**Require a security profile** off at first) and deploys each environment (**Security Profiles → Deployments**).
4. Re-run the F5 observability deployment so the Pre-proxy hook runs with continueOnError=false.

IAM: the Jenkins deployer SA needs KVM entry create / update / delete / list (included in the Apigee admin roles it already has), and the portal SA needs KVM entry list for the read-back. Full checklist: Guide 19, section 10; steps per role: Guide 20.

**Data governance & privacy framework (F3).** Bootstrapped before it existed? Back up the database, restart the API (migration `016_data_governance.sql`), run `npm run bootstrap:apim` again and merge the PR into `develop` **and** the default branch. The PR adds `ci/Jenkinsfile.datagov`, kind `datagov` in `apigee-deploy.sh` and the updated `sf-logging-v1` (it writes the data class into each log entry). Bootstrap also creates `apigee-datagov-platform` (and `release-prod` / `release-nonprod`). Then:
1. Redeploy `sf-logging-v1` (`npm run bootstrap:apim -- --deploy`).
2. Give the DATA role to the data governance team (Admin → Users & Roles). DATA checks the field catalogue and the class policies.
3. DATA or OPS deploys each environment (**Data Governance → Deployments**); production through `release-prod/apigee-datagov-platform`.
4. OPS creates one Cloud Logging bucket and sink per class from `data/logging/retention.json`.

IAM: the Jenkins deployer SA needs `apigee.environments.getDebugmask` / `updateDebugmask` and KVM entry rights (in *Apigee Environment Admin*). The portal SA needs `getDebugmask` and KVM entry list (*Apigee Read-only Admin*) for the read-back. OPS needs *Logs Configuration Writer* for the buckets. Full checklist: Guide 21, section 10; steps per role: Guide 22.

**API design governance framework (F1).** No cloud, Jenkins or secret change. Back up the database and restart the API (migration `017_design_governance.sql`: rule waivers, review checklist). Give the ARCHITECT role to the architects who own the style guide (Admin → Users & Roles); they check the shared standards library `templates/api-standards/v1/common.yaml` (shipped with the portal under `TEMPLATES_DIR`) and the severities of the new rules LIB-001 / LIB-002 / IDEM-001 in **Governance Rulesets**. Design reviewers now confirm a 9-item checklist to approve. Full checklist: Guide 23, section 9; steps per role: Guide 24.

**Reusable mediation patterns framework (F6).** Back up the database and restart the API (migration `018_mediation_patterns.sql`: pattern proposals). Run `npm run bootstrap:apim` again: the platform PR now contains the shared flows `sf-target-auth-v1`, `sf-cache-v1` and `sf-idempotency-v1`. After the merge, `npm run bootstrap:apim -- --deploy` deploys them after `sf-error-handler-v1` – **creating and deploying them needs your explicit OK**. They must be deployed in an environment before any proxy that uses them (the portal checks dev before provisioning). No new IAM: `portal-api` (`roles/secretmanager.admin`) creates the backend credential secrets when a developer saves the Patterns tab, and `apigee-deployer` (`secretAccessor`) resolves them when the KVM job deploys `kvms/<env>/framework/<proxy>/target-auth.json` (created at provisioning like the other framework KVMs). For every non-dev environment, fill the write-once placeholder (token URL and Secret Manager references) before the first deployment there. Full checklist: Guide 25, section 7; steps per role: Guide 26.

**API testing & quality framework (F9).** Back up the database and restart the API (migration `019_testing_quality.sql`: test runs, scenarios, defects). Give the TESTER role to the testers (Admin → Users & Roles; demo `tester@example.com`). Run `npm run bootstrap:apim` again: the PR now contains `ci/scripts/api-tests.js`, the stage *API tests* in `Jenkinsfile.proxy` / `.promote` / `.release-prod` and `"apiTests": "warn"` in `ci/quality-gates.json` – **committing it needs your explicit OK**; merge it into `develop` and the default branch. The stage finds the host of an environment through its environment group, which needs read access to environment groups for `apigee-deployer` (check `gcloud projects get-iam-policy` first; **an IAM change needs your explicit OK**), or commit `ci/test-hosts.json` instead. Test credentials are optional Jenkins *secret text* credentials `apim-test-<proxy>` (and `apim-test-<proxy>-prod`) holding the JSON of a test app – OPS enter the values in Jenkins only, **creating them needs your explicit OK**; without them the tests that need a credential are skipped. Keep the gate on *warn* for the pilot. Full checklist: Guide 27, section 6; steps per role: Guide 28.

**API lifecycle, versioning & deprecation framework (F10).** Back up the database and restart the API (migration `020_api_lifecycle.sql`: compatibility result per design, planned APIs, retirement tasks). No new role. Run `npm run bootstrap:apim` again: the PR now contains `ci/scripts/oas-diff.js`, the gate *compat* in `quality-gates.js`, `"breakingChanges": "warn"` in `ci/quality-gates.json` and the default-branch fetch in `Jenkinsfile.proxy` – **committing it needs your explicit OK**; merge it into `develop` and the default branch. **Integration health** (row *Releases (F8)*) warns until `ci/scripts/oas-diff.js` is on the base branch. The consumer impact view reads per-app traffic from the Apigee stats API, which needs `apigee.environments.getStats` (role *Apigee Analytics Viewer*) for the portal's service account (check `gcloud projects get-iam-policy` first; **an IAM change needs your explicit OK**); without it, F10 works and shows the apps without traffic. Existing proxies get `contracts/<proxy>.json` with their next development request; keep the gate on *warn* until then. Full checklist: Guide 29, section 12; steps per role: Guide 30.

**Configuration management framework (environment KVM entries).** Back up the database and restart the API (migration `021_kvm_config.sql`: KVM entries, history, deployments, deployed versions). No new role: DEVELOPER / OPS / ARCHITECT author and deploy, REVIEWER / OPS / ARCHITECT approve (never their own change). Run `npm run bootstrap:apim` again: the platform PR now contains the shared flow `sf-config-lookup-v1` and the updated `ci/scripts/config-check.js` (it reads the lookup FlowCallouts) – **committing it needs your explicit OK**; merge it into `develop` and the default branch. After the merge, `npm run bootstrap:apim -- --deploy` deploys the flow after `sf-error-handler-v1` – **deploying it needs your explicit OK**; it must be deployed in an environment before any proxy that calls it. No new IAM: `portal-api` creates the secrets (`kvm-<env>-<kvm>-<key>`, `roles/secretmanager.admin` from F6 / F7), `apigee-deployer` resolves them when `apigee-config-platform` / `release-prod/apigee-kvm-<kvm>` write the KVM (F7). Full checklist: Guide 31, section 8; steps per role: Guide 32.

**SQL injection protection.** Back up the database and restart the API (migration `024_sql_injection.sql`: patterns, settings, deployments, `SQLI` errors). No new role, IAM or credential. Run `npm run bootstrap:apim` again: the platform PR now contains `sf-sqli-protection-v1` and the changed `sf-logging-v1`, `sf-config-lookup-v1` and CI files – **committing it needs your explicit OK**; merge it into `develop` and the default branch. Then `npm run bootstrap:apim -- --deploy` – **deploying needs your explicit OK**. The shared flow must be deployed in an environment before any proxy that calls it. Then deploy the settings on **Security → SQL Injection → Deployments**, first to dev, and pilot one API with *Monitor only*. Details: [Guide 37](37-sql-injection-framework.md) §9.

**Target response handling.** Back up the database and restart the API (migration `026_target_response.sql`: error system `BACKEND`). No new role, IAM or credential. Run `npm run bootstrap:apim` again: the platform PR now contains `sf-target-response-v1`, the changed `sf-target-logging-v1` and `sf-config-lookup-v1`, `ci/scripts/config-check.js` and `ci/scripts/apigee-deploy.sh` – **committing it needs your explicit OK**; merge it into `develop` and the default branch. Then `npm run bootstrap:apim -- --deploy` – **deploying needs your explicit OK**. The shared flow must be deployed in an environment before any proxy generated after this change, because every generated proxy calls it. Deploy the `BACKEND` errors on **Error Deployments**. Details: [Guide 39](39-target-response-framework.md) §7.

**Already bootstrapped before the manual release pipelines existed?** Run `npm run bootstrap:apim` again. It opens a PR that adds `ci/Jenkinsfile.release-prod`, `ci/Jenkinsfile.release-branch` and `ci/scripts/apigee-deploy.sh`; merge it into **both** `develop` and the default branch. The `release-prod` / `release-nonprod` jobs are created or refreshed at the next provisioning of each proxy.

---

## 8. Confluence

| Edition | `CONFLUENCE_BASE_URL` | `CONFLUENCE_AUTH` | Credentials |
|---|---|---|---|
| Cloud | `https://<site>.atlassian.net/wiki` | `basic` | `CONFLUENCE_USER` = account e-mail, `CONFLUENCE_API_TOKEN` = API token from id.atlassian.com |
| Data Center / Server | `https://confluence.company.com` | `bearer` | `CONFLUENCE_API_TOKEN` = personal access token |

* API version: Cloud uses REST **v2** (`/wiki/api/v2/spaces`, `/wiki/api/v2/pages`) – Atlassian has retired the v1 content and space
  endpoints on Cloud (they answer **410 Gone**). Data Center / Server uses REST v1 (`/rest/api/content`). The portal chooses by the
  host name (`*.atlassian.net` → v2); `CONFLUENCE_API=v1|v2` overrides it.
* Space (`CONFLUENCE_SPACE_KEY`): the technical user needs *View*, *Add page* and *Edit page*.
* Parent page (`CONFLUENCE_PARENT_PAGE_ID`): open the page → *… → Page information*; the id is in the URL.
* Folders (optional): `CONFLUENCE_DESIGN_FOLDER` (default *API Design Pages*) and `CONFLUENCE_DEVELOPER_FOLDER` (default
  *API Developer Pages*). The portal creates these two pages below the parent page at the first publish. Give designers edit rights on
  the first and developers on the second ([Guide 41](41-confluence-pages-standard-contract-framework.md)).

---

## 9. E-mail (SMTP)
`SMTP_HOST`, `SMTP_PORT` (587 STARTTLS or 465 TLS), `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, and `PORTAL_BASE_URL` (used in links). The preflight runs an SMTP login test.

## 10. Claude (optional AI analyzer)
`ANTHROPIC_API_KEY`, `SPEC_AI_MODEL` (default `claude-sonnet-5-5`), `SPEC_AI_PROVIDER=auto`. The portal needs outbound HTTPS to `api.anthropic.com`.

Security governance must approve sending requirement documents to the provider. Otherwise set `SPEC_AI_PROVIDER=heuristic`.

---

## 11. Example live configuration (.env)

```bash
NODE_ENV=production
PORT=4000
CORS_ORIGINS=https://api-portal.company.com
PORTAL_BASE_URL=https://api-portal.company.com
JWT_SECRET=<from Secret Manager>
DATABASE_URL=postgres://portal:<pwd>@<cloudsql-host>:5432/devportal

INTEGRATIONS_MODE=live
MOCK_INTEGRATIONS=                       # e.g. "confluence,mail" while not ready

APIGEE_ORG=acme-apigee-prod
APIGEE_DEV_ENV=dev
APIGEE_SANDBOX_ENV=sandbox
APIGEE_HOSTNAME_DEV=api-dev.company.com
APIGEE_HOSTNAME_SANDBOX=api-sandbox.company.com
APIGEE_PROXY_SERVICE_ACCOUNT=apigee-proxy-runtime@acme-apigee-prod.iam.gserviceaccount.com
# GOOGLE_APPLICATION_CREDENTIALS=/secrets/portal-api.json   (not needed with Workload Identity)

GITHUB_API_URL=https://api.github.com
GITHUB_TOKEN=<from Secret Manager>
GITHUB_APIM_OWNER=acme
GITHUB_APIM_REPO=apigee-apim
GITHUB_APIM_BASE_BRANCH=develop

JENKINS_URL=https://jenkins.company.com
JENKINS_USER=portal-bot
JENKINS_API_TOKEN=<from Secret Manager>
JENKINS_FOLDER=apigee
JENKINS_PORTAL_FOLDER=deploy-portal
JENKINS_BRANCH_FOLDER=release-nonprod
JENKINS_PROD_FOLDER=release-prod
JENKINS_GIT_CREDENTIALS_ID=github-apim

CONFLUENCE_BASE_URL=https://acme.atlassian.net/wiki
CONFLUENCE_AUTH=basic
CONFLUENCE_USER=api-portal-bot@company.com
CONFLUENCE_API_TOKEN=<from Secret Manager>
CONFLUENCE_SPACE_KEY=APIDESIGN
CONFLUENCE_PARENT_PAGE_ID=123456789
CONFLUENCE_DESIGN_FOLDER=API Design Pages
CONFLUENCE_DEVELOPER_FOLDER=API Developer Pages

SMTP_HOST=smtp.company.com
SMTP_PORT=587
SMTP_USER=api-portal
SMTP_PASSWORD=<from Secret Manager>
MAIL_FROM=api-portal@company.com

SPEC_AI_PROVIDER=auto
ANTHROPIC_API_KEY=<from Secret Manager, optional>
```

---

## 12. First end-to-end test in live mode

Follow the *End-to-End Walkthrough* with the sample documents and check each result in the real systems:

| Step | Verify in |
|---|---|
| Approved design published to Confluence | Confluence, design folder: page tree with Northbound, Mediation pages, Southbound |
| Deployed to dev | Confluence, developer folder: page tree of the built proxy |
| Dev request approved | Apigee: AppGroup/developer and app; Secret Manager: `apigee-dev-<app>-secret` |
| Artifacts committed | GitHub: branch `portal/<proxy>`, PR to `develop` |
| Pipelines | Jenkins folder `apigee`: jobs green, links in the portal's *Run variables* |
| Proxy deployed | Apigee: proxy revision deployed in `dev`; product with operations |
| API callable | `curl` with the client credentials (Consumer Onboarding Guide §9) |
| Partner onboarding | Jenkins `apigee-truststore` green; TrustConfig contains the certificate |

If a provisioning step fails, the error and the external system's response appear on the **Provisioning** tab. Fix the cause and click **Retry**: completed steps are not repeated.

---

## 13. Common live errors

| Symptom | Cause | Fix |
|---|---|---|
| Apigee 403 `PERMISSION_DENIED` | Missing role on `portal-api` | Section 4.2 roles |
| Apigee 404 on `/developers/...` app creation | Wrong `APIGEE_ORG` | Use the project id of the Apigee org |
| GitHub 403 *Resource not accessible by personal access token* | Token permissions | *Contents* and *Pull requests* read & write |
| GitHub 422 on ref update | Branch protection on `portal/*` | Allow pushes to `portal/*` |
| Jenkins 403 on `createItem` | Bot lacks Job/Create in folder | Grant on folder `apigee` |
| Jenkins build waits forever | No online agent with label `apigee` | Add or label an agent |
| Pipeline fails at *Auth* | Jenkins credential missing or wrong | `apigee-deployer-sa` secret file |
| Deploy fails: *service account … permission* | Deployer can't act as the runtime SA | `iam.serviceAccountUser` binding (4.2) |
| Proxy deploy fails: shared flow not found | Platform artifacts not deployed | Section 7 `--deploy` |
| Confluence 401 | Wrong auth type | Cloud `basic` + e-mail; DC `bearer` + PAT |
| `… has no equivalent in encoding "WIN1252"` | Database not UTF8 | Section 3 |

---

## 14. Before production use
- [ ] Remove or disable the seeded demo users (`*@example.com`) and create real users, or connect SSO
- [ ] **SSO (OIDC)**: connect the corporate identity provider (Azure AD / Okta / Google) and map groups to roles. The portal currently uses local login (backlog US-1301).
- [ ] Rotate all tokens; secrets only in Secret Manager
- [ ] Production configuration (`targetservers/prod`, `kvms/prod`, `propertysets/prod`) filled, no `CHANGE-ME`; people have read-only Apigee console access in production; daily drift check on (Guide 16)
- [ ] Cloud SQL backups and point-in-time recovery; restore test
- [ ] Alerting on failed provisioning runs (section 15.1) and on Integration Health failures
- [ ] Penetration test

---

## 15. Operations for the portal itself

### 15.1 Alert on failed provisioning runs (US-1303)
The portal already notifies every ADMIN (in-app and e-mail) when a run fails, and writes one log line with `alert: "provisioning_failed"` (`kind`, `runId`, `subjectId`, `step`). Turn that into an on-call alert in Cloud Monitoring (needs your OK before running, it creates cloud resources):

```bash
gcloud logging metrics create portal_provisioning_failed \
  --description="Portal provisioning runs that failed" \
  --log-filter='jsonPayload.alert="provisioning_failed"'
```
Then in *Monitoring → Alerting → Create policy* choose the metric `logging/user/portal_provisioning_failed`, condition *any time series > 0 over 5 min*, and your notification channel.

### 15.2 Live notifications behind a proxy
The bell updates through a Server-Sent Events stream (`/api/v1/notifications/stream`). The bundled `apps/portal-web/nginx.conf` already turns off buffering for it. If another proxy or load balancer sits in front, make sure it does not buffer responses and allows connections open for longer than 30 s (the API sends a heartbeat every 25 s). When the stream cannot connect, the bell falls back to polling every 2 minutes.

### 15.3 Background jobs
Every 6 hours one API instance (Postgres advisory lock) sends **certificate expiry reminders** (30, 14, 7 days before and on expiry; each only once) and deletes **usage analytics** events older than 180 days. Nothing to configure; reminders go by e-mail once SMTP (section 9) is live.

### 15.4 Browser tests (US-1306)
Run them after each deployment to a test environment:
```bash
cd apps/portal-web
npx playwright install --with-deps chromium   # first time on a machine
E2E_BASE_URL=https://<portal-host> npm run e2e
```
They sign in as `admin@example.com` with the demo password (override with `E2E_ADMIN` / `E2E_PASSWORD`; never commit real passwords). The setup signs in once per run, because login allows 20 attempts per 15 minutes.

### 15.5 Spectral ruleset and Apigee API hub (US-209 / US-1505)
*Guidelines → Download Spectral ruleset* (or *Ruleset → Export for Spectral / API hub*) gives a `.spectral.yaml` of the active rules. Designers can lint in VS Code or CI with it. To use it in Apigee API hub, upload it as the hub's lint ruleset; automatic publishing of APIs to API hub (US-1505) is not built yet.

