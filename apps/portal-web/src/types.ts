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
