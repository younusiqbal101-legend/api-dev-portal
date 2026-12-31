export type Role = 'DESIGNER' | 'DEVELOPER' | 'REVIEWER' | 'APPROVER' | 'SECURITY' | 'ADMIN' | 'CONSUMER' | 'PUBLISHER' | 'PRODUCT_OWNER' | 'ARCHITECT' | 'OPS' | 'DATA' | 'TESTER';
export const ALL_ROLES: Role[] = ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'ADMIN', 'CONSUMER', 'PUBLISHER', 'PRODUCT_OWNER', 'ARCHITECT', 'OPS', 'DATA', 'TESTER'];
export type ConsumerType = 'INTERNAL' | 'EXTERNAL' | 'PARTNER' | 'BROWSER_APP';

export interface User {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  team?: string;
  active?: boolean;
  /** Admin view only: whether the user can sign in with a password. */
  has_password?: boolean;
  /** Admin view only: set while the user is being deleted (hidden from the portal at delete_after). */
  delete_requested_at?: string | null;
  delete_after?: string | null;
  /** Admin view only (Users page): when the user was removed from the portal, and who deleted them. */
  deleted_at?: string | null;
  deleted_by_name?: string | null;
  created_at?: string;
}

export interface LintViolation {
  ruleId: string;
  severity: 'error' | 'warn' | 'info';
  message: string;
  path: string;
  /** F1: covered by an approved rule waiver – shown, not counted */
  waived?: { id: string; validTo: string };
}
export interface LintReport {
  valid: boolean;
  errorCount: number;
  warnCount: number;
  infoCount: number;
  violations: LintViolation[];
  checkedAt: string;
  rulesetId?: string;
  rulesetVersion?: number;
  waivedCount?: number;
  /** F1: canonical refs of the shared library components in the spec */
  standards?: string[];
}

export interface ApiResource {
  path: string;
  verb: string;
  operationId: string;
  summary?: string;
  scopes: string[];
}

export interface DesignSummary {
  id: string;
  name: string;
  version: string;
  title: string;
  domain?: string;
  consumer_type: ConsumerType;
  status: string;
  owner_name: string;
  product_owner_id?: string | null;
  product_owner_name?: string | null;
  /** submitted confidential / restricted / partner design that Security has not reviewed yet */
  security_review_pending?: boolean;
  /** F3: submitted design whose data classification needs the DATA review, not given yet */
  data_review_pending?: boolean;
  updated_at: string;
}

export type ConfluenceArea = 'DESIGN' | 'DEVELOPER';
/** A page tree of an API in Confluence, as of the last publish. */
export interface ConfluenceTree {
  /** missing: published before the designer and developer folders existed */
  layout?: 2;
  url: string;
  publishedAt: string;
  pages: {
    key: string; title: string; url: string; label?: string;
    result?: 'created' | 'updated' | 'merged' | 'unchanged';
    /** places people and the portal both changed: the page's text was kept */
    conflicts?: { where: string; portal: string; page: string }[];
  }[];
}

export interface Design extends DesignSummary {
  description?: string;
  /** F10: compatibility with the latest approved version below this one */
  compat?: LcCompat | null;
  data_classification?: string;
  owner_id: string;
  spec_yaml: string;
  spec_json: any;
  resources: ApiResource[];
  lint_report?: LintReport;
  /** designer pages and developer pages in Confluence */
  confluence?: ConfluenceTree | null;
  confluence_dev?: ConfluenceTree | null;
  /** where the approved API is published: DEV_PORTAL (API Catalog) and/or CONFLUENCE */
  published_targets?: PublishTarget[];
  published_at?: string | null;
  /** developer-portal publication of this API major version: the live one (APPROVED) and/or a request waiting for a publisher (PENDING) */
  publications?: { id: string; version: string; audience: 'INTERNAL' | 'PUBLIC' | 'BOTH'; status: 'APPROVED' | 'PENDING'; published_at?: string | null }[];
  reviews:{ id: string; decision: string; comments?: string; dpo_reference?: string | null; reviewer_name: string; created_at: string; checklist?: { version: number; items: string[] } | null }[];
  /** deprecation / retirement (role guide RG01) */
  sunset_date?: string | null;
  replacement_design_id?: string | null;
  deprecation_reason?: string | null;
  deprecated_at?: string | null;
  retired_at?: string | null;
  lifecycle: {
    activeConsumers: number;
    noticeMonths: number;
    earliestSunset: string;
    replacement: { id: string; title: string; version: string } | null;
  };
  /** Security's review, required for confidential / restricted / partner APIs before the design reviewer approves */
  security_review: {
    required: boolean;
    status: 'NOT_REQUIRED' | 'PENDING' | 'CLEARED' | 'CONCERNS';
    dpoRequired: boolean;
    review?: { decision: string; comments?: string | null; dpo_reference?: string | null; reviewer_name: string; created_at: string } | null;
  };
  /** F3: the DATA review, required by the class policy (CONFIDENTIAL / RESTRICTED) or by restricted fields */
  data_review?: DataReviewState;
  devRequests: { id: string; status: string; assignee_name: string; created_at: string }[];
}

export interface ProvisioningStep {
  id: string;
  seq: number;
  step_key: string;
  title: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';
  attempts: number;
  output?: Record<string, any>;
  error?: string;
  started_at?: string;
  finished_at?: string;
}
export interface ProvisioningRun {
  id: string;
  status: string;
  error?: string;
  context: Record<string, any>;
  steps: ProvisioningStep[];
}

// ---------------- Platform artifacts (Admin → Integration Health) ----------------
export interface PlatformArtifactStatus {
  kind: 'proxy' | 'sharedflow';
  name: string;
  path: string;
  description: string;
  job: string;
  /** manual release jobs (release-prod: default branch → production; release-nonprod: any branch → non-prod); null when switched off */
  releaseJobs: { prod: string; branch: string } | null;
  /** descriptor on the APIM repo base branch; ok=null when it could not be checked */
  inRepo: { ok: boolean | null; error?: string };
  /** per non-production environment: deployed revisions ([] = not deployed, null = mock mode or error) */
  deployments: Record<string, { revisions: string[] | null; error?: string }>;
}
export interface PlatformStatus {
  branch: string;
  environments: string[];
  mocked: { apigee: boolean; github: boolean; jenkins: boolean };
  artifacts: PlatformArtifactStatus[];
}
export type PlatformRun = ProvisioningRun & { created_at: string; finished_at?: string | null; requested_by_name?: string | null };

export interface DevRequest {
  id: string;
  status: string;
  design_id: string;
  design_title: string;
  design_version: string;
  assignee_id: string;
  assignee_name: string;
  notes?: string;
  due_date?: string;
  config?: any;
  design: { id: string; title: string; version: string; resources: ApiResource[]; consumer_type: ConsumerType; confluence?: ConfluenceTree | null; confluence_dev?: ConfluenceTree | null };
  reviews: { id: string; decision: string; comments?: string; reviewer_name: string; created_at: string; checklist?: Record<string, boolean> }[];
  provisioning?: ProvisioningRun | null;
}

// ---------------- YAML generator ----------------
export type DocType = 'BRD' | 'USER_STORIES' | 'SOLUTION_DESIGN' | 'TARGET_DESIGN' | 'TARGET_SPEC' | 'OTHER';
export type BuildMode = 'PASS_THROUGH' | 'STANDARD';
export type OperationKind = 'LIST' | 'CREATE' | 'GET' | 'UPDATE' | 'REPLACE' | 'DELETE' | 'ACTION';

/** What the portal read from a target specification. */
export interface TargetSummary {
  fileName: string;
  format: string;
  title: string;
  version: string | null;
  host: string | null;
  basePath: string;
  authentication: string[];
  operations: { method: string; path: string; summary?: string }[];
  notes: string[];
  openQuestions: string[];
}

