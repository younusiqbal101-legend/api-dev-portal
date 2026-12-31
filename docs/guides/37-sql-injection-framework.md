# Guide 37 – SQL injection protection: what changed and how it works

The gateway can now check a request for SQL injection before it reaches the backend. The developer decides per API, in the
development request:

| Choice | What happens |
|---|---|
| **Off** (default) | The proxy does not call the check |
| **General settings** | The proxy is checked with the settings all such APIs share. As delivered: the whole query string, the URL path and the whole payload |
| **Specific to this API** | The developer names what is checked: query parameters, URL path, headers, payload fields. If nothing is ticked, the general settings apply |

The check is one shared flow, `sf-sqli-protection-v1`. Its patterns and settings are in the environment KVM `sqli-protection`.
They are maintained on the portal page **Security → SQL Injection**, approved by a second person and deployed through git and
Jenkins like every other configuration change. A new pattern needs no new proxy revision.

**This is an additional line of defence.** Pattern checks can miss an attack and can refuse a valid request. The backend must
still use parameterised queries.

What each role does is in [Guide 38](38-sql-injection-user-guide.md).

---

## 1. What changed at a glance

| Area | Change |
|---|---|
| New shared flow | `sf-sqli-protection-v1`: `AM-SqliPrepare` → `KVM-SqliGet` → `JS-SqliScan` (`sqli-scan.js`) → `FC-SqliRaise` (through `sf-error-handler-v1`) |
| Other shared flows | `sf-logging-v1`: new log field `sqlInjection`. `sf-config-lookup-v1`: refuses the platform KVM `sqli-protection` |
| Portal API | New module `modules/sqli` (`/api/v1/sqli`): `sqli.standard.ts` (rules, KVM entries, runs the script), service, routes, schema |
| Database | Migration `024_sql_injection.sql`: tables `sqli_items`, `sqli_item_history`, `sqli_deployments`, `sqli_live`; change source `SQLI` for `config_changes`; the 11 patterns, the general settings and the 3 errors, all approved |
| Development request | New section **SQL injection protection** in *Traffic & protection* (`sqlInjection` in the request) |
| Generator | Step `FC-SqlInjection` in the request PreFlow (`flowPlan.ts`), file `kvms/<dev>/framework/<proxy>/sqli-protection.json`, README text |
| Deployment | F7 configuration change (source `SQLI`, branch `portal/sqli-<env>`); `sqli-protection` is a platform KVM for the completeness check (`config-check.js`, `Jenkinsfile.proxy`, `apigee-deploy.sh`) |
| Portal web | Page **Security → SQL Injection** with the tabs APIs, Patterns, General settings, Try a request, Review queue, Deployments |

The path and query check of the F2 security baseline (`REP-SecInjection`, [Guide 19](19-security-profiles-framework.md)) is
unchanged. It still runs first for every API with a security profile.

## 2. Where the check runs

```
Pre-proxy hook      trace context, F2 baseline (authentication, threat protection)
ProxyEndpoint       … CORS, spike arrest, authentication, payload limit, JSON threat protection
  PreFlow request   FC-SqlInjection → sf-sqli-protection-v1
                    OAS-ValidateRequest …
Conditional flows   authorization, limits, patterns
TargetEndpoint      backend
```

- It runs after authentication, so unknown callers cannot use up the gateway's time with large payloads.
- It runs before the request validation, so an attack is reported as such and not as a schema error.
- CORS preflight requests are not checked.
- `flowPlan.ts` is the only place that decides this order.

## 3. Settings: which one applies

```
P.<proxy> = SPECIFIC with at least one place  → the API's own settings
P.<proxy> = GENERAL, SPECIFIC without a place,
            or no entry                       → GENERAL
P.<proxy> = OFF                               → nothing is checked
no GENERAL entry, or it checks nothing        → built-in: query string, path, payload; block
```

| Setting | Meaning |
|---|---|
| `action` | `BLOCK` = refuse the call. `MONITOR` = let it through and write the finding to the log |
| `query`, `headers`, `payload` | `scan` on or off, `names` = only these. No names = everything there |
| `path` | `scan` on or off: the path after the base path, whole and per segment |
| `excludePatterns` | Patterns this API does not use (specific settings only) |
| `maxScanKb` | The API's *Max payload*, at most 1024 KB |

Payload names are either a field name (`customerName`, found at any depth, with everything below it) or a path from the root
(`$.customer.name`, `$.items[*].note`). Names ignore upper and lower case.

