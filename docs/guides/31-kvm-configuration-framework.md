# Guide 31 – Configuration management framework (environment KVM entries): what changed and how it works

This framework gives API teams one governed place for the **configuration values their proxies read from environment KVMs**:
timeouts, feature switches, partner ids, backend paths and secrets such as partner API keys.

* A developer enters the value on the **KVM Configuration** page: environment, APIM task, KVM name, key name and key value.
  The **Secret** checkbox sends the value to Secret Manager.
* Another person approves every change.
* The approved values are deployed to an environment on the **KVM Deployments** page. This works like the error framework's
  deployments, through git, a pull request and the configuration pipeline.
* A proxy reads a value with one FlowCallout to the shared flow **`sf-config-lookup-v1`**: KVM name and key name in, the key value out.

The framework is built on F7 (Guide 15). The values live in the F7 KVM files `kvms/<env>/<kvm>.json` of the APIM repo. The
existing F7 configuration change workflow and the `apigee-config-platform` job deploy them, and production only goes through
the `release-prod/apigee-kvm-<kvm>` job. Steps per role are in [Guide 32](32-kvm-configuration-user-guide.md).

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| Apigee | New platform shared flow `sf-config-lookup-v1`. It is deployed after `sf-error-handler-v1` and raises its errors through it (system `CONFIG`). |
| APIM repo | `kvms/<env>/<kvm>.json` written key by key by the portal. Secrets are only `valueFrom.secretManager` references, plus the entry `config.maskedKeys`. `ci/scripts/config-check.js` now also reads the FlowCallouts to `sf-config-lookup-v1`, so the pre-deploy completeness check knows which keys a proxy needs. |
| Portal API | Module `modules/kvmconfig` (`/api/v1/kvm-config`). It adds the source `KVM_CATALOGUE` to the F7 `config_changes` with the branch `portal/kvm-config-<env>`. The F7 workflow reports back through `kvmConfigService.onChangeFinished`. |
| Database | Migration `021_kvm_config.sql`: `kvm_entries`, `kvm_entry_history`, `kvm_deployments`, `kvm_entry_live`. |
| Portal web | Pages **KVM Configuration** (`/kvm-config`) and **KVM Deployments** (`/kvm-config/deployments`), in the menu group *Configuration & environments*. |
| Pattern catalogue (F6) | `sf-config-lookup-v1` is listed as a PLATFORM pattern (framework *Configuration management*). |
| Roles | No new role. Authors: DEVELOPER, OPS, ARCHITECT. Reviewers: REVIEWER, OPS, ARCHITECT, never for their own change. Deployers: DEVELOPER, OPS, ARCHITECT. Read only: SECURITY, TESTER. ADMIN passes every check. |

## 2. The shared flow `sf-config-lookup-v1`

```
JS-CfgInput → FC-CfgRaise (if invalid) → KVM-CfgGet → JS-CfgResult → FC-CfgRaise (if not found / misuse)
```

| Input (FlowCallout parameter) | Required | Meaning |
|---|---|---|
| `config.input.kvm` | yes | name of the environment KVM |
| `config.input.key` | yes | key name in that KVM |
| `config.input.assignTo` | no | flow variable that also receives the value. For a secret it must start with `private.`. |
| `config.input.secret` | no | `true`: the value is returned in `private.config.value` only |
| `config.input.required` | no | `false`: a missing key is not an error (`config.found = false`) |
| `config.input.default` | no | value used when the key is missing and `required = false` |

| Output | |
|---|---|
| `config.found` | `true` / `false` |
| `config.value` | the value; never set for a secret |
| `private.config.value` | the value of a secret. Apigee masks `private.*` in debug sessions, and F5 never logs it. |
| `<assignTo>` | the value, when `config.input.assignTo` is given |

