# Guide 26 – Reusable mediation patterns: what each role does

This is the hands-on manual for framework F6. Proxies use **approved, versioned shared flows**, called patterns, instead of policies copied from proxy to proxy. You select a pattern in the development request, and the generator inserts it with its parameters. A fix to a pattern reaches every API at the next deployment of the shared flow.

Find your role in the table and follow your section. How it works inside is in [Guide 25](25-mediation-patterns-framework.md). The development rules are in the [development guidelines](../05-development-guidelines.md) (*Mediation patterns*).

| Your role | Portal role | Your section | You mainly… |
|---|---|---|---|
| Architect | **ARCHITECT** | [1](#1-architect-architect) | **accountable**: the pattern library, versions, compatibility; decide and publish proposals |
| API developer | DEVELOPER | [2](#2-api-developer-developer) | select patterns, enter backend credentials once, propose new patterns |
| Development reviewer | REVIEWER | [3](#3-development-reviewer-reviewer) | block hand-written equivalents of a pattern |
| Security | SECURITY | [4](#4-security-and-data-governance-security-data) | sign off patterns that handle credentials |
| Data governance | DATA | [4](#4-security-and-data-governance-security-data) | sign off patterns that handle classified data |
| Operations | OPS | [5](#5-operations-ops) | deploy the pattern shared flows; fill the environment KVMs; propose patterns |
| Tester | TESTER | [6](#6-tester-tester) | regression tests per pattern version (planned) |
| Designers, approvers, product owners | DESIGNER, APPROVER, PRODUCT_OWNER | [7](#7-other-roles) | read the catalogue |
| Portal administrator | ADMIN | [8](#8-portal-administrator-admin) | migration, bootstrap, checks |

**Words used in this guide**

* **Pattern**: an approved shared flow (`sf-<purpose>-v<n>`) with a fixed contract. The contract is its inputs (FlowCallout parameters), its outputs (flow variables and headers) and its errors.
* **Catalogue**: every pattern with its status:
  * **available**: you select it in the development form;
  * **platform**: chosen through its own framework, e.g. traffic or security profile;
  * **planned**.
* **Attach point**: where the FlowCallout goes, e.g. the Target PreFlow. The portal decides this, not you.
* **Hand-written equivalent**: proxy policies or a new shared flow that do what a pattern does. The reviewer refuses them.
* **Proposal**: a request for a new pattern, or for a new version of one.

Everything is on **Development governance → Mediation Patterns** (`/patterns`).

---

## 1. Architect (ARCHITECT)

You are **accountable** for F6: the library, its versions, compatibility and new patterns.

### 1.1 Proposals (daily, from the dashboard)

1. The dashboard lists *Pattern proposal: sf-…*. Open it, or go to **Mediation Patterns → Proposals** and filter *REQUESTED*.
2. Check two things first:
   * whether an existing pattern, or a parameter on one, already covers the need;
   * whether the need is shared by more than one API (see *APIs that need it*).
3. **Accept** or **Reject**, with a comment. You cannot decide your own proposal: another architect, or ADMIN, decides it.
4. After you accept, SECURITY and / or DATA are notified if the proposal touches credentials or classified data.
5. Build it once, with tests, in a pull request on the portal repository:
   * the shared flow in `templates/apim-repo/sharedflows/<name>/sharedflowbundle` (ES5 JavaScript, errors through `sf-error-handler-v1`);
   * the catalogue entry in `services/portal-api/src/modules/patterns/patterns.standard.ts`, with purpose, how to use it, inputs, outputs, errors, configuration, what it replaces and an example;
   * the entry in `PLATFORM_ARTIFACTS` (after `sf-error-handler-v1`);
   * tests in `tests/patterns.test.ts`, which run the JavaScript in a simulated message context;
   * generator support, if the development form should offer it.
6. After the merge, OPS runs `npm run bootstrap:apim` and deploys it. Then click **Mark as available** on the proposal. This works only when every sign-off is given and the catalogue lists the pattern as *available*. The proposer is notified.

### 1.2 Versions and compatibility (on change)

* A **non-breaking** change keeps the name (`-v1`) and reaches every API at the next deployment of the shared flow. Examples: a bug fix, a new optional parameter, a new mode.
* A **breaking** change is a new shared flow, `sf-<purpose>-v2`. Examples: a renamed or removed parameter, a changed output variable, different error codes.
  * Both versions stay deployed, and APIs move with their next development request.
  * A proposal with the name of an existing pattern is refused with the next version suggested.
* Before you change a pattern, open it in the catalogue: **Used by** lists the development requests that use it. Tell their developers.

### 1.3 Watch (weekly)

**Overview** tab:

| KPI | Meaning | Act when |
|---|---|---|
| Pattern reuse rate | development requests that use a selectable pattern | low: promote the catalogue; check the hints |
| Hand-written equivalents | requests with backend auth generated into the proxy (`*_FROM_KVM`), or a new shared flow named like a pattern | > 0: talk to the developers; is a parameter missing? |
| Development lead time | median hours from assigned to submitted | grows: which integration need is missing a pattern? |
| Usage per pattern | requests per pattern | for impact before a change |
| Open proposals | waiting for you / being built | waiting: decide them |

---

## 2. API developer (DEVELOPER)

### 2.1 Before you build

Open **Mediation Patterns → Catalogue**. If an *available* pattern does what you need, select it (2.2) instead of writing policies. If only a *planned* one does, ask the architects for its date or propose it (2.4).

### 2.2 Select patterns in the development request

Open your development request and go to the **Patterns** tab.

**Backend authentication – `sf-target-auth-v1`**: the proxy authenticates itself to the backend.

1. Switch it on. Then set **Target & KVM → Backend authentication** to **NONE**: the pattern replaces it, and the form refuses both together.
2. Choose the **Mode**:
   * **OAuth client credentials**: the token URL (https) and an optional scope, then the **client ID** and **client secret**. The token is cached until 60 s before it expires.
   * **Basic**: **username** and **password**.
   * **API key**: the header name (default `x-api-key`; not `Authorization`) and the **API key**.
3. Type the credentials once. When you **save the draft**, the portal stores them in Secret Manager and keeps only the reference. You never see them again, and they are never in git or in the proxy. To change one, type the new value: a new secret version is created.
4. Google ID / access tokens (Cloud Run, Google APIs) are not part of this pattern. Keep using *Target → Backend authentication* for them.

**Response cache – `sf-cache-v1`**: for GET operations whose answer may be reused.

1. Add the operation and a TTL in seconds (1–86400).
2. Answers are cached **per consumer**, so one app never gets another app's answer. The key includes the path, the query and Accept. Only 200 answers up to 256 KB are kept. A consumer can bypass the cache with `Cache-Control: no-cache`.
3. A cached answer skips the backend and carries `X-Cache: HIT`. The traffic limits still count it.
4. Not allowed when the API's data class is never cached (RESTRICTED by default, F3). The form tells you.

**Idempotency – `sf-idempotency-v1`**: for POST operations that create something (orders, payments).

1. Select the operations. Set **Remember keys for** (60–604800 s, default 1 day) and **Header required**. With *required*, a call without `Idempotency-Key` gets 400.
2. A retry with the same key and the same body gets the first answer again (`Idempotent-Replayed: true`) without calling the backend. The same key with another body gets 422 `IDEMPOTENCY_KEY_REUSED`.
3. The backend must still deduplicate: two identical calls at the same moment can both reach it.
4. Declare the `Idempotency-Key` header in the design. The library parameter `idempotencyKey` (F1) does this, and lint rule IDEM-001 reminds the designer.
5. Not allowed for never-cached data classes either.

### 2.3 Validate and submit

* **Validate** shows rule problems, which block, and **Pattern hints**, which are advice the reviewer reads. Hints include:
  * *Backend authentication "BASIC_FROM_KVM" is generated into the proxy: use the pattern sf-target-auth-v1*;
  * *New shared flow sf-my-cache-v1 looks like the catalogue pattern sf-cache-v1*.

  Follow them, or explain in the request notes why the pattern does not fit.
* Before you submit, check that the pattern shared flows are deployed in dev. The portal checks this and tells you which are missing; ask OPS.
* After provisioning, the proxy has:
  * `FC-TargetAuth` in the target PreFlow;
  * `FC-Cache-<operation>` / `FC-Idem-<operation>` at the end of the operation flows;
  * `FC-CacheRespond` / `FC-IdemRespond` in the PostFlow;
  * a RouteRule `pattern-short-circuit`.

  The target-auth KVM file is in `kvms/dev/framework/<proxy>/target-auth.json` and holds references only. Do not edit these by hand; change the request.

### 2.4 Propose a pattern

When several APIs need the same mediation and no pattern covers it:

1. Go to **Proposals → Propose a pattern**.
2. Fill in:
   * the name `sf-<purpose>-v1`;
   * the integration need (at least 30 characters);
   * the attach point and the inputs;
   * the APIs that need it;
   * whether it handles credentials or classified data.
3. ARCHITECT decides. You are notified, and again when the pattern is available. You can contribute the shared flow with tests in the architects' pull request.

---

## 3. Development reviewer (REVIEWER)

1. In the review of a development request, read the **Pattern hints**, the generated bundle, and the request's new shared flows.
2. Confirm the checklist item **No hand-written equivalent of a catalogue pattern**. Request changes when the request does any of the following:
   * generates backend authentication into the proxy (`BASIC_FROM_KVM` / `API_KEY_FROM_KVM`, or hand-written token calls);
   * adds a response cache, `LookupCache` / `PopulateCache` or `Idempotency-Key` handling of its own;
   * adds a new shared flow that duplicates a catalogue pattern.

   Accept a justification only when the pattern truly cannot be used, and suggest a proposal instead.
3. Check that a cached operation returns no per-request data that must not be reused, such as one-time links.

---

## 4. Security and data governance (SECURITY, DATA)

1. The dashboard lists *Pattern sign-off: sf-…* for accepted proposals:
   * SECURITY for proposals that handle credentials or tokens;
   * DATA for proposals that handle classified data.
2. Read the proposal and the shared flow in the architects' pull request. Check:
   * **SECURITY**:
     * credentials come from Secret Manager / encrypted KVMs, only into `private.*` variables, never logged or returned;
     * failure is closed (no unauthenticated backend call);
     * token caching is bounded;
     * errors do not echo secrets.
   * **DATA**:
     * no field values in logs;
     * cache keys are per consumer;
     * classes that must not be cached are refused (F3);
     * stored copies have a bounded lifetime.
3. Click **Security sign-off** or **Data sign-off**, with an optional comment. You cannot sign off your own proposal. The architect can publish only after every required sign-off.
4. The three available patterns were reviewed as part of F6:
   * `sf-target-auth-v1` handles credentials;
   * `sf-cache-v1` and `sf-idempotency-v1` handle data.

   The F3 data class rule refuses the cache and idempotency patterns for RESTRICTED APIs.

---

## 5. Operations (OPS)

1. **Deploy the pattern shared flows**. `npm run bootstrap:apim` puts `sf-target-auth-v1`, `sf-cache-v1` and `sf-idempotency-v1` in the platform PR. After the merge, `npm run bootstrap:apim -- --deploy` (or the platform release jobs) deploys them after `sf-error-handler-v1`. They must be deployed in an environment before any proxy that uses them.
2. **Environment KVMs for backend authentication**. For each environment other than dev, the portal commits a write-once placeholder, `kvms/<env>/framework/<proxy>/target-auth.json`, with `CHANGE-ME`. Before the first deployment of the proxy there:
   1. create the secrets in that environment's Secret Manager;
   2. replace the token URL and the references in the file;
   3. run the KVM job.

   The deploy script refuses files that still contain `CHANGE-ME`. Production is changed only through the `release-prod` jobs (F7 / F8).
3. **Errors in operations**:
   * `PATTERN.TARGET_AUTH_CONFIG` (500): the KVM entry or a credential is missing or wrong in that environment.
   * `PATTERN.TARGET_AUTH_TOKEN` (502): the backend token endpoint refused, or did not answer (check its availability and the client credentials).

   Both appear in the F5 logs and dashboards.
4. You can propose patterns too, for example for recurring operational needs.

---

## 6. Tester (TESTER)

The shared-flow tests run with the portal tests (`npm test`). The generated F9 suite of every API that uses a pattern runs after each deployment, so a pattern change shows up in the runs of those APIs (**Testing & Quality → Runs**, [Guide 28](28-testing-quality-user-guide.md)). Report a pattern bug as a defect with the category **MEDIATION**. Planned for F6 Advanced (backlog E26):

* a regression proxy per pattern version;
* a regression run for every API listed in **Used by** when a pattern changes.

---

## 7. Other roles

DESIGNER, APPROVER and PRODUCT_OWNER can read the catalogue. Designers find there which behaviour the platform gives for free:

* `Idempotency-Key` handling;
* caching with `X-Cache`;
* backend authentication.

They declare what consumers see, such as the `Idempotency-Key` header, the 422 response, and caching notes in the operation description.

---

## 8. Portal administrator (ADMIN)

1. Migration 018 runs with `npm run seed` or at API start. It adds the `pattern_requests` table.
2. Run the platform bootstrap and deployment (section 5) together with OPS. **Changes to cloud resources need the owner's explicit OK.**
3. Check after go-live:
   * **Mediation Patterns** shows 14 patterns, 3 of them available;
   * a test development request with backend OAuth saves a draft without keeping the secret (the credential field is empty after reload);
   * `npm test` is green.
4. ADMIN passes every role check, but cannot decide or sign off their own proposal.

---

## 9. Common scenarios

| Situation | What to do |
|---|---|
| The backend needs OAuth client credentials | Developer: **Patterns → Backend authentication → OAuth client credentials**; set *Target → Backend authentication* to NONE |
| An existing API has `BASIC_FROM_KVM` | At its next development request, switch to the pattern (mode Basic). The hint reminds the developer and reviewer |
| A list operation is slow and called often | Cache it with a short TTL (e.g. 60 s), if the data class allows it |
| Consumers retry payments after timeouts | Idempotency on the create operation, *Header required* on; document the header in the design |
| A backend speaks SOAP / XML | `sf-transform-json-xml-v1` is planned. Propose it, or use a justified new shared flow in the meantime |
| A pattern needs a breaking change | Propose `-v2`. Keep `-v1` deployed until **Used by** is empty |
| `TARGET_AUTH_CONFIG` in test / prod only | The environment's `target-auth.json` still has placeholders, or the KVM job has not run |

---

## 10. First pilot (end to end)

1. ADMIN / OPS: apply migration 018; bootstrap and deploy the three shared flows in dev.
2. DEVELOPER: take one API with an OAuth backend, one GET list operation and one POST create operation. Select backend authentication, the cache (60 s) and idempotency (required). Save, validate and submit.
3. REVIEWER: check the hints and the checklist; approve.
4. After provisioning, call the GET twice (the second answer has `X-Cache: HIT`). POST twice with the same `Idempotency-Key` (the second answer has `Idempotent-Replayed: true`), then with another body (422).
5. ARCHITECT: after two weeks, compare **Overview → reuse rate** and the **lead time**.

---

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| *Choose one backend authentication* | Set *Target & KVM → Backend authentication* to NONE, or switch the pattern off |
| *Enter the proxy name before the backend credentials* | The secret name contains the proxy name; fill the General tab first |
| *Only enabled GET operations can be cached* | The operation is not a GET, or it is disabled in Resources |
| *… data is never cached (data class policy)* | The API is RESTRICTED (F3). Remove the cache / idempotency pattern; the backend handles `Idempotency-Key` itself |
| *Framework sf-… is not deployed in dev* | OPS deploys the platform shared flows (section 5.1) |
| Always `X-Cache: MISS` | The consumer sends `Cache-Control: no-cache`, the answer is not 200 or is over 256 KB, or the call has no consumer identity |
| 422 `IDEMPOTENCY_KEY_REUSED` | The client reused a key for a different body. It needs a new key per new operation |
| *Mark as available* refused | A sign-off is missing, or the shared flow and its catalogue entry are not merged and deployed yet |
