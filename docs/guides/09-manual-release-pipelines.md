# Guide 09 – Manual release pipelines (production and any branch)

The portal deploys to **dev** automatically after a development request is approved, and onboarding deploys to **sandbox**. That flow is unchanged.

Next to it, every artifact gets **two manual Jenkins jobs**. They are never started by the portal, by a push, by a webhook or on a schedule. Only a person starts them.

| Job | Branch | Target environment | Extra safety |
|---|---|---|---|
| `release-prod/apigee-<kind>-<name>` | **Default branch only** (`main`, or whatever the repository's default is) | Production (`APIGEE_PROD_ENV`) | Fails if the checkout is not the default branch or not its latest commit; approval step before deploying |
| `release-nonprod/apigee-<kind>-<name>` | **Any branch**, chosen when the build starts | **Any non-production** environment | Production is always refused |

`<kind>` is `proxy`, `sharedflow`, `targetserver`, `kvm`, `propertyset` (F7) or `errors`. Examples: `release-prod/apigee-proxy-orders-v1`, `release-nonprod/apigee-kvm-orders-creds`.

**Where to find them:** in Jenkins, open the folder `apigee`, then `release-prod` for production or `release-nonprod` for a branch build. The jobs the portal runs itself are in `deploy-portal` (section 8). **A job has the same name in all three folders**, so always look at the folder before you start one.

The same two jobs exist for:

* **Platform artifacts** (`oauth-token-v1`, `sf-mtls-cert-binding-v1`, `sf-error-handler-v1`, `sf-traffic-policy-v1`, the F5 shared flows `sf-trace-context-v1`, `sf-analytics-dimensions-v1`, `sf-logging-v1`, `sf-hook-preproxy-v1`, `sf-hook-postproxy-v1`): created by `npm run bootstrap:apim` and refreshed by every platform deployment from **Admin → Integration Health → Platform artifacts**. The card lists them per artifact. Example: `release-prod/apigee-sharedflow-sf-error-handler-v1`.
* **Error sets** (Guide 10): created by each error deployment. Example: `release-prod/apigee-errors-all`.

---

## 1. Always the latest files

Both jobs do the following on **every run**:

1. Empty the workspace, so nothing is left over from an earlier build.
2. Check out the newest commit of the branch at that moment.
3. Compare that commit with the remote branch head. If someone pushed in the meantime, the build stops and asks you to run it again, so it never deploys an older commit by mistake.
4. Read every file from that checkout. Kind and artifact name come from the job name. The paths follow a fixed convention:

| Kind | Files used |
|---|---|
| proxy | `proxies/<name>/apiproxy/**` (whole bundle, including new policies and resources) |
| sharedflow | `sharedflows/<name>/sharedflowbundle/**` |
| targetserver | `targetservers/<folder>/<name>.json` |
| kvm | `kvms/<folder>/<name>.json` |

`<folder>` is the environment name for non-production (e.g. `sandbox`, `test`), and **`prod`** for production.

Nothing about the content is stored in the job. If you change a file, add a policy, add a resource or add a KVM entry, the next run deploys it. The Jenkinsfile itself is also read from the same branch.

The build description and log show exactly what was deployed, for example `proxy orders-v1 -> PROD prod-env @ 3f2a9c1d`.

---

## 2. Production job (`release-prod`)

1. Open the job in Jenkins and click **Build with Parameters**. There is no branch or environment to choose.
2. The job checks out the latest commit of the **default branch**. It asks GitHub which branch is the default at run time and fails if the job points anywhere else.
3. An **approval** step shows the artifact, the target org and environment, and the commit. Only users or groups in `APIGEE_PROD_APPROVERS` can approve, or anyone who can run the job when that is empty. The approval times out after 30 minutes.
4. The job deploys, then runs `tests/smoke/<proxy>.sh <env>` if that file exists.

**Production settings** are Jenkins global properties (*Manage Jenkins → System → Global properties → Environment variables*). You can fill them in later without changing any job or code:

| Property | Required | Meaning |
|---|---|---|
| `APIGEE_PROD_ENV` | yes | Apigee environment name for production. **Until it is set, every `release-prod` job stops with "production environment is not configured yet".** |
| `APIGEE_PROD_ORG` | no | Apigee org for production, if different from dev (default: the job's `APIGEE_ORG`) |
| `APIGEE_PROD_CREDENTIALS_ID` | no | Jenkins secret-file credential of the production deployer service account (default `apigee-deployer-sa`) |
| `APIGEE_PROD_PROXY_SERVICE_ACCOUNT` | no | Runtime service account for proxies and shared flows in production |
| `APIGEE_PROD_APPROVERS` | no | Comma-separated Jenkins users or groups allowed to approve |

---

## 3. Branch job (`release-nonprod`)

1. **Build with Parameters** and choose:
   - **BRANCH**:
     - With the **Git Parameter** plugin, this is a dropdown filled from the repository every time you open the page, so new branches appear on their own. It lists only the default branch and the branches of the artifact (section 3.1).
     - Without the plugin, it is a text box. The job then checks that the branch exists before doing anything.
   - **TARGET_ENV**: one of the non-production environments in the portal setting `APIGEE_NONPROD_ENVS` (default: dev and sandbox). `prod`, `production`, `prd` and the value of `APIGEE_PROD_ENV` are always refused.
2. The job checks out the latest commit of that branch, deploys, and runs the smoke test (for proxies).

### 3.1 Which branches the dropdown lists

The default branch is always there. In addition:

| Job | Branches of the portal | Branches people create |
|---|---|---|
| Proxy | `portal/<api>`, `portal/config-<api>-…` | the name contains the API's name |
| Target server, KVM, property set, shared flow of an API | the same, for every API whose development request creates it; `portal/config-drift-…`; for KVMs `portal/kvm-config-…` | the name contains the artifact's or the API's name |
| Platform shared flow, `oauth-token-v1` | `portal/bootstrap…` | the name contains the artifact's name |
| Error set, traffic limit set | `portal/errors-<set>`, `portal/traffic-<set>` | the name contains `errors` / `traffic` |
| Observability, security, data governance | `portal/observability-…`, `portal/security-…`, `portal/data-…` | the name contains `observability` / `security` / `data` |

* **Name your own branch after the API**, e.g. `feature/ABC-12-booking-v1-paging`. The version may be left out (`feature/booking-paging`). **A branch that is not in the list cannot be deployed with the job**: rename it, or create a new branch with a fitting name from it.
* The KVMs `target-responses` and `target-auth` hold entries of every API, so their jobs list the branches of all APIs.
* When the portal does not know where a target server, property set or shared flow comes from, the job lists every branch.
* The portal sets the list when it creates or updates the job (`branchFilter` in the job; rule in `jenkins/releaseBranches.ts`). Do not change it in Jenkins: the next update overwrites it.

---

## 4. KVMs: one pipeline per KVM, old and new values together

* There is **one job per KVM** for each mode, not one per value. A new job is only created for a **new KVM**.
* Each run reads `kvms/<folder>/<name>.json` and, for every entry:
  * updates it if it already exists in Apigee (old values are refreshed),
  * creates it if it is new.
* Secret entries hold only a Secret Manager reference (`projects/<p>/secrets/<s>/versions/<v>`). The value is read at deploy time and never appears in git or the log.
* **PRUNE_ENTRIES** is off by default. If you tick it, entries that exist in Apigee but are no longer in the file are **deleted**. For production, the approval step warns when pruning is on.
* The log ends with a summary such as `3 added, 5 updated, 1 deleted`.

---

## 5. Files for other environments (CHANGE-ME placeholders)

The portal generates real values only for **dev**. For a new target server or KVM, it also commits **write-once placeholder files** for production (`prod/`) and every other non-production environment, for example `targetservers/prod/orders-backend.json` and `kvms/sandbox/orders-creds.json`:

* They have the same structure and keys as the dev file, but the environment-specific values are `CHANGE-ME`.
* For secret entries, the Secret Manager reference is also `CHANGE-ME`; dev references are never copied.
* The portal **never overwrites** these files once they exist, so values you fill in stay as they are.
* The deploy script **refuses** a file that still contains `CHANGE-ME`, and refuses a missing file with a clear message.

When a later request adds keys to an existing KVM, the portal does not touch the existing prod or other files. Add the new keys there yourself.

Property sets (F7) follow the same rule: `propertysets/<env>/<name>.properties` with the dev values for dev and `CHANGE-ME` elsewhere. The easiest way to fill any of these files is **Configuration → API configuration** in the portal (Guide 16, 3.3): it validates the values, commits them with a PR and, for non-production, applies them.

### 5.1 Configuration check before every proxy deployment (F7)

Before a `release-prod` or `release-nonprod` job imports a proxy, `ci/scripts/config-check.js` checks the target environment: every target server, environment KVM (and each key the proxy reads) and property set the proxy uses must have a file without `CHANGE-ME` and exist in Apigee. If not, the build prints a table (`MISSING`, `PLACEHOLDER`, `MISSING_KEYS`, `NOT_LIVE`) and stops: *Nothing was deployed*. Items that are live but have no file (`NOT_IN_GIT`) are only a warning. Fix the items, run their jobs, then the proxy job again. Emergency bypass, only with an approved change ticket: `SKIP_CONFIG_CHECK=true` on the agent (logged). Details: Guide 15, section 3.

### 5.2 Quality gates, release record, promotion and rollback (F8)

* **Quality gates**: before a `release-prod` or `release-nonprod` job imports a proxy or shared flow, `ci/scripts/quality-gates.js` runs the golden pipeline gates – spec, apigeelint (blocks), secret scan, unit tests in `tests/unit/<artifact>/`, Spectral – with the settings in `ci/quality-gates.json`. A failed gate prints the reason and stops: nothing is deployed. Target server, KVM and property set jobs secret-scan their file first. The report is archived as `gates-report.json`.
* **Release record**: every deploying job puts one line into its build description, e.g. `apim-release kind=proxy artifact=orders-v1 env=prod rev=12 bundle=sha256:… commit=… action=deploy gates=pass`. The portal reads it (Releases) to know what runs where. Do not edit build descriptions of these jobs.
* **Production release of an API from the portal**: the promotion request is approved in the portal (**Releases**), then you run `release-prod/apigee-proxy-<proxy>` as in section 2 and press **Check production run** on the request. The portal compares the deployed bundle with the one tested in the previous environment.
* **Promotion between non-production environments** is not a branch build any more: `apigee-promote-platform` (run by the portal) deploys the revision that was tested before. Use `release-nonprod` for trying a branch, not for promoting.
* **Production rollback**: `release-prod/apigee-rollback-platform` – parameters `ARTIFACT_KIND`, `ARTIFACT_NAME`, `REVISION`, `CHANGE_TICKET` (required) and `REQUEST_ID` (from the portal request); same approval and production properties as section 2. Non-production rollbacks run from the portal (`apigee-rollback-platform`).

Details: [Guide 17](17-cicd-release-framework.md); steps per role: [Guide 18](18-cicd-release-user-guide.md).

### 5.3 Security profiles (F2)

* `release-prod/apigee-security-platform` applies the production security file `security/environments/prod.json` (settings, the proxies' profiles, approved `NO_PROFILE` exceptions) to the `security-profiles` KVM, and deletes entries of proxies that are no longer in the file. Run it after Security has clicked **Prepare production deployment** in the portal and the PR is merged into the default branch. No parameter is needed: the job applies `security/environments/prod.json` by default. Then check **Security Profiles → Environments → What is live**.
* The quality gates have a `security` gate: with `securityBaseline: block`, a profile proxy with its own authentication, or a proxy without any authentication, stops the `release-prod` / `release-nonprod` build unless Security approved an exception.

Details: [Guide 19](19-security-profiles-framework.md); steps per role: [Guide 20](20-security-profiles-user-guide.md).

---

## 6. Typical flows

**Try a feature branch in sandbox or test**

1. Push your branch.
2. Run `release-nonprod` with `BRANCH=<your branch>` and `TARGET_ENV=sandbox`.

**First production release of the platform** (once, before the first API)

1. Make sure `APIGEE_PROD_ENV` is set in Jenkins.
2. Run the shared flows: `release-prod/apigee-sharedflow-sf-mtls-cert-binding-v1`, `release-prod/apigee-sharedflow-sf-error-handler-v1`, then the F5 shared flows in this order: `sf-trace-context-v1`, `sf-analytics-dimensions-v1`, `sf-logging-v1`, `sf-hook-preproxy-v1`, `sf-hook-postproxy-v1` (each `release-prod/apigee-sharedflow-<name>`). The data collectors must exist first: `release-prod/apigee-observability-platform` (Guide 14, 10.2) creates them; run it once before `sf-analytics-dimensions-v1` and again after the hook wrappers to attach the hooks.
3. Run `release-prod/apigee-proxy-oauth-token-v1`.
4. Run `release-prod/apigee-errors-all`, so the error catalogue (at least `GLOBAL.DEFAULT`) exists in production.

**First production release of a new API**

1. Fill in `targetservers/prod/…`, `kvms/prod/…` and `propertysets/prod/…` (create the Secret Manager secrets for prod first) – in the portal: **Configuration → API configuration → prod → Commit for production** – and merge everything into the default branch.
2. Make sure `APIGEE_PROD_ENV` is set in Jenkins.
3. Run the jobs in this order: target server → KVMs → property sets → shared flows → proxy. The proxy job checks the configuration first (5.1).

**Change an existing API in production**

1. Merge the change into the default branch.
2. Run only the job of the changed artifact, for example `release-prod/apigee-proxy-orders-v1`.

---

## 7. Setup checklist

| Item | Where |
|---|---|
| Re-run `npm run bootstrap:apim` and merge the PR into `develop` **and** the default branch (adds `ci/Jenkinsfile.release-*`, `ci/scripts/apigee-deploy.sh` and, F8, `ci/scripts/quality-gates.js`, `ci/quality-gates.json`, `ci/Jenkinsfile.promote` / `.rollback`; creates the promote / rollback jobs) | portal server |
| Agents: `unzip`, `jq`, Node 18+ (quality gates, configuration check) | Jenkins |
| Git plugin 4.8+ and Credentials Binding (for `gitUsernamePassword`); `github-apim` must be a username + token credential | Jenkins |
| Git Parameter plugin (optional, for the branch dropdown) | Jenkins |
| `APIGEE_PROD_ENV` and the other production properties, once known | Jenkins global properties |
| `APIGEE_NONPROD_ENVS`, `JENKINS_MANUAL_PIPELINES=true`, `JENKINS_BRANCH_PICKER=auto`, `JENKINS_PORTAL_FOLDER=deploy-portal`, `JENKINS_BRANCH_FOLDER=release-nonprod`, `JENKINS_PROD_FOLDER=release-prod` | portal `.env` |
| API jobs are created or refreshed at the next provisioning of each proxy; platform artifact jobs by `npm run bootstrap:apim` or a platform deployment; error set jobs by an error deployment | portal |

The **Admin → Integration health** page shows:
* whether the new Jenkinsfiles exist in the repository,
* whether the Git Parameter plugin is installed,
* which non-production environments the branch job offers,
* how many jobs are not in their folder yet.

---

## 8. Jenkins folders, tabs and names

```
apigee/
├── deploy-portal/      jobs the portal runs: apigee-proxy-orders-v1, apigee-promote-platform, apigee-truststore …
├── release-nonprod/    manual jobs: any branch to a non-production environment
└── release-prod/       manual jobs: default branch to production, including the production rollback
```

* The folder names come from `JENKINS_PORTAL_FOLDER`, `JENKINS_BRANCH_FOLDER` and `JENKINS_PROD_FOLDER` in the portal `.env`, and must be three different names. Restart the API after a change.
* The portal creates a missing folder with the first job that belongs in it. Its Jenkins user needs Job/Create, Job/Configure and Job/Read there; it never needs Job/Build in `release-prod`.
* **Job names are the same in every folder** (`apigee-<kind>-<name>`; [development guidelines](../05-development-guidelines.md), section 2); the folder says whether it is production. The portal, its messages and these guides therefore write a manual job with its folder: `release-prod/apigee-proxy-orders-v1`. Do not rename a job: the release pipelines read the kind and the artifact from its name.
* Do not move or rename the jobs in `deploy-portal` by hand: the portal starts them there. Its database holds the links of their builds, and releases and test runs recognise a build by its link.
* Production can have its own permissions: `release-prod` → **Configure** → project-based security (Matrix Authorization plugin).

**Tabs.** Each of the three folders has the same tabs (Jenkins views). Each tab selects its jobs with a regular expression on the name, so a new job appears by itself, and every job of the folder is in exactly one tab:

| Tab | Jobs | Regular expression |
|---|---|---|
| API proxies | one per proxy | `apigee-proxy-.*` |
| Shared flows | one per shared flow | `apigee-sharedflow-.*` |
| Target servers | one per target server | `apigee-targetserver-.*` |
| KVMs and property sets | one per KVM or property set | `apigee-(kvm\|propertyset)-.*` |
| Error sets and traffic limits | one per set | `apigee-(errors\|traffic)-.*` |
| Platform | one for the whole platform | `apigee-(.+-platform(-branch\|-prod)?\|truststore)` |
| Others | every job that fits none of the tabs above; normally empty | `(?!(?:apigee-proxy-.*\|apigee-sharedflow-.*\|apigee-targetserver-.*\|apigee-(kvm\|propertyset)-.*\|apigee-(errors\|traffic)-.*\|apigee-(.+-platform(-branch\|-prod)?\|truststore))$).+` |

The portal does not create the tabs. On a new Jenkins, add them by hand in each folder: **+** → *List View* → *Use a regular expression to include jobs into the view* (in this table `\|` stands for `|`). A new kind of job appears under *Others* until it gets its own tab or a changed expression. When you add or change a tab, change the expression of *Others* in the same way, otherwise the job is in both tabs.

**Number of jobs on each tab.** The Jenkins plugin `countjobs-viewstabbar` shows the count beside the tab name, e.g. *API proxies [11]*. It is optional and only changes how the tabs look. A Jenkins administrator installs it under *Manage Jenkins → Plugins*, then sets *Configure → Views Tab Bar* to *CountJobs Views TabBar* in each of the three folders. The plugin is old (version 1.0.1, 2019; checked with Jenkins 2.580.3): if the tabs look wrong after a Jenkins upgrade, set the field back to the default first, then remove the plugin.

**Switching the folders on when the jobs already exist**

1. Make sure no build is running and no provisioning or deployment runs in the portal.
2. Create the folders `deploy-portal`, `release-nonprod` and `release-prod` inside `apigee`.
3. Move the jobs with **Move** on the job page. Moving keeps the build history; do not delete and create them again. Manual jobs with an old name ending in `-prod` or `-branch` are then renamed without the ending (**Rename** on the job page): the pipelines take everything after `apigee-<kind>-` as the artifact, so a job with the old name stops with "not found on this branch".
4. Back up the database, then change the saved links of the builds in `deploy-portal` from `…/job/apigee/job/<job>/` to `…/job/apigee/job/deploy-portal/job/<job>/` (`build_url` and `record_key` columns, run variables). Do this **before** step 5, otherwise the portal records these builds a second time.
5. Set the three variables in `.env` and restart the API.
6. **Admin → Integration health** → Jenkins must not list any job that is still directly in `apigee`.

To rename a folder later, rename it in Jenkins and change its variable at the same time (for `deploy-portal` also the saved links, as in step 4). The branch jobs read their pipeline from the chosen branch: a branch of the APIM repo that is older than the change of the names needs the default branch merged into it first, otherwise its build stops with "Job name … does not follow …".
