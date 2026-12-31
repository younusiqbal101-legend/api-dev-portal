# Guide 18 – CI/CD & release management: what each role does

This is the hands-on manual for framework F8: every change goes through one golden pipeline with the same quality gates, the **same revision** is promoted along the path with approvals, production gets a change ticket and an approval, and a rollback is one action. Find your role in the table and follow your section. How it works inside is in [Guide 17](17-cicd-release-framework.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Architect | ARCHITECT | [1](#1-architect-architect) | **accountable**: release policy (path, approvals, gates), publish gate settings |
| Operations / SRE | OPS | [2](#2-operations--sre-ops) | **responsible**: pipelines and agents, production runs, rollbacks, deployments outside the pipeline |
| API developer | DEVELOPER | [3](#3-api-developer-developer) | keep the build green, request promotions, attach evidence, roll back non-production |
| Development reviewer | REVIEWER | [4](#4-development-reviewer-reviewer) | approve promotions into uat (default), check gate results at G2 |
| Security | SECURITY | [5](#5-security-security) | secret-scan gate, approve production of sensitive APIs |
| API product owner / release manager | PRODUCT_OWNER | [6](#6-api-product-owner--release-manager-product_owner) | approve production releases of your APIs |
| Tester | TESTER | [7](#7-tester) | test evidence for each promotion; prove the gates and the rollback |
| DevOps / release manager | Jenkins (+ OPS) | [8](#8-devops-and-release-manager) | jobs, production runs, Jenkins approvals |
| Portal administrator | ADMIN | [9](#9-portal-administrator-admin) | roles, setup |

**Words used in this guide**

* **Quality gates**: the checks every proxy and shared flow passes before it is imported: spec present, apigeelint, secret scan, JavaScript unit tests, Spectral. A failed gate stops the pipeline; nothing is deployed.
* **Revision**: Apigee's numbered copy of a proxy. A pipeline that builds creates a new revision; a **promotion** deploys the *same* revision to the next environment (build once, deploy many).
* **Release**: one bundle of one API, identified by its **bundle hash** (`sha256:…`, shown short, e.g. `3f2a9c…`). The same code gives the same hash everywhere.
* **Promotion path**: the order of environments, e.g. `dev → sit → uat → prod`. The first is deployed by the development request.
* **Release record**: the line every pipeline writes into its Jenkins build (`apim-release … rev=7 bundle=… action=promote gates=pass`). The portal reads it to know what is deployed where.
* **Outside pipeline**: a revision live in Apigee that no pipeline deployed (console import). It should never happen.
* **Sensitive API**: consumer type PARTNER or EXTERNAL, or data classification CONFIDENTIAL or RESTRICTED. Production needs Security's approval too.

Everything is in the menu group **Releases**: **Releases** (overview and DORA metrics), **Release Requests**, **Release Policy**. Each API has its own page: click it in the overview.

---

## 1. Architect (ARCHITECT)

You are accountable for **how** changes reach production: the path, who approves what, and the gates.

### 1.1 Release policy (once, then on change)

**Releases → Release Policy**

1. **Promotion path**: pick the environments in order. Production last. Sandboxes stay out (they are not a step towards production).
2. **Promoting into…** – for each environment after the first:
   * **Approvals**: one approval per listed role (REVIEWER, OPS, ARCHITECT, PRODUCT_OWNER, SECURITY). Empty = the promotion runs as soon as it is requested.
   * **Change ticket**: the requester must give one (production: always on).
   * **Test evidence**: at least one link (test report, test run) before approval.
   * **Security for sensitive APIs**: owned by Security (section 5) – you may switch it on, only Security switches it off.
3. **Rollback approvals**: approvals for **production** rollbacks. Leave empty for the fastest restore (the Jenkins approval and the change ticket stay). Non-production rollbacks never wait.
4. **Same bundle in production**: on (recommended) – the portal shows whether the default branch holds exactly the release that was tested.
5. **Quality gates**: unit tests (*off* / *run when present* / *required for code*), Spectral (*off* / *warn* / *block*), apigeelint excluded rules. The secret scan is Security's (you may set it to *block*; only Security sets *warn only*).
6. **Save**. The approvals apply to **new** requests (open requests keep the approvals they were created with); the evidence rule applies at once.
7. If you changed the gates: **Publish gate settings** → a pull request in the APIM repo. Merge it into the base branch and the default branch – the pipelines read `ci/quality-gates.json` from the branch they build.

Suggested start: unit tests *run when present*, Spectral *off* (then *warn* for a month, then *block*), secret scan *block*.

### 1.2 Decide on exceptions

* A gate blocks a team for a good reason (e.g. an apigeelint rule that does not fit): add the rule to *excluded rules*, record why in the PR.
* Promotions across Apigee orgs are not possible (only production may be another org, built from git).

### 1.3 Watch

**Releases**: DORA metrics per environment. Targets to agree with OPS: *through the pipeline* 100 %, change failure rate falling, lead time to production in days not weeks.

---

## 2. Operations / SRE (OPS)

### 2.1 Every day

1. **Releases**: anything marked **outside pipeline**? Someone deployed in the console. Find out who, redeploy the right revision through the pipeline (or roll back), and restrict console deploy rights.
2. **Release Requests → Waiting for me**: approve what the policy gives you (default: promotions into preprod).
3. Notifications *Production run needed*: section 2.3.

### 2.2 Approve a promotion

Open the request: check **Checks at request time** (configuration complete, default branch), the evidence, the change ticket. **Approve** (pick your role if you hold several) or **Reject** with a reason.

### 2.3 Production run of a promotion

The request shows **AWAITING MANUAL** after all approvals.

1. Make sure the release is merged into the **default branch** (the request shows whether the default branch holds the tested bundle).
2. In Jenkins run **`release-prod/apigee-proxy-<proxy>`**, approve it in its approval stage (`APIGEE_PROD_APPROVERS`).
3. Back in the portal: **Check production run**. The portal finds the build, records the deployment and compares the bundle with the tested one.
   * *Same bundle* → **DEPLOYED**.
   * *Different bundle* → still recorded; OPS and the architect are notified. Find out what changed between the tested release and the default branch.
   * Build failed after deploying (smoke test) → **FAILED**: check the API now and roll back if needed (2.4).

### 2.4 Roll back

**Releases → API → Roll back** in the environment, pick the revision, give a reason (production: the change or incident ticket).

* Non-production: runs at once (`apigee-rollback-platform`), the portal checks Apigee and shows **DEPLOYED**.
* Production: after the rollback approvals of the policy (default none) the request waits for you: run **`release-prod/apigee-rollback-platform`** with the parameters shown on the request (ARTIFACT_NAME, REVISION, CHANGE_TICKET), approve it in Jenkins, then **Check production run**.

Production rolls back only to a revision it has run before.

### 2.5 Pipelines and agents

You own the agents (label `apigee`): Node.js 18+, `unzip`, `jq`, `curl`, `git`, access to the npm registry (apigeelint, Spectral). A gate that fails for *every* API at once is an agent problem, not a code problem.

---

## 3. API developer (DEVELOPER)

### 3.1 Keep the build green

Before you push, run the gates on your machine (Node 18+):

```
node ci/scripts/quality-gates.js gates --kind proxy --artifact orders-v1 --bundle proxies/orders-v1/apiproxy
```

| Gate fails | What to do |
|---|---|
| `lint` | fix the apigeelint errors printed above the summary |
| `secrets` | the report says file, line and rule. Move the value to Secret Manager and reference it (KVM entry `valueFrom.secretManager`, Guide 16 section 3.3). Never commit the value, not even to "fix it later" – it stays in git history: tell Security, they rotate it |
| `unit` | your JavaScript resources need tests: `tests/unit/<proxy>/*.test.js` run with `node --test`. With *required for code*, code without tests fails |
| `spectral` | the API spec breaks a governance rule: fix the spec in the portal (design) first, then the bundle |

Example unit test (`tests/unit/orders-v1/mask.test.js`):

```js
const test = require('node:test');
const assert = require('node:assert');
const { mask } = require('../../../proxies/orders-v1/apiproxy/resources/jsc/mask-lib.js');
test('masks card numbers', () => assert.strictEqual(mask('4111111111111111'), '************1111'));
```

### 3.2 Promote to the next environment

1. **Releases → your API**. Each environment shows the live revision and the release.
2. **Promote from <previous>** on the next environment. Fill:
   * **Change / incident ticket** when the policy asks for it;
   * **Test evidence**: label + link (test report, test run, sign-off page) – can also be added later;
   * **Notes**: what is in the release.
3. If the target environment's configuration is incomplete (F7), the request is refused: fill it first (**Configuration → API configuration**), then promote.
4. The request waits for approvals; you are notified when it is deployed. Non-production runs by itself after the last approval.
5. Production: after the approvals, merge your release into the default branch if it is not there yet; OPS runs the production job (2.3).

You cannot approve your own request.

### 3.3 Roll back non-production

**Roll back** on the environment, pick the revision, give a reason. It runs at once. Production rollbacks: also possible to request, with a ticket – OPS runs the job.

### 3.4 Your request failed

Open it: **Steps** shows the failing step and the message. Fix the cause (section 12), then **Retry** – finished steps are not repeated.

---

## 4. Development reviewer (REVIEWER)

* **At G2** (development review): open **Releases → API → Releases** tab – the dev release shows its gate results (*pass* / *warn* and which gate warned). A *warn* on `unit` or `spectral` is a review point.
* **Promotions into uat** (default policy): open the request, check that the evidence covers the change, **Approve** or **Reject** with a reason.
* You can add evidence to a request (e.g. your review notes).

---

## 5. Security (SECURITY)

### 5.1 Security gates

**Releases → Release Policy**

* **Secret scan**: keep it on **block**. *Warn only* is for a short migration window (e.g. cleaning up an old repository), and only you can set it.
* **Security for sensitive APIs** on production (and on preprod if you want an earlier look). Only you can switch it off.

### 5.2 Approve production of sensitive APIs

Notification *Approve: Promotion to prod – <api>*. Check the gate results of the release (secret scan *pass*, not *warn*), the evidence (security test, penetration test where required), and that the F7 secrets of production are Secret Manager references. **Approve** or **Reject** with the reason.

### 5.3 When a secret was found

A `secrets` finding in a pipeline means a value reached a branch. Treat it as exposed: rotate the secret, have the developer replace it with a reference, and if it was pushed to a shared branch, ask for the history to be cleaned.

---

## 6. API product owner / release manager (PRODUCT_OWNER)

You approve production releases of **the APIs you own** (the product owner named on the design). Notification *Approve: Promotion to prod – <api>*.

1. Open the request: what is in it (notes, release, spec version), the change ticket, the test evidence.
2. Is the timing right for your consumers (announced changes, freeze periods)?
3. **Approve** or **Reject** with the reason (the requester sees it).

**Releases** shows which revision of your API is live where and when it got there.

---

## 7. Tester

Testers have the portal role **TESTER** (F9). The generated API tests run in the pipeline after every deployment, and their result is a check of the release request (**API tests**); see [Guide 28](28-testing-quality-user-guide.md).

### 7.1 Evidence for each promotion

On the request: **Test evidence → Add**: a label ("UAT regression run 42") and a link to the report. Requests that need evidence cannot be approved without it.

### 7.2 Prove F8 in non-production (once)

| Test | Expected |
|---|---|
| Put a fake `-----BEGIN PRIVATE KEY-----` line in a test proxy's JavaScript, push | dev build fails at *Quality gates*, rule `private-key`, the line is **not** shown; nothing deployed |
| A proxy with JavaScript and no tests, policy *required for code* | `unit` fails |
| Promote a revision from dev to the next environment | the **same revision number** is live there; request **DEPLOYED**; *Check what is live* shows *in step* |
| Request a promotion whose target configuration has a `CHANGE-ME` | refused: configuration incomplete |
| Approve your own request | refused |
| Roll back the next environment to the previous revision | live at once; the replaced deployment shows **rolled back**; change failure rate goes up |
| Import a revision in the Apigee console and deploy it, then *Check what is live* | an **outside pipeline** row |

---

## 8. DevOps and release manager

### 8.1 One-time setup

1. Agents: Node 18+, `unzip`, `jq` (2.5).
2. `npm run bootstrap:apim` (portal server) → merge the PR into the base branch and the default branch. Creates `apigee-promote-platform`, `apigee-rollback-platform`, `release-prod/apigee-rollback-platform`.
3. Jenkins global properties as for the other `release-prod` jobs: `APIGEE_PROD_ENV`, optional `APIGEE_PROD_ORG`, `APIGEE_PROD_CREDENTIALS_ID`, `APIGEE_PROD_APPROVERS`.

### 8.2 Production runs

* Promotion: `release-prod/apigee-proxy-<proxy>` (no parameters to change; it builds the default branch, runs the gates, waits for approval, deploys, smoke test).
* Rollback: `release-prod/apigee-rollback-platform` with ARTIFACT_KIND `proxy`, ARTIFACT_NAME, REVISION, CHANGE_TICKET (required) and REQUEST_ID from the portal request.
* After each: the requester or OPS presses **Check production run** in the portal.

Do not change the build description of these jobs: the portal reads the `apim-release` line from it.

### 8.3 Non-production jobs

`apigee-promote-platform` and `apigee-rollback-platform` are run by the portal with parameters. Running them by hand works (the release record is read by the next sync) but skips the portal's approvals – don't.

---

## 9. Portal administrator (ADMIN)

* Roles: ARCHITECT (policy), SECURITY, OPS, PRODUCT_OWNER (and the product owner on each design), REVIEWER.
* Setup: [Guide 17](17-cicd-release-framework.md), section 10. **Admin → Health → Releases (F8)** lists what is missing.
* ADMIN passes every role check: use it for setup, not to approve releases (segregation of duties).

---

## 10. Common scenarios

| Scenario | Who | Steps |
|---|---|---|
| New API to production | DEV → approvers → OPS | development request deploys dev · promote step by step (3.2) · approvals (2.2, 4, 5.2, 6) · production run (2.3) |
| Fix in production | DEV → … | normal path, faster: the fix is a new revision promoted like any other; for an outage roll back first (2.4) |
| Bad release in uat | DEV | roll back uat (3.3), fix, promote again |
| Production incident after a release | OPS | roll back production (2.4) with the incident ticket |
| Gate blocks every API | OPS | agent (2.5) or a policy change that was published (1.1) |
| Change the approvals | ARCHITECT | 1.1 – applies to new requests |
| Someone deployed from the console | OPS → SEC | 2.1 |

## 11. First pilot (end to end)

1. ADMIN: roles assigned; setup done (Guide 17, section 10).
2. ARCHITECT + SECURITY: release policy saved; gate settings published and merged (1.1, 5.1).
3. DEV: one API – run the gates locally (3.1); push a change; dev build green with a release record.
4. TEST: section 7.2 in non-production.
5. DEV: promote the API along the path to the last non-production environment (3.2) with evidence; approvers approve.
6. DEV + OPS + PO (+ SEC if sensitive): production promotion (3.2, 2.3, 6).
7. OPS: a non-production rollback and back again (2.4).
8. ARCHITECT + OPS: look at the DORA metrics after a month; decide on Spectral *block* and unit tests *required for code*.

## 12. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Pipeline *Quality gates* FAIL, `lint` | apigeelint errors – fix them (3.1). |
| *secret scan failed for … Nothing was deployed.* / `secrets` FAIL | A secret in the bundle or a configuration file: move it to Secret Manager (3.1, 5.3). |
| `unit` FAIL *code resources but no tests* | Add `tests/unit/<proxy>/*.test.js` or ask the architect about the policy (1.1). |
| `spectral` WARN *.spectral.yaml is missing* | Export the ruleset (Governance Rulesets → Export for Spectral) and commit it to the repository root. |
| `npx: command not found` / `node: not found` / `unzip: command not found` | Agent tools (2.5). |
| *A change ticket is required for <env>* | Give the ticket number (letters, digits, `- _ . /`). |
| *The configuration of <env> is incomplete: … Fill it first* | F7: Configuration → API configuration for that environment. |
| *… has no recorded deployment in <env>: deploy it there first (or Check what is live)* | The API is not live in the previous environment yet, or it was deployed before F8 – **Check what is live** on the API page. |
| *A release request for … in <env> is already open* | Finish, cancel or retry the open one. |
| *You cannot approve your own request* | Another person with the role approves. |
| *Needs: PRODUCT_OWNER … (the API's product owner for PRODUCT_OWNER)* | You do not hold a required role, or you are not this API's product owner. |
| *Test evidence is required for <env>: add it to the request first* | Add evidence (7.1). |
| *Give the reason for the rejection* | A rejection needs a comment. |
| *Only Security relaxes the secret scan …* | Ask Security (5.1). |
| *The release policy was changed by someone else* | Reload the page and make your change again. |
| *<a> and <b> are in different Apigee orgs* | Promotion across orgs is not possible; deploy through the target org's pipeline. |
| Run fails *ci/Jenkinsfile.promote is not in the APIM repo branch …* | Bootstrap not merged (8.1), then **Retry**. |
| Run fails *revision N of … does not exist* | The revision was deleted in Apigee: promote a newer one. |
| *No release-prod/apigee-proxy-… build since the approval has a release record … yet* | Run the production job (or wait until it finished), then **Check production run** again. |
| *Production differs from the tested release* | The default branch is not what was tested: compare the commits; if wrong, roll back and promote the right release. |
| *Revision N was never recorded in prod* | Production rolls back only to a revision it ran; pick one from the list. |
