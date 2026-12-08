# Session notes – 2026-12-06 to 12-08: development environment moved to a GCP VM (live)

Follows `2026-12-04-windows-live-setup.md`. Development moves off the Windows laptop to a Compute Engine VM.
**No secret values are recorded here.**

**Status 2026-12-08: setup complete.** Portal runs live on the VM (nothing mocked); preflight has no failures; live end-to-end test
from design to deployment in `eval` succeeded. Code is edited with VS Code Remote-SSH and pushed to GitHub from the VM.

## 1. The VM

| Item | Value |
|---|---|
| VM | `apigee-developer-portal-vm`, project `integral-surfer-514306-r6`, zone `asia-south1-a` |
| Size | e2-standard-4 (4 vCPU, 16 GB RAM), 50 GB boot disk (resized from e2-small / 30 GB) |
| OS | Ubuntu 24.04 LTS |
| Who logs in | **any Google account** with SSH access (each gets its own Linux user, e.g. `user`, `younusiqbal_tech101`, `ashrafiqbal9942`); these have sudo |
| Portal owner | shared service user **`devportal`** (home `/srv/devportal`, chmod 700). No password. Sudo **only** for `systemctl start postgresql|jenkins|jenkins-agent|mailpit` (`/etc/sudoers.d/devportal`). SSH login with key (VS Code). |
| VM service account | **`portal-api@integral-surfer-514306-r6.iam.gserviceaccount.com`**, scope `cloud-platform` (attached 12-07; roles apigee.developerAdmin, apigee.apiAdminV2, secretmanager.admin). No key file on disk. Note: every process on the VM, incl. Jenkins builds, can use this identity. |
| Backups | daily snapshot schedule `default-schedule-1` on the boot disk |

## 2. What is installed

git 2.43, Node 22.23 / npm 10.9, PostgreSQL 16.16 (PGDG), OpenJDK 21, Jenkins LTS 2.580.3, Google Cloud SDK 592, Mailpit (test mail catcher).
Everything listens on **127.0.0.1 only**: portal API 4000, web 5173, PostgreSQL 5432, Jenkins 8080, Mailpit SMTP 1025 / web 8025.

Jenkins apt repo must use the **2026 signing key** (`https://pkg.jenkins.io/debian-stable/jenkins.io-2026.key`); the 2023 key expired
on 2026-03-26 and gives "no installation candidate".

## 3. Code, database, configuration

- Repo at **`/srv/devportal/api-dev-portal`**, owned by `devportal` (`core.autocrlf=false`; git identity "Younus Iqbal" by default,
  override per commit with `git -c user.name=… -c user.email=…`). Backend: lint OK, 37/37 tests pass. Frontend: `tsc --noEmit` OK.
- Git remote `git@github.com:younusiqbal101-legend/api-dev-portal.git` with a **deploy key** (`/srv/devportal/.ssh/github_api_dev_portal`,
  write access to this repo only; GitHub → repo Settings → Deploy keys → `devportal-vm`). Remove the key on GitHub if VM access must be revoked.
- Database `devportal` (UTF8), role `portal` with a generated password (only in `.env`).
- **Data restored from the laptop backup** `devportal-data-2026-12-06.sql` after `npm run migrate` (4 migrations); `npm run seed` was
  **not** run. Row counts match the counts file for all 18 tables (7 designs, 5 dev requests, 8 users, 1 ruleset, 130 audit rows …).
  Backup files in **`/srv/devportal/devportal-backup/`** (chmod 600/700; contain e-mails and password hashes – never commit).
