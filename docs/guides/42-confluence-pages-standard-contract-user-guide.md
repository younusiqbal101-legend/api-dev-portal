# Guide 42 – Confluence design and developer pages, standard headers and payloads: what each role does

Every API now has two sets of Confluence pages: **design pages** (what was agreed) and **developer pages** (what was built). Every
specification declares the same headers, and a standard API has a payload in the portal's standard instead of the target's.

How it works inside is in [Guide 41](41-confluence-pages-standard-contract-framework.md).

| Your role | Portal role | Section | You mainly… |
|---|---|---|---|
| API designer | DESIGNER | [1](#1-api-designer-designer) | complete payloads and headers, publish and fill in the design pages |
| Reviewers | APPROVER, SECURITY, DATA | [2](#2-reviewers-approver-security-data) | review before the pages are published |
| API developer | DEVELOPER | [3](#3-api-developer-developer) | build from the design pages, complete the developer pages |
| Development reviewer | REVIEWER | [4](#4-development-reviewer-reviewer) | compare the request with the design pages |
| Tester | TESTER | [5](#5-tester-tester) | test headers, payloads and error mapping |
| Operations, support | OPS | [6](#6-operations-and-support-ops) | find a call by its reference |
| Administrator, architect | ADMIN, ARCHITECT, APPROVER | [7](#7-administrator-and-architect) | templates, folders, rules |
| Consumer | CONSUMER | [8](#8-consumer-consumer) | send and read the headers |

The order of the work:

```
YAML with headers ─▶ submit ─▶ Security / Data / design review ─▶ APPROVED
   ─▶ designer publishes the design pages ─▶ completes them in Confluence
   ─▶ developer builds from them ─▶ deployed to development ─▶ developer pages are published
```

---

## 1. API designer (DESIGNER)

### 1.1 Headers in the YAML

Every operation needs `X-Client-Identifier` and `X-Client-CorrelationId` in the request. Every response, errors included, needs both
and `X-APIMsgRefId`.

* **YAML Generator:** nothing to do, the headers are there.
* **Own YAML:** the governance check shows `HDR-001` or `HDR-002`. Click **Add standard headers** above the editor, look at the
  result, then **Save design**.
* **Blank template and reference sample:** both already contain the headers.

### 1.2 Payloads of a standard API

Page: **YAML Generator → (generation) → Generated YAML → Standard payloads**. The tab exists for standard APIs only.

1. Open each object, for example `Order` or `OrderCreate`. The tags show which resources use it.
2. Check name, type, *List*, *Required* and *Read only* of each field. Open a row with **+** for description, length and allowed values.
3. **Field of the target** is the mapping for the developer. Leave it empty when the name is the same.
4. An object marked **fields needed** could not be derived. Enter its fields with **Add field**. You cannot create the design draft before.
5. Add a nested object with **Add object**, then choose it as the type of a field.
6. Click **Save payloads**. The YAML, its examples and the governance report are updated.

If you changed the YAML by hand, save or undo that first. If consumers should get exactly the target's payload, start a new generation
with **Pass-through API**.

### 1.3 Publish the design pages

Possible once the design is **APPROVED**.

1. Open the design → **Confluence pages**. **Preview** shows what the portal writes.
2. Click **Publish design pages**. You can also use **Publish** at the top and tick **Confluence**.
3. Click **Open in Confluence**.

Developers who are already assigned are notified.

### 1.4 Complete the pages in Confluence

Look for *To complete:* and replace it. Edit the pages in Confluence as usual.

| Page | What you enter |
|---|---|
| Overview | agreements with target, consumers and business: what, with whom, when; open points |
| Northbound | consumers and expected traffic, authorization, IP ranges, CORS, quota and spike arrest |
| Mediation | rules for all resources: dates, empty values, code lists |
| Mediation – one per resource | target operation, timeout, target authentication, limits, field mapping and transformation logic, target request / response / error samples, target error mapping, business rules |
| Southbound | owner, hosts per environment, network, authentication, load, maintenance windows, how a success is recognised |

**Never write passwords, keys, tokens or real personal data on a page.** Name the mechanism and the owner only.

Add rows, columns and sections where you need them. Do not rename the headings or the first column of the portal's tables: the portal
recognises its content by them.

### 1.5 Update the pages later

Click **Update design pages** after a template change or when a colleague asks for it. Your text stays.

The portal shows *merged with changes on the page*, or a list of places that you **and** the portal changed. For each of these:

1. Open the page and go to **Portal updates to check** at the end.
2. Compare the portal's content with yours and correct your text if needed.
3. Delete the entry.

A change of the **contract** (resource, field, header) belongs in the YAML, not only on the page. It goes through the review again.

### 1.6 APIs published before this change

The design shows *These pages are from before the design and developer folders*. Click **Publish design pages**: the pages are created
in the new folder. Copy what you need from the former pages, then delete them in Confluence.

## 2. Reviewers (APPROVER, SECURITY, DATA)

* Your approval is what allows the design pages to be published. Use **Confluence pages → Preview** on the design during the review.
* **APPROVER:** for a standard API check that the payload is a business payload and not the target's.
* **SECURITY:** check the agreed target authentication and object access on the mediation pages. No credentials on any page.
* **DATA:** the samples on the mediation pages must not hold real personal data.

## 3. API developer (DEVELOPER)

### 3.1 Build from the design pages

1. Open your request. **Design pages in Confluence** in the header, or the tab **Confluence pages**, leads to them.
2. Read the mediation page of each resource before you fill in the form:

| On the design page | Where you use it |
|---|---|
| Target endpoint, timeout | Targets |
| Target authentication | Targets, mediation pattern `sf-target-auth-v1` |
| Spike arrest, quota | Traffic |
| How a success is recognised, target error mapping | Targets → *Backend response*; error catalogue |
| Field mapping and transformation logic | the transformation you add to the proxy |

3. Something is missing or unclear: ask the designer to complete the page. Do not agree on it in chat only.

**The generated proxy does not contain the field mapping.** For a standard API, add the transformation on the generated branch.

### 3.2 The developer pages

They are published when the API is deployed to development, provided the designer has published the design pages. If not, the step is
skipped; publish them later with **Publish developer pages** in the request's tab **Confluence pages**.

| Page | The portal writes | You add |
|---|---|---|
| Overview | proxy, revision, product, branch, pipeline | differences from the design and who agreed |
| Northbound | security, limits, consumer apps | – |
| Mediation, one per resource | steps in order with policy, shared flow and condition; target endpoint, timeouts | policy or script of the transformation, special cases |
| Southbound | target servers, endpoints, success and error rules | network and certificate notes |
| Shared flows and configuration | every shared flow, policy, KVM and its keys | – |

Your notes stay at every deployment. Places changed on both sides are listed as in section 1.5.

Policies you add by hand on the branch are **not** in the portal's lists. Describe them under *Transformation* on the page of the resource.

## 4. Development reviewer (REVIEWER)

* Open the design pages from the request and compare target, limits, authentication and success rules.
* Send the request back when the page still says *To complete* for something the proxy depends on.
* After the deployment, check *Differences from the design* on the developer pages.

## 5. Tester (TESTER)

Use the design pages as the expected result.

| Test | Expected |
|---|---|
| Request with both client headers | both come back unchanged, plus `X-APIMsgRefId` |
| Request without them | the call works; only `X-APIMsgRefId` comes back |
| Client header with spaces or more than 64 characters | the call works; the header is not returned |
| Error, for example 404 | standard error object with the same headers |
| Standard API | field names of the YAML, never those of the target |
| Target error | status and code of the table *Target error mapping* |

The headers come back only after the platform team has deployed the two shared flows (section 6).

## 6. Operations and support (OPS)

* Ask a consumer who reports a problem for **`X-APIMsgRefId`**. It is the message id of the log entry.
* Deploy `sf-trace-context-v1` and `sf-hook-postproxy-v1` to each environment. Proxies need no new deployment: both run in flow hooks.
* The developer page **Shared flows and configuration** tells you where each setting of an API is maintained.

## 7. Administrator and architect

* **Templates:** **Administration → Doc Templates**, tabs *Design pages* and *Developer pages*. A template that gives an invalid page is refused.
* **Folders:** `CONFLUENCE_DESIGN_FOLDER` and `CONFLUENCE_DEVELOPER_FOLDER`. Set them before the first publish. Renaming the folder page
  in Confluence later is fine; the portal remembers the page.
* **Rules:** `HDR-001`, `HDR-002` and `SCHEMA-003` are errors. An API that cannot follow them for a while needs a rule waiver, decided by the architect.
* **Permissions in Confluence:** give designers edit rights on the design folder and developers on the developer folder.

## 8. Consumer (CONSUMER)

| Header | What to do |
|---|---|
| `X-Client-Identifier` | send the name of your application or channel, for example `mobile-app` |
| `X-Client-CorrelationId` | send your own id for each call, at most 64 letters, digits, `.`, `_`, `:` or `-` |
| `X-APIMsgRefId` | store it from the response and quote it when you contact support |

Sending the two request headers is recommended, not required.

## 9. Questions and problems

| Question or message | Answer |
|---|---|
| "The design pages can be published once the design is approved" | wait for the Security, Data and design reviews |
| "Confluence already has a page … that does not belong to this API" | rename or move that page, then publish again |
| My text disappeared | it does not come from the portal's merge: look at the page history in Confluence |
| The portal's new value is not on the page | you changed the same place; see *Portal updates to check* at the end of the page |
| A deleted page came back | the portal creates missing pages again; keep the page and leave a note on it instead |
| `HDR-002` on a response from my own components | click **Add standard headers**, or use the responses of the standards library |
| **Create design draft** is disabled | a payload still has no fields, see section 1.2 |
