# Consumer Onboarding Guide

**How to request access to an API through the API Developer Portal and start calling it**

Audience: application teams, partners and external developers (portal role **CONSUMER**) · Version 1.0

---

## 1. Overview

Onboarding is self-service and automated. You submit one request in the portal, the approvers decide on it, and the portal creates your credentials in Apigee automatically.

Who approves depends on the data classification of the APIs you request and on your consumer type (role guides RG07 / RG10). Nothing is approved automatically:

| Request | Approvers |
|---|---|
| Public / Internal data, internal or browser consumer | Security or a design approver (one review) |
| Confidential data | The API's product owner |
| Restricted data | The product owner and Security; Security confirms the DPO approval and the contract |
| Partner or external consumer (any data) | The product owner and Security (Security checks your certificate) |

Each approver decides one step. One rejection rejects the request; provisioning starts when every step is approved. Nobody configures anything by hand.

```
1 Get a portal account ─▶ 2 Find the API ─▶ 3 Prepare security material ─▶ 4 Submit onboarding request
                                                                                    │
8 Go live (separate request) ◀─ 7 Integrate ◀─ 6 Test in sandbox ◀─ 5 Approval + automatic credentials
```

| Step | Who | Typical time |
|---|---|---|
| 1. Get a portal account | You request it; the API platform team creates it | 1 day |
| 2. Find the API | You | minutes |
| 3. Prepare security material (certificate, redirect URIs, IP ranges) | You | 1 hour to 1 day (if a certificate must be issued) |
| 4. Submit the onboarding request | You | 10 minutes |
| 5. Approval (product owner / Security) and automatic provisioning | Approvers, then the portal | approval within the agreed SLA; provisioning takes minutes |
| 6. Test in the sandbox | You | – |
| 7. Integrate your application | You | – |

---

## 2. Before you start: choose your consumer type

Your consumer type decides how you authenticate and what you must prepare.

| Consumer type (in the wizard) | Who it is for | Transport | Authentication | You must provide |
|---|---|---|---|---|
| **Partner / B2B** | Business partners calling server-to-server | **Mutual TLS** (client certificate) | **OAuth 2.0 client credentials**, token bound to your certificate | Client certificate (PEM, public part only) |
| **External third party** | External companies calling server-to-server | **Mutual TLS** | **OAuth 2.0 client credentials**, token bound to your certificate | Client certificate (PEM) |
| **Web / mobile app** | Single-page apps, mobile apps, anything running on a user's device | HTTPS / TLS 1.2+ | **OAuth 2.0 Authorization Code + PKCE** through the identity provider | https redirect URIs and allowed web origins (CORS) |
| **Internal application** | Systems inside the organisation | HTTPS / TLS 1.2+ | API key (header `x-api-key`), corporate JWT or OAuth 2.0 client credentials, depending on the API | Nothing extra |

Optional for every type: **source IP ranges** (CIDR) if you call from fixed addresses.

> **Never** paste or upload a private key anywhere in the portal. The portal only ever needs the *public* certificate.

---

## 3. Step 1: Get a portal account