## 4. The KVM `sqli-protection`

Environment scope, encrypted, cached 2 minutes by the shared flow.

| Entry | Value |
|---|---|
| `PATTERNS` | `{"patterns":[{"id":"union-select","re":"…","in":["query","payload"]}]}` – patterns that are on; no `in` = everywhere |
| `GENERAL` | `{"action":"BLOCK","query":{"scan":true},"path":{"scan":true},"headers":{"scan":false},"payload":{"scan":true}}` |
| `P.<proxy>` | `{"mode":"GENERAL","maxScanKb":512}`, `{"mode":"SPECIFIC",…}` or `{"mode":"OFF"}` |

The KVM holds patterns, names and switches only. It never holds request content or secrets. It is a platform KVM: the KVM
Configuration page and `sf-config-lookup-v1` refuse it.

If the KVM or `PATTERNS` is missing or unreadable, the shared flow uses the patterns built into `sqli-scan.js`. A missing entry
never switches the protection off.

## 5. How a request is checked

1. **Read the values.** Query and form parameters, headers and path segments. JSON: every string and field name, duplicate
   fields included. XML: text, CDATA and attributes. Any other body, or a body that is not what it claims to be, is checked as
   one text – also when only certain fields were named.
2. **Normalise.** URL encoding (also double, and `%uXXXX`), JSON and XML escapes, full-width characters, SQL comments used as
   separators (`1/**/or/**/1=1`), repeated white space. Parameters sent several times are also checked joined together.
3. **Match** each value against the patterns for that place. Upper and lower case are ignored. The first match ends the check.

**Results** (flow variables): `sqli.checked`, `sqli.detected`, `sqli.rule` (pattern id), `sqli.location`, `sqli.field` (name
only), `sqli.action`, `sqli.mode`, `sqli.patternSource` (`KVM` or `BUILT_IN`), `sqli.log`.

**Errors** (system `SQLI`, error framework, only with `BLOCK`):

| Error | HTTP | When |
|---|---|---|
| `SQLI.INJECTION_DETECTED` | 400 | A pattern matched. The answer names the place (query string, path, headers, payload), never the pattern or the field |
| `SQLI.PAYLOAD_TOO_LARGE` | 413 | The payload is larger than `maxScanKb` |
| `SQLI.SCAN_FAILED` | 500 | The check could not finish: more than 1.5 seconds, 100,000 values or 200 levels |

With `BLOCK` the check fails closed. With `MONITOR` it never stops a call.

**Log:** `sf-logging-v1` writes `sqlInjection` = `<action>:<pattern>:<place>`, for example `BLOCK:union-select:query`. The
matched content is never written to a variable, a log or an answer. Logs Explorer: `jsonPayload.sqlInjection:*`.

## 6. The patterns

| Pattern | Finds |
|---|---|
| `union-select` | `UNION [ALL] SELECT …` |
| `quote-boolean` | A quote followed by a condition: `' OR '1'='1` |
| `boolean-tautology` | An always-true condition: `OR 1=1`, `AND 'a' LIKE 'a'` |
| `stacked-query` | A second statement after a semicolon: `; DROP TABLE …` |
| `data-statement` | A complete `SELECT … FROM`, `INSERT INTO`, `UPDATE … SET`, `DELETE FROM … WHERE`, `DROP` / `TRUNCATE`, or a subquery |
| `comment-terminator` | A comment that cuts off the query: `' --`, `1; --` |
| `time-delay` | `SLEEP(5)`, `WAITFOR DELAY`, `pg_sleep()`, `BENCHMARK()` |
| `system-catalogue` | `information_schema`, `sys.objects`, `pg_catalog`, `sqlite_master` |
| `dangerous-function` | `xp_cmdshell`, `sp_executesql`, `LOAD_FILE()`, `INTO OUTFILE`, `EXTRACTVALUE()` |
| `char-encoding` | Text built from character codes: `CHAR(39)+CHAR(97)`, `CONCAT(0x27, …)` |
| `order-group-probe` | `' ORDER BY 5`, `HAVING 1=1` |

**A pattern is refused on save** when it is not a valid expression, uses something the Apigee JavaScript engine does not support
(lookbehind, named groups, inline flags, Unicode classes), uses back references or unlimited repetition such as `.*`, is too slow
on long values, or matches ordinary text such as `O'Brien` or a date.

All active patterns together may be at most 100 KB. An approved pattern is never deleted; it is switched off, so its history stays.

