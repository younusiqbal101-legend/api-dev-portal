# Guide 32 – Configuration management (KVM configuration): what each role does

This guide is for everyone who maintains the configuration values that proxies read from environment KVMs. These are things
like timeouts, switches, partner ids and partner API keys. The values are no longer typed into proxies or set by hand in Apigee:

* they are entered on the **KVM Configuration** page with an APIM task;
* **another person approves** every change;
* the **KVM Deployments** page deploys them to each environment through git and the configuration pipeline;
* proxies read them with the shared flow **`sf-config-lookup-v1`**.

How it works inside is in [Guide 31](31-kvm-configuration-framework.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| API developer | DEVELOPER | [1](#1-api-developer-developer) | enter values, submit them, deploy them, call the shared flow |
| Reviewer | REVIEWER | [2](#2-reviewer-reviewer) | approve or reject changes |
| Operations | OPS | [3](#3-operations-ops) | review, deploy, run the production jobs, check what is live |
| Architect | ARCHITECT | [4](#4-architect-architect) | own the shared flow and the KVM naming; can author and review |
| Security | SECURITY | [5](#5-security-security) | watch the secrets and the secret references |
| Tester | TESTER | [6](#6-tester-tester) | read the values of the test environments |
| Admin | ADMIN | [7](#7-portal-administrator-admin) | roles, setup |

Pages: **Configuration & environments → KVM Configuration** (`/kvm-config`) and **KVM Deployments** (`/kvm-config/deployments`).

---

## 1. API developer (DEVELOPER)

### 1.1 Add a value

1. Open **KVM Configuration** and click **New entry**.
2. Fill in the form:

   | Field | What to enter |
   |---|---|
   | **Environment** | where the value is used (for example `eval`). Other environments get their own entry; see 1.4. |
   | **APIM task** | your work item (for example `APIM-1234`). Deployments can select by task. |
   | **KVM name** | an existing KVM from the list, or a new name such as `orders-config`. Platform KVMs (`error-catalog`, `traffic-limits`, `observability-config`, `security-profiles`, `data-governance`, `target-auth`) are refused: they are managed on their framework pages. |
   | **Key name** | for example `timeoutMs`. Letters, digits, `.`, `_` and `-`. |
   | **Secret** | tick it for passwords, API keys, client secrets and tokens. The value then goes straight to Secret Manager and is never shown again. |
   | **Key value** | the value. Never `CHANGE-ME`. |
   | **Description** | what the proxy uses it for (optional but helpful for the reviewer). |

3. Click **Save draft**. The entry opens in a drawer with status **DRAFT**.
4. Click **Submit for review**. The reviewers (REVIEWER, OPS) are notified.

Submit is refused when:
* the value is empty or contains `CHANGE-ME`;
* a key name looks like a secret (`password`, `secret`, `token`, `apiKey`…) but **Secret** is not ticked: tick it and enter the
  value again;
* a secret has no value yet.

### 1.2 Change or remove a value

* **Change:** open the entry, click **Change…**, give the APIM task of this change and the new value, then submit. For a secret,
  leave the value empty to keep the current one or enter a new one: it becomes a new Secret Manager version. Until the new
  version is approved, deployments keep using the approved one; the drawer shows "v2 approved, v3 being worked on".
* **Remove:** click **Remove…**, give the APIM task and the reason. An approved entry needs approval and a deployment to
  disappear from Apigee; a draft that was never approved is just discarded.
* **Rejected:** you see the reviewer's comment at the top of the drawer. Change the entry and submit it again.

You cannot change an entry while it is waiting for review. Ask the reviewer to reject it first.

### 1.3 Deploy

1. After approval, open **KVM Deployments**. You can also click **Deploy the approved version…** in the entry, or select
   rows in the list and click **Deploy approved versions…**.
2. Choose the **environment** and what to deploy: whole **KVMs**, **APIM tasks** or single **entries**.
3. Click **Preview**. Check the keys, versions and values (secrets show as "secret (reference)"), the files and the branch.
   Entries that were never approved are listed as not deployed.
4. Add a comment and click **Deploy to <env>**. The deployment page shows these steps:
   1. commit to `portal/kvm-config-<env>` and open the pull request;
   2. create the Jenkins jobs;
   3. run `apigee-config-platform`;
   4. check what is live.
5. In non-production environments the entries are then marked **v<N> deployed**. Values are cached by the shared flow for up
   to two minutes.

If a step fails, read the error, fix the cause (for example a pipeline problem) and click **Retry**. Only one KVM deployment per
environment runs at a time.

### 1.4 Take values to the next environment

1. In the list, select the entries and click **Copy to another environment…**.
2. Choose the target environment and the APIM task. The entries become drafts there.
3. **Secrets are not copied.** Open each "secret – value needed" draft, click **Change…**, enter the value for that environment
   and save.
4. Submit the drafts, get them approved and deploy them in that environment.

### 1.5 Read the value in your proxy

Open the entry: **Use in a proxy** shows the FlowCallout to copy. Put it in the flow where you need the value, for example
the target PreFlow.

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

* **Plain values** are in `config.value`, and in `assignTo` if you set it.
* **Secrets** are in `private.config.value` only. If you use `assignTo` for a secret, it must start with `private.` (for example
  `private.partner.apiKey`). A secret is recognised even if you forget `config.input.secret`, and an `assignTo` without
  `private.` then fails.
* **Optional keys:** set `config.input.required` to `false` and, if you like, `config.input.default`. Without that, a missing key
  stops the call with the error `CONFIG.CONFIG_KEY_NOT_FOUND` (HTTP 500).
* **The pre-deploy check:** before a release, the F7 configuration check now looks at these FlowCallouts. If the key is not in
  the KVM file of the target environment, it says *MISSING_KEYS*: add the entry there first.
* **No literals:** do not write your own KeyValueMapOperations for these values, and do not put values into the proxy.

## 2. Reviewer (REVIEWER)

1. Open **KVM Configuration → Review queue**. The badge shows how many changes wait for you; your own changes are marked
   *yours* and cannot be approved by you.
2. Open an entry and check:
   * Is it the right **environment** and **KVM**?
   * Is the **value** plausible? Compare it with the same key in other environments, shown in the drawer.
   * Does the **APIM task** exist?
   * Is a password, key or token marked **Secret**?
   * For a removal: is the key no longer used by any proxy?
3. Click **Approve** (an optional comment), or **Reject** with what has to change. The author is notified either way.

You never see a secret value. You see that a new Secret Manager version was added (the reference changes in the history).

## 3. Operations (OPS)

OPS can author, review (not their own changes) and deploy.

* **Production:**
  1. A deployment to production stops at **Waiting for the production run**.
  2. Merge the pull request into the default branch.
  3. Run `release-prod/apigee-kvm-<kvm>` in Jenkins and approve it.
  4. The portal shows the entries as prepared for production. Check them in Apigee, because the portal does not read production.
* **Live check:** in **KVM Configuration → Live check**, pick an environment and a KVM:
  * *DIFFERENT* means somebody changed a value outside the portal;
  * *LIVE_NOT_APPROVED* means a key exists in Apigee for an entry that was never approved;
  * keys that are only in Apigee are listed by name.

  Bring them back through the portal (change → approve → deploy) or use the F7 drift check (Guide 16).
* **Removals delete:** a removal deploys with prune. Keys of that KVM that are in neither git nor the catalogue are deleted
  too. The preview warns you.
* **A failed pipeline run:** open the build link on the deployment page. Typical causes:
  * the shared files are not on the branch yet (run the bootstrap);
  * the Jenkins agent lacks `gcloud`;
  * `apigee-deployer` cannot access a secret.

## 4. Architect (ARCHITECT)

* You own `sf-config-lookup-v1` and the naming of KVMs and keys. Agree on one KVM per API or per backend
  (`<api>-config`, `<backend>-config`) rather than one big shared map.
* You can author and review, never your own change.
* A breaking change of the shared flow is a new `sf-config-lookup-v2` (F6 rule).
* The pattern catalogue (F6) lists the flow as a PLATFORM pattern.

## 5. Security (SECURITY)

* Every deployment that carries secret references notifies you, as with all F7 changes.
* Secret values exist only in Secret Manager. Each environment / KVM / key has its own secret `kvm-<env>-<kvm>-<key>`. The
  portal and git keep only the reference, and the proxy gets the value in `private.*` only (masked in debug sessions, never
  logged).
* The **Secrets** page (F7) shows the references per environment with their age, for rotation. To rotate, the developer enters
  the new value (**Change…**), a reviewer approves it, and it is deployed.
* Platform KVMs, including `target-auth`, cannot be read through this flow.

## 6. Tester (TESTER)

You can read the entries and deployments, for example to know which timeouts or switches a test environment uses. Ask a
developer to change a value.

## 7. Portal administrator (ADMIN)

* There is no new role. Give the people who maintain values the DEVELOPER role, and reviewers REVIEWER (or OPS / ARCHITECT).
* Setup (with the operators): Guide 31, section 8. It runs migration 021, bootstraps the shared flow and deploys it per
  environment.

## 8. Common scenarios

| Situation | What to do |
|---|---|
| A new backend timeout for orders | DEVELOPER: entry `eval` / `orders-config` / `timeoutMs` → submit → REVIEWER approves → deploy eval → FlowCallout in the proxy → copy to the next environments |
| A partner API key | entry with **Secret** ticked; in the proxy use `assignTo = private.partner.apiKey` |
| Rotating that key | **Change…** with the new value → approve → deploy (each environment) |
| A value must differ per environment | one entry per environment; the copy gives you a draft to adjust |
| A switch is no longer used | remove the FlowCallout from the proxy first, then **Remove…** → approve → deploy |
| The proxy gets `CONFIG_KEY_NOT_FOUND` | the key is not deployed in that environment: check the entry's *Deployed* column and the live check |
| The proxy gets `CONFIG_LOOKUP_INVALID` | wrong parameters: a platform KVM, a misspelt parameter, or a secret with an `assignTo` outside `private.*` |
| A change is not visible right away | the flow caches entries for two minutes |

## 9. First pilot (end to end)

1. A DEVELOPER creates `eval` / `pilot-config` / `greeting` = `hello` (task `APIM-PILOT`) and the secret `eval` / `pilot-config` / `partnerApiKey`.
2. Another person approves both.
3. The DEVELOPER deploys `pilot-config` to eval and waits for *SUCCEEDED*.
4. In a test proxy, add two FlowCallouts and an AssignMessage that returns `config.value`. Never return the secret: only check
   in a debug session that `private.config.value` is set and masked.
5. Check the live tab: `greeting` IN_SYNC, `partnerApiKey` PRESENT.
6. Change `greeting`, approve, deploy, and see the new value after at most two minutes.
7. Remove `greeting`, approve, deploy, and see the proxy answer `CONFIG.CONFIG_KEY_NOT_FOUND`.

## 10. Troubleshooting

| Message | Meaning |
|---|---|
| "… belongs to a platform framework …" | platform KVMs are managed on their own pages |
| "… already exists in <env> …" | open the existing entry and change it |
| "The entry is waiting for review …" | ask the reviewer to reject it, then change it |
| "You cannot approve your own change" | another reviewer has to approve |
| "Nothing to deploy …" | the selection has no approved entries in this environment |
| "A KVM configuration deployment to <env> is already running" | wait for it to finish, then deploy again |
| "Secret Manager version(s) not found" | the secret version was destroyed: enter the value again |
| Pipeline: `ci/Jenkinsfile.config is not in the APIM repo …` | the bootstrap PR is not merged (Guide 31, section 8) |
