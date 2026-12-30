# End-to-End Walkthrough: Design and Develop an API with the Dev Portal

**A hands-on exercise: take the *Customer Accounts API* from YAML to a deployed Apigee X proxy and an onboarded partner, performing every action in the portal**

Version 1.1 · Roles: Designer → Security → Design Reviewer → Developer → Development Reviewer → Consumer → Product Owner → Security

---

## 0. Setup

### 0.1 Environment
* **Practice / demo**: run the portal locally in mock mode. External systems (Apigee, GitHub, Jenkins, Confluence) are simulated, so every step can be done safely.
  ```bash
  docker compose up --build     # then open http://localhost:8080
  ```
* **Real use**: the same steps against your portal URL. The portal then creates real Apigee resources, commits and pipelines.

### 0.2 Users for the exercise
Every role uses the password `Portal@12345`. Use one browser tab per user (user menu at top right → **Switch account** signs out only that tab, so the other tabs keep their users), a private browser window per user, or sign out between steps (user menu → **Sign out**).

| Persona | Login | Role |
|---|---|---|
| Dev Designer | designer@example.com | DESIGNER |
| Gita Governance | approver@example.com | APPROVER (design reviewer) |
| Diya Developer | developer@example.com | DEVELOPER |
| Ravi Reviewer | reviewer@example.com | REVIEWER (development reviewer) |
| Chris Consumer | consumer@example.com | CONSUMER |
| Sam Security | security@example.com | SECURITY |
| Priya Publisher | publisher@example.com | PUBLISHER (approves publishing to the developer portal) |
| Pat Product | productowner@example.com | PRODUCT_OWNER (accountable for the API; approves consumer access to it) |

### 0.3 The journey
```
A Designer      : create YAML → fix violations → save → choose product owner → submit → (after approval) publish
B Design review : Security reviews (partner / confidential API) → reviewer approves → assign;  Publisher approves the publication
C Developer     : complete development form → validate → submit
D Dev review    : checklist → approve → automation deploys to dev
E Consumer      : find API → onboarding request (partner, certificate)
F Approvals     : product owner approves, then Security → credentials created → consumer tests in sandbox
```

---

## Part A: Designer creates the API design (designer@example.com)

### A1. Start a new design
1. Sign in as **designer@example.com**.
2. Menu **Design governance → API Designs** → **New design**.
3. Click **Load reference sample**. The `customer-accounts-v1.yaml` sample appears in the editor.
4. After about a second, the **Governance check** panel shows *"Fully compliant with API design & security guidelines"*.

### A2. See the governance gate block an upload
Make deliberate mistakes to see how the gate works:

1. Find the line `- url: https://api.example.com/customer-accounts/v1` and change `https` to `http`.
2. Rename the path `/accounts:` to `/get-accounts:`.
3. Delete the line `x-mtls-required: true`.

The panel turns red: *"blocking violation(s) – the specification cannot be uploaded until fixed"*, with rows such as:

| Severity | Rule | Message |
|---|---|---|
| error | SRV-001 | Server URL must be https |
| error | PATH-003 | Path segment "get-accounts" looks like a verb… |
| error | SEC-003 | PARTNER APIs must set top-level x-mtls-required: true |

**Save design** is now disabled. Undo the three changes (or click **Load reference sample** again) until the panel is green.

### A3. Save the design
1. Click **Save design**. The design page opens with status **DRAFT**.
2. Look through the tabs:
   * **Overview**: 3 resources: `GET /accounts`, `POST /accounts`, `GET /accounts/{accountId}`
   * **Specification**: the rendered documentation
   * **Confluence pages**: preview of the design pages Overview, Northbound, *Mediation – GET /accounts*, *Mediation – POST /accounts*, *Mediation – GET /accounts/{accountId}*, Southbound

### A4. Choose the product owner and submit for review
1. On the **Overview** tab, **Product owner**: choose *Pat Product (Customer Domain)*. **Submit for review** stays disabled until a product owner is chosen.
2. Click **Submit for review**.
3. Message: *"Submitted for review"*. The status is **SUBMITTED**. Pat Product is notified.
4. **Confluence pages** tab: a preview of the design pages; real pages are created when the approved API is published to Confluence.
5. Sign out.

---

## Part B: Security review, then the design reviewer approves and assigns

