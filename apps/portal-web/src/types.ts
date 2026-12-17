export type Role = 'DESIGNER' | 'DEVELOPER' | 'REVIEWER' | 'APPROVER' | 'SECURITY' | 'ADMIN' | 'CONSUMER' | 'PUBLISHER' | 'PRODUCT_OWNER';
export const ALL_ROLES: Role[] = ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'ADMIN', 'CONSUMER', 'PUBLISHER', 'PRODUCT_OWNER'];
export type ConsumerType = 'INTERNAL' | 'EXTERNAL' | 'PARTNER' | 'BROWSER_APP';

export interface User {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  team?: string;
  active?: boolean;
}

export interface LintViolation {
  ruleId: string;
  severity: 'error' | 'warn' | 'info';
  message: string;
  path: string;
}
export interface LintReport {
  valid: boolean;
  errorCount: number;
  warnCount: number;
  infoCount: number;
  violations: LintViolation[];
  checkedAt: string;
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
  updated_at: string;
}

export interface Design extends DesignSummary {
  description?: string;
  data_classification?: string;
  owner_id: string;
  spec_yaml: string;
  spec_json: any;
  resources: ApiResource[];
  lint_report?: LintReport;
  confluence?: { url: string; pages: { key: string; title: string; url: string }[]; publishedAt: string };
  /** where the approved API is published: DEV_PORTAL (API Catalog) and/or CONFLUENCE */
  published_targets?: PublishTarget[];
  published_at?: string | null;
  /** developer-portal publication of this API major version: the live one (APPROVED) and/or a request waiting for a publisher (PENDING) */
  publications?: { id: string; version: string; audience: 'INTERNAL' | 'PUBLIC' | 'BOTH'; status: 'APPROVED' | 'PENDING'; published_at?: string | null }[];
  reviews:{ id: string; decision: string; comments?: string; dpo_reference?: string | null; reviewer_name: string; created_at: string }[];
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
  /** manual release jobs (…-prod: default branch → production; …-branch: any branch → non-prod); null when switched off */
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
  design: { id: string; title: string; version: string; resources: ApiResource[]; consumer_type: ConsumerType };
  reviews: { id: string; decision: string; comments?: string; reviewer_name: string; created_at: string; checklist?: Record<string, boolean> }[];
  provisioning?: ProvisioningRun | null;
}

// ---------------- YAML generator ----------------
export type DocType = 'BRD' | 'USER_STORIES' | 'SOLUTION_DESIGN' | 'TARGET_DESIGN' | 'OTHER';

export interface GenerationResult {
  apiName: string;
  title: string;
  integrationPoint?: string;
  yaml: string;
  lint: LintReport | null;
  traceability: { ref: string; apiName: string; operationId: string; method: string; path: string }[];
  designId?: string;
  edited?: boolean;
}

export interface GenerationJob {
  id: string;
  title: string;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  input: Record<string, any>;
  analyzer?: string;
  blueprint?: { summary: string; assumptions: string[]; openQuestions: string[]; apis: any[] };
  results: GenerationResult[];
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