export interface TargetCoverage {
  fileName: string;
  targetCount: number;
  generatedCount: number;
  mapping: { targetMethod: string; targetPath: string; method: string; path: string; operationId: string }[];
  missing: string[];
  added: string[];
}

/** A resource (method + path) the designer confirms when no target specification was shared. */
export interface PlannedOperation {
  resource: string;
  parent?: string;
  kind: OperationKind;
  actionName?: string;
  method: string;
  path: string;
  operationId: string;
  sourceRefs: string[];
}
export interface PlannedApi {
  index: number;
  title: string;
  integrationPoint?: string;
  apiName: string;
  operations: PlannedOperation[];
}
export interface ResourcePlan {
  apis: { index: number; operations: Pick<PlannedOperation, 'resource' | 'parent' | 'kind' | 'actionName'>[] }[];
}

export interface GenerationResult {
  apiName: string;
  title: string;
  integrationPoint?: string;
  yaml: string;
  lint: LintReport | null;
  traceability: { ref: string; apiName: string; operationId: string; method: string; path: string }[];
  designId?: string;
  edited?: boolean;
  buildMode?: BuildMode;
  coverage?: TargetCoverage;
  assumptions?: string[];
  openQuestions?: string[];
}

/** One field of a standard request / response payload as the designer edits it. */
export interface PayloadField {
  /** name before the change; empty for a new field */
  was?: string;
  name: string;
  /** a simple type or the name of another object */
  type: string;
  list: boolean;
  required: boolean;
  readOnly: boolean;
  description?: string;
  maxLength?: number;
  enum?: string[];
  target?: string;
}
export interface PayloadObject {
  name: string;
  description?: string;
  /** no fields could be derived: the designer enters them */
  incomplete: boolean;
  locked?: string;
  usedBy: { operationId: string; method: string; path: string; as: 'request' | 'response' | 'nested' }[];
  fields: PayloadField[];
}

export interface GenerationJob {
  id: string;
  title: string;
  status: 'PROCESSING' | 'AWAITING_CONFIRMATION' | 'COMPLETED' | 'FAILED';
  input: Record<string, any>;
  analyzer?: string;
  blueprint?: { summary: string; assumptions: string[]; openQuestions: string[]; apis: any[] };
  results: GenerationResult[];
  targets: TargetSummary[];
  /** only while the job waits for the designer */
  plan?: PlannedApi[];
  error?: string;
  created_at: string;
  documents: { id: string; file_name: string; doc_type: DocType; size_bytes: number; text_chars?: number }[];
  run?: ProvisioningRun | null;
}

export type PublishTarget = 'DEV_PORTAL' | 'CONFLUENCE';

// ---------------- Error framework ----------------
export type ErrorStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'DEPRECATED';
export type ErrorMessages = Record<string, { reason: string; message: string }>;

export interface ErrorSystem {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  owner_team?: string | null;
  active: boolean;
  error_count?: number;
  created_at: string;
}

export interface ErrorDefinition {
  id: string;
  /** F5: runbook link (operational metadata, not versioned) */
  runbook_url?: string | null;
  system_code: string;
  error_code: string;
  error_key: string;
  http_status: number;
  default_language: string;
  messages: ErrorMessages;
  /** shared flow returns the code / description passed to it (e.g. the backend's) instead of the catalogue's */
  return_actual_code: boolean;
  return_actual_message: boolean;
  proxies: string[];
  tags: string[];
  apim_task: string;
  notes?: string | null;
  status: ErrorStatus;
  version: number;
  approved_version: number | null;
  review_comment?: string | null;
  created_by_name?: string;
  updated_by_name?: string;
  reviewed_by_name?: string;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
  kvm: { key: string; value: Record<string, unknown> };
  deployable: boolean;
  pendingChange: boolean;
  history?: { id: string; action: string; version: number; apim_task?: string; changes?: Record<string, { from: unknown; to: unknown }>; comment?: string; actor_name?: string; created_at: string }[];
  environments?: { environment: string; version: number | null; set_name?: string; verified_at: string }[];
}

export interface ErrorFacets { proxies: string[]; tags: string[]; tasks: string[]; languages: string[]; environments: string[] }

export interface ErrorSelection {
  proxies?: string[];
  tasks?: string[];
  tags?: string[];
  systems?: string[];
  keys?: string[];
  q?: string;
  includeDefaults?: boolean;
}

export interface ErrorSetPreview {
  setName: string;
  entries: { key: string; version: number; httpStatus: number; status: string; pendingChange: boolean; isDefault: boolean }[];
  removals: string[];
  skipped: { key: string; status: string; reason: string }[];
  jobs: { portal: string; production: string; anyBranch: string };
}

export interface ErrorDeployment {
  id: string;
  set_name: string;
  selection: ErrorSelection;
  environment: string;
  entries?: { key: string; version: number }[];
  entryCount?: number;
  removalCount?: number;
  removals: string[];
  status: string;
  branch?: string | null;
  commit_sha?: string | null;
  pr_url?: string | null;
  job_name?: string | null;
  build_url?: string | null;
  manual_job?: string | null;
  error?: string | null;
  comment?: string | null;
  requested_by_name?: string;
  created_at: string;
  finished_at?: string | null;
  run?: ProvisioningRun | null;
}

