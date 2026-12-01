# Go-live session handoff – 2026-11-26 to 2026-12-01

Purpose: a written record of what was set up, what was decided, what is still open and how to run the
portal, so nothing depends on a single machine or chat session. **No secret values are recorded here.**
Secrets live only in `services/portal-api/.env` (git-ignored), in Jenkins credentials and in Secret Manager.

## 1. Where things are

| Item | Location |
|---|---|
| Portal code (this repo) | https://github.com/younusiqbal101-legend/api-dev-portal (private) |
| Apigee artifacts repo | https://github.com/younusiqbal101-legend/apigee-apim (public) |
| Google Cloud project (Apigee org) | `integral-surfer-514306-r6` |
| Apigee environments in use | `eval` (used for both `dev` and `sandbox`, see decisions) |
| Jenkins | http://localhost:8080 (folder `apigee`) |
| Jenkins build agent | node `wsl-apigee` (Ubuntu 26.04 on WSL), label `apigee` |
| Portal API (live, local) | http://localhost:4000 (`npm run dev` in `services/portal-api`) |
| Portal web (local dev) | http://localhost:5173 (`npm run dev` in `apps/portal-web`) |
| Portal web (Docker) | http://localhost:8081 (`docker compose up -d`, runs in **mock** mode) |
| PostgreSQL | Docker container `api-dev-portal-postgres-1`, port 5432, database `devportal` (UTF8) |

## 2. Go-live steps and their status

| Step | Status | Notes |
|---|---|---|
| 1. UTF8 database, seed, lint, tests | Done | DB is UTF8. 13 backend tests pass (was 14 before the go-live copy; not yet explained). Lint and frontend build pass. |
| 2. Apigee + Secret Manager | Done | Service accounts `portal-api`, `apigee-deployer`, `apigee-proxy-runtime` created with the roles in guide §4.2. Key for `portal-api` stored outside the repo. Preflight: Apigee OK, Secret Manager OK. |
| 3. GitHub APIM repo + token | Done | Repo `apigee-apim` (public, branch `develop`). Token is a fine-grained token limited to that repo, stored only in `.env`. |
| 4. Jenkins folder, bot, credentials, agent | Done | Bot user `portal-bot`, folder `apigee`, credentials `github-apim` and `apigee-deployer-sa` (folder scope). Agent `wsl-apigee` connected over WebSocket. |
| 5. Bootstrap (platform proxy and shared flows) | Done | `oauth-token-v1`, `sf-mtls-cert-binding-v1`, `sf-logging-v1` deployed to `eval`. Pull requests #1 and #2 in `apigee-apim` merged. |
| 5b. First API end to end (order-management) | Done | Dev request run through all 14 steps; proxy `order-management-v1` deployed to `eval`; product `order-management-v1-product` created. Pull request #3 in `apigee-apim` is open and awaiting review. |
| 6. Confluence | Not started | Still mocked (`MOCK_INTEGRATIONS` includes `confluence`). |
| 7. SMTP e-mail | Not started | Still mocked. |
| 8. Claude (optional) | Not started | `ANTHROPIC_API_KEY` not set; rule-based analyzer in use. |
| 9. End-to-end test and SSO | Partly | Dev request flow verified in live mode for one API. SSO (US-1301) not built. |

Current `.env` live settings (non-secret): `INTEGRATIONS_MODE=live`, `MOCK_INTEGRATIONS=confluence,mail`,
`APIGEE_ORG=integral-surfer-514306-r6`, `APIGEE_DEV_ENV=eval`, `APIGEE_SANDBOX_ENV=eval`,
`APIGEE_PROXY_SERVICE_ACCOUNT=apigee-proxy-runtime@integral-surfer-514306-r6.iam.gserviceaccount.com`,
`GITHUB_APIM_OWNER=younusiqbal101-legend`, `GITHUB_APIM_REPO=apigee-apim`, `GITHUB_APIM_BASE_BRANCH=develop`,
`JENKINS_URL=http://localhost:8080`, `JENKINS_USER=portal-bot`, `JENKINS_FOLDER=apigee`.

## 3. Decisions made (and why)

- **Use the 2.0 / go-live code as the single source of truth.** The old `api-dev-portal` folder and the `new 2.0` copies were replaced by this repo.
- **Port 8081 for the Docker web app.** Port 8080 is used by Jenkins on this machine.
- **`eval` used for both `dev` and `sandbox`.** Creating `dev` and `sandbox` environments was deferred. Consequence: everything is deployed to one environment. Create `dev` and `sandbox` before any real use.
- **Public `apigee-apim` repo.** Chosen by the user after the risk was explained. It contains only pipeline files and platform proxy/shared-flow templates, scanned for secrets before publishing.
- **Private `api-dev-portal` repo.** Chosen because it contains the full application, internal docs and configuration.
- **Jenkins builds on the agent only.** The built-in controller has 0 executors, so builds run on `wsl-apigee`.
- **Build retention 30 builds.** Previously the setting was ignored and every build was deleted on completion.

## 4. Code changes made during this session (not yet on `main` before this commit)

