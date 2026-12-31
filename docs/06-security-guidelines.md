# 06 – API Security Guidelines (Apigee X)
**Owner:** Security Governance · Version 1.0

Rules with ids (`SEC-00x`, `SRV-001`) are enforced by the portal's design lint; development-time rules are enforced by the
development request schema (`devRequest.schema.ts`) and the reviewer checklist; onboarding rules by the onboarding service.

---

## 1. Data classification drives controls
| Classification | Examples | Minimum controls |
|---|---|---|
| PUBLIC | product catalogue | TLS, API key or OAuth, rate limits |
| INTERNAL | employee directory | + corporate JWT / OAuth, internal consumers only |
| CONFIDENTIAL | customer accounts, orders | + OAuth scopes, OASValidation, no caching of personal data, audit logging |
| RESTRICTED | payment card, health, credentials | + mTLS (all consumers), field-level minimisation/masking, security architecture sign-off, private backend connectivity only |

## 2. Authentication & authorisation by consumer type

**Security profiles (F2).** New APIs choose one of five approved profiles instead of building their own security:
`internal-apikey`, `internal-jwt`, `partner-mtls-oauth`, `public-pkce`, `system-gcp` (Google ID token for GCP workloads). The profile is
applied by `sf-security-baseline-v1` from the Pre-proxy flow hook; the proxy contains no authentication of its own and refuses calls the
baseline did not authenticate. The rules in 2.2–2.6 below are what the profiles implement. Deviations need a time-limited exception decided
by Security (≤ 180 days). Details: [Guide 19](guides/19-security-profiles-framework.md), per role [Guide 20](guides/20-security-profiles-user-guide.md).

### 2.1 Every operation is secured — `SEC-001`
Unsecured operations need explicit `x-public: true` and security governance approval.

### 2.2 Allowed schemes — `SEC-002`
| Allowed | Not allowed |
|---|---|
| OAuth 2.0 client credentials, authorization code + PKCE; OpenID Connect; HTTP bearer (JWT); API key **in header** | HTTP Basic, API key in query, OAuth implicit, OAuth password grant |

### 2.3 External & partner consumers — `SEC-003` (+ dev schema, onboarding)
**Mutual TLS + OAuth 2.0 client credentials + certificate-bound tokens.**

```mermaid
sequenceDiagram
  participant P as Partner system
  participant LB as GCLB (ServerTlsPolicy + TrustConfig)
  participant AX as Apigee X proxy
  P->>LB: TLS handshake with client certificate
  LB-->>P: reject if cert not trusted (REJECT_INVALID)
  P->>LB: POST /oauth/v1/token (client_id/secret)
  LB->>AX: + X-Client-Cert-Present / X-Client-Cert-Hash
  AX-->>P: access token (short-lived)
  P->>LB: GET /customer-accounts/v1/accounts (Bearer)
  LB->>AX: + cert headers
  AX->>AX: RF-mTLS-Required → OA-VerifyAccessToken → sf-mtls-cert-binding (fingerprint ∈ app.certFingerprint; two values only during a renewal overlap)
```

* Client certificate: leaf (not CA), RSA ≥ 2048 or ECDSA P-256+, validity ≤ 825 days, not expired; private key never uploaded.
* Certificates registered in `truststore/<env>/` and applied to the Certificate Manager TrustConfig by `Jenkinsfile.truststore`.
* LB custom request headers: `X-Client-Cert-Present: {client_cert_present}`, `X-Client-Cert-Hash: {client_cert_sha256_fingerprint}`, set on **every backend service** the url-map uses. A load-balancer custom header overwrites any header of the same name sent by the caller, so these become the authoritative client-certificate signal. **This is mandatory, not optional:** the baseline (`sf-security-baseline-v1`) and the generated proxy (`RF-mTLS-Required`) trust these headers directly and do **not** strip inbound copies — without the LB config a caller can forge `X-Client-Cert-Present: true` and bypass the mTLS gate, and real partners on the mTLS port are refused because the proxy never sees the result. See go-live guide 4.4 for the exact commands.
* Access token lifetime ≤ 1 h (recommended 15 min), no refresh tokens for client credentials.
* Scopes least privilege per operation; product scopes restrict what a client may request.
* External consumers are modelled as **AppGroups** (company) with one app per integration.

