import { http } from './client';
import type { Design, DesignSummary, DevRequest, GenerationJob, GenerationResult, LintReport, ProvisioningRun, User } from '../types';

const d = <T>(p: Promise<{ data: T }>) => p.then((r) => r.data);

export const api = {
  auth: {
    login: (email: string, password: string) => d<{ token: string; user: User }>(http.post('/auth/login', { email, password })),
    me: () => d<User>(http.get('/auth/me')),
  },
  users: {
    list: (role?: string) => d<User[]>(http.get('/users', { params: { role } })),
    create: (u: Partial<User> & { password?: string }) => d<User>(http.post('/users', u)),
    update: (id: string, u: Partial<User> & { password?: string }) => d<User>(http.put(`/users/${id}`, u)),
  },
  governance: {
    lint: (spec: string) => d<LintReport>(http.post('/governance/lint', { spec })),
    rules: () => d<{ ruleset: any; rules: any[] }>(http.get('/governance/rules')),
    rulesets: () => d<any[]>(http.get('/governance/rulesets')),
    publish: (name: string, rules: Record<string, { enabled: boolean; severity: string }>) => d(http.post('/governance/rulesets', { name, rules })),
  },
  designs: {
    list: (params: { status?: string; q?: string; mine?: boolean }) => d<DesignSummary[]>(http.get('/designs', { params })),
    get: (id: string) => d<Design>(http.get(`/designs/${id}`)),
    create: (spec: string) => d<Design>(http.post('/designs', { spec })),
    updateSpec: (id: string, spec: string) => d<Design>(http.put(`/designs/${id}/spec`, { spec })),
    submit: (id: string) => d<Design>(http.post(`/designs/${id}/submit`)),
    review: (id: string, decision: string, comments?: string) => d(http.post(`/designs/${id}/review`, { decision, comments })),
    securityReview: (id: string, body: { decision: 'SECURITY_OK' | 'SECURITY_CONCERNS'; comments?: string; dpoReference?: string }) =>
      d<Design>(http.post(`/designs/${id}/security-review`, body)),
    deprecate: (id: string, body: { sunsetDate: string; replacementDesignId?: string; reason: string }) =>
      d<Design & { notifiedConsumers: number }>(http.post(`/designs/${id}/deprecate`, body)),
    remindConsumers: (id: string) => d<{ notifiedConsumers: number }>(http.post(`/designs/${id}/deprecation-reminder`)),
    retire: (id: string) => d<Design & { deployments: { proxy_name: string; environment: string }[] }>(http.post(`/designs/${id}/retire`)),
    setProductOwner: (id: string, productOwnerId: string) => d<Design>(http.put(`/designs/${id}/product-owner`, { productOwnerId })),
    assign: (id: string, body: { assigneeId: string; dueDate?: string; notes?: string }) => d<{ id: string }>(http.post(`/designs/${id}/assign`, body)),
    publish: (id: string, targets: string[], audience?: string) => d<Design>(http.post(`/designs/${id}/publish`, { targets, audience })),
    confluencePreview: (id: string) => d<{ key: string; title: string; body: string; children?: any[] }[]>(http.get(`/designs/${id}/confluence-preview`)),
  },
  specGen: {
    settings: () => d<{ analyzer: 'anthropic' | 'heuristic'; model: string | null; allowedExtensions: string[]; maxFiles: number }>(http.get('/spec-generation/settings')),
    list: () => d<any[]>(http.get('/spec-generation')),
    get: (id: string) => d<GenerationJob>(http.get(`/spec-generation/${id}`)),
    create: (form: FormData) => d<{ id: string }>(http.post('/spec-generation', form, { timeout: 120000 })),
    saveResult: (id: string, index: number, yaml: string) => d<GenerationResult>(http.put(`/spec-generation/${id}/results/${index}`, { yaml })),
    createDesign: (id: string, index: number) => d<{ id: string }>(http.post(`/spec-generation/${id}/results/${index}/design`)),
    retry: (id: string) => d(http.post(`/spec-generation/${id}/retry`)),
  },
  devRequests: {
    list: (status?: string) => d<any[]>(http.get('/dev-requests', { params: { status } })),
    get: (id: string) => d<DevRequest>(http.get(`/dev-requests/${id}`)),
    prefill: (id: string) => d<any>(http.get(`/dev-requests/${id}/prefill`)),
    save: (id: string, config: any) => d(http.put(`/dev-requests/${id}/config`, { config })),
    validate: (id: string, config: any) => d<{ valid: boolean; issues: { path: string; message: string }[] }>(http.post(`/dev-requests/${id}/validate`, { config })),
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
    createQuota: (body: { credentialId: string; apiProduct: string; requestedLimit: number; timeUnit: string; expectedVolume: string; justification: string }) =>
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
  },
  notifications: {
    list: () => d<{ items: any[]; unread: number }>(http.get('/notifications')),
    markRead: (id?: string) => d(http.post('/notifications/read', { id })),
  },
};
