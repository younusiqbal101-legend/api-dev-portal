# Guide 16 – Configuration, environments & secrets: what each role does

This is the hands-on manual for framework F7: every environment's configuration in git, nothing deployed while something is missing, no secrets in git, and no hidden changes in Apigee. Find your role in the table and follow your section. How it works inside is in [Guide 15](15-config-environments-framework.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Security | SECURITY | [1](#1-security-security) | **accountable**: secret handling, rotation policy, secret findings |
| Operations / SRE | OPS | [2](#2-operations--sre-ops) | environment matrix, drift checks, resolving drift, configuration of shared items |
| API developer | DEVELOPER | [3](#3-api-developer-developer) | property sets, target servers and KVMs of your API, per environment |
| Architect | ARCHITECT | [4](#4-architect-architect) | what goes where (property set, KVM, product attribute); same rights as OPS |
| Development reviewer | REVIEWER | [5](#5-development-reviewer-reviewer) | check configuration at G2 |
| API product owner | PRODUCT_OWNER | [6](#6-api-product-owner-product_owner) | see whether your API is configured for the next environment |
| Tester | – | [7](#7-tester) | prove the check and the drift check in non-production |
| DevOps / release manager | Jenkins (+ OPS or ARCHITECT) | [8](#8-devops-and-release-manager) | jobs, production runs, the emergency bypass |
| Portal administrator | ADMIN | [9](#9-portal-administrator-admin) | roles, setup |

**Words used in this guide**

* **Environment configuration**: everything that differs between environments: **target servers** (backend host, port, TLS), **KVMs** (values read at runtime, secrets) and **property sets** (simple settings). It lives in the APIM repo, one folder per environment: `targetservers/<env>/`, `kvms/<env>/`, `propertysets/<env>/` (`prod` for production).
* **Property set**: a list of `key=value` settings per environment that a proxy reads as `propertyset.<name>.<key>`. Never secrets.
* **Secret Manager reference**: `projects/<project>/secrets/<name>/versions/<n|latest>`. Git and the portal hold only this reference; the pipeline reads the value at deploy time.
* **`CHANGE-ME`**: a value nobody has filled in yet. Nothing that contains it is deployed.
* **Completeness check**: before a proxy is deployed to an environment, the pipeline checks that every target server, KVM (and key) and property set the proxy uses exists there. Missing → the deployment stops before anything changes.
* **Drift**: a difference between git and what is live in Apigee (e.g. a change made in the console). The **drift check** finds it; each finding is **reverted**, **brought into git** or **accepted**.

Everything is in the menu group **Configuration & environments**: **Environments**, **API configuration**, **Drift check**, **Secrets**.

---

## 1. Security (SECURITY)

You are accountable for secrets in configuration. Secrets are only ever Secret Manager references; you never see or paste a secret value in the portal.

### 1.1 Rotation policy (once per environment)

1. **Configuration → Environments** → **Edit** on the environment.
2. **Secret rotation policy (days)**: maximum age of a secret version (default 180). Only you can change it; OPS cannot.
3. Save. The Secrets page and the next drift check use the new value.

### 1.2 New secret references

You receive a notification for every configuration change that contains a Secret Manager reference (developer or OPS saved it). For each:

1. Open the change (link in the notification): **Secret references** lists the references, never values.
2. Check: the secret belongs to the right project and team, the Apigee deployer service account (not people) has `secretmanager.versions.access` on it, production references point to production secrets.
3. Production: approve the pull request only when this is right. Something wrong → comment on the PR and ask the developer for a new change.

### 1.3 Secrets page and rotation

1. **Configuration → Secrets** → environment: every reference, which KVM entries use it, *exists*, state, created, age. the age turns red with **rotate** when the version is older than the policy; state **missing** or not `ENABLED` = the reference does not resolve or the version is disabled.
2. Rotation: the owning team adds a new version in Secret Manager.
   * Reference ends with `versions/latest`: ask OPS / the developer to apply the KVM again (non-production: the API configuration, **Commit and apply**; production: `release-prod/apigee-kvm-<name>`).
   * Fixed version: the developer changes the reference in **API configuration** (3.3).
3. Disable the old version only after the new one is deployed everywhere.

### 1.4 Secret findings in the drift check

**Configuration → Drift check** → latest run → findings of kind *Secret*:

| Finding | Do |
|---|---|
| `SECRET_MISSING` | The KVM would deploy without its value. Find the owner; create the secret / enable the version, or have the reference fixed. Resolve as **Accept** only with a reason (e.g. secret moved, change on its way). |
| `SECRET_OLD` | Rotate (1.3). Accept with a reason if an exception is agreed (with its date). |

You can also run a drift check (**Run drift check**) and accept secret findings yourself.

### 1.5 Review regularly

* Who can change production in the Apigee console (it should be nobody but the pipeline service account; Guide 15, 10.1).
* Accepted findings (status *Accepted* in the latest run of each environment): are the reasons still true?

---

## 2. Operations / SRE (OPS)

### 2.1 Environment matrix (once, then on change)

1. **Configuration → Environments**: each environment with stage, org / Apigee environment (*exists* or not), config folder, environment groups and hostnames (read live), region / owner, secret policy, last drift check, open findings.
2. **Edit**: **Stage** (dev, test, uat, staging, prod …), **Region**, **Owner team**, **Description**, **Daily drift check** on/off. Save. If someone else saved in the meantime you get *changed by someone else* – reload and edit again.
3. An environment is missing? It comes from the portal settings (`APIGEE_NONPROD_ENVS`, `APIGEE_PROD_ENV`): ask the administrator.

### 2.2 Drift check

1. **Configuration → Drift check** → pick the environment → **Run drift check** (the daily check runs by itself when it is on).
2. Wait until the run is **SUCCEEDED**; open it. Findings are sorted by severity. They name items, fields and keys only, never values.
3. You are notified of new **HIGH** findings after the daily check.

### 2.3 Resolve each finding

Open a finding → **Resolve** → choose:

| Choose | When | What happens |
|---|---|---|
| **Revert (apply git)** | Somebody changed or deleted something in the console and git is right | The pipeline applies the file from git again (extra KVM entries are removed), then reads it back. Not offered in production: production is fixed with the `release-prod` jobs. |
| **Bring into git** | The console change is right and should be kept (target servers and property sets only) | The live definition is committed on `portal/config-drift-<env>` with a pull request. Review and merge it. |
| **Accept** | Known and agreed (e.g. an item used by something outside the portal, a portal branch not merged yet) | Needs a reason. Stays accepted in the next runs while the same finding appears. |

The finding shows **RESOLVING** while its change runs, then **RESOLVED**; if the change fails it is **OPEN** again – open the change (link) and **Retry** or choose another action.

Typical first-run findings and the usual choice:

| Finding | Usual choice |
|---|---|
| Target server / KVM *extra in Apigee* (created before F7) | Bring into git (target server) or accept (shared KVM with a reason); then the owning API's developer adds it to its configuration |
| *Different* after a console fix during an incident | Bring into git if the fix stays, otherwise revert |
| *Missing in Apigee* | Revert (creates it) |
| *Placeholder in git* | Not drift: the developer has to fill the value (3.3) |
| *Flow hook different* | Agree with the architect; deploy the F5 settings again (Guide 14, 2.3) |

### 2.4 Configuration of an API

You can make the same changes as a developer (3.3), e.g. a backend host move across many APIs. Coordinate with the API's developer.

### 2.5 Before a release to a new environment

**Configuration → API configuration** → the API → the environment: **Completeness** must be all green (`OK`, `PLATFORM`, or the warning `NOT_IN_GIT`). Otherwise the proxy deployment will stop.

---

## 3. API developer (DEVELOPER)

### 3.1 Decide where a setting goes

| Setting | Put it in |
|---|---|
| Backend host, port, TLS | Target server |
| Password, API key, client secret, certificate key | KVM entry marked **Secret** → Secret Manager reference |
| Timeout, feature switch, URL, page size … that differs per environment | **Property set** |
| Value that must change without redeploy, or shared by several APIs | KVM (plain entry) |
| Setting per product or consumer | Product / app attribute (ask the product owner) |

Unsure → ask the architect (4). The rule is in [05 – Development guidelines](../05-development-guidelines.md).

### 3.2 Development request

1. **Target & KVM** tab: target server and KVMs as before. A target server or KVM that **already exists** (reused) must exist in dev, otherwise provisioning stops at VALIDATE and tells you which one.
2. **Property sets (F7)**: **Add property set** → name (letters, digits, `_`, e.g. `customer_core`) → keys and the **dev** values. Keys that look like secrets (`password`, `token`, `apiKey` …) are refused: use a KVM secret.
3. In the proxy, read them as `propertyset.customer_core.timeout.ms` (AssignVariable `<Ref>` or JavaScript `context.getVariable`).
4. After generation the repository has `propertysets/dev/<name>.properties` with your values and `CHANGE-ME` files for the other environments and `prod`. Provisioning deploys the property sets to dev before the proxy; the proxy's dev job runs the completeness check.

### 3.3 Fill each environment (before the API goes there)

1. **Configuration → API configuration** → your API.
2. One tab per environment. **Completeness (same check as the pipeline)** shows every item the proxy uses and its status:

   | Status | Meaning | Action |
   |---|---|---|
   | `OK` | file complete (and live) | – |
   | `PLATFORM` | platform KVM (errors, traffic, observability) | – |
   | `NOT_IN_GIT` | live, but not in git | Add it in the editor so it is under control (warning, does not block) |
   | `NOT_LIVE` | file fine, not deployed yet | Commit and apply (non-prod) / run the `release-prod` job (prod) |
   | `PLACEHOLDER` | file has `CHANGE-ME` | Fill the value |
   | `MISSING` | no file, not live | Add it in the editor |
   | `MISSING_KEYS` | file lacks a key the proxy reads | Add the key |

3. In the editor: **Target server** (host name only, port, TLS, key alias / truststore for mutual TLS), **KVM** entries (**Add entry**; a secret entry takes a **Secret Manager reference** – ask Security / the owning team to create the secret first), **Property set** keys (**Add key**).
4. **APIM task / ticket** and **Comment**, then:
   * non-production: **Commit and apply to <env>** – commit + PR, the pipeline applies the items and reads them back. Merge the PR afterwards (otherwise the next drift check reports it).
   * production: **Commit for production** – commit + PR. After the PR is approved and merged, the release manager runs the listed `release-prod` jobs (8.2).
5. **Configuration changes** at the bottom lists your changes; open one to see steps, PR, build, files (secrets as references) and the read-back. **FAILED** → read the step error, fix, **Retry** (or a new change).

The portal refuses: `CHANGE-ME`, a secret value instead of a reference, secret-looking plain keys, `http`/non-TLS backends, `localhost` / `example.com` in production, items that are not your API's. A reference to a secret that does not exist is refused too.

### 3.4 Pipeline says the configuration is incomplete

The proxy build stops with *Configuration for '<env>' is incomplete* (stage *Configuration check*) or, in a `release-prod` / `release-nonprod` release, *configuration of <env> is incomplete … Nothing was deployed*, above a table of items and their status. Fix them in **API configuration** for that environment (3.3), then run the build again.

### 3.5 Existing APIs (before F7)

Open **API configuration** for the API: items configured by hand show `NOT_IN_GIT`; add them in the editor per environment. Property sets need a new development request version (regenerate) or a manual file in `propertysets/<env>/`.

---

## 4. Architect (ARCHITECT)

* Own the rule *what goes where* ([05](../05-development-guidelines.md) § Configuration per environment; Guide 15, 2.1). Consulted by developers when unsure.
* You have the same rights as OPS: environment matrix, drift checks and resolution, configuration changes.
* Agree with OPS which environments have the daily drift check and who handles findings.
* With Security: production console access read-only for people (Guide 15, 10.1).
* Watch accepted findings and `NOT_IN_GIT` items: they are the debt to clear.

---

## 5. Development reviewer (REVIEWER)

At G2 (development review), in addition to your checklist:

| Check | Where |
|---|---|
| No secret in the request, the bundle or a property set; secrets are KVM secret entries | development request, repository |
| Settings that differ per environment are in a property set / KVM / target server, not hard-coded in the proxy | proxy code |
| Property set names and keys follow the rule; no secret-like keys | Property sets (F7) |
| Reused target servers / KVMs exist in dev | provisioning VALIDATE step |
| For the next environment: **API configuration** shows no `MISSING` / `PLACEHOLDER` / `MISSING_KEYS` | Configuration → API configuration |
| Production configuration PR: hosts, TLS, references point to production | the PR |

You can read every configuration page; you cannot change configuration.

---

## 6. API product owner (PRODUCT_OWNER)

* **Configuration → API configuration** → your API → environment: all green means the API can be deployed there. Red items are your developer's to fix.
* Product / consumer specific settings belong in product or app attributes, not in environment configuration.

---

## 7. Tester

In a non-production environment:

| Test | Expect |
|---|---|
| Proxy uses a property set that has `CHANGE-ME` for the environment, run its job | Build fails at *Configuration check*, status `PLACEHOLDER`, nothing deployed |
| Remove a KVM key the proxy reads from the file (branch), deploy | `MISSING_KEYS`, nothing deployed |
| API configuration: change a property set value, **Commit and apply** | Change SUCCEEDED; read-back matches; proxy returns the new behaviour without redeploy |
| Change a target server port in the console, run the drift check | Finding *Different* (port); **Revert** puts git's value back; next run clean |
| Create a KVM entry in the console in a KVM that is in git | Finding *extra in Apigee*; **Revert** removes it |
| Accept a finding with a reason, run the check again | Still accepted |
| Try to save a plain KVM entry `password=…` or a property key `token` | Refused |
| SECURITY: rotation policy 1 day, run the drift check | `SECRET_OLD` findings; Security notified |

Ask OPS for the console changes; never test drift in production.

---

## 8. DevOps and release manager

### 8.1 One-time setup

1. `npm run bootstrap:apim` → merge the PR (`ci/scripts/config-check.js`, `ci/Jenkinsfile.config`, `ci/Jenkinsfile.propertyset`, updated deploy script and Jenkinsfiles); it creates `apigee-config-platform`.
2. Jenkins agents: Node 18 or later.
3. IAM: Guide 15, 10.1 (portal read access, Secret Manager metadata, deployer rights for resource files).

### 8.2 Production run of a configuration change

1. The change shows **Waiting for the production run** with the job list.
2. After the PR is merged, run in this order: `release-prod/apigee-targetserver-<name>` → `release-prod/apigee-kvm-<name>` → `release-prod/apigee-propertyset-<name>` → then the proxy's `release-prod/apigee-proxy-<proxy>` (only if the proxy changes too).
3. Every proxy release (`release-prod`, `release-nonprod`) checks the environment's configuration first; when it stops, the build log lists the missing items – send it to the developer.

### 8.3 Emergency bypass

`SKIP_CONFIG_CHECK=true` on the agent skips the check (logged as a warning). Only with an approved change ticket, and remove it right after.

### 8.4 `apigee-config-platform` (non-production)

Run by the portal. By hand: `CONFIG_SCOPE=check` reports the environment's configuration (missing in Apigee, placeholders); `CONFIG_SCOPE=targetserver:a,kvm:b,propertyset:c` applies those items from the selected branch. Refuses production.

---

## 9. Portal administrator (ADMIN)

* OPS, SECURITY, ARCHITECT, DEVELOPER roles assigned (Admin → Users & Roles).
* Setup checklist with OPS and the architect: Guide 15, section 10.
* **Admin → Integration Health → Configuration (F7)** warns when the portal cannot read target servers / KVMs / property sets, or when the last drift checks failed or have open HIGH findings.

Administrators pass every role check; still follow segregation of duties (Security owns the rotation policy).

---

## 10. Common scenarios

| Scenario | Who | Steps |
|---|---|---|
| New API with environment specific settings | DEV → REVIEWER | property sets in the request (3.2) · G2 check (5) |
| API goes to the next environment | DEV → OPS | fill the environment (3.3) · all green (2.5) · deploy |
| Backend moves to a new host | DEV or OPS | API configuration → target server → commit (3.3); production via `release-prod` (8.2) |
| Password changed | Owning team → SEC → DEV/OPS | new secret version · re-apply the KVM or change the reference (1.3) |
| Someone changed production in the console | OPS → SEC | drift check shows it (when production is readable) · fix via a change + `release-prod` job · review console access (1.5) |
| Pipeline: *configuration … is incomplete* | DEV | 3.4 |
| Secret too old | SEC | 1.3, 1.4 |

## 11. First pilot (end to end)

1. ADMIN: roles assigned; setup done (Guide 15, 10).
2. OPS: environment matrix filled (2.1); SECURITY: rotation policy (1.1).
3. OPS: drift check on the first non-production environment; resolve or accept every finding (2.3).
4. DEV: one existing API – API configuration, clear `NOT_IN_GIT` and placeholders for the environment (3.5).
5. DEV: one new development request with a property set (3.2); deploy to dev.
6. TEST: section 7.
7. DEV + release manager: production configuration of the pilot API (3.3, 8.2).
8. OPS: daily drift check on; review findings for a week.

## 12. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| *Configuration for '<env>' is incomplete* / *… Nothing was deployed* | Items missing / placeholders for that environment: 3.3, 3.4. |
| Check fails with *HTTP 401/403* reading Apigee | The deployer token cannot read target servers / KVMs / resource files. Check its role (Guide 15, 10.1). The check fails closed on purpose. |
| `node: not found` / `fetch is not defined` in the check | Node 18+ on the agent (8.1). |
| Drift check / API configuration: *cannot read …* (403) | The portal service account lacks read access (Guide 15, 10.1). |
| *The portal cannot read production* when starting a drift check | Production is in another org or `APIGEE_PROD_ENV` is not set. The `release-prod` pipeline's check is the safeguard. |
| Every portal change shows as drift next day | The PR was not merged: merge it (the check compares with the base branch). |
| *Secret Manager reference(s) not found* when saving | Create the secret / version first, or fix the reference. |
| *is a secret: give its Secret Manager reference* | You pasted a value; enter a reference instead. |
| *A configuration change of … is already running* | Wait for it or retry the failed one. |
| Property set deployment: *secret-looking key* | Move that key to a KVM secret entry. |
| Proxy reads an empty `propertyset.*` value | Property set not deployed to the environment, or wrong name / key: API configuration shows it. |
