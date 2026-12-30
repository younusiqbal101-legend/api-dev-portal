import { http } from './client';
import type {
  ConfluenceArea, ConfluenceTree, Design, DesignSummary, DevRequest, ErrorDefinition, ErrorDeployment, ErrorFacets, ErrorSelection, ErrorSetPreview, ErrorSystem, GenerationJob, PlannedApi, ResourcePlan, TargetSummary,
  GenerationResult, LintReport, PayloadField, PayloadObject, PlatformRun, PlatformStatus, ProvisioningRun, User,
  AppEffectiveLimits, ConsumerLimit, ProxyLimitsDetail, ProxyLimitsDoc, TrafficApp, TrafficDeployment, TrafficProxySummary, TrafficSelection,
  TrafficSetPreview, TrafficTier,
  ObsApiLinks, ObsDeployment, ObsFindResult, ObsOperatorSettings, ObsSettings, ObsStandard, ObsStatus,
  CfgApiConfig, CfgChange, CfgDriftDetail, CfgDriftRun, CfgEnvironment, CfgEnvSettings, CfgSecrets, CfgStandard, CfgValues,
  RelApiReleases, RelDora, RelOverview, RelPolicy, RelPolicyView, RelRequest, RelRequestDetail,
  DataCoverage, DataDeployment, DataExposures, DataFileContent, DataPolicy, DataStandard, DataStatus, DataTerm, DataTermDetail, DataTermInput, DesignData,
  SecCoverage, SecDeployment, SecException, SecOptions, SecProfile, SecProfileParams, SecSettings, SecStandard, SecStatus,
  Defect, DefectBody, ScenarioBody, TestingApi, TestingKpis, TestingStandard, TestRun, TestScenario, TestSuiteView, MediationPattern, PatternKpis, PatternRequest, PatternRequestBody,
  DesignGovKpis, DesignGovStandard, NamingRegistry, RuleWaiver, StandardsLibrary, WaiverRequestBody,
  LcApiDetail, LcComparison, LcImpact, LcInventory, LcKpis, LcPlan, LcPlanBody, LcStandard, LcTask,
  KvcCopyResult, KvcDeployment, KvcDeploymentDetail, KvcEntry, KvcEntryDetail, KvcFacets, KvcLive, KvcPreview, KvcSelection, SqliDeployment, SqliDeploymentDetail, SqliItemDetail, SqliOverview, SqliPreview, SqliStandard, SqliTryResult, KvcStandard,
} from '../types';

const d = <T>(p: Promise<{ data: T }>) => p.then((r) => r.data);

