# API Development Reviewer Guide

**Review development requests and release them to automated deployment in the API Developer Portal**

Portal role: **REVIEWER** (senior API developer / tech lead) · Version 1.0

---

## 1. Your role

You are the last human check before the portal creates resources in Apigee, commits code and deploys to dev. **Your approval starts the automation immediately.**

```
Developer submits ─▶ YOU review ─┬─ Approve & provision ─▶ automated build + deploy to dev
                                 └─ Request changes ─▶ back to developer (loop)
```

* **Segregation of duties:** you cannot review a request assigned to you. The review panel is hidden on your own requests and the server refuses the action.
* Every decision, comment and checklist answer is stored and audited.

---

## 2. Find requests to review
* **Dashboard** → *My work queue* → "Review development: <proxy>".
* **Discover → API Lifecycle** shows every API as a graph from the first draft to its consumers: where it is stopped, who has to act (with how long it has been waiting) and where the work goes back to if it is rejected. **Waiting on me** lists the development requests waiting for your review and failed deployments you can retry. The same graph is the **Journey** tab on each design.
* **Bell icon** / email: "Development review: <proxy>".
* **Development governance → Development Requests** → status **SUBMITTED**.

---

## 3. Review a request: step by step

Open the request. The header shows the proxy name, the status, a link to the **design** and the developer.

### 3.1 Tab: Configuration (summary)
Check every row against the approved design, the guidelines and the backend facts:

| Item | What to verify |
|---|---|
| Proxy / Base path | Naming convention `{apiName}-v{major}` and `/{api-name}/v{major}` |
| Consumer type | Same as the design |
| Auth | EXTERNAL/PARTNER ⇒ `OAUTH2_CC + mTLS`; BROWSER_APP ⇒ `OAUTH2_AUTHCODE_JWT`; INTERNAL ⇒ API key / JWT / OAuth as agreed |
| Spike arrest / Quota | Realistic for the backend capacity; not left at a default without thought |
| IP allowlist / CORS | IP ranges belong to the consumer; CORS origins are exact (no `*`) and only for browser APIs |
| Target | Host, port and base path are correct for **dev**; backend auth is sensible (Google ID token preferred for GCP backends) |
| KVMs | Purpose is clear; secrets flagged; names follow the convention |
| Shared flows | Approved platform flows; new flows justified |
| Consumers | Right app type (AppGroup for external organisations); fingerprints present for partners |
| Product | Name, approval type (`manual` for external), environments |
| Resources | Only intended operations enabled; quota overrides justified (Policy mode) |
| Target endpoint per resource | Each resource on the right target server and path; timeouts reasonable; every additional server used and TLS on ([Guide 34](34-resource-targets-traffic-user-guide.md) §2) |
| Traffic (F4) | Framework on for API key / OAuth CC APIs; tier and product quota agreed; backend protection fits capacity; a resource quota on heavy / expensive operations; ceilings sensible |

### 3.2 Tab: Raw JSON
The exact configuration that will be generated. Use it for details not shown in the summary: timeouts, JWT settings, per-resource mediation notes, KVM entry keys. Secret values are not visible because they have already moved to Secret Manager.

### 3.3 Open the design if needed
Click the design link in the header to compare with the approved specification, and **Design pages in Confluence** to compare target, authentication, limits and success rules with what was agreed.

### 3.4 Record your decision
In the **Development review** panel on the right:

1. Choose **Approve & provision** or **Request changes**.
2. For approval, tick every item of the **Checklist**. Approval is impossible until all of them are confirmed:
   - [ ] Proxy, product, app and KVM names follow naming conventions
   - [ ] Authentication matches the consumer type (mTLS + OAuth CC for external/partner)
   - [ ] Spike arrest and quota are appropriate for the backend capacity
   - [ ] No secrets in plain text; secret KVM entries are marked secret
   - [ ] Southbound TLS is enabled; timeouts are configured
   - [ ] Shared flows are approved platform flows or justified new flows
   - [ ] No hand-written equivalent of a catalogue pattern (backend auth, cache, idempotency – see the pattern hints; F6, [Guide 26](26-mediation-patterns-user-guide.md), section 3)
3. **Comments**: mandatory for Request changes. Name the tab and field and say what to change, e.g. *"Target & KVM → IO timeout 120000 is too high; the backend SLA is 10 s, use 15000"*.
4. Click **Submit review**.

| Decision | Result |
|---|---|
| Request changes | Status CHANGES_REQUESTED; the developer is notified and edits the form again |
| Approve & provision | Status PROVISIONING; the automation starts; the developer is notified |

---

## 4. Monitor the automation

After approval, stay on the **Provisioning** tab. It refreshes every 3 seconds.

| Step | Typical failure | Typical fix |
|---|---|---|
| Create developers / AppGroups / apps | Missing Apigee permission; invalid email | Fix the service account role or the request data |
| Commit to GitHub | Token expired; branch protection | Renew the token; allow `portal/*` branches |
| Create / update Jenkins pipelines | Folder missing; credentials ID wrong | Create the Jenkins folder; check `JENKINS_GIT_CREDENTIALS_ID` |
| Deploy target server / KVM / shared flow / proxy | apigeelint errors; deployment conflicts; agent offline | Open the Jenkins build link in **Run variables** |
| Create API product / grant access | Product name clash | Rename the product in the request (Request changes on a new cycle) or clean up |
| Publish the developer pages in Confluence | Space permissions; another page has the title | Grant the portal user rights on the space; rename or move that page |

When fixed, you or the developer click **Retry provisioning**. The run resumes from the failed step. Every step is idempotent, so retrying is safe.

On success the status is **DEPLOYED_DEV**, the API appears in the **API Catalog** with its deployment, and a PR to `develop` is open for the code review of any later custom changes.

---

## 5. After deployment: review the generated code PR
Use the PR link in **Run variables** (`pullRequestUrl`):
* generated files are deterministic, so concentrate on **custom** additions (shared flows, `X-` policies)
* make sure apigeelint passed in the Jenkins build
* check that smoke tests exist (`tests/smoke/<proxy>.sh`) for important APIs

---

## 6. Red flags: always request changes
* Partner or external API without mTLS or without certificate fingerprints
* CORS `*`, or CORS enabled on a server-to-server API
* Backend credentials typed as plain KVM entries
* Quota of zero or unrealistically high values; spike arrest missing
* Target host pointing to a production backend from the **dev** environment
* New shared flow requested for something an existing platform flow already does
* Backend authentication generated into the proxy (`BASIC_FROM_KVM` / `API_KEY_FROM_KVM`), own cache or `Idempotency-Key` handling, when a catalogue pattern fits (F6)
* Operations enabled that the consumer should not have yet
* Operations without a positive test (missing examples in the contract – **Testing & Quality → Tests**), or a re-submission that ignores failed API test runs of the previous revision (F9, [Guide 28](28-testing-quality-user-guide.md))

---

## 7. Quick reference

| Action | Where | Button |
|---|---|---|
| Pending reviews | Dashboard / Development Requests (SUBMITTED) | – |
| Review | Request page → Development review panel | **Submit review** |
| Follow automation | Request page → Provisioning tab | – |
| Retry a failed run | Request page header | **Retry provisioning** |
| Audit trail | Administration → Audit Log (ADMIN/SECURITY), entity `dev_request` | – |
