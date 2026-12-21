# Role guides (RG00–RG10)

[APIM_Role_Guides_Complete.md](APIM_Role_Guides_Complete.md) describes the API lifecycle on Apigee X for every role: product owner, designer, design reviewer, developer, development reviewer, tester, security, DevOps, release manager and consumers.

* **[NOW]** steps are what the portal, the APIM repository and the Jenkins jobs do today. **[TARGET]** steps are roadmap (API hub, Prism, Spectral, k6, ZAP, Terraform, SSO and others).
* Version 1.1 is aligned with the portal. The change list is at the top of the guide.
* The guides describe the *process*. The step-by-step portal manuals (screens, buttons, troubleshooting) are in [`docs/guides/`](../guides/).
* When portal behaviour changes, update the matching role guide in the same pull request. Keep [NOW] and [TARGET] markers accurate.

| Guide | Role | Portal manual |
|---|---|---|
| RG00 | Everyone: lifecycle, portal roles, RACI | [06 End-to-end walkthrough](../guides/06-end-to-end-walkthrough.md) |
| RG01 | API product owner | [03 Reviewer guide](../guides/03-api-design-reviewer-guide.md) (deprecation), [01 Consumer guide](../guides/01-consumer-onboarding-guide.md) (approvals), [12 Traffic framework](../guides/12-traffic-framework-user-guide.md) (tiers, consumer limits) |
| RG02 | API designer (DESIGNER) | [02 Designer guide](../guides/02-api-designer-guide.md), [07 YAML generation](../guides/07-designer-yaml-generation-guide.md), [09 Publishing](../guides/09-api-publishing-guide.md), [22 Data governance](../guides/22-data-governance-user-guide.md#2-api-designer-designer), [24 Design governance](../guides/24-design-governance-user-guide.md#2-api-designer-designer) |
| RG03 | Design reviewer (APPROVER) | [03 Design reviewer guide](../guides/03-api-design-reviewer-guide.md), [22 Data governance](../guides/22-data-governance-user-guide.md#3-design-reviewer-approver), [24 Design governance](../guides/24-design-governance-user-guide.md#3-design-reviewer-approver) (checklist) |
| RG04 | Developer (DEVELOPER) | [04 Developer guide](../guides/04-api-developer-guide.md), [12 Traffic framework](../guides/12-traffic-framework-user-guide.md), [20 Security profiles](../guides/20-security-profiles-user-guide.md#4-api-developer-developer) |
| RG05 | Development reviewer (REVIEWER) | [05 Development reviewer guide](../guides/05-api-dev-reviewer-guide.md) |
| RG06 | Tester | [20 Security profiles, section 6](../guides/20-security-profiles-user-guide.md#6-tester) (negative security tests) |
| RG07 | Security (SECURITY) | [06 Security guidelines](../06-security-guidelines.md), [12 Traffic framework](../guides/12-traffic-framework-user-guide.md) (emergency suspension), [20 Security profiles](../guides/20-security-profiles-user-guide.md#1-security-security), [22 Data governance](../guides/22-data-governance-user-guide.md#1-data-governance-data) (DATA role), [24 Design governance](../guides/24-design-governance-user-guide.md#4-security-and-data-governance-security-data) (rule waivers) |
| RG08 | DevOps / platform | [08 Go-live guide](../guides/08-go-live-guide.md), [11 Traffic framework](../guides/11-traffic-framework.md), [19 Security profiles](../guides/19-security-profiles-framework.md), [21 Data governance](../guides/21-data-governance-framework.md), [23 Design governance](../guides/23-design-governance-framework.md) |
| RG09 | Release manager | [Manual release pipelines](../guides/09-manual-release-pipelines.md) |
| RG10 | Consumers and onboarding approvers (CONSUMER) | [01 Consumer onboarding guide](../guides/01-consumer-onboarding-guide.md), [12 Traffic framework](../guides/12-traffic-framework-user-guide.md) (My Limits) |
| – | Architect (ARCHITECT, F4, F1) | [12 Traffic framework, section 2](../guides/12-traffic-framework-user-guide.md#2-architect-architect), [11 Traffic framework](../guides/11-traffic-framework.md), [24 Design governance, section 1](../guides/24-design-governance-user-guide.md#1-architect-architect) (style guide, ruleset, library, waivers) |