### B0. Security review (security@example.com)
The sample is a **PARTNER** API with **CONFIDENTIAL** data, so Security must review it before the design reviewer can approve it (role guides RG03 / RG07).
1. Sign in as **security@example.com**. The work queue shows *"Security review: Customer Accounts API v1.0.0"*. Open it.
2. Check the security scheme (OAuth client credentials + mTLS for partners), scopes, personal data in paths, data exposure and limits.
3. Click **Security review** → **Cleared** → comment *"Scheme and scopes fine"* → **Record security review**. For a **RESTRICTED** API you must also enter the DPO agreement reference.
4. **Overview** shows *Security review: Cleared by Security*. Sign out.

### B1. Review (approver@example.com)
1. Sign in as **approver@example.com**. The **Dashboard** work queue shows *"Review design: Customer Accounts API v1.0.0"*. Click it.
2. Review the **Overview**, **Specification**, **Governance report** and **Confluence pages** tabs against the design checklist (business fit, naming, security for a PARTNER API, data classification CONFIDENTIAL).
3. Click **Review design** → **Decision: Approve** (disabled, with a warning, until Security has cleared the API) → comment *"Approved – consistent with customer domain"* → **Submit review**.
4. The status becomes **APPROVED**. The designer is notified.

> To practise the loop, choose **Request changes** with a comment first. The designer then sees it under **Review history**, edits the YAML (**Edit YAML** → **Save design**), and submits again.

### B2. Assign to a developer
1. On the approved design, click **Assign to developer**.
2. **Developer**: *Diya Developer (API Platform)* · **Due date**: any · **Notes**: *"Backend team: core-banking; partner Partner Inc is the first consumer."*
3. Click **Assign**. The development request page opens with status **ASSIGNED**.
4. Sign out.

### B3. Designer publishes the API (designer@example.com)
1. Sign in as **designer@example.com** and open the approved design.
2. Click **Publish** → tick **Developer portal** and **Confluence** → audience **Both internal and public developers** (the partner in Part E must be able to see it) → **Publish**.
3. **Overview** shows *Published to: Confluence* and *Developer portal: waiting for publisher approval*. The **Confluence pages** tab lists the created design pages. In live mode open one, replace a *To complete:* and click **Update design pages**: your text stays.
4. Sign out.

### B4. Publisher approves the publication (publisher@example.com)
1. Sign in as **publisher@example.com** → **API Publishing** → tab **Publishing requests** → click the request.
2. Check the audience, the specification and the guidelines check → **Approve and publish**.
3. The API now appears in the **API Catalog** for internal and public developers. Sign out.

---

## Part C: Developer completes the development request (developer@example.com)

### C1. Open the request
1. Sign in as **developer@example.com**. The work queue shows *"Develop: Customer Accounts API v1.0.0"*. Open it.
2. Click **Open development form**. Most fields are already filled from the YAML.

### C2. Fill in the tabs
| Tab | Action in this exercise |
|---|---|
| General | Keep **Proxy name** `customer-accounts-v1` and **Base path** `/customer-accounts/v1`. Consumer type shows PARTNER (locked). |
| Resources | Keep all three enabled. For `getAccount` set the quota override to **100 / 1 / minute**. Mediation note for `createAccount`: *"map displayName → customerName"*. |
| Security | Already set: **OAuth 2.0 client credentials**, **Northbound mTLS** on (locked), **Bind token to client cert** on. Scopes `accounts.read`, `accounts.write`. Turn on **IP allowlist** and add `203.0.113.0/24`. |
| Traffic & protection | **Spike arrest** `50ps`; **Quota** `10000` / `1` / `day`. Keep threat protection and OAS validation on. |
| Target & KVM | Target `customer-core-backend`, **Create new** on, host `customer-core.internal.example.com`, port 443, base path `/core/customers`, TLS on. **Backend authentication** `BASIC_FROM_KVM`, **KVM with backend credentials** `customer-core-creds`. **Add KVM**: name `customer-core-creds`, New on, Encrypted on; **Add entry** `username` = `svc-portal` (plain); **Add entry** `password` = any value with the switch set to **secret**. |
| Shared flows | Leave empty. Logging comes from the F5 flow hooks (Guide 14). |
| Consumers | **Add consumer**: App type **AppGroup (company) app**, Consumer name `Partner Inc`, App name `partner-inc-accounts`, AppGroup name `partner-inc`, fingerprint `AB:` repeated 31 times followed by `AB` (any 32-byte SHA-256 fingerprint in colon format). |
| API product | Name `customer-accounts-v1-product`, display name `Customer Accounts v1`, Key approval `manual`, Environments `dev`. |