// ---------------- Traffic & consumption framework (F4) ----------------
export type TimeUnit = 'minute' | 'hour' | 'day' | 'month';
export type TrafficLevel = 'PRODUCT' | 'PROXY' | 'RESOURCE';
export type LimitSource = 'CONSUMER' | 'PRODUCT' | 'DEFAULT' | 'NONE';
export interface TrafficQuota { limit: number; interval: number; unit: TimeUnit }
export interface TrafficLimitSpec { quota?: TrafficQuota; spike?: string }
export interface ProxyLimitsDoc {
  backend?: { spike?: string };
  proxy?: { default?: TrafficLimitSpec; ceiling?: TrafficLimitSpec };
  resources?: Record<string, { default?: TrafficLimitSpec; ceiling?: TrafficLimitSpec; heavy?: boolean }>;
}
export interface TrafficTier {
  id: string;
  code: string;
  name: string;
  description: string | null;
  quota_limit: number;
  quota_interval: number;
  quota_unit: TimeUnit;
  spike: string | null;
  max_payload_kb: number | null;
  support_level: string | null;
  price: string | null;
  sort_order: number;
  active: boolean;
}
export interface TrafficOperation { operationId: string; verb: string; path: string; heavy: boolean }
export interface TrafficProxySummary {
  proxyName: string;
  title: string | null;
  product: string | null;
  productQuota: TrafficQuota | null;
  tier: string | null;
  trafficFramework: boolean;
  operations: TrafficOperation[];
  heavyWithoutDefault: string[];
  limits: { id: string; status: string; version: number; approvedVersion: number | null; apimTask: string; updatedAt: string; updatedBy: string | null } | null;
}
export interface TrafficHistoryRow { id: string; version: number | null; action: string; apim_task: string | null; changes: any; comment: string | null; actor_name: string | null; created_at: string }
export interface TrafficEnvState { entry_key: string; environment: string; version: string; set_name: string | null; verified_at: string }
export interface ProxyLimitsDetail {
  proxyName: string;
  info: (Omit<TrafficProxySummary, 'proxyName' | 'limits' | 'heavyWithoutDefault'> & { proxy: string; productSpike: string | null; designId: string }) | null;
  limits: {
    id: string; limits: ProxyLimitsDoc; apim_task: string; notes: string | null; status: string; version: number; approved_version: number | null;
    review_comment: string | null; updated_by: string | null; updated_by_name: string | null; reviewed_by_name: string | null; pendingChange: boolean;
    kvm: { key: string; value: unknown } | null;
  } | null;
  checks: { errors: string[]; warnings: string[] };
  history: TrafficHistoryRow[];
  environments: TrafficEnvState[];
  consumers: { id: string; app_name: string; level: TrafficLevel; operation_id: string | null; quota: TrafficQuota | null; spike: string | null; status: string; valid_to: string | null }[];
}
export interface ConsumerLimit {
  id: string;
  app_name: string;
  consumer_name: string;
  developer_email: string | null;
  app_group: string | null;
  level: TrafficLevel;
  product_name: string | null;
  proxy_name: string | null;
  operation_id: string | null;
  target_key: string;
  quota: TrafficQuota | null;
  spike: string | null;
  temporary: boolean;
  valid_from: string | null;
  valid_to: string | null;
  reason: string;
  apim_task: string;
  source: 'PORTAL' | 'CONSUMER_REQUEST' | 'EMERGENCY';
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'ENDED';
  version: number;
  approved_version: number | null;
  approved_snapshot: { quota?: TrafficQuota; spike?: string; validFrom?: string | null; validTo?: string | null; version: number } | null;
  above_ceiling: string[];
  warnings: string[];
  review_comment: string | null;
  created_by: string | null;
  created_by_name: string | null;
  updated_by_name: string | null;
  approver_name: string | null;
  po_approved_by_name: string | null;
  po_approved_at: string | null;
  arch_approved_by_name: string | null;
  arch_approved_at: string | null;
  created_at: string;
  updated_at: string;
  suspended: boolean;
  needsArchitect: boolean;
  awaiting: 'PRODUCT_OWNER' | 'ARCHITECT' | null;
  pendingChange: boolean;
  deployable: boolean;
  expired: boolean;
  canDecide: boolean;
  // detail only
  history?: TrafficHistoryRow[];
  environments?: TrafficEnvState[];
  kvm?: { keys: string[]; value: unknown } | null;
  canEnd?: boolean;
}
export interface TrafficApp {
  app: string;
  consumerName: string;
  owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string } | null;
  products: string[];
  activeKeys: number;
  proxies: { proxy: string; product: string; operations: TrafficOperation[] }[];
}
export interface EffectiveLevel { quota: TrafficQuota | null; quotaSource: LimitSource; spike: string | null; spikeSource: LimitSource; counterKey: string }
export interface AppEffectiveLimits {
  app: string;
  consumerName: string;
  products: string[];
  rows: { product: string; proxy: string; operation: string | null; verb?: string; path?: string; levels: Record<TrafficLevel, EffectiveLevel>; suspended: TrafficLevel | null }[];
  limits: { id: string; level: TrafficLevel; target_key: string; quota: TrafficQuota | null; spike: string | null; status: string; valid_to: string | null; temporary: boolean }[];
}
export interface TrafficSelection { apps?: string[]; proxies?: string[]; products?: string[]; tasks?: string[] }
export interface TrafficSetPreview {
  setName: string;
  entries: { key: string; version: string }[];
  lookups: { app: string; owner: { kind: string; id: string }; version: string }[];
  removals: string[];
  skipped: { key: string; reason: string }[];
  apps: { app: string; overrides: number; keys: number }[];
  proxies: string[];
  jobs: { portal: string; production: string; anyBranch: string };
}
export interface TrafficDeployment {
  id: string;
  set_name: string;
  selection: TrafficSelection;
  environment: string;
  entries?: { key: string; version: string }[];
  lookups?: { app: string; version: string }[];
  entryCount?: number;
  appCount?: number;
  removalCount?: number;
  removals: string[];
  status: string;
  branch?: string | null;
  commit_sha?: string | null;
  pr_url?: string | null;
  job_name?: string | null;
  build_url?: string | null;
  manual_job?: string | null;
  error?: string | null;
  comment?: string | null;
  requested_by_name?: string;
  created_at: string;
  finished_at?: string | null;
  run?: ProvisioningRun | null;
}

// ---------------------------------------------------------------- F5 Observability & Logging
export interface ObsLogField { name: string; type: string; source: string; description: string; classification: string }
export interface ObsStandard {
  logSchemaVersion: number;
  logName: string;
  logSchema: ObsLogField[];
  /** apim-target v1 – one entry per backend call */
  targetLogSchema: ObsLogField[];
  /** apim-callout v1 – one entry per ServiceCallout */
  calloutLogSchema: ObsLogField[];
  logLabels: { transaction: string; target: string; callout: string };
  targetLogFlow: string;
  calloutLogFlow: string;
  calloutSnippet: string;
  alwaysRedacted: string[];
  payloadMaxBytes: { min: number; max: number; default: number };
  neverLogged: string[];
  dataCollectors: { name: string; type: string; variable: string; description: string }[];
  latencyBuckets: { label: string; maxMs: number | null }[];
  sharedFlows: string[];
  flowHooks: Record<string, string>;
  environments: { nonProduction: string[]; production: string };
  jobs: { portal: string; production: string; anyBranch: string };
  proxyServiceAccount: string | null;
}
export interface ObsSettings {
  environment: string;
  flowHookMode: 'ATTACH' | 'DETACH' | 'LEAVE';
  traceSamplingRate: number | null;
  ipSaltSecret: string | null;
  monitoringProject: string | null;
  notificationChannels: string[];
  errorRatePct: number;
  latencyP95Ms: number;
  authFailuresPerMin: number;
  traffic429PerMin: number;
  /** target / callout entries with masked payloads – SECURITY / DATA decide */
  payloadLogging: boolean;
  payloadMaxBytes: number;
  payloadReason?: string | null;
  payloadUpdatedBy?: string | null;
  payloadUpdatedAt?: string | null;
  version: number;
  saved: boolean;
  updatedBy?: string | null;
  updatedAt?: string;
}
/** Fields of ObsSettings only OPS / ARCHITECT save (payload logging has its own endpoint). */
export type ObsOperatorSettings = Omit<ObsSettings, 'environment' | 'saved' | 'updatedBy' | 'updatedAt' | 'payloadLogging' | 'payloadMaxBytes' | 'payloadReason' | 'payloadUpdatedBy' | 'payloadUpdatedAt'>;
export interface ObsStatus {
  environment: string;
  production: boolean;
  note?: string;
  mocked?: boolean;
  settings: ObsSettings;
  sharedFlows?: { name: string; revisions: string[] | null; error: string | null }[];
  flowHooks?: { items: { hook: string; expected: string; live: string | null; continueOnError: boolean | null; ok: boolean | null }[]; error: string | null };
  dataCollectors?: { live: string[] | null; missing: string[] | null; error: string | null };
  trace?: { live: any; wanted: number | null; error: string | null };
  checks?: { key: string; ok: boolean | null; text: string }[];
  lastDeployment?: ObsDeployment | null;
}
export interface ObsDeployment {
  id: string;
  environment: string;
  settings: ObsSettings;
  proxies: string[];
  status: string;
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  readback: any;
  error: string | null;
  comment: string | null;
  requested_by_name?: string | null;
  created_at: string;
  finished_at: string | null;
  run?: ProvisioningRun | null;
}
export interface ObsFindResult { id: string; kind: 'TRACE_ID' | 'CORRELATION_ID'; logsQuery: string; logsUrl: string; traceUrl: string | null; hint: string }
export interface ObsApiLinks { proxyName: string; dashboardTitle: string; dashboardsUrl: string; logsUrl: string; errorLogsUrl: string }