export const api = {
  auth: {
    login: (email: string, password: string) => d<{ token: string; user: User }>(http.post('/auth/login', { email, password })),
    me: () => d<User>(http.get('/auth/me')),
  },
  users: {
    list: (role?: string, opts?: { withDeleted?: boolean }) =>
      d<User[]>(http.get('/users', { params: { role, deleted: opts?.withDeleted ? 'include' : undefined } })),
    create: (u: Partial<User> & { password?: string }) => d<User>(http.post('/users', u)),
    update: (id: string, u: Partial<User> & { password?: string }) => d<User>(http.put(`/users/${id}`, u)),
    /** Disables the user now; hidden from the portal after 24 hours unless undone. */
    remove: (id: string) => d<User>(http.delete(`/users/${id}`)),
    restore: (id: string) => d<User>(http.post(`/users/${id}/restore`)),
  },
  governance: {
    lint: (spec: string) => d<LintReport>(http.post('/governance/lint', { spec })),
    /** adds the standard request / response headers to every resource (HDR-001, HDR-002) */
    standardHeaders: (spec: string) => d<{ spec: string; added: number; errorUpdated: boolean }>(http.post('/governance/standard-headers', { spec })),
    rules: () => d<{ ruleset: any; rules: any[] }>(http.get('/governance/rules')),
    rulesets: () => d<any[]>(http.get('/governance/rulesets')),
    publish: (name: string, rules: Record<string, { enabled: boolean; severity: string }>) => d(http.post('/governance/rulesets', { name, rules })),
    /** the active ruleset as a Spectral ruleset (.spectral.yaml) */
    spectral: () => d<string>(http.get('/governance/spectral', { responseType: 'text' })),
  },
  designs: {
    list: (params: { status?: string; q?: string; mine?: boolean }) => d<DesignSummary[]>(http.get('/designs', { params })),
    get: (id: string) => d<Design>(http.get(`/designs/${id}`)),
    create: (spec: string) => d<Design>(http.post('/designs', { spec })),
    updateSpec: (id: string, spec: string) => d<Design>(http.put(`/designs/${id}/spec`, { spec })),
    submit: (id: string) => d<Design>(http.post(`/designs/${id}/submit`)),
    review: (id: string, decision: string, comments?: string, checklist?: string[]) => d(http.post(`/designs/${id}/review`, { decision, comments, checklist })),
    securityReview: (id: string, body: { decision: 'SECURITY_OK' | 'SECURITY_CONCERNS'; comments?: string; dpoReference?: string }) =>
      d<Design>(http.post(`/designs/${id}/security-review`, body)),
    dataReview: (id: string, body: { decision: 'DATA_OK' | 'DATA_CONCERNS'; comments?: string }) => d<Design>(http.post(`/designs/${id}/data-review`, body)),
    deprecate: (id: string, body: { sunsetDate: string; replacementDesignId?: string; reason: string }) =>
      d<Design & { notifiedConsumers: number }>(http.post(`/designs/${id}/deprecate`, body)),
    remindConsumers: (id: string) => d<{ notifiedConsumers: number }>(http.post(`/designs/${id}/deprecation-reminder`)),
    retire: (id: string) => d<Design & { deployments: { proxy_name: string; environment: string }[] }>(http.post(`/designs/${id}/retire`)),
    setProductOwner: (id: string, productOwnerId: string) => d<Design>(http.put(`/designs/${id}/product-owner`, { productOwnerId })),
    assign: (id: string, body: { assigneeId: string; dueDate?: string; notes?: string }) => d<{ id: string }>(http.post(`/designs/${id}/assign`, body)),
    publish: (id: string, targets: string[], audience?: string) => d<Design>(http.post(`/designs/${id}/publish`, { targets, audience }, { timeout: 300000 })),
    confluencePreview: (id: string, area: ConfluenceArea) =>
      d<{ key: string; label: string; title: string; html: string }[]>(http.get(`/designs/${id}/confluence-preview${area === 'DEVELOPER' ? '/developer' : ''}`)),
    /** creates or updates the pages of one area; changes people made on the pages stay */
    publishConfluence: (id: string, area: ConfluenceArea) => d<ConfluenceTree>(http.post(`/designs/${id}/confluence`, { area }, { timeout: 300000 })),
  },
  specGen: {
    settings: () => d<{ analyzer: 'anthropic' | 'heuristic'; model: string | null; allowedExtensions: string[]; maxFiles: number }>(http.get('/spec-generation/settings')),
    list: () => d<any[]>(http.get('/spec-generation')),
    get: (id: string) => d<GenerationJob>(http.get(`/spec-generation/${id}`)),
    create: (form: FormData) => d<{ id: string }>(http.post('/spec-generation', form, { timeout: 120000 })),
    saveResult: (id: string, index: number, yaml: string) => d<GenerationResult>(http.put(`/spec-generation/${id}/results/${index}`, { yaml })),
    payloads: (id: string, index: number) => d<{ objects: PayloadObject[]; libraryObjects: string[] }>(http.get(`/spec-generation/${id}/results/${index}/payloads`)),
    savePayloads: (id: string, index: number, objects: { name: string; fields: PayloadField[] }[]) =>
      d<GenerationResult>(http.put(`/spec-generation/${id}/results/${index}/payloads`, { objects })),
    createDesign: (id: string, index: number) => d<{ id: string }>(http.post(`/spec-generation/${id}/results/${index}/design`)),
    retry: (id: string) => d(http.post(`/spec-generation/${id}/retry`)),
    inspectTarget: (file: File) => {
      const fd = new FormData();
      fd.append('file', file, file.name);
      return d<TargetSummary>(http.post('/spec-generation/inspect-target', fd, { timeout: 60000 }));
    },
    previewPlan: (id: string, plan: ResourcePlan) => d<PlannedApi[]>(http.post(`/spec-generation/${id}/plan`, plan)),
    confirm: (id: string, plan: ResourcePlan) => d<{ runId: string }>(http.post(`/spec-generation/${id}/confirm`, plan)),
  },
  devRequests: {
    list: (status?: string) => d<any[]>(http.get('/dev-requests', { params: { status } })),
    get: (id: string) => d<DevRequest>(http.get(`/dev-requests/${id}`)),
    prefill: (id: string) => d<any>(http.get(`/dev-requests/${id}/prefill`)),
    save: (id: string, config: any) => d(http.put(`/dev-requests/${id}/config`, { config })),
    validate: (id: string, config: any) => d<{ valid: boolean; issues: { path: string; message: string }[]; hints?: string[] }>(http.post(`/dev-requests/${id}/validate`, { config })),
    submit: (id: string, config: any) => d(http.post(`/dev-requests/${id}/submit`, { config })),
    review: (id: string, body: { decision: string; comments?: string; checklist?: Record<string, boolean> }) => d(http.post(`/dev-requests/${id}/review`, body)),
    retry: (id: string) => d(http.post(`/dev-requests/${id}/retry`)),
    run: (id: string, runId: string) => d<ProvisioningRun>(http.get(`/dev-requests/${id}/provisioning/${runId}`)),
  },
  onboarding: {
    products: () => d<{ name: string; title: string; version: string; consumer_type: string; design_id: string; lifecycle_status?: string; sunset_date?: string | null }[]>(http.get('/onboarding/products')),
    inspectCert: (pem: string) => d<{ fingerprint256: string; subject: string; validTo: string }>(http.post('/onboarding/inspect-certificate', { pem })),
    list: () => d<any[]>(http.get('/onboarding')),
    get: (id: string) => d<any>(http.get(`/onboarding/${id}`)),
    create: (body: any) => d<{ id: string }>(http.post('/onboarding', body)),
    review: (id: string, body: { decision: string; comments?: string; dpoConfirmed?: boolean; dpoReference?: string }) => d(http.post(`/onboarding/${id}/review`, body)),
    retry: (id: string) => d(http.post(`/onboarding/${id}/retry`)),
  },
  publications: {
    candidates: () => d<any[]>(http.get('/publications/candidates')),
    list: (status?: string) => d<any[]>(http.get('/publications', { params: { status } })),
    get: (id: string) => d<any>(http.get(`/publications/${id}`)),
    fromDesign: (designId: string, audience: string, notes?: string) => d<any>(http.post('/publications/from-design', { designId, audience, notes })),
    upload: (spec: string, audience: string, notes?: string) => d<any>(http.post('/publications/upload', { spec, audience, notes })),
    review: (id: string, decision: 'APPROVED' | 'REJECTED', comments?: string) => d<any>(http.post(`/publications/${id}/review`, { decision, comments })),
  },
  catalog: {
    list: (q?: string, domain?: string, env?: string) => d<any[]>(http.get('/catalog', { params: { q, domain, env } })),
    domains: () => d<string[]>(http.get('/catalog/domains')),
    environments: () => d<string[]>(http.get('/catalog/environments')),
    get: (id: string) => d<any>(http.get(`/catalog/${id}`)),
    versions: (id: string) => d<CatalogVersion[]>(http.get(`/catalog/${id}/versions`)),
    markdown: (id: string) => d<string>(http.get(`/catalog/${id}/markdown`, { responseType: 'text' })),
    llmsTxt: () => d<string>(http.get('/catalog/llms.txt', { responseType: 'text' })),
  },
  credentials: {
    mine: () => d<any[]>(http.get('/credentials/mine')),
    reveal: (id: string) => d<{ clientId: string; clientSecret: string }>(http.post(`/credentials/${id}/reveal`)),
    invoke: (id: string, body: any) => d<{ status: number; durationMs: number; headers: any; body: any }>(http.post(`/credentials/${id}/sandbox-invoke`, body)),
    rotate: (id: string) => d<{ id: string; client_id: string }>(http.post(`/credentials/${id}/rotate`)),
    revoke: (id: string) => d<{ id: string; status: string }>(http.post(`/credentials/${id}/revoke`)),
    deleteApp: (id: string) => d<{ app: string; deletedKeys: number }>(http.delete(`/credentials/${id}/app`)),
  },
  consumerRequests: {
    list: () => d<any[]>(http.get('/consumer-requests')),
    get: (id: string) => d<any>(http.get(`/consumer-requests/${id}`)),
    createQuota: (body: { credentialId: string; apiProduct: string; requestedLimit: number; timeUnit: string; expectedVolume: string; justification: string; validTo?: string }) =>
      d<{ id: string; status: string }>(http.post('/consumer-requests/quota', body)),
    createRenewal: (body: { credentialId: string; certPem: string }) => d<{ id: string; status: string }>(http.post('/consumer-requests/certificate', body)),
    review: (id: string, decision: string, comments?: string) => d<any>(http.post(`/consumer-requests/${id}/review`, { decision, comments })),
    finish: (id: string) => d<any>(http.post(`/consumer-requests/${id}/finish`)),
    retry: (id: string) => d<any>(http.post(`/consumer-requests/${id}/retry`)),
  },
  admin: {
    templates: () => d<{ key: string; content: string }[]>(http.get('/admin/templates')),
    saveTemplate: (key: string, content: string) => d(http.put(`/admin/templates/${key}`, { content })),
    audit: (params?: { entityType?: string; entityId?: string }) => d<any[]>(http.get('/admin/audit', { params })),
    health: () =>
      d<{ mode: string; mocked: string[] | 'all'; checks: { name: string; status: 'OK' | 'WARN' | 'FAIL' | 'MOCK'; message: string; hints: string[]; durationMs: number }[] }>(
        http.get('/admin/integrations/health', { timeout: 120000 }),
      ),
    platform: () => d<PlatformStatus>(http.get('/admin/platform', { timeout: 120000 })),
    platformRuns: () => d<PlatformRun[]>(http.get('/admin/platform/runs')),
    deployPlatform: (environment: string, artifacts: string[]) => d<PlatformRun>(http.post('/admin/platform/deploy', { environment, artifacts })),
    retryPlatformRun: (id: string) => d<PlatformRun>(http.post(`/admin/platform/runs/${id}/retry`)),
  },
  notifications: {
    list: () => d<{ items: any[]; unread: number }>(http.get('/notifications')),
    markRead: (id?: string) => d(http.post('/notifications/read', { id })),
  },
  usage: {
    apps: () => d<UsageApp[]>(http.get('/usage/apps')),
    app: (app: string, params: { env?: string; days: number }) => d<AppUsage>(http.get(`/usage/apps/${encodeURIComponent(app)}`, { params })),
  },
  analytics: {
    send: (events: PortalEvent[]) => d(http.post('/analytics/events', { events })),
    summary: (days: number) => d<AnalyticsSummary>(http.get('/analytics/summary', { params: { days } })),
  },
  journey: {
    list: () => d<JourneySummary[]>(http.get('/journey')),
    get: (designId: string) => d<Journey>(http.get(`/journey/${designId}`)),
  },
  errorSystems: {
    list: () => d<ErrorSystem[]>(http.get('/error-systems')),
    create: (b: { code: string; name: string; description?: string; ownerTeam?: string }) => d<ErrorSystem>(http.post('/error-systems', b)),
    update: (id: string, b: { name?: string; description?: string; ownerTeam?: string; active?: boolean }) => d<ErrorSystem>(http.put(`/error-systems/${id}`, b)),
    remove: (id: string) => d(http.delete(`/error-systems/${id}`)),
  },
  errors: {
    search: (params: Record<string, string | number | undefined>) => d<{ total: number; items: ErrorDefinition[] }>(http.get('/errors', { params })),
    facets: () => d<ErrorFacets>(http.get('/errors/facets')),
    check: (params: { systemCode?: string; errorCode?: string; text?: string; reasons?: string; excludeId?: string }) => d<any>(http.get('/errors/check', { params })),
    get: (id: string) => d<ErrorDefinition>(http.get(`/errors/${id}`)),
    create: (b: any) => d<ErrorDefinition>(http.post('/errors', b)),
    update: (id: string, b: any) => d<ErrorDefinition>(http.put(`/errors/${id}`, b)),
    submit: (id: string) => d<ErrorDefinition>(http.post(`/errors/${id}/submit`)),
    approve: (id: string, comment?: string) => d<ErrorDefinition>(http.post(`/errors/${id}/approve`, { comment })),
    reject: (id: string, comment: string) => d<ErrorDefinition>(http.post(`/errors/${id}/reject`, { comment })),
    deprecate: (id: string, apimTask: string, comment: string) => d<ErrorDefinition>(http.post(`/errors/${id}/deprecate`, { apimTask, comment })),
    tasks: (q?: string) => d<any[]>(http.get('/errors/tasks', { params: { q } })),
    task: (task: string) => d<any>(http.get(`/errors/tasks/${encodeURIComponent(task)}`)),
    setRunbook: (id: string, runbookUrl: string | null) => d<ErrorDefinition>(http.put(`/errors/${id}/runbook`, { runbookUrl })),
  },
  /** F5 Observability & Logging framework */
  observability: {
    standard: () => d<ObsStandard>(http.get('/observability/standard')),
    settings: () => d<ObsSettings[]>(http.get('/observability/settings')),
    saveSettings: (env: string, b: ObsOperatorSettings) => d<ObsSettings>(http.put(`/observability/settings/${encodeURIComponent(env)}`, b)),
    /** SECURITY / DATA: payload logging of the target / service callout entries */
    savePayloadLogging: (env: string, b: { enabled: boolean; maxBytes: number; reason?: string | null; version: number }) =>
      d<ObsSettings>(http.put(`/observability/settings/${encodeURIComponent(env)}/payload-logging`, b)),
    status: (env: string) => d<ObsStatus>(http.get(`/observability/status/${encodeURIComponent(env)}`)),
    find: (id: string, environment?: string) => d<ObsFindResult>(http.post('/observability/find', { id, environment })),
    apiLinks: (proxy: string) => d<ObsApiLinks>(http.get(`/observability/apis/${encodeURIComponent(proxy)}/links`)),
    deployments: (environment?: string) => d<ObsDeployment[]>(http.get('/observability/deployments', { params: { environment } })),
    preview: (env: string) => d<{ environment: string; proxies: string[]; files: string[]; production: boolean; job: string }>(http.get(`/observability/deployments/preview/${encodeURIComponent(env)}`)),
    deploy: (b: { environment: string; comment?: string }) => d<ObsDeployment>(http.post('/observability/deployments', b)),
    deployment: (id: string) => d<ObsDeployment>(http.get(`/observability/deployments/${id}`)),
    retry: (id: string) => d<ObsDeployment>(http.post(`/observability/deployments/${id}/retry`)),
  },
  /** F7 Configuration, Environments & Secrets framework */
  config: {
    standard: () => d<CfgStandard>(http.get('/config/standard')),
    environments: () => d<CfgEnvironment[]>(http.get('/config/environments')),
    saveEnvironment: (env: string, b: Omit<CfgEnvSettings, 'updatedBy' | 'updatedAt' | 'saved'>) => d<CfgEnvSettings>(http.put(`/config/environments/${encodeURIComponent(env)}`, b)),
    apis: () => d<{ proxyName: string; devRequestStatus: string; updatedAt: string; targetServer: string | null; targetServers?: string[]; kvms: string[]; propertySets: string[] }[]>(http.get('/config/apis')),
    api: (proxy: string) => d<CfgApiConfig>(http.get(`/config/apis/${encodeURIComponent(proxy)}`)),
    changes: (params: { environment?: string; proxy?: string } = {}) => d<CfgChange[]>(http.get('/config/changes', { params })),
    change: (id: string) => d<CfgChange>(http.get(`/config/changes/${id}`)),
    createChange: (b: CfgValues & { environment: string; proxyName: string; comment?: string; taskRef?: string }) => d<CfgChange>(http.post('/config/changes', b)),
    retryChange: (id: string) => d<CfgChange>(http.post(`/config/changes/${id}/retry`)),
    driftRuns: (environment?: string) => d<CfgDriftRun[]>(http.get('/config/drift', { params: { environment } })),
    driftRun: (id: string) => d<CfgDriftDetail>(http.get(`/config/drift/${id}`)),
    startDrift: (b: { environment: string; gitRef?: string }) => d<CfgDriftRun>(http.post('/config/drift', b)),
    resolve: (findingId: string, b: { action: 'REVERT' | 'TO_GIT' | 'ACCEPT'; note?: string; taskRef?: string }) => d<CfgDriftDetail>(http.post(`/config/drift/findings/${findingId}/resolve`, b)),
    secrets: (env: string) => d<CfgSecrets>(http.get(`/config/secrets/${encodeURIComponent(env)}`)),
  },
  /** Configuration management: environment KVM entries (approved per change) and their deployments */
  sqli: {
    standard: () => d<SqliStandard>(http.get('/sqli/standard')),
    overview: () => d<SqliOverview>(http.get('/sqli/overview')),
    item: (id: string) => d<SqliItemDetail>(http.get(`/sqli/items/${id}`)),
    checkPattern: (re: string) => d<{ problems: string[] }>(http.post('/sqli/patterns/check', { re })),
    createPattern: (b: { key: string; title: string; description?: string; body: unknown; comment?: string }) => d<SqliItemDetail>(http.post('/sqli/patterns', b)),
    update: (id: string, b: { version: number; title?: string; description?: string; body: unknown; comment?: string }) => d<SqliItemDetail>(http.put(`/sqli/items/${id}`, b)),
    submit: (id: string) => d<SqliItemDetail>(http.post(`/sqli/items/${id}/submit`)),
    approve: (id: string, version: number, comment?: string) => d<SqliItemDetail>(http.post(`/sqli/items/${id}/approve`, { version, comment })),
    reject: (id: string, comment: string) => d<SqliItemDetail>(http.post(`/sqli/items/${id}/reject`, { comment })),
    discard: (id: string) => d<SqliItemDetail | { id: string; deleted: true }>(http.post(`/sqli/items/${id}/discard`)),
    tryRequest: (b: { proxy?: string; drafts?: boolean; re?: string; request: { path?: string; query?: string; headers: { name: string; value: string }[]; contentType?: string; body?: string } }) => d<SqliTryResult>(http.post('/sqli/try', b)),
    preview: (environment: string) => d<SqliPreview>(http.post('/sqli/deployments/preview', { environment })),
    deploy: (b: { environment: string; comment?: string }) => d<SqliDeploymentDetail>(http.post('/sqli/deployments', b)),
    deployments: () => d<SqliDeployment[]>(http.get('/sqli/deployments')),
    deployment: (id: string) => d<SqliDeploymentDetail>(http.get(`/sqli/deployments/${id}`)),
    retry: (id: string) => d<SqliDeploymentDetail>(http.post(`/sqli/deployments/${id}/retry`)),
  },
  kvmConfig: {
    standard: () => d<KvcStandard>(http.get('/kvm-config/standard')),
    facets: () => d<KvcFacets>(http.get('/kvm-config/facets')),
    entries: (params: { environment?: string; kvm?: string; task?: string; status?: string; q?: string } = {}) => d<KvcEntry[]>(http.get('/kvm-config/entries', { params })),
    entry: (id: string) => d<KvcEntryDetail>(http.get(`/kvm-config/entries/${id}`)),
    create: (b: { environment: string; kvmName: string; keyName: string; value?: string; secret: boolean; apimTask: string; description?: string }) => d<KvcEntryDetail>(http.post('/kvm-config/entries', b)),
    update: (id: string, b: { value?: string; secret: boolean; apimTask: string; description?: string }) => d<KvcEntryDetail>(http.put(`/kvm-config/entries/${id}`, b)),
    submit: (id: string) => d<KvcEntryDetail>(http.post(`/kvm-config/entries/${id}/submit`)),
    approve: (id: string, comment?: string) => d<KvcEntryDetail>(http.post(`/kvm-config/entries/${id}/approve`, { comment })),
    reject: (id: string, comment: string) => d<KvcEntryDetail>(http.post(`/kvm-config/entries/${id}/reject`, { comment })),
    remove: (id: string, apimTask: string, comment: string) => d<KvcEntryDetail | { id: string; discarded: true }>(http.post(`/kvm-config/entries/${id}/remove`, { apimTask, comment })),
    copy: (b: { ids: string[]; toEnvironment: string; apimTask: string }) => d<KvcCopyResult>(http.post('/kvm-config/copy', b)),
    reviewQueue: () => d<KvcEntry[]>(http.get('/kvm-config/review-queue')),
    live: (environment: string, kvm: string) => d<KvcLive>(http.get('/kvm-config/live', { params: { environment, kvm } })),
    preview: (environment: string, selection: KvcSelection) => d<KvcPreview>(http.post('/kvm-config/deployments/preview', { environment, selection })),
    deploy: (b: { environment: string; selection: KvcSelection; comment?: string }) => d<KvcDeploymentDetail>(http.post('/kvm-config/deployments', b)),
    deployments: (environment?: string) => d<KvcDeployment[]>(http.get('/kvm-config/deployments', { params: { environment } })),
    deployment: (id: string) => d<KvcDeploymentDetail>(http.get(`/kvm-config/deployments/${id}`)),
    retry: (id: string) => d<KvcDeploymentDetail>(http.post(`/kvm-config/deployments/${id}/retry`)),
  },
  /** F8 CI/CD & Release Management framework */
  security: {
    standard: () => d<SecStandard>(http.get('/security/standard')),
    profiles: () => d<SecProfile[]>(http.get('/security/profiles')),
    profile: (name: string) => d<SecProfile>(http.get(`/security/profiles/${encodeURIComponent(name)}`)),
    options: (consumerType?: string) => d<SecOptions>(http.get('/security/profiles/options', { params: { consumerType } })),
    saveProfile: (name: string, b: { status: SecProfile['status']; params: SecProfileParams; notes?: string | null; comment: string; version: number }) =>
      d<SecProfile>(http.put(`/security/profiles/${encodeURIComponent(name)}`, b)),
    settings: () => d<SecSettings[]>(http.get('/security/settings')),
    saveSettings: (env: string, b: { requireProfile: boolean; unregisteredThreat: boolean; unregisteredMaxPayloadKb: number; version: number }) =>
      d<SecSettings>(http.put(`/security/settings/${encodeURIComponent(env)}`, b)),
    coverage: () => d<SecCoverage>(http.get('/security/coverage')),
    status: (env: string) => d<SecStatus>(http.get(`/security/status/${encodeURIComponent(env)}`)),
    exceptions: (params: { status?: string; proxy?: string } = {}) => d<SecException[]>(http.get('/security/exceptions', { params })),
    requestException: (b: { proxyName: string; rule: string; environments: string[]; justification: string; compensatingControls: string; apimTask: string; validTo: string }) =>
      d<SecException>(http.post('/security/exceptions', b)),
    decideException: (id: string, b: { decision: 'APPROVED' | 'REJECTED'; comment: string; validTo?: string }) => d<SecException>(http.post(`/security/exceptions/${id}/decision`, b)),
    revokeException: (id: string, comment: string) => d<SecException>(http.post(`/security/exceptions/${id}/revoke`, { comment })),
    deployments: (environment?: string) => d<SecDeployment[]>(http.get('/security/deployments', { params: { environment } })),
    preview: (env: string) =>
      d<{ environment: string; production: boolean; job: string; files: string[]; registered: string[]; excepted: string[]; skipped: { proxy: string; reason: string }[] }>(
        http.get(`/security/deployments/preview/${encodeURIComponent(env)}`),
      ),
    deploy: (b: { environment: string; comment?: string }) => d<SecDeployment>(http.post('/security/deployments', b)),
    deployment: (id: string) => d<SecDeployment>(http.get(`/security/deployments/${id}`)),
    retry: (id: string) => d<SecDeployment>(http.post(`/security/deployments/${id}/retry`)),
  },
  patterns: {
    catalogue: () => d<MediationPattern[]>(http.get('/patterns/catalogue')),
    pattern: (name: string) => d<MediationPattern>(http.get(`/patterns/catalogue/${encodeURIComponent(name)}`)),
    kpis: () => d<PatternKpis>(http.get('/patterns/kpis')),
    requests: (status?: string) => d<PatternRequest[]>(http.get('/patterns/requests', { params: { status: status || undefined } })),
    request: (id: string) => d<PatternRequest>(http.get(`/patterns/requests/${id}`)),
    propose: (b: PatternRequestBody) => d<PatternRequest>(http.post('/patterns/requests', b)),
    decide: (id: string, b: { decision: 'ACCEPTED' | 'REJECTED'; comment: string }) => d<PatternRequest>(http.post(`/patterns/requests/${id}/decision`, b)),
    signoff: (id: string, b: { kind: 'SECURITY' | 'DATA'; comment?: string }) => d<PatternRequest>(http.post(`/patterns/requests/${id}/signoff`, b)),
    publish: (id: string) => d<PatternRequest>(http.post(`/patterns/requests/${id}/publish`)),
  },
  testing: {
    standard: () => d<TestingStandard>(http.get('/testing/standard')),
    kpis: (days = 90) => d<TestingKpis>(http.get('/testing/kpis', { params: { days } })),
    apis: () => d<TestingApi[]>(http.get('/testing/apis')),
    suite: (proxy: string) => d<TestSuiteView>(http.get(`/testing/apis/${encodeURIComponent(proxy)}/suite`)),
    sync: (proxy: string) => d<{ proxy: string; recorded: number; notes: string[] }>(http.post(`/testing/apis/${encodeURIComponent(proxy)}/sync`)),
    runs: (f: { proxy?: string; environment?: string; result?: string } = {}) => d<TestRun[]>(http.get('/testing/runs', { params: f })),
    scenarios: (f: { proxy?: string; status?: string } = {}) => d<TestScenario[]>(http.get('/testing/scenarios', { params: f })),
    scenario: (id: string) => d<TestScenario>(http.get(`/testing/scenarios/${id}`)),
    createScenario: (b: ScenarioBody) => d<TestScenario>(http.post('/testing/scenarios', b)),
    updateScenario: (id: string, b: ScenarioBody) => d<TestScenario>(http.put(`/testing/scenarios/${id}`, b)),
    submitScenario: (id: string) => d<TestScenario>(http.post(`/testing/scenarios/${id}/submit`)),
    decideScenario: (id: string, b: { decision: 'ACCEPTED' | 'REJECTED'; comment: string }) => d<TestScenario>(http.post(`/testing/scenarios/${id}/decision`, b)),
    defects: (f: { proxy?: string; status?: string; category?: string; escaped?: string } = {}) => d<Defect[]>(http.get('/testing/defects', { params: f })),
    defect: (id: string) => d<Defect>(http.get(`/testing/defects/${id}`)),
    reportDefect: (b: DefectBody) => d<Defect>(http.post('/testing/defects', b)),
    fixDefect: (id: string, b: { fixedRevision?: string; resolution: string }) => d<Defect>(http.post(`/testing/defects/${id}/fix`, b)),
    verifyDefect: (id: string, b: { decision: 'CLOSED' | 'REOPENED' | 'REJECTED'; comment: string }) => d<Defect>(http.post(`/testing/defects/${id}/verify`, b)),
  },
  lifecycle: {
    standard: () => d<LcStandard>(http.get('/lifecycle/standard')),
    inventory: () => d<LcInventory>(http.get('/lifecycle/inventory')),
    kpis: (days = 365) => d<LcKpis>(http.get('/lifecycle/kpis', { params: { days } })),
    api: (designId: string) => d<LcApiDetail>(http.get(`/lifecycle/apis/${designId}`)),
    impact: (designId: string) => d<LcImpact>(http.get(`/lifecycle/apis/${designId}/impact`)),
    compare: (from: string, to: string) => d<LcComparison>(http.get('/lifecycle/compare', { params: { from, to } })),
    plans: (status?: string) => d<LcPlan[]>(http.get('/lifecycle/plans', { params: { status } })),
    createPlan: (b: LcPlanBody) => d<{ id: string }>(http.post('/lifecycle/plans', b)),
    cancelPlan: (id: string, reason: string) => d<{ id: string }>(http.post(`/lifecycle/plans/${id}/cancel`, { reason })),
    tasks: (status?: string) => d<LcTask[]>(http.get('/lifecycle/tasks', { params: { status } })),
    completeTask: (id: string, note: string) => d<{ id: string }>(http.post(`/lifecycle/tasks/${id}/done`, { note })),
  },
  designGov: {
    standard: () => d<DesignGovStandard>(http.get('/design-governance/standard')),
    kpis: (days = 90) => d<DesignGovKpis>(http.get('/design-governance/kpis', { params: { days } })),
    library: () => d<StandardsLibrary>(http.get('/design-governance/library')),
    libraryFile: (version: string, file: string) => d<string>(http.get(`/design-governance/standards/${version}/${file}.yaml`, { responseType: 'text' })),
    registry: (q?: string) => d<NamingRegistry>(http.get('/design-governance/registry', { params: { q: q || undefined } })),
    waivers: (params: { status?: string; api?: string } = {}) => d<RuleWaiver[]>(http.get('/design-governance/waivers', { params })),
    waiver: (id: string) => d<RuleWaiver>(http.get(`/design-governance/waivers/${id}`)),
    requestWaiver: (b: WaiverRequestBody) => d<RuleWaiver>(http.post('/design-governance/waivers', b)),
    decideWaiver: (id: string, b: { decision: 'APPROVED' | 'REJECTED'; comment: string; validTo?: string }) => d<RuleWaiver>(http.post(`/design-governance/waivers/${id}/decision`, b)),
    revokeWaiver: (id: string, comment: string) => d<RuleWaiver>(http.post(`/design-governance/waivers/${id}/revoke`, { comment })),
  },
  data: {
    standard: () => d<DataStandard>(http.get('/data/standard')),
    policies: () => d<DataPolicy[]>(http.get('/data/policies')),
    savePolicy: (cls: string, b: { description: string; logRetentionDays: number; dataReview: boolean; cache: DataPolicy['cache']; comment: string; version: number }) =>
      d<DataPolicy>(http.put(`/data/policies/${encodeURIComponent(cls)}`, b)),
    terms: (q?: string) => d<DataTerm[]>(http.get('/data/terms', { params: { q: q || undefined } })),
    term: (name: string) => d<DataTermDetail>(http.get(`/data/terms/${encodeURIComponent(name)}`)),
    createTerm: (b: DataTermInput & { name: string }) => d<DataTermDetail>(http.post('/data/terms', b)),
    saveTerm: (name: string, b: DataTermInput & { version: number }) => d<DataTermDetail>(http.put(`/data/terms/${encodeURIComponent(name)}`, b)),
    coverage: () => d<DataCoverage>(http.get('/data/coverage')),
    exposures: (params: { term?: string; class?: string }) => d<DataExposures>(http.get('/data/exposures', { params })),
    design: (id: string) => d<DesignData>(http.get(`/data/designs/${id}`)),
    status: (env: string) => d<DataStatus>(http.get(`/data/status/${encodeURIComponent(env)}`)),
    deployments: (environment?: string) => d<DataDeployment[]>(http.get('/data/deployments', { params: { environment } })),
    preview: (env: string) =>
      d<{ environment: string; production: boolean; job: string; files: string[]; apis: string[]; masked: number; content: DataFileContent; retention: { schema: string; logId: string; note: string; classes: { class: string; retentionDays: number; bucket: string; filter: string }[] } }>(
        http.get(`/data/deployments/preview/${encodeURIComponent(env)}`),
      ),
    deploy: (b: { environment: string; comment?: string }) => d<DataDeployment>(http.post('/data/deployments', b)),
    deployment: (id: string) => d<DataDeployment>(http.get(`/data/deployments/${id}`)),
    retry: (id: string) => d<DataDeployment>(http.post(`/data/deployments/${id}/retry`)),
  },
  releases: {
    overview: (days = 30) => d<RelOverview>(http.get('/releases/overview', { params: { days } })),
    dora: (env: string, days = 30) => d<RelDora>(http.get(`/releases/dora/${encodeURIComponent(env)}`, { params: { days } })),
    policy: () => d<RelPolicyView>(http.get('/releases/policy')),
    savePolicy: (policy: RelPolicy, version: number) => d<RelPolicyView>(http.put('/releases/policy', { policy, version })),
    publishGates: () => d<{ prUrl: string; commitSha: string; version: number }>(http.post('/releases/policy/publish')),
    api: (proxy: string) => d<RelApiReleases>(http.get(`/releases/apis/${encodeURIComponent(proxy)}`)),
    sync: (proxy: string) => d<{ records: number; outside: number; notes: string[] }>(http.post(`/releases/apis/${encodeURIComponent(proxy)}/sync`)),
    requests: (params: { status?: string; proxy?: string; awaiting?: 'me' } = {}) => d<RelRequest[]>(http.get('/releases/requests', { params })),
    request: (id: string) => d<RelRequestDetail>(http.get(`/releases/requests/${id}`)),
    promote: (b: { proxyName: string; targetEnv: string; changeTicket?: string; notes?: string; evidence?: { label: string; url: string }[] }) => d<RelRequestDetail>(http.post('/releases/promotions', b)),
    rollback: (b: { proxyName: string; environment: string; revision: string; changeTicket?: string; notes?: string }) => d<RelRequestDetail>(http.post('/releases/rollbacks', b)),
    decide: (id: string, b: { decision: 'APPROVED' | 'REJECTED'; role?: string; comment?: string }) => d<RelRequestDetail>(http.post(`/releases/requests/${id}/decision`, b)),
    addEvidence: (id: string, b: { label: string; url: string }) => d<RelRequestDetail>(http.post(`/releases/requests/${id}/evidence`, b)),
    cancel: (id: string) => d<RelRequestDetail>(http.post(`/releases/requests/${id}/cancel`)),
    retry: (id: string) => d<RelRequestDetail>(http.post(`/releases/requests/${id}/retry`)),
    checkProduction: (id: string) => d<{ found: boolean; message?: string }>(http.post(`/releases/requests/${id}/check-production`)),
  },
  errorDeployments: {
    environments: () => d<{ nonProduction: string[]; production: string; kvm: string }>(http.get('/error-deployments/environments')),
    list: (params: { environment?: string; status?: string; setName?: string } = {}) => d<ErrorDeployment[]>(http.get('/error-deployments', { params })),
    preview: (sel: ErrorSelection) => d<ErrorSetPreview>(http.post('/error-deployments/preview', sel)),
    create: (b: { selection: ErrorSelection; environment: string; setName?: string; comment?: string }) => d<ErrorDeployment>(http.post('/error-deployments', b)),
    get: (id: string) => d<ErrorDeployment>(http.get(`/error-deployments/${id}`)),
    retry: (id: string) => d<ErrorDeployment>(http.post(`/error-deployments/${id}/retry`)),
    verify: (env: string) => d<any>(http.post(`/error-deployments/verify/${encodeURIComponent(env)}`)),
  },
  /** F4 Traffic & Consumption framework */
  traffic: {
    tiers: (all = false) => d<TrafficTier[]>(http.get('/traffic/tiers', { params: { all } })),
    createTier: (b: any) => d<TrafficTier>(http.post('/traffic/tiers', b)),
    updateTier: (id: string, b: any) => d<TrafficTier>(http.put(`/traffic/tiers/${id}`, b)),
    apps: () => d<TrafficApp[]>(http.get('/traffic/apps')),
    myLimits: () => d<AppEffectiveLimits[]>(http.get('/traffic/my-limits')),
    effective: (app: string) => d<AppEffectiveLimits>(http.get(`/traffic/apps/${encodeURIComponent(app)}/effective`)),
    limits: (params: Record<string, string | boolean | undefined>) => d<ConsumerLimit[]>(http.get('/traffic/limits', { params })),
    limit: (id: string) => d<ConsumerLimit>(http.get(`/traffic/limits/${id}`)),
    previewLimit: (b: any, excludeId?: string) =>
      d<{ invalid?: any; aboveCeiling: string[]; warnings: string[]; windowProblems: string[]; approvals: string[] }>(http.post('/traffic/limits/preview', b, { params: { excludeId } })),
    createLimit: (b: any) => d<ConsumerLimit>(http.post('/traffic/limits', b)),
    updateLimit: (id: string, b: any) => d<ConsumerLimit>(http.put(`/traffic/limits/${id}`, b)),
    submitLimit: (id: string) => d<ConsumerLimit>(http.post(`/traffic/limits/${id}/submit`)),
    approveLimit: (id: string, comment?: string) => d<ConsumerLimit>(http.post(`/traffic/limits/${id}/approve`, { comment })),
    rejectLimit: (id: string, comment: string) => d<ConsumerLimit>(http.post(`/traffic/limits/${id}/reject`, { comment })),
    endLimit: (id: string, apimTask: string, comment: string) => d<ConsumerLimit>(http.post(`/traffic/limits/${id}/end`, { apimTask, comment })),
    suspend: (b: any) => d<ConsumerLimit>(http.post('/traffic/suspensions', b)),
    proxies: () => d<TrafficProxySummary[]>(http.get('/traffic/proxies')),
    proxy: (proxy: string) => d<ProxyLimitsDetail>(http.get(`/traffic/proxies/${encodeURIComponent(proxy)}`)),
    saveProxy: (proxy: string, b: { limits: ProxyLimitsDoc; apimTask: string; notes?: string }) => d<ProxyLimitsDetail>(http.put(`/traffic/proxies/${encodeURIComponent(proxy)}`, b)),
    submitProxy: (proxy: string) => d<ProxyLimitsDetail>(http.post(`/traffic/proxies/${encodeURIComponent(proxy)}/submit`)),
    approveProxy: (proxy: string, comment?: string) => d<ProxyLimitsDetail>(http.post(`/traffic/proxies/${encodeURIComponent(proxy)}/approve`, { comment })),
    rejectProxy: (proxy: string, comment: string) => d<ProxyLimitsDetail>(http.post(`/traffic/proxies/${encodeURIComponent(proxy)}/reject`, { comment })),
    task: (task: string) => d<{ task: string; changes: any[] }>(http.get(`/traffic/tasks/${encodeURIComponent(task)}`)),
    environments: () => d<{ nonProduction: string[]; production: string; kvm: string }>(http.get('/traffic/deployments/environments')),
    deployments: (params: { environment?: string; status?: string; setName?: string } = {}) => d<TrafficDeployment[]>(http.get('/traffic/deployments', { params })),
    previewSet: (sel: TrafficSelection) => d<TrafficSetPreview>(http.post('/traffic/deployments/preview', sel)),
    deploy: (b: { selection: TrafficSelection; environment: string; setName?: string; comment?: string }) => d<TrafficDeployment>(http.post('/traffic/deployments', b)),
    deployment: (id: string) => d<TrafficDeployment>(http.get(`/traffic/deployments/${id}`)),
    retryDeployment: (id: string) => d<TrafficDeployment>(http.post(`/traffic/deployments/${id}/retry`)),
    verify: (env: string) => d<any>(http.post(`/traffic/deployments/verify/${encodeURIComponent(env)}`)),
  },
};