### C3. See validation catch a mistake
1. Go to **Security** and try to switch the authentication to **API key**.
2. Click **Validate**. The **Validation issues** box lists *security.authType: External/partner consumers require OAuth 2.0 client credentials*.
3. Set it back to **OAuth 2.0 client credentials** and click **Validate** again: *"All checks passed – ready to submit"*.

### C4. Save and submit
1. **Save draft** (optional; you can come back later).
2. **Submit for review**. Message: *"Submitted to the development reviewer"*. The status is **SUBMITTED**. The password value has now moved to Secret Manager and is no longer stored in the request.
3. Sign out.

---

## Part D: Development reviewer approves; the automation deploys (reviewer@example.com)

### D1. Review
1. Sign in as **reviewer@example.com**. The work queue shows *"Review development: customer-accounts-v1"*. Open it.
2. **Configuration** tab: check auth `OAUTH2_CC + mTLS`, spike arrest `50ps`, quota `10000/1 day`, IP allowlist, target, KVM, shared flows, consumer and product.
3. **Raw JSON**: check the timeouts and quota override. The password entry shows only a `secretRef`.

### D2. Approve
1. In **Development review**, choose **Approve & provision**.
2. Tick all six **Checklist** items.
3. Comment *"Approved"* and click **Submit review**.
4. Message: *"Approved – provisioning started"*. The status is **PROVISIONING**.

### D3. Watch the automation
Open the **Provisioning** tab. It refreshes every 3 seconds as the steps complete:

| # | Step | Result in this exercise |
|---|---|---|
| 1 | Validate development request | ✔ |
| 2 | Create developers / AppGroups in Apigee | AppGroup `partner-inc` |
| 3 | Create Developer / AppGroup apps and store client IDs | App `partner-inc-accounts` with its client ID |
| 4 | Generate artifacts | about 31 files |
| 5 | Commit artifacts to the APIM GitHub repository | branch `portal/customer-accounts-v1` |
| 6 | Create / update Jenkins pipelines | target server, KVM, proxy jobs |
| 7 | Deploy target server to dev | ✔ |
| 8 | Create / update KVMs in dev | ✔ |
| 9 | Deploy new shared flows to dev | skipped (none requested) |
| 10 | Deploy API proxy to dev | revision recorded |
| 11 | Create / update API product | `customer-accounts-v1-product` |
| 12 | Grant apps access to the API product | ✔ |
| 13 | Publish the developer pages in Confluence | ✔ |
| 14 | Record deployment & open pull request | PR link |

The green alert *"All steps completed"* appears and the status is **DEPLOYED_DEV**. Expand **Run variables** to see `commitSha`, `branch`, `proxyRevision`, `pullRequestUrl`, `confluenceUrl` and the `apps` with their client IDs.

### D4. Check the results
* **API Catalog**: *Customer Accounts API* now shows a green **dev** tag.
* The request's tab **Confluence pages** lists the **developer pages** with the real target server, policies, shared flows and quotas.
* Sign in as the developer: the notification *"Deployed to dev: customer-accounts-v1"* is there, and the branch is ready for further work (Developer guide §6).

---

## Part E: Consumer requests access (consumer@example.com)

### E1. Prepare a certificate (partner)
```bash
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 30 -subj "/CN=Practice CA"
openssl req -newkey rsa:2048 -nodes -keyout client.key -out client.csr -subj "/O=Partner Inc/CN=partner-inc-orders"
printf "basicConstraints=CA:FALSE\n" > leaf.ext
openssl x509 -req -in client.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out client.crt -days 365 -extfile leaf.ext
cat client.crt      # paste this (public certificate only) into the portal
```

### E2. Find the API and request access
1. Sign in as **consumer@example.com** → **API Catalog** → open **Customer Accounts API** → **Request access**.
2. Wizard **Consumer**: type **Partner / B2B**, Organisation `Partner Inc`, Application name `partner-inc-orders`, and your contact details → **Next**.
3. **APIs**: `customer-accounts-v1-product` is already selected; Environment **Development** (the API is deployed to dev in this exercise); Business justification *"Order platform needs account lookup"* → **Next**.
4. **Security**: paste the contents of `client.crt` into **Client certificate (PEM)** → **Next**. The portal validates it. Pasting `ca.crt` instead is refused with *"Provide the client (leaf) certificate, not a CA certificate"*.
5. **Review**: check the certificate subject and SHA-256 fingerprint → **Submit request**. The status is **SUBMITTED**.
6. Sign out.