// ---------------------------------------------------------------- F7 Configuration, Environments & Secrets
export type CfgKind = 'targetserver' | 'kvm' | 'propertyset';
export interface CfgEnvironmentRef { name: string; folder: string; production: boolean; org: string; apigeeEnv: string | null; readable: boolean }
export interface CfgEnvSettings {
  stage: string;
  region: string | null;
  ownerTeam: string | null;
  description: string | null;
  driftCheckEnabled: boolean;
  secretMaxAgeDays: number;
  version: number;
  updatedBy: string | null;
  updatedAt: string | null;
  saved: boolean;
}
export interface CfgDriftRun {
  id: string;
  environment: string;
  trigger: 'MANUAL' | 'SCHEDULED';
  git_ref: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  summary: { mocked: boolean; total: number; high: number; medium: number; low: number; newHigh: number; compared: Record<string, number>; byKind: Record<string, number> } | null;
  error: string | null;
  requested_by_name?: string | null;
  created_at: string;
  finished_at: string | null;
}
export interface CfgEnvironment extends CfgEnvironmentRef {
  settings: CfgEnvSettings;
  existsInApigee: boolean | null;
  envGroups: { name: string; hostnames: string[] }[] | null;
  envGroupsError: string | null;
  lastDrift: CfgDriftRun | null;
  openFindings: Record<string, number>;
}
export interface CfgStandard {
  environments: CfgEnvironmentRef[];
  stages: string[];
  placeholder: string;
  secretRefPattern: string;
  platformKvms: string[];
  paths: Record<CfgKind, string>;
  jobs: { config: string; production: string };
  baseBranch: string;
}
export interface CfgCheckItem { kind: CfgKind; name: string; file: string; status: string; missingKeys?: string[]; detail: string }
export interface CfgValues {
  targetServers: { name: string; present?: boolean; host: string; port: number; sslEnabled: boolean; isEnabled?: boolean; mtls?: { keystore: string; keyAlias: string; truststore: string } | null }[];
  kvms: { name: string; present?: boolean; encrypted: boolean; entries: { key: string; secret?: boolean; value?: string; secretRef?: string }[] }[];
  propertySets: { name: string; present?: boolean; entries: { key: string; value: string }[] }[];
}
export interface CfgChange {
  id: string;
  environment: string;
  proxy_name: string | null;
  source: 'EDITOR' | 'DRIFT_REVERT' | 'DRIFT_TO_GIT' | 'KVM_CATALOGUE' | 'SQLI';
  files: { path: string; content: string }[];
  items: { kind: CfgKind; name: string }[];
  secret_refs: string[];
  prune: boolean;
  apply: boolean;
  status: string;
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_jobs: string[];
  readback: unknown;
  error: string | null;
  comment: string | null;
  task_ref: string | null;
  requested_by_name?: string | null;
  created_at: string;
  production?: boolean;
  run?: ProvisioningRun | null;
}
export interface CfgApiEnvironment extends CfgEnvironmentRef {
  checked: boolean;
  liveChecked: boolean;
  liveError: string | null;
  complete: boolean | null;
  items: CfgCheckItem[];
  values: CfgValues | null;
}
export interface CfgApiConfig {
  proxyName: string;
  devRequestId: string;
  devRequestStatus: string;
  references: { targetServers: string[]; kvms: { name: string; keys: string[] }[]; propertySets: { name: string; keys: string[] }[] };
  mocked: boolean;
  environments: CfgApiEnvironment[];
  changes: CfgChange[];
}
export interface CfgFinding {
  id: string;
  run_id: string;
  environment: string;
  kind: 'TARGET_SERVER' | 'KVM' | 'KVM_ENTRY' | 'PROPERTY_SET' | 'FLOW_HOOK' | 'SECRET';
  name: string;
  issue: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  detail: string;
  fields: string[];
  status: 'OPEN' | 'RESOLVING' | 'RESOLVED' | 'ACCEPTED';
  resolution: string | null;
  note: string | null;
  change_id: string | null;
  resolved_by_name: string | null;
  resolved_at: string | null;
  actions: ('REVERT' | 'TO_GIT' | 'ACCEPT')[];
}
export interface CfgDriftDetail extends CfgDriftRun { production: boolean; latest: boolean; findings: CfgFinding[] }
export interface CfgSecrets {
  environment: string;
  mocked: boolean;
  maxAgeDays: number;
  secrets: { ref: string; usedBy: string[]; exists: boolean | null; state: string | null; createdAt: string | null; ageDays: number | null; overdue: boolean; error: string | null }[];
}

// ---------------------------------------------------------------- F8 CI/CD & Release Management
export interface RelStageRule {
  approvals: Role[];
  changeTicket: boolean;
  evidence: boolean;
  securityForSensitive: boolean;
  /** F9: promotion INTO this stage needs a passing API test run of the revision in the source environment */
  tests?: boolean;
}
export interface RelGateSettings {
  schema?: string;
  unitTests: 'off' | 'when-present' | 'required';
  secretScan: 'block' | 'warn';
  spectral: 'off' | 'warn' | 'block';
  apigeelintExcluded: string;
  /** F2: the "security" quality gate */
  securityBaseline: 'off' | 'warn' | 'block';
  /** F9: the generated contract tests after deployment */
  apiTests?: 'off' | 'warn' | 'block';
  /** F10: breaking contract changes without a new major version */
  breakingChanges?: 'off' | 'warn' | 'block';
  /** F5: every ServiceCallout logged by sf-callout-log-v1 */
  calloutLogging?: 'off' | 'warn' | 'block';
}
export interface RelPolicy {
  path: string[];
  stages: Record<string, RelStageRule>;
  rollbackApprovals: Role[];
  requireSameBundle: boolean;
  gates: RelGateSettings;
}
export interface RelPolicyView {
  policy: RelPolicy;
  version: number;
  saved: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  published: { version: number; prUrl: string; at: string; current: boolean } | null;
  environments: { name: string; production: boolean; apigeeEnv: string | null }[];
  approverRoles: Role[];
}
export interface RelDora {
  environment: string;
  days: number;
  deployments: number;
  rollbacks: number;
  deploymentsPerWeek: number;
  leadTimeHours: number | null;
  changeFailureRate: number | null;
  timeToRestoreHours: number | null;
  throughPipeline: number | null;
}
export interface RelLiveCell {
  revision: string;
  release: string | null;
  specVersion: string | null;
  source: string;
  deployedAt: string;
}
export interface RelOverview {
  path: string[];
  apis: { proxy: string; openRequests: number; environments: Record<string, RelLiveCell | null> }[];
  dora: RelDora;
  doraEnvironment: string;
}
export interface RelDeployment {
  id: string;
  release_id: string | null;
  proxy_name: string;
  environment: string;
  revision: string;
  source: string;
  action: string | null;
  build_url: string | null;
  gates: string | null;
  request_id: string | null;
  status: 'LIVE' | 'REPLACED' | 'ROLLED_BACK';
  deployed_at: string;
  replaced_at: string | null;
  bundle_hash: string | null;
  spec_version: string | null;
  git_commit: string | null;
  deployed_by_name: string | null;
}
export interface RelRelease {
  id: string;
  proxy_name: string;
  bundle_hash: string;
  spec_version: string | null;
  git_commit: string | null;
  gates: { result: string; gates?: { name: string; status: string; detail: string }[] } | null;
  created_at: string;
}
export interface RelEvidence {
  label: string;
  url: string;
  addedBy: string;
  addedAt: string;
}
export interface RelRequest {
  id: string;
  type: 'PROMOTION' | 'ROLLBACK';
  proxy_name: string;
  release_id: string | null;
  source_env: string | null;
  target_env: string;
  revision: string | null;
  from_revision: string | null;
  status: string;
  change_ticket: string | null;
  notes: string | null;
  evidence: RelEvidence[];
  required_approvals: Role[];
  sensitive: boolean;
  checks: {
    configuration: { complete: boolean | null; problems: string[]; note?: string };
    defaultBranch: { branch: string; hash: string | null; same: boolean | null; note?: string } | null;
    /** F9: API tests of the revision in the source environment */
    tests?: { required: boolean; setting: string; result: string | null; runId: string | null; ranAt: string | null; buildUrl: string | null };
  } | null;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  manual_params: Record<string, string> | null;
  readback: any;
  error: string | null;
  requested_by: string | null;
  requested_by_name?: string;
  bundle_hash?: string | null;
  created_at: string;
  approved_at: string | null;
  finished_at: string | null;
}
export interface RelRequestDetail extends RelRequest {
  approvals: { id: string; role: Role; user_name: string; decision: 'APPROVED' | 'REJECTED'; comment: string | null; created_at: string }[];
  release: RelRelease | null;
  run: ProvisioningRun | null;
  canDecide: Role[];
}
export interface RelApiEnvironment {
  name: string;
  production: boolean;
  readable: boolean;
  inPath: boolean;
  previous: string | null;
  next: string | null;
  rule: RelStageRule | null;
  requiredApprovals: Role[];
  current: RelDeployment | null;
  liveInApigee: string[] | null;
  liveError: string | null;
  inStep: boolean | null;
  rollbackCandidates: string[];
}
export interface RelApiReleases {
  api: { proxy: string; title: string | null; specVersion: string | null; consumerType: string | null; classification: string | null; sensitive: boolean; devRequestId: string | null };
  policyVersion: number;
  path: string[];
  environments: RelApiEnvironment[];
  deployments: RelDeployment[];
  releases: RelRelease[];
  requests: RelRequest[];
}