## 7. Roles and approval

| Action | Roles |
|---|---|
| Read, try a request | DEVELOPER, REVIEWER, SECURITY, ARCHITECT, OPS, TESTER, APPROVER, PRODUCT_OWNER |
| Change patterns, general settings, settings of an API | DEVELOPER, SECURITY, ARCHITECT |
| Approve or reject | REVIEWER, SECURITY, ARCHITECT – never someone who worked on that change |
| Deploy | DEVELOPER, SECURITY, ARCHITECT, OPS |

Status: DRAFT → SUBMITTED → APPROVED or REJECTED. Until a change is approved, deployments use the last approved version. Every
step is in the item's history and in the audit log (`SQLI_…`).

The settings in a development request are approved with that request. They become the API's approved settings when it is
provisioned. **Provisioning again sets them back to what the request says**, so change them in the request too, or change them
only there.

## 8. Deployment

| Way | File | Pipeline |
|---|---|---|
| Development request (dev only) | `kvms/<dev>/framework/<proxy>/sqli-protection.json` – this API's entry | with the proxy's provisioning |
| Page → Deployments, non-production | `kvms/<env>/sqli-protection.json` – all approved patterns, general settings and every API that calls the check | `apigee-config-platform`, branch `portal/sqli-<env>`, pull request |
| Page → Deployments, production | the same file in the production folder | the portal opens the pull request; after the merge an operator runs `release-prod/apigee-kvm-sqli-protection` |

A deployment always writes everything that is approved. It does not remove other keys.

Promoting an API does not carry its settings along: they are configuration of the environment. **Deploy the settings to the
target environment before you promote the API.** Otherwise the API is checked there with the general settings.

## 9. Rollout

Each step that changes the repository or Apigee needs the platform owner's OK.

1. Back up the database and restart the API (migration `024_sql_injection.sql`).
2. `npm run bootstrap:apim`: the pull request contains `sf-sqli-protection-v1` and the changed `sf-logging-v1`,
   `sf-config-lookup-v1` and CI files. Merge it into `develop` and the default branch.
3. `npm run bootstrap:apim -- --deploy` deploys the shared flows. `sf-sqli-protection-v1` comes after `sf-error-handler-v1`.
4. Deploy the error catalogue, so the three `SQLI` errors have their catalogue texts. Without it the shared flow's own texts are used.
5. **Security → SQL Injection → Deployments**: deploy to dev.
6. Pilot with one API: *Specific to this API*, *Monitor only*. Read the log for a few days, then change to *Block*.
7. Repeat 3 to 5 for the next environment before promoting an API that uses the check.

No new IAM role, Jenkins credential or secret is needed. A development request that uses the check is refused until
`sf-sqli-protection-v1` is deployed in dev.

**Measure in the pilot:** the time of the check on the gateway with the largest payloads your API accepts. It has not been
measured on Apigee yet. In the tests (Node.js) a 1 MB payload took up to 0.8 seconds in the worst case; Apigee's JavaScript engine
is slower. If large payloads end in `SQLI.SCAN_FAILED`, name the payload fields or lower the *Max payload*.

## 10. Rollback

| Situation | Do this |
|---|---|
| One API refuses valid requests | Set the API to *Monitor only* or leave out the pattern → approve → deploy. Takes effect within 2 minutes after the deployment |
| A new pattern is wrong | Switch it off or correct it → approve → deploy |
| Stop all checks for an API | Settings of the API → *Off* → approve → deploy |
| Remove the call from the proxy | Development request → *Off* → provision again |

Do not undeploy `sf-sqli-protection-v1` while a proxy still calls it: those calls would fail.

## 11. For portal developers

- `sqli-scan.js` is the only implementation of the check. *Try a request* runs the same file in the portal. Never copy its rules
  into TypeScript.
- `BUILT_IN` in `sqli-scan.js` and the patterns of migration 024 are the same (tested). To add a pattern for everyone, use the
  page; change `BUILT_IN` only with a new migration.
- The script is ES5 (Rhino) and uses double quotes only: apigeelint `PO025` is an error and stops the pipeline.
- `sqli-protection` must stay in the platform KVM lists: `config-check.js`, `Jenkinsfile.proxy`, `apigee-deploy.sh`,
  `RESERVED_KVM_DEFAULTS` and `config-input.js` (tested).
- Tests: `services/portal-api/tests/sqli.test.ts`.