### 2.4 Browser & mobile apps — `SEC-004`
* HTTPS/TLS; OAuth 2.0 **Authorization Code + PKCE** at the corporate/customer IdP; access token is a JWT validated by `VJ-VerifyJWT` (issuer, audience, signature via JWKS, expiry, 60 s skew).
* No client secrets in browsers/mobile apps; redirect URIs exact-match https; CORS with explicit origins, no `*`, no credentials.
* Refresh tokens rotated; tokens stored in memory (SPA) or secure storage (mobile), never localStorage for long-lived tokens.

### 2.5 Internal consumers
API key (header `x-api-key`) for low-risk internal APIs, otherwise corporate JWT or OAuth client credentials. Internal ≠ trusted: same validation and rate limits.

### 2.6 Matrix
| Consumer type | Transport | AuthN | Token binding | CORS | Apigee owner |
|---|---|---|---|---|---|
| PARTNER / EXTERNAL | mTLS (TLS 1.2+) | OAuth2 client credentials | cert fingerprint | n/a | AppGroup app |
| BROWSER_APP | TLS 1.2+ | OAuth2 auth code + PKCE → JWT | – | explicit origins | Developer app |
| INTERNAL | TLS 1.2+ | API key / JWT / OAuth2 CC | optional | optional | Developer app |

Profiles per consumer type: PARTNER / EXTERNAL → `partner-mtls-oauth`; BROWSER_APP → `public-pkce`; INTERNAL → `internal-apikey`, `internal-jwt` or `system-gcp`.

## 3. Transport security
### 3.1 HTTPS only — `SRV-001`
TLS 1.2+ northbound (LB SSL policy `MODERN`/`RESTRICTED`), HSTS `max-age=31536000; includeSubDomains`.
### 3.2 Southbound
TLS mandatory (`sSLInfo.enabled`, `enforce: true`), certificate validation on, mTLS to backends handling CONFIDENTIAL/RESTRICTED data, private connectivity (PSC/VPC) – no public backends for RESTRICTED.

## 4. Input validation & threat protection
### 4.1 Schema constraints — `SEC-006`
`maxLength`, `maxItems`, `enum`, `format`, numeric bounds in the spec; **OASValidation** policy validates every request against the approved spec.
### 4.2 Sensitive data placement — `SEC-005`
Passwords, tokens, keys, card numbers, national ids **never** in path or query (they end up in logs). Use headers or body.
### 4.3 Gateway protections (generated)
| Threat | Control |
|---|---|
| Volumetric abuse | SpikeArrest (per client IP) + Quota (per app) |
| Oversized payload | RF-PayloadTooLarge (default 512 KB) |
| JSON bombs / deep nesting | JSONThreatProtection (depth 10, arrays 200, string 8 KB) |
| Malformed / unexpected input | OASValidation (unknown query params rejected) |
| SQL injection | F2 baseline (path and query) plus `sf-sqli-protection-v1` for APIs that switch it on (query, path, headers, payload; patterns in **Security → SQL Injection**, Guide 37). Switch it on when the API takes free text or search values and the backend uses a SQL database. It does not replace parameterised queries in the backend |
| Network origin | AccessControl IP allowlist (CIDR) where contractually possible |
| Broken object level authz | object check per operation (token claim = path parameter, `sf-authz-claim-match-v1`) **and** backend ownership check; the baseline forwards `X-Apim-Client-Id` / `X-Apim-Subject` / `X-Apim-Scopes` / `X-Apim-Profile` and removes client-sent copies |
| Profile proxies (F2) | threat protection, payload ceiling and authentication in `sf-security-baseline-v1` (Pre-proxy flow hook); required scopes per operation generated from the OAS `security` |