- **`.env` = `/srv/devportal/api-dev-portal/services/portal-api/.env`** (chmod 600, owner `devportal`). Live settings:
  `INTEGRATIONS_MODE=live`, `MOCK_INTEGRATIONS=` (empty), `APIGEE_ORG=integral-surfer-514306-r6`, `APIGEE_DEV_ENV`/`APIGEE_SANDBOX_ENV=eval`,
  `APIGEE_HOSTNAME_DEV`/`_SANDBOX=8.233.80.254.nip.io`, `APIGEE_PROXY_SERVICE_ACCOUNT=apigee-proxy-runtime@…`, `GOOGLE_APPLICATION_CREDENTIALS=` (empty, VM SA used),
  `GITHUB_APIM_OWNER=younusiqbal101-legend`, `GITHUB_APIM_REPO=apigee-apim`, `GITHUB_APIM_BASE_BRANCH=develop`,
  `JENKINS_URL=http://localhost:8080`, `JENKINS_USER=portal-bot`, `JENKINS_FOLDER=apigee`, `JENKINS_GIT_CREDENTIALS_ID=github-apim`,
  Confluence space `AD` (parent page not set), SMTP → Mailpit `127.0.0.1:1025`, `MAIL_FROM=api-portal@devportal.local`, `PORTAL_BASE_URL=http://localhost:5173`.
  Secrets set by the user (names only): `JWT_SECRET` (new), `DATABASE_URL`, `GITHUB_TOKEN` (new fine-grained token, apigee-apim only), `JENKINS_API_TOKEN`, `CONFLUENCE_API_TOKEN`.
- View safely: `awk -F= '/^[A-Z0-9_]+=/{printf "%-30s %s\n",$1,(length($0)>length($1)+1?"set":"EMPTY")}' .env` (names, set/empty only).

## 4. Jenkins (fresh on the VM, configured 12-07/08)

- Admin user (personal), **Jenkins URL `http://localhost:8080/`**, built-in node 0 executors, Project-based Matrix Authorization.
- Bot **`portal-bot`**: Overall/Read; on folder `apigee`: Job Build, Configure, Create, Discover, Read. API token in `.env`.
- Folder **`apigee`** credentials: `github-apim` (username `younusiqbal101-legend` + new GitHub token), `apigee-deployer-sa` (secret file).
  `apigee-network-sa` **not created** – the `apigee-network` service account does not exist (only needed for the partner-mTLS truststore pipeline).
- Agent **`vm-apigee`** (label `apigee`, 2 executors, WebSocket) as Linux user **`jenkins-agent`** (`/home/jenkins-agent`), systemd service
  `jenkins-agent` (`CLOUDSDK_CONFIG=/home/jenkins-agent/gcloud-config`, secret in `/home/jenkins-agent/secret`, chmod 600).
  Deviation from the original plan: systemd instead of a tmux window, so it survives reboots.
- **Bootstrap 12-08** (`npm run bootstrap:apim`, no `--deploy`): jobs `apigee-sharedflow-sf-mtls-cert-binding-v1`, `apigee-sharedflow-sf-logging-v1`,
  `apigee-proxy-oauth-token-v1`, `apigee-truststore` created. It committed onto the **stale** branch `portal/bootstrap` (from 12-01) and opened
  **PR #8**. Diff check: templates identical to `develop` (PR #6 fixes present); the PR only looks like it deletes `order-management-v1`
  files because the branch predates them. **PR #8 is redundant → close without merging, delete `portal/bootstrap`.**
  Job parameter `BRANCH` default changed from `portal/bootstrap` to **`develop`** in all four jobs.
- Preflight 12-08 (live, nothing mocked): **No failures**; only warning: `CONFLUENCE_PARENT_PAGE_ID` not set.
- **Live end-to-end test 12-08: succeeded** – design → approval → development request → provisioning → deployment to `eval`, all from the VM.

## 5. Working with it

### Editing code: VS Code Remote-SSH (as `devportal`)
Laptop `C:\Users\<you>\.ssh\config` (file must be readable only by you + SYSTEM; fix with `icacls … /inheritance:r /grant:r "<you>:F" "SYSTEM:F"`):
```
Host devportal-vm
    HostName apigee-developer-portal-vm
    User devportal
    IdentityFile ~/.ssh/devportal_vm
    ProxyCommand gcloud.cmd compute start-iap-tunnel apigee-developer-portal-vm 22 --listen-on-stdin --project=integral-surfer-514306-r6 --zone=asia-south1-a --verbosity=warning
    LocalForward 5173 localhost:5173
    LocalForward 18080 localhost:8080
    LocalForward 8025 localhost:8025
```
VS Code: F1 → *Remote-SSH: Connect to Host* → `devportal-vm` → open folder `/srv/devportal/api-dev-portal`. The connection also forwards the
ports → portal http://localhost:5173, Jenkins http://localhost:18080, test mails http://localhost:8025. Public keys allowed to log in as
`devportal`: `/srv/devportal/.ssh/authorized_keys`.

