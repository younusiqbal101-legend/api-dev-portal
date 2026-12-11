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
| `apigee-proxy-runtime` | Proxies at runtime (`APIGEE_PROXY_SERVICE_ACCOUNT`) | `roles/logging.logWriter`, plus `roles/run.invoker` for Cloud Run backends |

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
* a **ServerTlsPolicy** with `clientValidationMode: REJECT_INVALID`
* a Certificate Manager **TrustConfig** named `apigee-<env>-partners`
* custom request headers `X-Client-Cert-Present: {client_cert_present}` and `X-Client-Cert-Hash: {client_cert_sha256_fingerprint}`

The `apigee-truststore` pipeline keeps the TrustConfig up to date with every approved partner certificate. Internal-only rollouts can postpone this step.

**One branch for all partner certificates.** The portal keeps every partner certificate on `GITHUB_TRUSTSTORE_BRANCH` (default `portal/truststore`). Before each change it merges the base branch into it, writes the complete set of the environment from the portal database (every live partner app; during a renewal also the new certificate; deleted apps removed), opens or updates a PR to the base branch and runs `apigee-truststore` on that branch. Files the portal does not manage (other names, `ca/` anchors) are left alone. Allow the portal's token to push to this branch like the other `portal/*` branches.

* Check or restore the trust store at any time: `npm run truststore:sync` lists what each environment should trust (read-only); `npm run truststore:sync -- --apply` commits it and rebuilds the TrustConfig (a cloud change – run it deliberately). Run `--apply` once after upgrading from a version that used one branch per onboarding.
* After `npm run bootstrap:apim` the job uses the improved `ci/Jenkinsfile.truststore` (validates every certificate, warns on expired ones, refuses an empty trust config). The portal works with the old Jenkinsfile too.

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
| Plugins | Pipeline, Pipeline: Groovy, Git (4.8+), Credentials Binding, Folders, Timestamper (all standard); **Git Parameter** (optional, gives the branch dropdown in the manual `…-branch` jobs) |
| Folder | Create a Folder item **`apigee`** (`JENKINS_FOLDER`) |
| Bot user | e.g. `portal-bot`, with an **API token** (`JENKINS_USER`, `JENKINS_API_TOKEN`) |
| Permissions (bot, on folder `apigee`) | Job: Create, Configure, Build, Read, Discover; Overall: Read |
| Credentials | `apigee-deployer-sa` (Secret file: key of apigee-deployer), `apigee-network-sa` (Secret file), `github-apim` (Username + token) |
| Agent | Label **`apigee`** with `gcloud`, `jq`, `zip`, `curl`, `openssl`, Node 18+ (`npx apigeelint`) and outbound HTTPS to `apigee.googleapis.com` and npm |
| Jenkins URL | *Manage Jenkins → System → Jenkins URL* set correctly (the portal tolerates internal/external host differences) |
| Network | The portal must reach `JENKINS_URL`; Jenkins must reach GitHub and Google APIs |
| Global properties | *Manage Jenkins → System → Global properties → Environment variables*: `APIGEE_PROD_ENV` (set once production is known; until then the `…-prod` jobs refuse to run). Optional: `APIGEE_PROD_ORG`, `APIGEE_PROD_CREDENTIALS_ID`, `APIGEE_PROD_PROXY_SERVICE_ACCOUNT`, `APIGEE_PROD_APPROVERS` – see Guide 09 |

---

## 7. Bootstrap: pipelines and platform artifacts (one-time)

With Apigee, GitHub and Jenkins green in preflight:

```bash
cd services/portal-api
npm run bootstrap:apim              # commit templates/apim-repo to branch portal/bootstrap, open PR, create Jenkins jobs
# review and MERGE the pull request into develop
npm run bootstrap:apim -- --deploy  # deploy oauth-token-v1, sf-mtls-cert-binding-v1, sf-logging-v1 to dev and sandbox
npm run preflight                   # Apigee check should now be OK (no missing platform artifacts)
```

Options: `--envs dev,sandbox` and `--branch <branch>`. Re-running is safe.

**Certificate renewal (consumer self-service).** Partners renew their client certificate with an overlap: for a while the app accepts the old and the new certificate. This needs the version of `sf-mtls-cert-binding-v1` that accepts a list of fingerprints. If you bootstrapped before it existed, run `npm run bootstrap:apim` again, merge the PR and run `npm run bootstrap:apim -- --deploy` (dev and sandbox), then set `APIGEE_CERT_BINDING_MULTI=true` in `.env` and restart the API. Until then Security can only reject renewal requests.

**Already bootstrapped before the manual release pipelines existed?** Run `npm run bootstrap:apim` again. It opens a PR that adds `ci/Jenkinsfile.release-prod`, `ci/Jenkinsfile.release-branch` and `ci/scripts/apigee-deploy.sh`; merge it into **both** `develop` and the default branch. The `…-prod` / `…-branch` jobs are created or refreshed at the next provisioning of each proxy.

---

## 8. Confluence

| Edition | `CONFLUENCE_BASE_URL` | `CONFLUENCE_AUTH` | Credentials |
|---|---|---|---|
| Cloud | `https://<site>.atlassian.net/wiki` | `basic` | `CONFLUENCE_USER` = account e-mail, `CONFLUENCE_API_TOKEN` = API token from id.atlassian.com |
| Data Center / Server | `https://confluence.company.com` | `bearer` | `CONFLUENCE_API_TOKEN` = personal access token |

* Space (`CONFLUENCE_SPACE_KEY`): the technical user needs *View*, *Add page* and *Edit page*.
* Parent page (`CONFLUENCE_PARENT_PAGE_ID`): open the page → *… → Page information*; the id is in the URL.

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
JENKINS_GIT_CREDENTIALS_ID=github-apim

CONFLUENCE_BASE_URL=https://acme.atlassian.net/wiki
CONFLUENCE_AUTH=basic
CONFLUENCE_USER=api-portal-bot@company.com
CONFLUENCE_API_TOKEN=<from Secret Manager>
CONFLUENCE_SPACE_KEY=APIDESIGN
CONFLUENCE_PARENT_PAGE_ID=123456789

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
| Approved design published to Confluence | Confluence: page tree with Northbound, Mediation pages, Southbound |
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
| Partner gets TLS handshake errors after another partner was onboarded | Old portal version: trust config rebuilt from one onboarding branch | Upgrade, then `npm run truststore:sync -- --apply` (section 4.4) |
| *Branch portal/truststore has a merge conflict* | Someone changed `truststore/` on the base branch and the branch | Resolve the conflict in GitHub, then **Retry** the provisioning |

---

## 14. Before production use
- [ ] Remove or disable the seeded demo users (`*@example.com`) and create real users, or connect SSO
- [ ] **SSO (OIDC)**: connect the corporate identity provider (Azure AD / Okta / Google) and map groups to roles. The portal currently uses local login (backlog US-1301).
- [ ] Rotate all tokens; secrets only in Secret Manager
- [ ] Cloud SQL backups and point-in-time recovery; restore test
- [ ] Alerting on failed provisioning runs and on Integration Health failures
- [ ] Penetration test