## 5. Secrets management
* Client secrets and secret KVM values live **only** in Google Secret Manager; the portal stores references; Jenkins resolves at deploy time (`set +x`).
* No secrets in git, Confluence, tickets, chat, logs, or Jenkins console.
* Secret reveal in the portal is owner-only and audited; rotate on suspicion and at least yearly.
* Apigee variables holding secrets use `private.` prefix.

## 6. Logging, privacy & error handling
* Log metadata (correlation id, client_id, proxy, status, latency); never full payloads of CONFIDENTIAL/RESTRICTED APIs, tokens, keys, or certificates.
* Mask PII via `sf-pii-masking-v1` when logging is required for troubleshooting.
* Errors use the standard model; backend error bodies are never returned: `sf-target-response-v1` reads code and description, drops descriptions that look like stack traces or database errors, and answers backend 5xx, 401 and 407 as 502; no stack traces, server headers removed (`AM-SecurityHeaders`).
* Apigee debug sessions on prod only with approval. The debug mask of every environment hides credentials and tokens (baseline) and every field marked personal / CONFIDENTIAL / RESTRICTED (F3, §11).
* Every structured log entry carries the API's `dataClass`; log retention follows the class (§11.3).

## 7. Onboarding & lifecycle controls
| Control | Implementation |
|---|---|
| Approval | Security governance approves every consumer (SoD: requester ≠ approver) |
| Least privilege | consumer selects specific products; products contain only designed operations |
| Environment separation | sandbox credentials ≠ production credentials; prod onboarding separate approval (backlog E12) |
| Certificate lifecycle | expiry tracked (`cert_not_after`) and shown to the consumer; renewal = Security approval → old and new certificate both trusted (overlap) → consumer finishes → old removed from the truststore and the app. Expiry reminders: backlog US-908 |
| Secret rotation | consumer creates a second key on the same app (max. two active), switches, revokes the old key; secrets only in Secret Manager |
| Revocation | owner revokes a key (never the last one) or deletes the app; **Security can revoke any credential at once** (incident response, owner notified); all audited |
| Quota changes | consumer request with expected volume and justification; the API's product owner approves; the API team applies it (no change without approval) |
| Review | quarterly access review of apps per product |