// ---------------------------------------------------------------- F2 API Security Profiles
export type SecProfileName = 'internal-apikey' | 'internal-jwt' | 'partner-mtls-oauth' | 'public-pkce' | 'system-gcp';
export interface SecProfileParams {
  jwt: { algorithms: ('RS256' | 'ES256')[]; issuer: Record<string, string>; jwksUri: Record<string, string> };
  threat: { maxPayloadKb: number; json: boolean; xml: boolean; regex: boolean };
}
export interface SecProfileStructure {
  name: SecProfileName;
  title: string;
  consumer: string;
  consumerTypes: string[];
  mechanism: 'API_KEY' | 'OAUTH2_CC' | 'JWT' | 'GOOGLE_ID_TOKEN';
  authType: string;
  mtls: boolean;
  certBinding: boolean;
  cors: 'required' | 'forbidden' | 'optional';
  scopes: boolean;
  idpParams: boolean;
  audience: 'required' | 'optional' | 'none';
  serviceAccounts: boolean;
  mechanisms: string;
}
export interface SecProfile extends SecProfileStructure {
  status: 'ACTIVE' | 'DEPRECATED' | 'RETIRED';
  params: SecProfileParams;
  notes: string | null;
  version: number;
  updatedBy: string | null;
  updatedAt: string;
  missingIdp: string[];
  proxies: string[];
  history?: { version: number; status: string; params: SecProfileParams; changed: string[]; comment: string | null; created_at: string; actor_name: string | null }[];
}
export interface SecStandard {
  schema: string;
  kvm: string;
  kvmKeys: { settings: string; proxy: string };
  sharedFlows: { baseline: string; authz: string; all: string[] };
  profiles: SecProfileStructure[];
  defaultProfileFor: Record<string, SecProfileName>;
  errors: { system: string; codes: { code: string; status: number; reason: string; message: string }[] };
  owasp: { id: string; risk: string; controls: string[]; owner: string }[];
  exceptionRules: Record<'NO_PROFILE' | 'OWN_AUTH' | 'OTHER', string>;
  maxExceptionDays: number;
  files: { environment: string; registration: string; exceptions: string };
  roles: { owners: Role[]; deployers: Role[]; exceptionRequesters: Role[] };
  environments: { nonProduction: string[]; production: string; dev: string };
  jobs: { portal: string; production: string; anyBranch: string };
}
export interface SecSettings {
  environment: string;
  requireProfile: boolean;
  unregisteredThreat: boolean;
  unregisteredMaxPayloadKb: number;
  version: number;
  saved: boolean;
  updatedBy?: string | null;
  updatedAt?: string;
  warnings?: string[];
}
export interface SecProfileOption {
  name: SecProfileName;
  title: string;
  authType: string;
  mtls: boolean;
  certBinding: boolean;
  cors: 'required' | 'forbidden' | 'optional';
  scopes: boolean;
  audience: 'required' | 'optional' | 'none';
  serviceAccounts: boolean;
  mechanisms: string;
  status: string;
  maxPayloadKb: number;
  available: boolean;
}
export interface SecOptions {
  baselineReady: boolean;
  environment: string;
  defaultProfile: SecProfileName | null;
  profiles: SecProfileOption[];
}
export interface SecException {
  id: string;
  proxy_name: string;
  rule: 'NO_PROFILE' | 'OWN_AUTH' | 'OTHER';
  environments: string[];
  justification: string;
  compensating_controls: string;
  apim_task: string;
  valid_to: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REVOKED' | 'EXPIRED';
  decision_comment: string | null;
  decided_at: string | null;
  requested_by: string | null;
  requested_by_name?: string | null;
  decided_by_name?: string | null;
  created_at: string;
}
export interface SecDeployment {
  id: string;
  environment: string;
  scope: string;
  file_path: string;
  content: { entries: { key: string; value: Record<string, any> }[]; prune: boolean };
  proxies: string[];
  skipped: { proxy: string; reason: string }[];
  dev_request_id: string | null;
  status: string;
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  readback: any;
  error: string | null;
  comment: string | null;
  requested_by_name?: string | null;
  created_at: string;
  finished_at: string | null;
  run?: ProvisioningRun | null;
}
export interface SecCoverageRow {
  proxyName: string;
  profile: SecProfileName | null;
  profileVersion: number | null;
  consumerType: string | null;
  environments: string[];
  registeredIn: string[];
  exceptions: { id: string; rule: string; environments: string[]; validTo: string }[];
  devRequestId: string | null;
}
export interface SecCoverage {
  kpis: {
    proxies: number;
    withProfile: number;
    legacy: number;
    enforcedPct: number;
    openExceptionRequests: number;
    activeExceptions: number;
    exceptionsEndingIn14Days: number;
    certificatesExpiringIn30Days: number;
  };
  proxies: SecCoverageRow[];
  certificates: { app_name: string; environment: string; cert_not_after: string }[];
  deployments: { environment: string; id: string; status: string; createdAt: string; proxies: number; skipped: { proxy: string; reason: string }[] }[];
}
export interface SecStatus {
  environment: string;
  production: boolean;
  note?: string;
  mocked?: boolean;
  settings: SecSettings;
  sharedFlows?: { name: string; revisions: string[] | null; error: string | null }[];
  preProxyHook?: { sharedFlow: string; continueOnError: boolean } | null;
  kvm?: { diff: { missing: string[]; stale: string[]; extra: string[] } | null; error: string | null };
  expected?: { registered: string[]; excepted: string[]; skipped: { proxy: string; reason: string }[] };
  checks?: { key: string; ok: boolean | null; text: string }[];
  lastDeployment?: SecDeployment | null;
}