export interface OperationRef { method: string; path: string; summary?: string }
export interface CatalogVersion {
  id: string;
  version: string;
  published_at: string;
  lifecycle_status: string | null;
  current: boolean;
  previousVersion: string | null;
  changes: { added: OperationRef[]; removed: OperationRef[]; changed: (OperationRef & { changes: string[]; breaking: boolean })[]; breaking: boolean } | null;
  /** F10: field-level classification since the previous version */
  compat?: { counts: Record<'BREAKING' | 'WARNING' | 'COMPATIBLE' | 'INFO', number>; requiredBump: string; actualBump: string; breaking: { level: string; rule: string; text: string; operation: string; at: string }[] } | null;
}

export interface PortalEvent { kind: 'PAGE_VIEW' | 'API_VIEW' | 'SEARCH'; path?: string; ref?: string; meta?: { results?: number } }
/** Consumer usage dashboard (Apigee analytics; quota use is an estimate – the gateway's counter decides). */
export interface UsageApp { app: string; consumerName: string; environments: string[]; mine: boolean }
export interface AppUsage {
  app: string;
  consumerName: string;
  environment: string;
  environments: string[];
  days: number;
  from: string;
  to: string;
  source: 'apigee' | 'mock' | 'unavailable';
  message?: string;
  totals: { calls: number; errors: number; clientErrors: number; serverErrors: number; rateLimited: number; avgResponseMs: number | null };
  daily: { date: string; calls: number; errors: number }[];
  byApi: { proxy: string; calls: number; errors: number; rateLimited: number; avgResponseMs: number | null }[];
  statusCodes: { code: string; calls: number }[];
  quotas: {
    level: 'PRODUCT' | 'PROXY';
    target: string;
    quota: { limit: number; interval: number; unit: 'minute' | 'hour' | 'day' | 'month' };
    source: 'CONSUMER' | 'PRODUCT' | 'DEFAULT' | 'NONE';
    windowStart: string;
    used: number;
    pct: number;
    state: 'ok' | 'warn' | 'over';
  }[];
}

