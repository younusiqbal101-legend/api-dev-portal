# Guide 22 – Data governance & privacy: what each role does

This is the hands-on manual for framework F3. Every API and every field it exposes carries a **data class**. The class decides what is masked in Apigee debug sessions, how long log entries are kept, whether the API may be cached and whether Data Governance must review the design. Find your role in the table and follow your section. How it works inside is in [Guide 21](21-data-governance-framework.md).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Data governance | **DATA** (new) | [1](#1-data-governance-data) | **accountable**: field catalogue, class policies (retention, review, caching), data review of designs, deployments |
| API designer | DESIGNER | [2](#2-api-designer-designer) | classify the API and mark its fields in the spec |
| Design reviewer | APPROVER | [3](#3-design-reviewer-approver) | approve only after the data review is cleared |
| Security | SECURITY | [4](#4-security-security) | masking and encryption controls; your own review stays |
| API developer | DEVELOPER | [5](#5-api-developer-developer) | no cache shared flow on restricted data, never log payloads, the registration step |
| Development reviewer | REVIEWER | [6](#6-development-reviewer-reviewer) | check the data points at G2 |
| Operations / SRE | OPS | [7](#7-operations--sre-ops) | deploy mask sets, apply log retention, watch what is live |
| API product owner | PRODUCT_OWNER | [8](#8-api-product-owner-product_owner) | know which data your API exposes |
| Architect | ARCHITECT | [9](#9-architect-architect) | logging shared flow, jobs, deployments |
| Portal administrator | ADMIN | [10](#10-portal-administrator-admin) | the DATA role, setup, health |

**Words used in this guide**

* **Data class**: PUBLIC < INTERNAL < CONFIDENTIAL < RESTRICTED. The **API class** (`x-api-metadata.dataClassification`) is the most sensitive data the API exposes. A **field class** can never be higher than the API class.
* **Term**: an entry of the **field catalogue**, such as `customer.email` or `payment.cardNumber`. It has a class, says whether it is personal data, and lists allowed purposes, retention, an owner team and aliases.
* **Markers** on a property or parameter:
  * `x-data-term: customer.email` – the term gives the class (preferred);
  * `x-data-classification: RESTRICTED` – an explicit class;
  * `x-pii: true` – personal data, at least CONFIDENTIAL.
  * A field without a marker inherits the API class.
* **Masked field**: a field marked `x-pii`, or classified CONFIDENTIAL / RESTRICTED explicitly or through its term. Apigee hides it in debug sessions (traces).
* **Mask set**: the masked JSON paths, headers and query parameters of one API. An environment's **debug mask** is the credentials **baseline** plus the mask sets of all its APIs.
* **Data review**: Data Governance's review of a design. It is required when the class policy says so (by default CONFIDENTIAL and RESTRICTED) or when any field is RESTRICTED.
* **Data deployment**: writes an environment's debug mask and the `A.<proxy>` entries of the KVM `data-governance` (class and log retention per API).

Everything is in the menu group **Data governance**:
* **Data Governance**, with the tabs Coverage, Field catalogue, Classes & retention, Exposures, Deployments and Standard;
* **Field Catalogue**.

Each API design has a **Data** tab, and a **Data review** row on its Overview.

---

## 1. Data governance (DATA)

You own the catalogue, the class policies and the data review. You approve every restricted exposure.

### 1.1 Field catalogue (once, then on change)

1. **Data governance → Field Catalogue**: review the 15 seeded terms with your DPO / legal team.
2. **Add term** for business data your APIs expose. For each term:
   * name: lower-case and dotted, e.g. `company.vatNumber`;
   * title and description;
   * class; personal data (tick it, and choose at least CONFIDENTIAL);
   * category; purposes (e.g. `service-delivery`, `payments`, `fraud-prevention`);
   * record retention in days (empty = as long as the business relationship);
   * owner team;
   * **aliases**: the property names designers use, e.g. `vatNumber`, `vatId`. The portal suggests the term for unmarked fields with those names.
3. Every save needs a comment and is kept in the term's **History**.
4. Click a term to see **where it is exposed**: the APIs, proxies, operations and fields. Rows marked *name only* are fields named like an alias that are not marked yet; ask the designer to mark them.
5. A term you no longer want: set it to **Deprecated**; do not rename it. Specs that use the term keep working.

Raising a term's class affects every API that uses it at its next lint, data review and data deployment. Tell the owners of the affected APIs (look at the term's exposures first).

### 1.2 Class policies

**Data Governance → Classes & retention → Edit**:

| Setting | Meaning | Limits |
|---|---|---|
| Log retention (days) | how long Cloud Logging keeps the API's log entries (OPS applies it) | 1–3650 |
| DATA review | designs of this class need your review before approval | always on for RESTRICTED |
| Caching | shared caches allowed / private caches only / never | RESTRICTED = never; CONFIDENTIAL never in shared caches |

After a change, run a data deployment per environment (1.4) and tell OPS that the retention changed (section 7.2).

### 1.3 Data review of a design

You get a notification and a dashboard task **Data review: &lt;API&gt;** when a design that needs you is submitted.

1. Open the design → **Data** tab:
   * the API class and the highest field class;
   * every field with its class, its markers and whether it is masked;
   * *looks personal*: a field named like personal data with no marker (rule DATA-004);
   * *suggest x-data-term*: an alias of a catalogue term;
   * unknown terms; and the API's mask set.
2. Check:
   * every personal or sensitive field is marked and masked;
   * no personal data sits in a path parameter (it cannot be masked; rule SEC-005);
   * the API returns only the data its purpose needs (data minimisation, OWASP API3);
   * the purposes of the terms fit the API's purpose;
   * restricted data is justified (DPO agreement; Security also reviews);
   * the class retention fits.
3. **Data review** (top right) → *Cleared*, or *Concerns – needs changes* with a comment. You cannot review your own design.
4. The design reviewer (APPROVER) cannot approve until you clear it. If you raised concerns, the designer changes the spec and resubmits; you review again.

### 1.4 Deploy

> **F5 payload logging:** each API's entry now also carries `maskFields`, the names the target and service callout logs
> mask. Run one deployment per environment after the logging change, otherwise CONFIDENTIAL APIs log no bodies. You also
> decide payload logging per environment with SECURITY (Observability → Settings; [Guide 36, section 3](36-target-callout-logging-user-guide.md#3-security-security-and-data-governance-data)).

**Data Governance → Deployments** → choose the environment:

1. Check the preview:
   * the files;
   * the APIs, each with its class and number of masked fields;
   * the log retention per class;
   * the debug mask to deploy;
   * *What is live* (missing paths, KVM differences).
2. **Deploy to &lt;env&gt;**. The portal commits the files, opens a PR, runs `apigee-datagov-platform`, and reads the mask and the KVM back.
3. Production: **Prepare production deployment**. Then merge the PR and run `release-prod/apigee-datagov-platform` in Jenkins (it asks for approval).

Deploy:
* after the first setup;
* after you change a policy or a term class;
* regularly (e.g. weekly), so that new and retired APIs reach every environment. Development requests register new APIs in dev only.

### 1.5 Watch (weekly)

**Coverage**:

| KPI | Target |
|---|---|
| APIs with a classification | 100 % |
| Fields classified explicitly | rising |
| Unmarked personal data (suspected) | 0 |
| Restricted APIs without DATA approval | 0 |
| Debug-mask coverage (lowest environment) | 100 % |

Open the APIs with suspects and agree fixes with their designers. Use **Exposures** for questions like "which APIs expose national ids?": choose the term `customer.nationalId` or the class RESTRICTED.

---

## 2. API designer (DESIGNER)

1. Set the API class in `info.x-api-metadata.dataClassification`: the most sensitive data the API exposes.
2. Mark every field that holds personal or sensitive data. Prefer a catalogue term:
   ```yaml
   email:
     type: string
     format: email
     maxLength: 254
     x-pii: true
     x-data-term: customer.email
   nationalId:
     type: string
     maxLength: 20
     x-data-term: customer.nationalId       # RESTRICTED – the API must be RESTRICTED too
   ```
   Find terms under **Data governance → Field Catalogue** (search by name or alias). If no term fits, use `x-data-classification` and ask DATA to add a term.
3. Do not mark everything: only fields marked `x-pii` or classified CONFIDENTIAL / RESTRICTED are masked, and the mask applies to every API in the environment. Fields that are not sensitive simply inherit the API class.
4. Never put personal data in a path (`/customers/{email}`): it cannot be masked. Use an id.
5. Fix the lint findings:

   | Rule | Meaning | Fix |
   |---|---|---|
   | DATA-001 (error) | invalid class value or term name | use PUBLIC / INTERNAL / CONFIDENTIAL / RESTRICTED; term names are lower-case and dotted |
   | DATA-002 (error) | a field is classified above the API | raise the API class (or correct the field) |
   | DATA-003 (error) | `x-pii` field below CONFIDENTIAL | raise the API class to CONFIDENTIAL, or classify the field |
   | DATA-004 (warning) | a field looks like personal data but has no marker | add `x-pii` / `x-data-term`, or leave it if it is not personal data |

6. Before you submit, open the design's **Data** tab: no *looks personal*, no unknown term, every sensitive field masked. Accept or reject the suggestions.
7. CONFIDENTIAL and RESTRICTED designs get a **Data review** (and a Security review). Answer DATA's concerns, then resubmit.

The YAML generator (Guide 07) compares every field name with the field catalogue and marks matches with `x-pii` and `x-data-term`. It raises the API to the class of the most sensitive field and says so in the header comment; check the generated classification. For partner and public consumers it lists the personal fields that leave the company as an open question.

---

## 3. Design reviewer (APPROVER)

* The **Data review** row on the Overview shows *Waiting for Data Governance*, *Cleared* or *Concerns*.
* The review dialog does not let you approve while the data review (or the Security review) is open or has concerns. You can still request changes or reject.
* Check that the classification is plausible for the API's purpose. If it is not, request changes and say why.

---

## 4. Security (SECURITY)

* Your review of CONFIDENTIAL / RESTRICTED / partner designs stays as it is (Guide 20). For RESTRICTED data you still record the DPO agreement reference.
* **Data Governance → Standard** shows the baseline mask (credentials and tokens are always hidden) and the runtime controls. Agree changes to the baseline with the architects (it is code: `data.standard.ts`).
* Production debug sessions still need approval; the mask reduces, but does not remove, the risk.
* Check *What is live* when you investigate an incident: is the field masked in that environment?

---

## 5. API developer (DEVELOPER)

* **Never log payloads**. F5 logs metadata only; do not add MessageLogging or a JavaScript that logs bodies or headers.
* **Caching**: an API with RESTRICTED data cannot use a shared flow whose name contains `cache`. Validation of the development request refuses it ("RESTRICTED data is never cached"). Do not cache CONFIDENTIAL responses in shared caches either. Generated proxies send `Cache-Control: no-store`.
* **Provisioning**: once dev has had a data deployment, your request:
  * commits `data/registrations/<dev>/<proxy>.json`;
  * runs the step **Register the mask set and data class of the API in dev (F3)** before the proxy is deployed.
  If it fails with "`ci/Jenkinsfile.datagov` is not in the APIM repo", ask the architect to run the bootstrap, then **Retry**.
* Your backend should also apply the classification: no personal data in its own logs; encryption at rest for RESTRICTED data.

---

## 6. Development reviewer (REVIEWER)

At G2, also check:
- [ ] no cache shared flow on an API with RESTRICTED data (validation shows it as an error);
- [ ] no MessageLogging / DataCapture policy or payload-logging script added to the proxy (F5 logs centrally; the generator never adds them);
- [ ] the registration step succeeded (or was skipped because dev has no data deployment yet – then tell DATA / OPS);
- [ ] personal data is not in path parameters.

---

## 7. Operations / SRE (OPS)

### 7.1 Deployments

You can deploy like DATA (section 1.4). Production always goes through the `release-prod` job.

### 7.2 Log retention

**Data Governance → Deployments** shows the retention per class. The file `data/logging/retention.json` in the APIM repo holds, for each class, the bucket name and the sink filter. When it changes:

1. create or update one log bucket per class with that retention (`gcloud logging buckets create|update apim-logs-<class> --retention-days=<n>`);
2. create a sink per class with the file's filter into its bucket;
3. exclude the routed entries from the `_Default` sink;
4. give read access to the CONFIDENTIAL and RESTRICTED buckets only to the on-call group.

The exact commands are in Guide 21, section 10.

### 7.3 What is live

**Deployments → What is live in &lt;env&gt;** (non-production):
* how many paths / variables of the expected mask are missing from the live debug mask;
* whether KVM `data-governance` matches (missing / outdated / extra `A.*` keys).

Production: after the `release-prod` job, read the job log (it prints the mask it set and every KVM key written and deleted).

### 7.4 Log entries

Every structured log entry now has `dataClass` (null when the proxy is not registered yet). Use it in log queries and dashboards: `jsonPayload.dataClass="RESTRICTED"`.

---

## 8. API product owner (PRODUCT_OWNER)

* The design's **Data** tab shows which data your API exposes and how it is classified.
* Consumers get the whole response of the operations in their product. Filtering fields per consumer (entitlements) is not built yet (F3 Advanced), so keep restricted data in separate operations or products and approve consumers accordingly.
* Your API's class sets the retention of its log entries. Ask DATA if you need a different retention.

---

## 9. Architect (ARCHITECT)

* `sf-logging-v1` now reads `A.<proxy>` from KVM `data-governance` and writes `dataClass`. Redeploy it after the bootstrap (Guide 21, section 10, step 3).
* You can deploy data governance; you own `Jenkinsfile.datagov` and the `datagov` kind of `apigee-deploy.sh`.
* Keep `LOG_SCHEMA` and `obs-build-log.js` in step (tested), and keep the baseline mask complete for new credential fields.

---

## 10. Portal administrator (ADMIN)

* Give the **DATA** role to the data governance team (**Admin → Users & Roles**). The demo user is `data@example.com`.
* Run the setup checklist in Guide 21, section 10.
* **Admin → Integration Health → Data governance (F3)**: OK when KVM `data-governance` exists, the debug mask is readable and hides `authorization`, and every environment has had a successful data deployment. It only warns, never fails.

---

## 11. Common scenarios

| Scenario | What to do |
|---|---|
| New API with customer e-mail | Designer: API CONFIDENTIAL, `email` with `x-pii` + `x-data-term: customer.email`. DATA reviews, Security reviews, APPROVER approves. Provisioning registers the mask in dev. |
| API exposes a national id | API RESTRICTED, field `x-data-term: customer.nationalId`. DATA review (always), Security review with the DPO reference. No cache shared flow. |
| Lint DATA-004 on `name` of a product | It is not personal data: leave the warning, or classify the field `INTERNAL` to make the decision explicit. |
| Lint DATA-002 | A field is above the API class: raise the API class. |
| "Which APIs expose card numbers?" | Data Governance → Exposures → term `payment.cardNumber` (or class RESTRICTED). |
| A field shows in a production trace | OPS: What is live / the `release-prod` job log. Is the field marked in the spec? If it is only inherited, mark it and redeploy. |
| Retention must change | DATA edits the class policy → deploys → OPS updates the bucket. |
| Approve button disabled | The data review (or the Security review) is pending or has concerns. |

---

## 12. First pilot (end to end)

1. ADMIN / ARCHITECT: run setup steps 1–3 of Guide 21, section 10; give someone the DATA role.
2. DATA: check the catalogue and policies; **Deploy to dev**: SUCCEEDED, read-back verified.
3. OPS: apply `retention.json` for one class (CONFIDENTIAL) and check that entries arrive in `apim-logs-confidential`.
4. DESIGNER: a CONFIDENTIAL API with an `email` field marked with `customer.email`; the Data tab shows it as masked; submit.
5. DATA: data review → *Cleared*. SECURITY: security review. APPROVER: approve.
6. DEVELOPER: development request; validate, submit; REVIEWER approves. Provisioning: the registration step runs before the proxy is deployed.
7. OPS / TESTER:
   * start a debug session in dev, call the API: `email` is shown as `*****`, and `Authorization` too;
   * the log entry has `"dataClass": "CONFIDENTIAL"`.
8. DATA: Coverage shows the API as classified and approved, and the mask coverage for dev is 100 %.

---

## 13. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "A data governance deployment to … is already running" | Wait for it, or open it and **Retry** if it failed. |
| Registration step skipped | Dev has no successful data deployment yet. The next environment deployment includes the API. |
| Registration failed: `Jenkinsfile.datagov` missing | The APIM repo does not have F3 yet → `npm run bootstrap:apim`, merge, **Retry**. |
| Job fails "environment … does not match" | The file was written for another environment. Deploy from the portal; do not copy files between folders. |
| Read-back says *Apigee is mocked* / *production* | Expected. Production is checked through the `release-prod` job log. |
| Log entries have `dataClass: null` | The proxy has no `A.<proxy>` key (not registered or deployed), or `sf-logging-v1` is the old revision → deploy data governance / redeploy the shared flow. |
| A field is not masked | It is not marked: inherited classes are not masked. Mark it (`x-pii` / `x-data-term`) in a new version, then deploy. |
| "RESTRICTED data is never cached" in validation | Remove the cache shared flow from the development request. |
| "Term not valid: personal data (pii) is at least CONFIDENTIAL" | Raise the term's class, or untick personal data. |
| "Class policy not valid" | RESTRICTED always needs the review and no caching; CONFIDENTIAL cannot use shared caches. |
| The Data tab says it needs a role on the API team | Consumers do not see it; staff roles do. |