**Secrets are recognised twice.** The caller can say `config.input.secret = true`. In addition, the portal writes the KVM entry
`config.maskedKeys` (the comma-separated list of the KVM's secret keys) into every file it touches. The flow reads that entry,
so a secret key goes to `private.*` even when the developer forgot the parameter. An `assignTo` that does not start with
`private.` is then refused.

**Errors** (through `sf-error-handler-v1`, system `CONFIG`, HTTP 500, `override=true`, so no catalogue entries are needed):

| Code | When |
|---|---|
| `CONFIG_LOOKUP_INVALID` | KVM or key missing or invalid; a platform KVM; key = `config.maskedKeys`; invalid `assignTo`; a secret with a non-`private.*` `assignTo` |
| `CONFIG_KEY_NOT_FOUND` | a required key is not in the KVM of the environment the proxy runs in |

Messages name the KVM and the key, never a value.

**Platform KVMs are refused**: `error-catalog`, `traffic-limits`, `observability-config`, `security-profiles`,
`data-governance` and `target-auth`. Their frameworks own them, and `target-auth` holds backend credentials. The list in
`config-input.js` and `RESERVED_KVM_DEFAULTS` in `kvmconfig.standard.ts` must stay identical (tested).

**Several calls per request.** `JS-CfgInput` removes the output variables of an earlier call first. This matters because the
KVM policy leaves its variable unchanged when a key is missing. Without the reset, a second lookup of a missing key would
return the first call's value (tested).

**Cache.** `KVM-CfgGet` caches entries for 120 seconds (`ExpiryTimeInSecs`), so a deployed change is used within two minutes.

The bundle passes apigeelint (profile `apigeex`, 0 errors, 0 warnings) and Apigee's validate-only import.

## 3. Entries and approval

One row in `kvm_entries` per environment + KVM + key (unique). Each row has an APIM task, a version and a status.

```
new / change → DRAFT ──submit──► SUBMITTED ──approve (another person)──► APPROVED
                 ▲                   │
                 └──── REJECTED ◄────┘ reject (with comment)
APPROVED ──remove──► SUBMITTED (change REMOVE) ──approve──► REMOVED   (reject → back to APPROVED)
```

* **Every change is approved by somebody else.**
  * The approver must not be the person who made the last change (`updated_by`), nor, for a brand-new entry, its creator.
  * OPS and ARCHITECT can both author and review, but never their own change.
* **The approved snapshot is what is deployed.** Approval stores `approved_snapshot` and `approved_version`. A later draft does
  not change it: deployments keep using the approved version until the new version is approved too (the page shows
  "v2 approved, v3 being worked on").
* **Submit checks** (`valueProblems`):
  * a plain value must not be empty and must not contain `CHANGE-ME`;
  * a key that looks like a secret (`password`, `secret`, `token`, `apiKey`, `credential`… – F7 `SECRET_LIKE_KEY_RE`) must be marked
    **Secret**;
  * a secret needs its Secret Manager version.
* **Removing** an approved entry is a change of its own: approved by another person, then deployed. A draft that was never
  approved is simply discarded.
* **History.** `kvm_entry_history` records every action: CREATED, UPDATED, SUBMITTED, APPROVED, REJECTED, REMOVAL_REQUESTED,
  COPIED, DEPLOYED and PREPARED_FOR_PRODUCTION. Each record holds the APIM task, a comment and the snapshot. A secret appears
  only as its reference.
* **Audit.** The actions are audited as `KVM_ENTRY_*` and `KVM_DEPLOYMENT_REQUESTED`.
* **Notifications.**
  * Submissions go to REVIEWER and OPS.
  * Approvals and rejections go to the author.
  * Deployments with secret references go to SECURITY (F7).

### 3.1 Secrets

When **Secret** is ticked, the value goes from the form straight to Secret Manager:

* `secretService.put('kvm-<env>-<kvm>-<key>')` creates the secret, or adds a new version;
* the database stores only `secret_ref` (`projects/…/secrets/…/versions/N`); `value` is NULL, enforced by the CHECK
  `NOT secret OR value IS NULL`;
* the API never returns a secret value, and the page shows "secret (Secret Manager)".

To change a secret, enter a new value: it adds a new version. Leave the field empty to keep the current one. Approval and
deployment check that the referenced version still exists (live mode). `apigee-deploy.sh` (`deploy_kvm`) resolves the
reference with `gcloud secrets versions access` when it writes the KVM. The value is never in git, in the portal or in a log.

### 3.2 Copy to another environment

You can select entries and copy them to another environment, for example eval → test → prod. Each one becomes a draft
there, with the APIM task you give:

* **Plain values** are copied: the approved value, or the current one.
* **Secrets are never copied.** The target draft is marked "secret – value needed" and cannot be submitted until somebody
  enters that environment's value.
* **Existing target entries** get a new draft version.
* **Entries waiting for review** in the target are skipped.

## 4. Deployments

The **KVM Deployments** page works like the error framework deployments:

1. **Choose the environment and a selection.** Pick KVMs (all their approved entries), APIM tasks (entries whose current or
   earlier change carried the task) and/or single entries.
2. **Preview.** It lists:
   * the approved versions that will be written;
   * the removals;
   * entries skipped because they were never approved;
   * the files, the branch and the pipeline.
3. **Deploy.** The portal:
   * reads the current `kvms/<env>/<kvm>.json` from the branch `portal/kvm-config-<env>` while that branch still has an open
     pull request, otherwise from the base branch;
   * merges the approved entries key by key (`mergeKvmFile`):
     * other keys stay as they are, for example keys written by the F7 API configuration editor for the same KVM;
     * secrets become `{"name": "...", "valueFrom": {"secretManager": "..."}}`;
     * `config.maskedKeys` is recomputed;
     * `encrypted` is set when the file holds a secret;
   * **safety floor**: an entry of the catalogue that is deployed (`kvm_entry_live`) but not in this selection, and missing from
     the file it read, is kept at its deployed version. A deployment never drops keys it was not asked to change;
   * creates an F7 configuration change (source `KVM_CATALOGUE`, items `kvm:<name>`, `apply`), with `prune` set when the
     deployment removes keys;
   * refuses a second deployment to the same environment while one is pending or running.
4. **The F7 workflow** then runs, with no new pipeline:
   * GIT_COMMIT: commit to `portal/kvm-config-<env>` and open the pull request "KVM configuration: <env>";
   * JENKINS_JOBS: the `apigee-config-platform` job, plus the release jobs `release-prod/apigee-kvm-<kvm>` / `release-nonprod` when manual
     pipelines are on;
   * RUN_PIPELINE: `apigee-config-platform` with `CONFIG_SCOPE=kvm:<name>,…` and `PRUNE_ENTRIES` for removals. It creates a
     missing KVM, upserts every entry and resolves the secret references;
   * VERIFY: reads the entries back from Apigee, names only.
5. **Afterwards:**
   * **Non-production:** after success, `onChangeFinished` records the deployed version per entry in `kvm_entry_live` (or deletes
     it for a removal) and writes the history record DEPLOYED.
   * **Production:** the change stops at AWAITING_MANUAL. Merge the pull request into the default branch, then an operator runs
     `release-prod/apigee-kvm-<kvm>` in Jenkins and approves it. The history says PREPARED_FOR_PRODUCTION. The portal does not mark
     production entries as deployed, because it cannot read production (F7).

**Prune.** A removal deploys with `PRUNE_ENTRIES=true`. Live keys of that KVM that are in neither the git file nor the catalogue
are then deleted (F7: git is the truth). The preview warns about this.

### 4.1 Live check

The **Live check** tab compares one KVM of a readable environment with the catalogue. It returns names and states only:

| State | Meaning |
|---|---|
| IN_SYNC | plain value equal to the approved one |
| DIFFERENT | plain value differs |
| PRESENT | secret present; secret values are never read or compared |
| MISSING | approved, but not in Apigee |
| NOT_DEPLOYED | never approved and not in Apigee |
| LIVE_NOT_APPROVED | in Apigee, but the catalogue entry was never approved |
| REMOVAL_NOT_DEPLOYED | removal approved, key still live |
| REMOVED | removal deployed |

Keys that are only in Apigee are listed by name. Production and mock mode say why they cannot be read.

## 5. Use in a proxy

Every entry shows its FlowCallout (`flowCalloutSnippet`) under *Use in a proxy*. The tab *Use in a proxy* has the full
parameter table and two examples:

```xml
<FlowCallout continueOnError="false" enabled="true" name="FC-Config-timeoutMs">
  <SharedFlowBundle>sf-config-lookup-v1</SharedFlowBundle>
  <Parameters>
    <Parameter name="config.input.kvm">backend-config</Parameter>
    <Parameter name="config.input.key">timeoutMs</Parameter>
    <Parameter name="config.input.assignTo">backend.timeoutMs</Parameter>
  </Parameters>
</FlowCallout>
```

The F7 pre-deploy completeness check (`config-check.js` → `bundleReferences`) now treats such a FlowCallout like a
KeyValueMapOperations `Get`:

* it checks that the KVM file of the target environment exists and holds the key (status MISSING_KEYS otherwise);
* a lookup with `config.input.required=false`, or with a `ref` instead of a literal, is not counted as a hard requirement.

This applies in the portal and in the `release-prod` / `release-nonprod` release jobs.

## 6. Data model (`021_kvm_config.sql`)

| Table | Holds |
|---|---|
| `kvm_entries` | environment, KVM, key, description, APIM task, secret flag, value (NULL for secrets), secret_ref, version, status, change_type, approved_version, approved_snapshot, author / reviewer, timestamps. UNIQUE(environment, kvm_name, key_name). |
| `kvm_entry_history` | one row per action with version, APIM task, comment and snapshot (secrets as reference) |
| `kvm_deployments` | environment, selection, entries `[{id, kvm, key, version, secret, removed}]` (no values), KVMs, the F7 `config_change_id` |
| `kvm_entry_live` | which approved version of an entry is deployed in its environment (non-production) |

The migration also adds `KVM_CATALOGUE` to the `config_changes.source` check.

## 7. API (`/api/v1/kvm-config`)

| Method | Path | Who |
|---|---|---|
| GET | `/standard`, `/facets`, `/entries`, `/entries/:id`, `/review-queue`, `/live?environment=&kvm=`, `/deployments`, `/deployments/:id` | staff (DEVELOPER, OPS, ARCHITECT, REVIEWER, SECURITY, TESTER) |
| POST / PUT | `/entries`, `/entries/:id`, `/entries/:id/submit`, `/entries/:id/remove`, `/copy` | authors (DEVELOPER, OPS, ARCHITECT) |
| POST | `/entries/:id/approve`, `/entries/:id/reject` | reviewers (REVIEWER, OPS, ARCHITECT), never their own change |
| POST | `/deployments/preview`, `/deployments`, `/deployments/:id/retry` | deployers (DEVELOPER, OPS, ARCHITECT) |

## 8. Setup checklist (go-live)

1. Back up the database and restart the API. Migration `021_kvm_config.sql` runs at start.
2. Run `npm run bootstrap:apim`. The platform PR now contains `sf-config-lookup-v1` and the updated `ci/scripts/config-check.js`.
   **Committing needs your explicit OK.** Merge it into `develop` and the default branch.
3. Run `npm run bootstrap:apim -- --deploy` (or the job `apigee-sharedflow-sf-config-lookup-v1`) for each environment. It deploys
   the flow after `sf-error-handler-v1`. **Deploying needs your explicit OK.** Deploy it in an environment before any proxy that
   calls it.
4. **No new IAM.**
   * `portal-api` creates the secrets (it already has `roles/secretmanager.admin` from F6 / F7).
   * `apigee-deployer` resolves them with `secretAccessor` and writes KVMs (F7).
   * The portal reads KVM entries for the live check with its existing read-only Apigee role.
5. Pilot: one KVM with a plain and a secret key in eval. Approve, deploy, call it from a test proxy, then check the live tab and
   the trace (the secret must show masked).

### 8.1 Rollback

* **Pages and API:** remove the router mount and the menu entries. The tables can stay; they do no harm.
* **A wrong value:** change it, have it approved and deploy again. In production, revert the PR and run the `release-prod` job.
* **The shared flow:** undeploy `sf-config-lookup-v1` only after no proxy calls it. Proxies would otherwise fail with a
  FlowCallout error.

## 9. Tests (`services/portal-api/tests/kvmConfig.test.ts`, 26 tests)

* **The KVM file merge:**
  * other keys are kept;
  * secrets are written as references only;
  * `config.maskedKeys` is recomputed and dropped when empty;
  * a broken file is refused.
* **The value rules,** including that a message never contains the value.
* **The input schemas.**
* **The reserved KVM list,** in step between the portal and the shared flow.
* **The bundle:**
  * every step has a policy and every policy is used;
  * the JS files exist and are ES5;
  * errors go through `sf-error-handler-v1`;
  * the KVM is read with environment scope into `private.*` only.
* **The JavaScript,** run against a simulated Apigee context:
  * plain values;
  * secrets, by parameter and by `config.maskedKeys`;
  * required / default / missing keys;
  * no leftovers between calls;
  * platform KVMs refused;
  * no values in messages.
* **The snippet.**
* **The F7 completeness check** reading lookup FlowCallouts.
* **The F7 branch** name.
* **The platform artifact order and pattern catalogue entry.**
* **Migration 021.**

## 10. Not built (limits of this version)

* **Production deployment state:** the portal does not read production, so production entries stay "prepared". Check them in
  Apigee after the `release-prod` job.
* **Bulk import / export** (CSV) of entries.
* **A proxy-usage index:** which proxies call which key. The completeness check already finds missing keys.
* **Scheduled secret rotation reminders:** the F7 secrets inventory covers rotation policies.
* **Approval rules per KVM or environment,** for example two approvers for production.

## 11. Files

| File | What |
|---|---|
| `templates/apim-repo/sharedflows/sf-config-lookup-v1/` | the shared flow (descriptor, flow, 5 policies, `config-input.js`, `config-result.js`) |
| `templates/apim-repo/ci/scripts/config-check.js` | lookup FlowCallouts in `bundleReferences` |
| `services/portal-api/src/db/migrations/021_kvm_config.sql` | tables |
| `services/portal-api/src/modules/kvmconfig/kvmconfig.standard.ts` | roles, reserved KVMs, value rules, `mergeKvmFile`, snippet, usage |
| `services/portal-api/src/modules/kvmconfig/kvmconfig.schema.ts` | zod input |
| `services/portal-api/src/modules/kvmconfig/kvmconfig.service.ts` | entries, approval, copy, deployments, live check, `onChangeFinished` |
| `services/portal-api/src/modules/kvmconfig/kvmconfig.routes.ts` | `/api/v1/kvm-config` |
| `services/portal-api/src/modules/config/config.service.ts` | `createCatalogueChange`, branch `portal/kvm-config-<env>` |
| `services/portal-api/src/modules/provisioning/configChange.workflow.ts` | PR text and `onChangeFinished` for `KVM_CATALOGUE` |
| `services/portal-api/src/integrations/github/github.client.ts` | `openPullRequest(branch)` |
| `services/portal-api/src/modules/platform/platform.artifacts.ts`, `modules/patterns/patterns.standard.ts` | registration |
| `apps/portal-web/src/pages/kvmconfig/*` | the two pages |