1. Ask the API platform team (portal administrators) for an account with the **CONSUMER** role. Give your name, work email and organisation.
2. When you have the account, open the portal and sign in with your company single sign-on, or with the email and password you were given.
3. After login you land on the **Dashboard**. The left menu shows **Discover** (Dashboard, API Catalog, Guidelines & Rules) and **Consumers** (Onboarding, My Apps & Sandbox). The **quick actions** on the dashboard take you straight to the catalog, onboarding and your apps.
4. Tips: the search box at the top (**/**, or **Ctrl+K** / **⌘K**) finds pages, APIs and your requests by name; press **?** for all keyboard shortcuts. Choose light, dark or your device's colours under **⋮ Settings and utilities → Appearance**. To keep a page at the top of the menu, hover over it, click **⋮** and choose **Add to favorites**; click the blue star to remove it again. The bell updates by itself when something happens to your requests.

---

## 4. Step 2: Find the API you need

1. In the left menu, open **API Catalog**.
2. Search by **name, domain or capability** – the search also looks in the API's resources and operations, so *"customer address"* or *"order status"* finds the APIs that offer them. Narrow the list with the **Domain** and **Environment** (dev, sandbox, …) filters.
3. Each card shows the API title, version, consumer type, domain, data classification, a **quality grade** (A best … E) and the environments where it is deployed (for example **sandbox** or **dev**).
   * An orange tag **"specification only – not deployed yet"** means the API is not available yet, so you cannot request access.
   * An orange tag **"Deprecated – switched off <date>"** means the API is being replaced; do not start new integrations on it.
4. Click a card to open the API page:
   * **Overview** tab: API facts; **Authentication** (e.g. OAuth 2.0 client credentials with the token URL and scopes, mutual TLS); **Quotas** (requests per app, spike arrest, stricter limits on expensive operations); **Contact** (team, e-mail, product owner); and the **Environments** table with the gateway URL, proxy, product and revision of each deployment.
   * **Specification** tab: interactive documentation of every resource, parameter, schema and example. The server URLs are the real gateway URLs.
   * **Code samples & try it** tab: pick an operation and a language (curl, JavaScript, Python, Java) and **Copy** a ready-made call, with the authentication the API needs. **Example response** shows what the API returns (from the specification's examples). **Send in the sandbox** opens the sandbox console (section 8.2) with the method, path and body filled in.
   * **Quality** tab: how the API scores against the design guidelines (security, design, documentation) and the main findings.
   * **Versions & changes** tab: every published version and what changed, with **breaking** changes marked in red. Check it before you move to a new version.
   * **Download as Markdown** (top right) saves the whole documentation as one text file, handy for offline reading or for an AI coding assistant.
5. Write down the **API product** name shown in the environments table. This is what you request access to.

---

## 5. Step 3: Prepare your security material

### 5.1 Partner / External: client certificate for mutual TLS

You need an X.509 **client (leaf) certificate** issued for your organisation. The portal checks that:

| Check | Requirement |
|---|---|
| Format | PEM (`-----BEGIN CERTIFICATE-----`) |
| Type | Leaf certificate, **not** a CA certificate |
| Key | RSA 2048 bits or more (or ECDSA P-256 or stronger) |
| Validity | Currently valid; total validity at most 825 days |

Example: create a key and a certificate signing request (CSR) with OpenSSL, then have it signed by your organisation's CA or the CA agreed with the API provider.

```bash
# 1. Private key – keep it secret, never share it
openssl genrsa -out partner-client.key 2048

# 2. Certificate signing request
openssl req -new -key partner-client.key -out partner-client.csr \
  -subj "/C=IN/O=Partner Inc/OU=Integration/CN=partner-inc-orders"

# 3. Send the CSR to your CA; you receive partner-client.crt (PEM)

# 4. Check it before uploading
openssl x509 -in partner-client.crt -noout -subject -issuer -enddate -fingerprint -sha256
```

The SHA-256 fingerprint shown by step 4 is what the gateway binds your OAuth tokens to. If you later change the certificate, you must register the new one (see section 11).

### 5.2 Web / mobile app: redirect URIs and origins
* **Redirect URIs**: the exact https URLs your app receives the authorization code on, for example `https://app.partner.com/callback`. No wildcards, https only.
* **Allowed web origins**: the origins your browser app runs on, for example `https://app.partner.com`. Wildcards (`*`) are not allowed.
* Your app must use **PKCE** (code_verifier and code_challenge, S256) and must never contain a client secret.

### 5.3 Optional: source IP ranges
IPv4 CIDR ranges such as `203.0.113.0/24`, if you call from fixed egress addresses.

---

## 6. Step 4: Submit the onboarding request

Start in one of two ways:
* From the API page: click **Request access**. The wizard opens with the API already selected.
* From the menu: **Onboarding** → **New onboarding request**.

The wizard has four steps. Use **Next** and **Back** to move between them. Every step is checked before you can continue.

### 6.1 Wizard step 1: Consumer
| Field | What to enter | Rules |
|---|---|---|
| Consumer type | Partner / B2B · External third party · Web / mobile app · Internal application | required |
| Organisation | Your company or team name | required |
| Application name | A name for this integration, e.g. `partner-inc-orders` | lowercase letters, digits and hyphens, 3–63 characters, starting with a letter |
| Contact first name / last name / email | The technical contact who receives notifications | required; valid email |

> Use one application name per integration or system. If two systems call the API, submit two requests so their credentials can be managed and revoked separately.

### 6.2 Wizard step 2: APIs
| Field | What to enter |
|---|---|
| Which APIs do you need access to? | Select one or more API products. Only APIs deployed through the portal are listed. |
| Environment | **Sandbox (testing)** (recommended first) or **Development** |
| Business justification | Why you need access, which business process, expected volume. At least 10 characters. |

### 6.3 Wizard step 3: Security
What you see depends on the consumer type:

| Consumer type | Fields |
|---|---|
| Partner / External | **Client certificate (PEM)**: paste the full content of `partner-client.crt`, including the BEGIN and END lines. When you click **Next**, the portal validates the certificate and shows an error if it fails any check in section 5.1. |
| Web / mobile app | **Redirect URIs (https)** and **Allowed web origins (CORS)**: type a value and press Enter to add each one |
| All types | **Source IP ranges** (optional, CIDR) |

### 6.4 Wizard step 4: Review
Check the summary: consumer, contact, app, APIs, environment, security model and certificate details (subject, SHA-256 fingerprint, expiry). Then click **Submit request**.

You are taken to the request page with status **SUBMITTED**. Security governance is notified automatically.

---

## 7. Step 5: Approval and automatic provisioning

### 7.1 Status of your request
Open **Onboarding** in the menu to see all your requests.

| Status | Meaning | What you do |
|---|---|---|
| SUBMITTED | Waiting for security governance | Wait; you will be notified |
| REJECTED | Not approved; the reason is under **Review comments** | Fix the issue and submit a new request |
| PROVISIONING | Approved; the portal is creating your access | Nothing. The page refreshes every few seconds. |
| ACTIVE | Credentials are ready | Go to **My Apps & Sandbox** |
| FAILED | A technical step failed | The platform team retries; you are notified |

### 7.2 What the portal does after approval
The **Automation** panel on the request page shows each step as it runs:

1. **Register client certificate in mTLS trust store** (Partner / External only): your certificate is added to the gateway's trusted list.
2. **Create developer / AppGroup**: an Apigee AppGroup (your company) for external and partner consumers, or a developer for internal and app consumers.
3. **Create app and credentials**: an Apigee app with your client ID. The client secret is stored securely in Secret Manager. For partners, your certificate fingerprint is attached to the app.
4. **Grant access to requested APIs**: the API products are added to your credentials.
5. **Store credential references**: your credentials appear in the portal.

You receive an in-app notification (bell icon) and an email: **"Credentials ready"**.

---

## 8. Step 6: Get your credentials and test in the sandbox

### 8.1 Credentials
1. Open **My Apps & Sandbox**.
2. The **Credentials** table lists every app you own: app, consumer, environment, **Client ID** (copy icon), APIs, status (ACTIVE or REVOKED), the days left on your client certificate (partners), open quota or certificate requests and the created date.
3. Click **Show secret** to see the client secret.
   * Copy it straight into your own secret store (vault, key manager).
   * Every reveal is recorded in the audit log.
   * Never put the secret in source code, browser apps, tickets or chat.

### 8.2 Sandbox console
1. In the Credentials table, select the radio button of a **sandbox** credential.
2. In **Sandbox console**:
   * choose the HTTP method
   * enter the path including the API base path, for example `/customer-accounts/v1/accounts`
   * choose the auth type (**OAuth2 client credentials** or **API key**)
   * optionally type a JSON request body
3. Click **Send**. The response panel shows the HTTP status, the time taken and the response body.

The portal fetches the OAuth token for you and only lets you call paths that belong to the APIs on your credential.

> Partner sandbox traffic from the portal does not use your client certificate. Test mTLS from your own system (section 9.1) before you go live.

---

## 9. Step 7: Integrate your application

The gateway host for each environment is shown in the API's **Specification** tab (server URL), for example `https://api-sandbox.example.com`.

### 9.1 Partner / External (mTLS + OAuth 2.0 client credentials)
```bash
# 1. Get an access token (mutual TLS + client credentials, HTTP Basic auth)
curl --cert partner-client.crt --key partner-client.key \
     -u "$CLIENT_ID:$CLIENT_SECRET" \
     -d "grant_type=client_credentials&scope=accounts.read" \
     https://api-sandbox.example.com/oauth/v1/token
# -> {"access_token":"...","expires_in":"899", ...}

# 2. Call the API with the same certificate and the token
curl --cert partner-client.crt --key partner-client.key \
     -H "Authorization: Bearer $ACCESS_TOKEN" \
     -H "X-Correlation-ID: $(uuidgen)" \
     https://api-sandbox.example.com/customer-accounts/v1/accounts?limit=20
```
* Tokens are short-lived (about 15 minutes). Cache each token and request a new one shortly before it expires; don't request a token per call.
* Always present the **same certificate** you registered. Another certificate is rejected even if it is valid.

### 9.2 Web / mobile app (Authorization Code + PKCE)
1. Create `code_verifier` (random, 43–128 characters) and `code_challenge = BASE64URL(SHA256(code_verifier))`.
2. Redirect the user to the identity provider's authorize endpoint with `response_type=code`, your `client_id`, a registered `redirect_uri`, `scope`, `code_challenge` and `code_challenge_method=S256`.
3. Exchange the returned code plus the `code_verifier` at the token endpoint for an access token (JWT).
4. Call the API with `Authorization: Bearer <access_token>` from an allowed origin.
5. Keep tokens in memory (SPA) or secure storage (mobile). Do not keep long-lived tokens in `localStorage`.

### 9.3 Internal application
* **API key**: send `x-api-key: <client ID>` in a header. Never put it in the query string.
* **JWT**: obtain a token from the corporate identity provider for the API's audience and send `Authorization: Bearer <jwt>`.

### 9.4 Good-citizen rules
| Rule | Why |
|---|---|
| Send `X-Correlation-ID` (UUID) on every request and log it | Support can trace your call end to end |
| Respect `429 Too Many Requests` and back off with retries | Spike arrest and quota protect the backend |
| Use pagination (`limit`/`offset` or `pageSize`/`pageToken`) | Large responses are capped |
| Keep payloads within limits (default 512 KB) | Larger requests get 413 |
| Handle the standard error body `{code, message, reason, APIMsgRefId, timestamp}` | Same format for every API |

---

## 10. Troubleshooting

| HTTP / code | Meaning | Fix |
|---|---|---|
| 401 `invalid_client` at `/oauth/v1/token` | Wrong client ID or secret, or the app is not approved | Check the credentials in **My Apps & Sandbox**; check the environment |
| 401 (API call) | Missing, expired or invalid token or API key | Get a new token; check the header name |
| 403 `MTLS_REQUIRED` | No trusted client certificate was presented | Call with `--cert` and `--key`; use the certificate you registered |
| 403 `CERTIFICATE_MISMATCH` | The certificate does not match the one bound to your app | Use the registered certificate, or register the new one |
| 403 (IP) | Your source IP is not in the registered ranges | Call from the registered range or update the ranges |
| 403 (scope) | Your token lacks the required scope | Request the scope in the token call; check the products granted |
| 404 `RESOURCE_NOT_FOUND` | Wrong path or method | Compare with the **Specification** tab (base path plus resource) |
| 400 | Request does not match the API specification | Check required fields, types and lengths in the spec |
| 413 `PAYLOAD_TOO_LARGE` | Body larger than allowed | Reduce the payload or paginate |
| 429 | Spike arrest or quota exceeded | Back off and retry; if your contract needs more, use **Manage → Request higher quota** (section 11.3) |
| 502 `BACKEND_ERROR` / 503 / 504 | Backend problem | Retry with backoff; contact support with the `APIMsgRefId` |

When you contact support, always give the **APIMsgRefId** and the **timestamp** from the error body, the environment and your app name.

---

## 11. Managing your access over time

| Need | What to do |
|---|---|
| Access to another API | Submit a new onboarding request for that API (or for a new app) |
| New client secret (regular rotation) | **Manage → Rotate secret**, then revoke the old credential (section 11.1) |
| Lost or leaked secret | Rotate at once and revoke the old credential (section 11.1). If you cannot, contact Security: they can revoke it for you |
| See how your app uses the APIs | **Consumers → App Usage** (section 11.5) |
| Higher quota | **Manage → Request higher quota** (section 11.3) |
| Certificate renewal | At least 30 days before expiry: **Manage → Renew client certificate** (section 11.4) |
| App no longer needed | **Manage → Delete app** (section 11.2) |
| Production access | Production onboarding is a separate, stricter request (planned portal feature); contact the API owner |
| Contact person changes | Ask a portal administrator to update the contact |
| An API you use is deprecated | You get a notification and an e-mail with the date it is switched off, the replacement and the reason; the catalog marks it *Deprecated*. Migrate before that date (at least 6 months' notice for partner / public APIs, 3 months for internal). After it is retired it is no longer listed or requestable. |

All self-service actions are in **My Apps & Sandbox → Manage** on an active credential. Every action is recorded in the audit log.

### 11.1 Rotate your client secret (no downtime)
1. Click **Manage → Rotate secret** and confirm.
2. The portal creates a **new client ID and secret on the same app** and shows them once. The old credential keeps working.
3. Put the new credential in your secret store and deploy your application with it.
4. Check that your calls work with the new credential.
5. On the old row, click **Manage → Revoke this credential**. Calls with the old client ID stop immediately.

An app has at most two active credentials. You cannot revoke the last one (that would stop the app); delete the app instead (11.2).
If a secret has leaked, do steps 1–5 straight away. Security can also revoke any credential at once from the onboarding request (incident response).

### 11.2 Delete an app
**Manage → Delete app** deletes the app and all its credentials in the gateway. Every call from this app stops working. Use it when you stop using the API (offboarding). This cannot be undone; to use the API again, submit a new onboarding request.

### 11.3 Request a higher quota
1. Click **Manage → Request higher quota**.
2. Choose the API product, the limit you need (requests per minute, hour, day or month), your expected volume and peak, and why you need it.
3. The **product owner** of that API decides. You get a notification with the decision; a rejection includes the reason.
4. After approval the API team applies the new limit and you are told when it is live. Until then the current limit applies.

### 11.4 Renew your client certificate (partners)
The **Certificate** column shows the days left: orange at 30 days or less, red when expired. The portal also reminds you by notification and e-mail **30, 14 and 7 days** before expiry and once it has expired.
1. Create a new key and certificate (section 5.1) **before** the old one expires.
2. Click **Manage → Renew client certificate** and paste the new certificate (PEM, leaf only, never the private key).
3. **Security** checks and approves it.
4. The portal registers the new certificate next to the old one. Both work for a while (status **OVERLAP**); you get a notification.
5. Switch your application to the new certificate and key, and test a call.
6. Open the request (**Quota & Certificate Requests**) and click **Finish renewal**. The old certificate is removed and only the new one works (status **COMPLETED**).

Do not click **Finish renewal** before your application uses the new certificate: calls with the old one then fail with 403 `CERTIFICATE_MISMATCH`.

---

### 11.5 Watch your usage (App Usage)
**Consumers → App Usage** shows, per app and environment, for today or the last 7, 30 or 90 days:
- **Calls**, **error rate** (client errors 4xx and server errors 5xx), **rate-limited calls (429)** and the **average response time**.
- **Quota use – current window**: for every hourly, daily or monthly quota of your API products and APIs, how many calls count against it now. The bar turns orange from 80 % and red at 100 % (calls then get 429 until the window resets) – request a higher quota in time (section 11.3).
- **Calls per day** (chart or table), and the calls, errors and response time **per API** and **per status code**.

The figures come from Apigee analytics and lag a few minutes behind; days are UTC. Quota use is an estimate – the gateway's own counter decides when a call gets 429. Per-minute and per-endpoint limits are listed under **My Limits**. You see your own apps only; API staff see every app.

## 12. Quick checklist

- [ ] Portal account with the CONSUMER role
- [ ] API found in **API Catalog**, deployed, product name noted
- [ ] Consumer type chosen correctly
- [ ] Partner / External: valid leaf certificate (PEM), private key kept safe
- [ ] Web / mobile app: https redirect URIs and exact origins, PKCE implemented
- [ ] Onboarding request submitted with a clear business justification
- [ ] Credentials received, secret stored in your own vault
- [ ] Successful sandbox calls (portal console and your own system)
- [ ] Reminder set to rotate the secret regularly and to renew the certificate at least 30 days before expiry
- [ ] Correlation IDs, retries on 429/5xx, and token caching implemented