Workflow: `git checkout -b feature/<name>` → edit/save (Vite and `tsx watch` reload automatically) → `npm run lint && npm test` (portal-api),
`npx tsc --noEmit` (portal-web) → commit → `git push -u origin feature/<name>` → PR on GitHub.

### Commands on the VM

| Command | What it does |
|---|---|
| `devportal-start` | starts postgresql/jenkins/jenkins-agent/mailpit if needed, then tmux session `portal` as `devportal` (windows `api`, `web`); safe to re-run; works as `devportal` and from personal accounts. **Run once after every VM restart.** |
| `devportal-attach` | watch the API/web logs (detach `Ctrl+b d`, next window `Ctrl+b n`) |
| `devportal-shell` | (from a personal account) shell as `devportal` in the repo |

Restart the `api` window after any `.env` change: `tmux send-keys -t portal:api C-c; sleep 3; tmux send-keys -t portal:api 'npm run dev' C-m` (as `devportal`).

Admin tasks needing sudo (install, stop services, firewall …): personal account, e.g.
`gcloud compute ssh apigee-developer-portal-vm --project integral-surfer-514306-r6 --zone asia-south1-a --tunnel-through-iap`.

## 6. Lessons

- **Do not use Cloud Shell Web Preview for the portal.** Login succeeds but the session is not kept (logged out on reload, empty pages).
  The tunnel must start on the machine where the browser runs (the laptop).
- `gcloud compute ssh` without `user@` logs in as a Linux user derived from the Google/Windows account – hence the shared `devportal` user.
- tmux sessions do not survive a VM restart → `devportal-start`.
- `nano .env` in the repo root opens a new empty file; the real one is `services/portal-api/.env`.
- Windows OpenSSH rejects `~/.ssh/config` or keys created from an administrator shell ("Bad owner or permissions") → `icacls` as above.
- Browser SSH "Upload file" can fail with "SSH authentication has failed"; a fresh SSH window worked. Files uploaded to Cloud Shell are on a different machine.
- `npm run bootstrap:apim` commits onto an existing `portal/bootstrap` branch even if it is stale → check the PR diff against `develop` before merging.
- Pino request logs in tmux wrap; read them with `tmux capture-pane -p -J … | jq -R 'fromjson?'`.

## 7. Open items

1. **Close PR #8** in `apigee-apim` (no merge) and delete `portal/bootstrap`; also old `portal/bootstrap-3`.
2. **Test API from the 12-08 end-to-end test:** review its pull request in `apigee-apim` (`portal/<proxy>` → `develop`); if it was only a test,
   undeploy/remove the proxy, product, app and its secret (`apigee-dev-<app>-secret`) in `eval`, and the Confluence pages in space `AD`.
3. `products/order-management-v1-product.json` on `develop` may still have the old single-configuration shape (12-01 notes, item 1) – check before redeploying order-management.
4. **Repo visibility:** the clone of `api-dev-portal` over HTTPS worked without credentials – check it is still **private** on GitHub.
5. Optional: `CONFLUENCE_PARENT_PAGE_ID`; `ANTHROPIC_API_KEY` (AI analyzer); `apigee-network` SA + `apigee-network-sa` credential before partner mTLS onboarding.
6. npm audit reports vulnerabilities (backend 10, frontend 6; e.g. multer 1.x) – review separately.
7. Old items still apply: revoke the old laptop GitHub token (if not done), rotate/clean up key files on the Windows machines, `eval` used for both dev and sandbox, SSO (US-1301).
