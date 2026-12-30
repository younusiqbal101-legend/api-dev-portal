# Portal guides – index

| # | Guide | For |
|---|---|---|
| 00 | [Code walkthrough](00-code-walkthrough.md) | portal developers |
| 01 | [Consumer onboarding](01-consumer-onboarding-guide.md) | consumers, approvers |
| 02 | [API designer](02-api-designer-guide.md) | DESIGNER |
| 03 | [API design reviewer](03-api-design-reviewer-guide.md) | APPROVER |
| 04 | [API developer](04-api-developer-guide.md) | DEVELOPER |
| 05 | [API development reviewer](05-api-dev-reviewer-guide.md) | REVIEWER |
| 06 | [End-to-end walkthrough](06-end-to-end-walkthrough.md) | everyone (first test) |
| 07 | [Designer YAML generation](07-designer-yaml-generation-guide.md) | DESIGNER |
| 08 | [Go-live: mock to real integrations](08-go-live-guide.md) | ADMIN, platform team |
| 09 | [API publishing](09-api-publishing-guide.md) | DESIGNER, PUBLISHER |
| 09 | [Manual release pipelines](09-manual-release-pipelines.md) | release manager, DevOps |
| 10 | [Error framework](10-error-framework.md) | platform team, developers |

## Apigee X platform frameworks

Each framework has two guides: **what changed and how it works** (internals, setup, IAM, rollback) and **what each role does** (step by step per role).

| Framework | How it works | What each role does |
|---|---|---|
| F4 Traffic & consumption | [Guide 11](11-traffic-framework.md) | [Guide 12](12-traffic-framework-user-guide.md) |
| F5 Observability & logging | [Guide 13](13-observability-framework.md) | [Guide 14](14-observability-framework-user-guide.md) |
| F7 Configuration, environments & secrets | [Guide 15](15-config-environments-framework.md) | [Guide 16](16-config-environments-user-guide.md) |
| F8 CI/CD & release management | [Guide 17](17-cicd-release-framework.md) | [Guide 18](18-cicd-release-user-guide.md) |
| F2 API security profiles | [Guide 19](19-security-profiles-framework.md) | [Guide 20](20-security-profiles-user-guide.md) |
| F3 Data governance & privacy | [Guide 21](21-data-governance-framework.md) | [Guide 22](22-data-governance-user-guide.md) |
| F1 API design governance | [Guide 23](23-design-governance-framework.md) | [Guide 24](24-design-governance-user-guide.md) |
| F6 Reusable mediation & integration patterns | [Guide 25](25-mediation-patterns-framework.md) | [Guide 26](26-mediation-patterns-user-guide.md) |
| F9 API testing & quality | [Guide 27](27-testing-quality-framework.md) | [Guide 28](28-testing-quality-user-guide.md) |
| F10 API lifecycle, versioning & deprecation | [Guide 29](29-api-lifecycle-framework.md) | [Guide 30](30-api-lifecycle-user-guide.md) |
| Configuration management (environment KVM entries, `sf-config-lookup-v1`) | [Guide 31](31-kvm-configuration-framework.md) | [Guide 32](32-kvm-configuration-user-guide.md) |
| Target endpoint per resource + traffic limits captured per F4 (development request) | [Guide 33](33-resource-targets-traffic-framework.md) | [Guide 34](34-resource-targets-traffic-user-guide.md) |
| F5 target and service callout logging (Pre- / Post-target flow hooks, `sf-callout-log-v1`, payload logging, gate `calloutLogging`) | [Guide 35](35-target-callout-logging-framework.md) | [Guide 36](36-target-callout-logging-user-guide.md) |
| SQL injection protection (`sf-sqli-protection-v1`, patterns and settings per API) | [Guide 37](37-sql-injection-framework.md) | [Guide 38](38-sql-injection-user-guide.md) |
| Target response handling (`sf-target-response-v1`, success and error rules per backend) | [Guide 39](39-target-response-framework.md) | [Guide 40](40-target-response-user-guide.md) |
| Confluence design and developer pages, standard headers (`HDR-001`, `HDR-002`) and standard payloads (`SCHEMA-003`) | [Guide 41](41-confluence-pages-standard-contract-framework.md) | [Guide 42](42-confluence-pages-standard-contract-user-guide.md) |
| Standard error object `code`, `message`, `reason`, `APIMsgRefId`, `timestamp` (`RESP-003`, `sf-error-handler-v1`) | [Guide 43](43-error-object-framework.md) | [Guide 44](44-error-object-user-guide.md) |

Lifecycle role guides (RG00–RG10): [`../role-guides/`](../role-guides/README.md). Backlog: [`../03-product-backlog.md`](../03-product-backlog.md).