---

## Part F: Product owner and Security approve; the consumer tests

Who approves depends on the API's data classification and the consumer (role guides RG07 / RG10): a partner needs the **product owner** and **Security**. Each approver decides one step; the request is approved when all steps are approved.

### F0. Product owner approves (productowner@example.com)
1. Sign in as **productowner@example.com**. The work queue shows *"Approve onboarding: Partner Inc"*. Open it.
2. Check the purpose, the API product and the volume. The **Approvals** card lists *Product owner* and *Security*, both PENDING.
3. In **Your approval: Product owner** choose **Approve** → **Submit**. The request stays SUBMITTED and waits for Security. Sign out.

### F1. Security approves (security@example.com)
1. Sign in as **security@example.com**. The work queue shows *"Approve onboarding: Partner Inc"*. Open it.
2. Check the type (PARTNER), the API, the certificate details and the justification.
3. In **Your approval: Security** choose **Approve & provision** → **Submit**. (For a RESTRICTED API, also tick *DPO approval and the contract are confirmed* and enter the reference.)
4. The **Automation** panel runs: *Register client certificate in mTLS trust store* → *Create developer / AppGroup* → *Create app and credentials* → *Grant access to requested APIs* → *Store credential references*. The status is **ACTIVE**.

### F2. Consumer uses the credentials
1. Sign in as **consumer@example.com**. The notification *"Credentials ready: partner-inc-orders"* is there.
2. **My Apps & Sandbox** → the credential is listed with its **Client ID** → **Show secret** (audited).
3. Call the API from your own system with mTLS + OAuth (Consumer Onboarding Guide §9.1). Credentials in the **sandbox** environment can also use the portal's **Sandbox console**.

---

## Part G: What was created

| Where | Created automatically |
|---|---|
| Portal DB | design (APPROVED) with lint report, dev request (DEPLOYED_DEV), provisioning runs, credentials, deployment record, onboarding (ACTIVE), audit trail |
| Confluence | Design folder: Overview, Northbound, Mediation + 3 resource pages, Southbound. Developer folder: the same pages for the built proxy and *Shared flows and configuration* |
| Apigee X | AppGroup `partner-inc`, apps `partner-inc-accounts` and `partner-inc-orders`, target server, encrypted KVM, proxy `customer-accounts-v1` deployed to dev, product `customer-accounts-v1-product` |
| GitHub (APIM repo) | branch `portal/customer-accounts-v1` with proxy bundle, target server, KVM, product, apps and README; branch with the partner certificate; PR to `develop` |
| Jenkins | `apigee-targetserver-customer-core-backend`, `apigee-kvm-customer-core-creds`, `apigee-proxy-customer-accounts-v1`; `apigee-truststore` run |
| Secret Manager | client secrets and the KVM password |

## Part H: Audit the journey (admin@example.com)
**Administration → Audit Log** → entity type `design`, `dev_request` or `onboarding`. Every action is listed with who did it and when: DESIGN_CREATED, DESIGN_PRODUCT_OWNER_SET, DESIGN_SUBMITTED, DESIGN_SECURITY_OK, DESIGN_APPROVED, DEV_REQUEST_ASSIGNED, DEV_REQUEST_SUBMITTED, DEV_REQUEST_APPROVED, PROVISIONING_SUCCEEDED, ONBOARDING_SUBMITTED, ONBOARDING_PRODUCT_OWNER_APPROVED, ONBOARDING_SECURITY_APPROVED, ONBOARDING_APPROVED, ONBOARDING_ACTIVE, SECRET_REVEALED.

---

## Role guides for more detail
| Guide | For |
|---|---|
| API Designer Guide | writing compliant YAML, fixing violations, versioning |
| API Design Reviewer Guide | review checklist, assignment, rulesets and templates |
| API Developer Guide | every form field, provisioning steps, working on the branch |
| API Development Reviewer Guide | review checklist, red flags, failure handling |
| Consumer Onboarding Guide | consumer types, certificates, calling the APIs, troubleshooting |