export interface AnalyticsSummary {
  days: number;
  totals: { activeUsers: number; pageViews: number; apiViews: number; searches: number };
  daily: { day: string; users: number; views: number }[];
  topPages: { path: string; views: number; users: number }[];
  topApis: { id: string; title: string | null; version: string | null; views: number; users: number }[];
  topSearches: { term: string; searches: number }[];
  emptySearches: { term: string; searches: number }[];
  funnel: { viewedApi: number; openedWizard: number; submitted: number; approved: number; active: number };
}

// ---------------- API journey (lifecycle tracker) ----------------
export interface JourneyPerson { id: string; name: string }
export type JourneyNodeState = 'done' | 'changes' | 'rejected' | 'failed' | 'current' | 'pending';
export type JourneyTrack = 'design' | 'development' | 'publishing' | 'consumers' | 'lifecycle';
export interface JourneyNode {
  id: string;
  lane: string;
  laneLabel: string;
  track: JourneyTrack;
  state: JourneyNodeState;
  title: string;
  detail?: string | null;
  actor?: JourneyPerson | null;
  role?: string;
  at?: string | null;
  waitingOn?: JourneyPerson[];
  onReject?: string;
  from?: string[];
  link?: string;
}
export interface JourneyWaiting {
  nodeId: string;
  track: JourneyTrack;
  title: string;
  role?: string;
  people: JourneyPerson[];
  since: string | null;
  link?: string;
  onReject?: string;
  kind: 'action' | 'rework' | 'failure' | 'automation';
}
export type JourneyPhase = 'DESIGN' | 'BUILD' | 'LIVE' | 'REJECTED' | 'DEPRECATED' | 'RETIRED';
export interface JourneySummary {
  designId: string;
  title: string;
  name: string;
  version: string;
  status: string;
  owner: JourneyPerson;
  phase: JourneyPhase;
  headline: string;
  blocked: boolean;
  milestones: { key: string; label: string; done: boolean }[];
  waiting: JourneyWaiting[];
  updatedAt: string;
}
export interface Journey extends JourneySummary { nodes: JourneyNode[] }
