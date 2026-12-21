export const ROLES = ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'ADMIN', 'CONSUMER', 'PUBLISHER', 'PRODUCT_OWNER', 'ARCHITECT', 'OPS', 'DATA', 'TESTER'] as const;
export type Role = (typeof ROLES)[number];

export const CONSUMER_TYPES = ['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP'] as const;
export type ConsumerType = (typeof CONSUMER_TYPES)[number];

export type DesignStatus = 'DRAFT' | 'SUBMITTED' | 'CHANGES_REQUESTED' | 'APPROVED' | 'REJECTED' | 'DEPRECATED' | 'RETIRED';

export type DevRequestStatus =
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'CHANGES_REQUESTED'
  | 'APPROVED'
  | 'PROVISIONING'
  | 'DEPLOYED_DEV'
  | 'FAILED';

export type OnboardingStatus = 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'PROVISIONING' | 'ACTIVE' | 'FAILED';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  roles: Role[];
}

export interface ApiResource {
  path: string;
  verb: string;
  operationId: string;
  summary?: string;
  description?: string;
  secured: boolean;
  scopes: string[];
  requestBody?: { contentType: string; schemaRef?: string; required: boolean };
  parameters: { name: string; in: string; required: boolean; type?: string }[];
  responses: { code: string; description?: string; schemaRef?: string }[];
}

export type Severity = 'error' | 'warn' | 'info';

export interface LintViolation {
  ruleId: string;
  severity: Severity;
  message: string;
  path: string; // JSON pointer-ish location, e.g. paths./customers.get
  /** F1: covered by an approved rule waiver (not counted, does not block) */
  waived?: { id: string; validTo: string };
}

export interface LintReport {
  valid: boolean; // false when any error-severity violation exists
  errorCount: number;
  warnCount: number;
  infoCount: number;
  violations: LintViolation[];
  rulesetId?: string;
  /** F1: version of the active ruleset the spec was checked against */
  rulesetVersion?: number;
  /** F1: violations covered by approved rule waivers */
  waivedCount?: number;
  /** F1: library components the spec uses (api-standards, canonical refs) */
  standards?: string[];
  checkedAt: string;
}