// ---------------------------------------------------------------- F3 data governance & privacy
export type DataClass = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED';
export const DATA_CLASS_LIST: DataClass[] = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];
export interface DataReviewState {
  required: boolean;
  status: 'NOT_REQUIRED' | 'PENDING' | 'CLEARED' | 'CONCERNS';
  review: { decision: string; comments: string | null; reviewer_name: string; created_at: string } | null;
}
export interface DataMask { requestJSONPaths: string[]; responseJSONPaths: string[]; faultJSONPaths: string[]; variables: string[] }
export interface DataPolicy {
  class: DataClass;
  title: string;
  description: string;
  logRetentionDays: number;
  dataReview: boolean;
  cache: 'ALLOWED' | 'PRIVATE' | 'NEVER';
  version: number;
  updatedBy: string | null;
  updatedAt: string;
}
export interface DataTerm {
  name: string;
  title: string;
  description: string;
  class: DataClass;
  pii: boolean;
  category: string;
  purposes: string[];
  retentionDays: number | null;
  ownerTeam: string;
  aliases: string[];
  status: 'ACTIVE' | 'DEPRECATED';
  version: number;
  updatedBy: string | null;
  updatedAt: string;
}
export interface DataExposureRow {
  designId: string;
  title: string;
  version: string;
  status: string;
  proxies: string[];
  operationId: string;
  direction: 'request' | 'response';
  location: string;
  name: string;
  jsonPath: string | null;
  term: string | null;
  match: 'term' | 'alias' | 'class';
  effectiveClass: DataClass;
  masked: boolean;
}
export interface DataExposures { term: string | null; class: string | null; apis: number; fields: number; rows: DataExposureRow[] }
export interface DataTermDetail extends DataTerm {
  history: { version: number; content: any; comment: string | null; created_at: string; actor_name: string | null }[];
  exposures: DataExposures;
}
export interface DataField {
  operationId: string;
  verb: string;
  path: string;
  direction: 'request' | 'response';
  location: string;
  name: string;
  jsonPath?: string;
  status?: string;
  explicitClass: DataClass | null;
  term: string | null;
  pii: boolean;
  effectiveClass: DataClass;
  explicit: boolean;
  masked: boolean;
  unknownTerm: boolean;
  suspect: boolean;
  suggestedTerm: string | null;
}
export interface DesignData {
  designId: string;
  apiClass: DataClass;
  highestFieldClass: DataClass;
  policy: DataPolicy | null;
  counts: { fields: number; explicit: number; masked: number; restricted: number; suspects: number; unknownTerms: number; suggestions: number };
  fields: DataField[];
  mask: DataMask;
  review: DataReviewState;
}
export interface DataCoverageApi {
  designId: string;
  title: string;
  version: string;
  status: string;
  proxies?: string[];
  readable: boolean;
  classified?: boolean;
  apiClass?: DataClass;
  fields?: number;
  explicit?: number;
  masked?: number;
  suspects?: number;
  unknownTerms?: number;
  restricted?: boolean;
  dataApproved?: boolean;
  reviewRequired?: boolean;
}
export interface DataCoverage {
  kpis: {
    apis: number;
    apisClassifiedPct: number;
    fields: number;
    fieldsExplicitPct: number;
    suspectedUnmarked: number;
    restrictedWithoutApproval: number;
    maskingCoveragePct: number;
    terms: number;
    piiLogFindings: number | null;
  };
  apis: DataCoverageApi[];
  masking: { environment: string; deploymentId: string | null; deployedAt: string | null; status: string | null; expected: number; covered: number; pct: number }[];
}
export interface DataStandard {
  schema: string;
  classes: DataClass[];
  defaults: Omit<DataPolicy, 'version' | 'updatedBy' | 'updatedAt'>[];
  markers: { name: string; where: string; meaning: string }[];
  rules: { id: string; severity: string; text: string }[];
  baselineMask: DataMask;
  runtime: { kvm: string; keys: string; logField: string; debugMask: string; cache: string };
  files: { environment: string; registration: string; retention: string };
  jenkins: { job: string; prod: string };
  roles: { owners: string[]; deployers: string[] };
  environments: { nonProduction: string[]; production: string; dev: string };
}
export interface DataFileContent {
  schema: string;
  environment: string;
  kvm: string;
  prune: boolean;
  debugMask: DataMask;
  entries: { key: string; value: Record<string, any> }[];
  apis: { proxy: string; design: string; version: string; class: DataClass; masked: number }[];
}
export interface DataDeployment {
  id: string;
  environment: string;
  scope: string;
  file_path: string;
  content: DataFileContent;
  apis: string[];
  masked: number;
  dev_request_id: string | null;
  status: string;
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  readback: any;
  error: string | null;
  comment: string | null;
  requested_by_name?: string | null;
  created_at: string;
  finished_at: string | null;
  run?: ProvisioningRun | null;
}
export interface DataStatus {
  environment: string;
  production: boolean;
  mocked: boolean;
  expected: { apis: string[]; masked: number };
  missing?: DataMask | null;
  kvm?: { diff: { missing: string[]; stale: string[]; extra: string[] } | null; error: string | null };
  checks: { key: string; ok: boolean | null; text: string }[];
  lastDeployment: DataDeployment | null;
  note?: string;
}
export type DataTermInput = Omit<DataTerm, 'name' | 'version' | 'updatedBy' | 'updatedAt'> & { comment: string };

// ---------------------------------------------------------------- F1 API design governance
export type WaiverStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REVOKED' | 'EXPIRED';
export type WaiverOwner = 'ARCHITECT' | 'SECURITY' | 'DATA';
export interface RuleWaiver {
  id: string;
  api_name: string;
  rule_id: string;
  path_prefix: string | null;
  justification: string;
  compensating_controls: string | null;
  status: WaiverStatus;
  owner_role: WaiverOwner;
  valid_to: string;
  requested_by: string | null;
  requested_by_name: string | null;
  decided_by: string | null;
  decided_by_name: string | null;
  decision_comment: string | null;
  decided_at: string | null;
  revoked_at: string | null;
  created_at: string;
}
export interface ChecklistItem { id: string; label: string; hint: string }
export interface DesignGovStandard {
  checklist: { version: number; items: ChecklistItem[] };
  rules: { id: string; category: string; description: string; guideline: string; defaultSeverity: string; waiverOwner: WaiverOwner }[];
  waivable: string[];
  maxWaiverDays: number;
  roles: { staff: Role[]; rulesetOwners: Role[]; waiverRequesters: Role[] };
  library: { dir: string; refExample: string };
}
export interface DesignGovKpis {
  days: number;
  firstTimeRightPct: number | null;
  designsDecided: number;
  reviewLeadTimeHours: number | null;
  reviews: number;
  specs: number;
  violationsPerSpec: number;
  libraryUsePct: number | null;
  waivers: { requested: number; active: number; endingIn14Days: number; pastExpiry: number };
  topRules: { ruleId: string; count: number; description: string }[];
}
export interface LibraryComponent {
  version: string;
  file: string;
  kind: 'schemas' | 'parameters' | 'responses' | 'headers';
  name: string;
  ref: string;
  description: string | null;
  content: any;
  usedBy: string[];
}
export interface StandardsLibrary {
  files: { version: string; file: string; release: string; path: string; components: number }[];
  components: LibraryComponent[];
  apis: number;
  apisUsingLibrary: number;
}
export interface RegistryApi {
  id: string; name: string; title: string; version: string; status: string; domain: string | null; owner_name: string | null; consumer_type: string;
  versions: string[]; basePath: string; resources: string[];
}
export interface NamingRegistry { apis: number; domains: { domain: string; apis: RegistryApi[] }[] }
export interface WaiverRequestBody {
  apiName: string; ruleId: string; pathPrefix?: string | null; justification: string; compensatingControls?: string | null; validTo: string;
}

// ---------------------------------------------------------------- F6 mediation & integration patterns
export type PatternStatus = 'AVAILABLE' | 'PLATFORM' | 'PLANNED';
export interface MediationPattern {
  name: string;
  title: string;
  version: string;
  status: PatternStatus;
  owner: Role;
  purpose: string;
  attach: string;
  howToUse: string;
  inputs: { name: string; description: string; required: boolean; example?: string }[];
  outputs: string[];
  errors: string[];
  kvm?: string;
  sensitive: { credentials: boolean; data: boolean };
  replaces: string[];
  configKey?: 'targetAuth' | 'cache' | 'idempotency';
  framework?: string;
  example?: string;
  usedBy: { id: string; proxy: string; status: string; api: string }[];
}
export interface PatternKpis {
  requests: number;
  reuseRatePct: number | null;
  handWrittenEquivalents: number;
  devLeadTimeHours: number | null;
  perPattern: { name: string; apis: number }[];
  openProposals: { requested: number; accepted: number };
  customJavaScript: string;
}
export type PatternRequestStatus = 'REQUESTED' | 'ACCEPTED' | 'REJECTED' | 'AVAILABLE';
export interface PatternRequest {
  id: string;
  name: string;
  title: string;
  problem: string;
  attach_point: string;
  inputs: string | null;
  example_apis: string | null;
  touches_credentials: boolean;
  touches_data: boolean;
  status: PatternRequestStatus;
  requested_by: string | null;
  requested_by_name: string | null;
  decided_by_name: string | null;
  decision_comment: string | null;
  decided_at: string | null;
  security_signoff_by_name: string | null;
  security_signoff_at: string | null;
  data_signoff_by_name: string | null;
  data_signoff_at: string | null;
  published_at: string | null;
  created_at: string;
  missingSignoffs?: string[];
}
export interface PatternRequestBody {
  name: string; title: string; problem: string; attachPoint: string; inputs?: string | null; exampleApis?: string | null; touchesCredentials: boolean; touchesData: boolean;
}