- `services/portal-api/src/integrations/jenkins/jenkins.client.ts`
  - Sends the job XML as UTF-8 (`charset=UTF-8`). Without it Jenkins rejected the en dash in the job description.
  - Builds queue and build URLs from the job name and build number, instead of trusting Jenkins' absolute URLs (which depend on Jenkins' own "Jenkins URL" setting).
  - Build retention written with the field names Jenkins reads (`daysToKeep`, `numToKeep`).
- `services/portal-api/src/modules/generator/configGenerator.ts`
  - API product now has one operation configuration per resource path. Apigee rejected a single configuration with seven operations.
- `services/portal-api/src/scripts/bootstrap-apim.ts`
  - If the commit has no changes against `develop`, skips the pull request and points the Jenkins jobs at `develop`.
  - Error output shows the failing HTTP method, URL and status.
- `templates/apim-repo/ci/Jenkinsfile.proxy`, `Jenkinsfile.sharedflow`
  - Removed `--maxErrors 0`, which `apigeelint@2` does not support. (Same change merged via PR #2 in `apigee-apim`.)
- `templates/apim-repo/sharedflows/sf-mtls-cert-binding-v1/.../normalize-fingerprints.js`
  - Double quotes and the `"use strict"` function form, to clear `apigeelint` errors. (Same change merged via PR #2.)

## 5. Known issues and open items

1. **PR #3 in `apigee-apim`** (`portal/order-management-v1`) was created before the product fix. Its `products/order-management-v1-product.json` probably still has the old single-configuration shape. Regenerate that file (or re-run the commit step) before merging.
2. **Stale data from mock mode.** The `order-management` dev request was copied from the mock database with status `DEPLOYED_DEV`. The live run created a new request (`7a3cd74c-…`), which is the real one. The old request should be marked or removed.
3. **Confluence and e-mail are still mocked.** Steps 6 and 7 are not done.
4. **Two Apigee environments are the same.** `dev` and `sandbox` both point at `eval`.
5. **Runtime account not used for keys.** `apigee-proxy-runtime` has no key on purpose (Apigee uses it as an identity).
6. **Unexplained test count change.** Backend tests went from 14 to 13 after the go-live copy. Test files did not change; the sample documents did. Not investigated.
7. **Docker stack is in mock mode.** Its settings come from `docker-compose.yml`, not from `services/portal-api/.env`. The live API currently runs locally, and the Docker API and web containers are stopped.
8. **Jenkins built-in node and extra job.** A job named `apigee-deploy-kvm` was running on the controller earlier. It is not part of this project. Its owner is unknown and it was left alone.

## 6. Security notes

- The Jenkins agent connection secret was printed once in a chat transcript during debugging. **Rotate it**: delete node `wsl-apigee` in Jenkins, create it again, and restart the agent with the new secret.
- Jenkins has a global credential `apigee-sa-key` holding a Google key file. It is not used by the portal. Review it and remove it if it is not needed.
- A Google key for `apigee-deployer` is stored in `C:\secure\apigee-deployer.json`, and one for `portal-api` in `C:\secure\portal-api.json`. Keep them out of the repo and rotate them on a schedule.
- A key file also sits on the Desktop (`integral-surfer-514306-r6-…json`). Check which account it belongs to, then move or delete it.
- The GitHub token for Jenkins and the `portal-api` settings are in `.env` only.

## 7. How to run it (for the next session and for teammates)

Prerequisites: Docker Desktop running; PostgreSQL reachable on 5432 (the Docker database container); Jenkins running on 8080 with agent `wsl-apigee` connected.

Live mode (local API):
```powershell
docker compose stop portal-api portal-web        # frees port 4000
cd services\portal-api ; npm run dev             # live API on :4000
cd apps\portal-web ; npm run dev                 # UI on :5173
npm run preflight                                # from services\portal-api; must show "No failures"
```

Platform artifacts (only after changing `templates/apim-repo`):
```powershell
cd services\portal-api
npm run bootstrap:apim                  # Phase 1: commit to portal/bootstrap, open PR into develop, create Jenkins jobs
# review and MERGE the pull request, then:
npm run bootstrap:apim -- --deploy      # Phase 2: deploy platform proxy and shared flows through Jenkins
```

Per-API provisioning: approver assigns the design to a developer → developer prefills, validates and submits →
reviewer approves → the provisioning run goes through the 14 steps (see `services/portal-api/src/modules/provisioning/devRequest.workflow.ts`).

Docker stack (mock mode, for demos): `docker compose up -d` → http://localhost:8081.

## 8. Lessons from this session (for teammates)

- Start PostgreSQL before the API. The API exits if it cannot reach the database.
- Set `PGDATA_DIR` in the same shell that starts the embedded database, or the database is created in the wrong folder with the wrong encoding.
- On Windows, use `gcloud.cmd` (not `gcloud`) when the PowerShell execution policy blocks scripts.
- Jenkins security settings such as the "Jenkins URL" and the built-in node's executors affect how jobs run. Check them before debugging pipeline code.
- Read the Jenkins console log (`.../<build>/consoleText`) before changing code; most failures so far were in the environment, not the code.
