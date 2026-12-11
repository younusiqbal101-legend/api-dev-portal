/**
 * Who approves a consumer onboarding request (role guides RG01, RG07, RG10). Pure functions – unit tested.
 *
 *   Data classification / consumer     Approvers
 *   CONFIDENTIAL                       product owner of the API
 *   RESTRICTED                         product owner + Security (Security confirms the DPO approval and the contract)
 *   PARTNER / EXTERNAL consumer        product owner + Security (Security checks the client certificate)
 *   anything else                      one review by Security or a design approver (nothing is approved automatically)
 *
 * One person decides at most one step of a request, and never their own request.
 */
import type { Role } from '../../types/domain';

export const CLASSIFICATIONS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export const APPROVAL_STEPS = ['SECURITY', 'PRODUCT_OWNER', 'GOVERNANCE'] as const; // order = priority for a user with several roles
export type ApprovalStep = (typeof APPROVAL_STEPS)[number];

export interface ProductInfo {
  productName: string;
  classification: string | null;
  productOwnerId: string | null;
}

export interface RequiredApproval {
  step: ApprovalStep;
  productNames: string[];
  assignedUserId: string | null;
}

export interface ApprovalRow {
  id: string;
  step: ApprovalStep;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  assigned_user_id: string | null;
  decided_by: string | null;
}

export interface Approver {
  id: string;
  roles: Role[];
}

/** An unknown or missing classification is treated as INTERNAL (INFO-002 makes it mandatory in new designs). */
export const normalizeClassification = (c: string | null | undefined): Classification =>
  (CLASSIFICATIONS as readonly string[]).includes((c ?? '').toUpperCase()) ? ((c as string).toUpperCase() as Classification) : 'INTERNAL';

export const strictestClassification = (list: (string | null | undefined)[]): Classification =>
  list.map(normalizeClassification).reduce<Classification>((a, b) => (CLASSIFICATIONS.indexOf(b) > CLASSIFICATIONS.indexOf(a) ? b : a), 'PUBLIC');

export const isPartnerConsumer = (consumerType: string) => consumerType === 'PARTNER' || consumerType === 'EXTERNAL';

/** The approvals a new onboarding request needs. */
export function requiredApprovals(consumerType: string, products: ProductInfo[]) {
  const partner = isPartnerConsumer(consumerType);
  const classification = strictestClassification(products.map((p) => p.classification));
  const dpoRequired = classification === 'RESTRICTED';
  const approvals: RequiredApproval[] = [];

  // product owner: one approval per owner, covering that owner's products that need it
  const needOwner = products.filter((p) => partner || ['CONFIDENTIAL', 'RESTRICTED'].includes(normalizeClassification(p.classification)));
  const byOwner = new Map<string | null, string[]>();
  for (const p of needOwner) byOwner.set(p.productOwnerId, [...(byOwner.get(p.productOwnerId) ?? []), p.productName]);
  for (const [owner, names] of byOwner) approvals.push({ step: 'PRODUCT_OWNER', productNames: names.sort(), assignedUserId: owner });

  if (partner || dpoRequired) approvals.push({ step: 'SECURITY', productNames: [], assignedUserId: null });
  if (!approvals.length) approvals.push({ step: 'GOVERNANCE', productNames: [], assignedUserId: null });
  return { approvals, classification, dpoRequired };
}

const has = (u: Approver, ...roles: Role[]) => u.roles.includes('ADMIN') || roles.some((r) => u.roles.includes(r));

/** Whether this user may decide this approval row (ignoring segregation of duties, see stepForUser). */
export function canDecide(row: Pick<ApprovalRow, 'step' | 'assigned_user_id'>, user: Approver): boolean {
  switch (row.step) {
    case 'GOVERNANCE':
      return has(user, 'SECURITY', 'APPROVER');
    case 'SECURITY':
      return has(user, 'SECURITY');
    case 'PRODUCT_OWNER':
      return row.assigned_user_id ? row.assigned_user_id === user.id || user.roles.includes('ADMIN') : has(user, 'PRODUCT_OWNER');
    default:
      return false;
  }
}

/**
 * The step (and its pending rows) this user can decide now, or null. A user who already decided a step of this request
 * cannot decide another one; a user with several roles gets the first step in APPROVAL_STEPS order.
 */
export function stepForUser(user: Approver, requesterId: string, approvals: ApprovalRow[]): { step: ApprovalStep; ids: string[] } | null {
  if (user.id === requesterId) return null;
  if (approvals.some((a) => a.decided_by === user.id)) return null;
  for (const step of APPROVAL_STEPS) {
    const rows = approvals.filter((a) => a.status === 'PENDING' && a.step === step && canDecide(a, user));
    if (rows.length) return { step, ids: rows.map((r) => r.id) };
  }
  return null;
}

/** Designs that Security must review before a design reviewer may approve them (RG03, RG07). */
export const securityReviewRequired = (consumerType: string, classification: string | null | undefined) =>
  isPartnerConsumer(consumerType) || ['CONFIDENTIAL', 'RESTRICTED'].includes(normalizeClassification(classification));