// ---------------------------------------------------------------- F9 API testing & quality
export type TestKind = 'POSITIVE' | 'AUTH_MISSING' | 'SCOPE_WRONG' | 'NOT_FOUND' | 'BODY_INVALID' | 'STRING_TOO_LONG' | 'PAYLOAD_TOO_LARGE' | 'RATE_LIMIT';
export interface SuiteTest {
  id: string; kind: TestKind; category: string; name: string; operationId: string; method: string; path: string; pathTemplate: string;
  auth: 'primary' | 'limited' | 'none'; expect: { status: number[]; errorModel?: boolean }; skip?: string; note?: string; mutating?: boolean;
}
export interface SuiteCoverage { operations: number; withPositive: number; withNegative: number; covered: number; pct: number | null }
export interface TestSuiteView {
  proxy: string; title: string; version: string; devRequestId: string; path: string; functionalDir: string; coverage: SuiteCoverage;
  suite: { schema: string; hash: string; basePath: string; operations: { operationId: string; method: string; path: string; kinds: TestKind[]; positive: boolean; negative: number }[]; tests: SuiteTest[] };
}
export interface TestingApi {
  proxy: string; title: string; version: string; devRequestId: string; status: string; tests: number; coverage: SuiteCoverage | null; missingExamples: number; openDefects: number;
  latestRuns: { environment: string; result: string; revision: string | null; ranAt: string; failed: number }[];
}
export interface TestRun {
  id: string; proxy_name: string; environment: string; revision: string | null; suite_hash: string | null; profile: string | null; result: 'pass' | 'fail' | 'none' | 'off';
  passed: number; failed: number; skipped: number; contract_violations: number; security_failures: number; coverage_pct: number | null;
  failures: { id: string; kind: string; category: string; httpStatus: number | null; reason: string | null; violations: { path: string; rule: string }[] }[];
  job: string | null; build_url: string | null; ran_at: string;
}
export type ScenarioStatus = 'DRAFT' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED';
export interface TestScenario {
  id: string; proxy_name: string; title: string; steps: string; operations: string[]; feature_path: string | null; status: ScenarioStatus;
  created_by: string | null; created_by_name: string | null; decided_by_name: string | null; decision_comment: string | null; decided_at: string | null; created_at: string; updated_at: string;
}
export interface ScenarioBody { proxyName: string; title: string; steps: string; operations: string[]; featurePath?: string }
export type DefectCategory = 'FUNCTIONAL' | 'CONTRACT' | 'SECURITY' | 'PERFORMANCE' | 'MEDIATION';
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type DefectStatus = 'OPEN' | 'FIXED' | 'CLOSED' | 'REJECTED';
export interface Defect {
  id: string; proxy_name: string; title: string; description: string | null; category: DefectCategory; severity: Severity; found_in: string; escaped: boolean;
  revision: string | null; test_id: string | null; link: string | null; status: DefectStatus; fixed_revision: string | null; resolution: string | null;
  reported_by: string | null; reported_by_name: string | null; fixed_by: string | null; fixed_by_name: string | null; fixed_at: string | null;
  closed_by_name: string | null; closed_at: string | null; created_at: string;
}
export interface DefectBody {
  proxyName: string; title: string; description?: string; category: DefectCategory; severity: Severity; foundIn: string; revision?: string; testId?: string; link?: string;
}
export interface TestingStandard {
  schema: string; kinds: Record<TestKind, { category: string; label: string }>; categories: string[]; profiles: string[]; defectCategories: DefectCategory[]; severities: Severity[];
  environments: { name: string; production: boolean }[];
  roles: Record<string, Role[]>;
}
export interface TestingKpis {
  days: number;
  operationCoverage: { operations: number; covered: number; pct: number | null; apis: number; missingExamples: number };
  executedCoverageDev: number | null;
  runs: { total: number; passed: number; failed: number; passRatePct: number | null };
  contractViolations: { total: number; releases: number; perRelease: number | null };
  securityTestFailures: number;
  escapedDefects: { total: number; bySeverity: Record<Severity, number> };
  securityFindings: Record<Severity, number>;
  defects: { total: number; open: number; byCategory: Record<DefectCategory, number>; medianDaysToClose: number | null };
  scenarios: Record<ScenarioStatus, number>;
}

// ---------------------------------------------------------------- F10 API lifecycle, versioning & deprecation
export type LcState = 'PLANNED' | 'DESIGN' | 'BUILD' | 'PUBLISHED' | 'DEPRECATED' | 'RETIRED' | 'REJECTED';
export type LcLevel = 'BREAKING' | 'WARNING' | 'COMPATIBLE' | 'INFO';
export interface LcFinding { rule: string; level: LcLevel; operation: string; at: string; detail: string | null }
export interface LcProblem { rule: string; severity: 'error' | 'warn'; message: string }
export interface LcCompatSummary { baselineVersion: string | null; requiredBump: string; actualBump: string; ok: boolean; counts: Record<LcLevel, number>; problems: LcProblem[] }
export interface LcCompat extends LcCompatSummary {
  baselineId: string | null;
  oldVersion: string;
  newVersion: string;
  findings: LcFinding[];
  truncated: boolean;
  checkedAt: string;
}
export interface LcApi {
  designId: string;
  name: string;
  version: string;
  title: string;
  status: string;
  state: LcState;
  consumerType: string;
  dataClassification: string | null;
  productOwner: { id: string; name: string } | null;
  designer: { id: string; name: string };
  environments: string[];
  proxies: string[];
  consumers: number;
  sunsetDate: string | null;
  daysToSunset: number | null;
  pastSunset: boolean;
  replacement: { id: string; version: string; title: string } | null;
  compat: LcCompatSummary | null;
}
export interface LcPlan {
  id: string;
  name: string;
  title: string;
  purpose: string;
  domain: string | null;
  consumer_type: string;
  target_date: string | null;
  product_owner_id: string;
  product_owner_name: string;
  status: 'PLANNED' | 'STARTED' | 'CANCELLED';
  design_id: string | null;
  design_version?: string | null;
  cancel_reason: string | null;
  created_at: string;
}
export interface LcInventory { apis: LcApi[]; plans: LcPlan[] }
export interface LcTask {
  id: string;
  design_id: string;
  kind: 'OPS_RETIRE' | 'DATA_RETIRE';
  role: Role;
  title: string;
  detail: string | null;
  status: 'OPEN' | 'DONE';
  note: string | null;
  done_by_name: string | null;
  done_at: string | null;
  created_at: string;
  name?: string;
  version?: string;
  api_title?: string;
}
export interface LcApiDetail { name: string; selected: string; compat: LcCompat | null; versions: LcApi[]; tasks: LcTask[]; plan: LcPlan | null }
export interface LcImpact {
  designId: string;
  name: string;
  version: string;
  state: string;
  sunsetDate: string | null;
  deployments: { environment: string; proxy_name: string; product_name: string | null }[];
  consumers: { id: string; app: string; consumer: string; environment: string; products: string[]; owner: { id: string; name: string } | null; since: string; calls30: number | null; calls90: number | null }[];
  unknownApps: { environment: string; app: string; calls30: number; calls90: number }[];
  totals: { consumers: number; calls30: number | null; calls90: number | null };
  trafficAvailable: boolean;
  notes: string[];
}
export interface LcComparison { older: { id: string; version: string }; newer: { id: string; version: string }; oldVersion: string; newVersion: string; findings: LcFinding[]; counts: Record<LcLevel, number>; requiredBump: string; actualBump: string; ok: boolean; problems: LcProblem[] }
export interface LcStandard {
  states: { key: Exclude<LcState, 'REJECTED'>; label: string; owner: string; entry: string; exit: string }[];
  versioningPolicy: string[];
  levels: LcLevel[];
  rules: { id: string; level: LcLevel; text: string }[];
  versionRules: { id: string; severity: 'error' | 'warn'; text: string }[];
}
export interface LcKpis {
  days: number;
  breakingChanges: { caughtAtDesign: number; escaped: number; caughtPct: number | null; newMajorVersions: number };
  pastSunset: { designId: string; name: string; version: string; sunsetDate: string | null; consumers: number }[];
  migrationDays: { median: number | null; retired: number };
  ownership: { apis: number; withOwner: number; pct: number | null; withoutOwner: { designId: string; name: string; version: string; state: LcState }[] };
  byState: Record<LcState, number>;
  deprecated: number;
  openTasks: Record<string, number>;
}
export interface LcPlanBody { name: string; title: string; purpose: string; domain?: string; consumerType: string; targetDate?: string }