## 8. Portal (application) security
* SSO via OIDC; RBAC on every endpoint; SoD checks in services; login rate limiting; session lifetime 8 h.
* Helmet security headers, CSP (nginx), CORS limited to the portal origin.
* zod validation for all inputs; parameterised SQL; upload size limits; YAML parsed without code execution.
* Sandbox console is SSRF-safe (fixed sandbox host, path allow-list derived from the credential's products).
* Uploaded specifications are checked without following external `$ref`s: no web request, no file access; each one is a blocking `OAS-SCHEMA` finding.
* Audit log for all security-relevant events; logs redact secrets.
* Dependency scanning (`npm audit`), secret scanning (`gitleaks`), container scanning in CI; quarterly penetration test.

## 9. OWASP API Security Top 10 (2023) mapping
| Risk | Controls |
|---|---|
| API1 Broken object level authorization | `sf-authz-claim-match-v1` object check per operation; backend ownership checks; identity propagation; design review item |
| API2 Broken authentication | security profiles in the Pre-proxy flow hook + proxy guard (F2); SEC-001/002/003/004, mTLS, short-lived tokens |
| API3 Broken object property level authorization | explicit response schemas, OASValidation, field minimisation review |
| API4 Unrestricted resource consumption | SpikeArrest, Quota, payload size, JSON threat protection, pagination limits (PAG-001) |
| API5 Broken function level authorization | per-operation scopes, product operation groups |
| API6 Unrestricted access to sensitive business flows | per-resource quota override, IP allowlist, anomaly alerts |
| API7 SSRF | no consumer-supplied URLs to targets; TargetServers only; sandbox SSRF guard; external `$ref`s in uploaded specifications never opened |
| API8 Security misconfiguration | flow hook + baseline on every proxy; quality gate `security` (no own auth next to a profile, no unauthenticated proxy); generated, linted, reviewed proxies; security headers; TLS enforce |
| API9 Improper inventory management | catalog of every deployed API/version; one proxy per major version; deprecation workflow |
| API10 Unsafe consumption of APIs | southbound TLS validation, timeouts, masked backend errors |

The portal's control matrix with owners is on **Security Profiles → Standard & OWASP**.

## 10. Security review checklist (design & development)
- [ ] Data classification correct; controls per §1 applied
- [ ] Scheme per consumer type (§2.6); scopes least privilege
- [ ] Security profile chosen (F2) – or an approved exception; no own authentication policy in a profile proxy
- [ ] Object check (claim = path parameter) on every operation on one owner's object
- [ ] No sensitive data in URL (SEC-005); schema constraints present (SEC-006)
- [ ] mTLS + cert binding for external/partner; CORS origins explicit for browser apps
- [ ] Rate limits defined and justified
- [ ] Backend connectivity private and TLS; credentials in encrypted KVM / Google auth
- [ ] Logging excludes PII/secrets
- [ ] Personal / sensitive fields marked (`x-pii`, `x-data-term`); DATA review cleared for CONFIDENTIAL / RESTRICTED (§11)

## 11. Data classification & privacy (F3)
Rules DATA-001…004 of the governance lint reference this section. Internals: [Guide 21](guides/21-data-governance-framework.md); per role: [Guide 22](guides/22-data-governance-user-guide.md).

### 11.1 Classes and markers
| Class | Examples | Log retention (default) | DATA review | Caching |
|---|---|---|---|---|
| PUBLIC | reference data, product catalogue | 365 days | – | allowed |
| INTERNAL | ids, statuses, amounts without a person | 90 days | – | allowed |
| CONFIDENTIAL | name, e-mail, phone, address, date of birth, IBAN, balance, IP address | 30 days | required | private caches only |
| RESTRICTED | national id, passport, card number, CVV, passwords, special categories | 30 days | always | never |

* The API's class (`info.x-api-metadata.dataClassification`) is the most sensitive data it exposes; no field may be classified above it (**DATA-002**).
* Mark fields with `x-data-term` (a term of the portal's field catalogue – preferred), `x-data-classification` or `x-pii: true`. Valid values only (**DATA-001**).
* Personal data (`x-pii`) is at least CONFIDENTIAL (**DATA-003**).
* Unmarked fields inherit the API class.

### 11.2 Personal data
* Fields named like personal data (e-mail, phone, name, date of birth, national id, account / card number, address, IP) must be marked or consciously classified (**DATA-004**, warning).
* Never in paths or query strings where avoidable (SEC-005); path parameters cannot be masked.
* Return only what the purpose needs (data minimisation, OWASP API3); the purposes of a term are listed in the field catalogue.

### 11.3 Controls derived from the class
* **Debug masks**: per environment, credentials baseline + JSON paths / headers / query parameters of every field marked `x-pii` or classified CONFIDENTIAL / RESTRICTED (explicitly or by term). Inherited classes are not masked.
* **Logs**: no payloads (F5); `dataClass` in every entry; Cloud Logging bucket per class with the class retention; read access to CONFIDENTIAL / RESTRICTED buckets for the on-call group only.
* **Caching**: every generated proxy sends `Cache-Control: no-store`; RESTRICTED APIs may not use a response-cache shared flow.
* **Review**: Data Governance reviews CONFIDENTIAL / RESTRICTED designs (per class policy) and every design with a RESTRICTED field; Security's review (§10) stays; RESTRICTED also needs the DPO agreement reference.