// ---------------------------------------------------------------- Configuration management (environment KVM entries)
export type KvcStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REMOVED';
export interface KvcSnapshot { version: number; secret: boolean; value: string | null; secretRef: string | null; removed?: boolean }
export interface KvcEntry {
  id: string;
  environment: string;
  kvm_name: string;
  key_name: string;
  description: string | null;
  apim_task: string;
  secret: boolean;
  /** null for a secret – the portal keeps only the Secret Manager reference */
  value: string | null;
  secret_ref: string | null;
  version: number;
  status: KvcStatus;
  change_type: 'UPSERT' | 'REMOVE';
  approved_version: number | null;
  approved_snapshot: KvcSnapshot | null;
  created_by: string | null;
  updated_by: string | null;
  created_by_name?: string | null;
  updated_by_name?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at: string | null;
  review_comment: string | null;
  created_at: string;
  updated_at: string;
  live_version: number | null;
  live_at: string | null;
  pendingChange: boolean;
  deployable: boolean;
  liveInSync: boolean;
  own?: boolean;
}
export interface KvcHistory { id: string; version: number; action: string; apim_task: string | null; comment: string | null; snapshot: KvcSnapshot | null; user_name: string | null; created_at: string }
export interface KvcEntryDetail extends KvcEntry {
  history: KvcHistory[];
  deployments: { id: string; environment: string; created_at: string; status: string | null; pr_url: string | null; build_url: string | null }[];
  otherEnvironments: { id: string; environment: string; status: KvcStatus; version: number; approved_version: number | null }[];
  snippet: string;
}
export interface KvcStandard {
  environments: { name: string; production: boolean; readable: boolean }[];
  reservedKvms: string[];
  maskedKeysEntry: string;
  roles: { staff: Role[]; authors: Role[]; reviewers: Role[]; deployers: Role[] };
  lookup: { sharedFlow: string; inputs: { name: string; description: string; required: boolean }[]; outputs: string[]; errors: string[]; cacheSeconds: number; example: string; secretExample: string };
  paths: { kvm: string };
  jobs: { nonProduction: string; production: string };
  baseBranch: string;
}
export interface KvcFacets {
  kvms: { environment: string; kvm_name: string; entries: number; approved: number; pending: number }[];
  tasks: string[];
  statuses: Record<string, number>;
}
export interface KvcSelection { kvms?: string[]; tasks?: string[]; ids?: string[] }
export interface KvcPreview {
  environment: string;
  production: boolean;
  kvms: string[];
  upserts: { id: string; kvm: string; key: string; version: number; secret: boolean; value: string | null; pendingChange: boolean; status: string }[];
  removals: { id: string; kvm: string; key: string; version: number }[];
  skipped: { id: string; kvm: string; key: string; status: string; reason: string }[];
  files: string[];
  branch: string;
  jobs: string[];
  pruneWarning: string | null;
}
export interface KvcDeployment {
  id: string;
  environment: string;
  kvms: string[];
  comment: string | null;
  created_at: string;
  entry_count?: number;
  requested_by_name?: string | null;
  change_id?: string | null;
  status: string | null;
  pr_url?: string | null;
  build_url?: string | null;
  error?: string | null;
  manual_jobs?: string[] | null;
  finished_at?: string | null;
}
export interface KvcDeploymentDetail extends KvcDeployment {
  selection: KvcSelection;
  entries: { id: string; kvm: string; key: string; version: number; secret: boolean; removed: boolean }[];
  config_change_id: string | null;
  change: Omit<CfgChange, 'files'> | null;
  run: ProvisioningRun | null;
}
export interface KvcLive {
  environment: string;
  kvm: string;
  readable: boolean;
  reason?: string;
  kvmExists?: boolean;
  keys?: { id: string; key: string; secret?: boolean; approvedVersion?: number | null; state: string }[];
  extra?: string[];
}
export interface KvcCopyResult { toEnvironment: string; created: string[]; updated: string[]; needValue: string[]; skipped: { key: string; reason: string }[] }

// ---------------------------------------------------------------- SQL injection protection
export interface SqliScope { scan: boolean; names?: string[] }
export interface SqliSettings { action: 'BLOCK' | 'MONITOR'; query: SqliScope; path: SqliScope; headers: SqliScope; payload: SqliScope }
export interface SqliItem {
  id: string;
  kind: 'PATTERN' | 'GENERAL' | 'PROXY';
  key: string;
  title: string;
  description: string | null;
  /** PATTERN {re, locations, enabled} · GENERAL SqliSettings · PROXY SqliSettings + {mode, excludePatterns, maxScanKb} */
  body: any;
  version: number;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  approved_version: number | null;
  approved_body: any;
  built_in: boolean;
  wired: boolean;
  updated_by: string | null;
  updated_by_name?: string | null;
  updated_at: string;
  reviewed_by_name?: string | null;
  reviewed_at: string | null;
  review_comment: string | null;
  /** environment → deployed version */
  live: Record<string, number>;
}
export interface SqliItemDetail extends SqliItem {
  history: { id: string; version: number; action: string; comment: string | null; user_name: string | null; created_at: string }[];
  kvmValue: unknown;
}
export interface SqliStandard {
  sharedFlow: string;
  kvm: string;
  maxScanKb: number;
  errors: { code: string; status: number; description: string }[];
  flowCallout: string;
  builtIn: string[];
  environments: { name: string; production: boolean }[];
}
export interface SqliOverview {
  general: SqliItem | null;
  patterns: SqliItem[];
  proxies: SqliItem[];
  unprotected: { proxy_name: string; environments: string[]; dev_request_id: string | null }[];
  environments: { name: string; production: boolean; pending: number; lastDeployment: { id: string; created_at: string; status: string | null; requested_by_name: string | null } | null }[];
}
export interface SqliTryResult { detected: boolean; blocked: boolean; action: string | null; mode: string | null; rule: string | null; location: string | null; field: string | null; status: number | null; warning: string | null }
export interface SqliPreview {
  environment: string;
  production: boolean;
  items: { id: string; kind: SqliItem['kind']; key: string; title: string; version: number; deployedVersion: number | null; change: 'NEW' | 'CHANGED' | 'UNCHANGED' }[];
  notIncluded: { id: string; kind: SqliItem['kind']; key: string; title: string; version: number; status: string }[];
  file: string;
  branch: string;
  job: string;
  warnings: string[];
}
export interface SqliDeployment { id: string; environment: string; comment: string | null; created_at: string; item_count?: number; requested_by_name?: string | null; status: string | null; pr_url?: string | null; build_url?: string | null; error?: string | null }
export interface SqliDeploymentDetail extends SqliDeployment {
  items: { id: string; kind: SqliItem['kind']; key: string; version: number }[];
  change: Omit<CfgChange, 'files'> | null;
  run: ProvisioningRun | null;
}
