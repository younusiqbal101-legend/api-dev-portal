import { describe, expect, it } from 'vitest';
import {
  ApprovalRow,
  requiredApprovals,
  securityReviewRequired,
  stepForUser,
  strictestClassification,
} from '../src/modules/onboarding/approval.rules';

const p = (productName: string, classification: string | null, productOwnerId: string | null = 'po-1') => ({ productName, classification, productOwnerId });
const steps = (r: ReturnType<typeof requiredApprovals>) => r.approvals.map((a) => a.step).sort();

describe('who approves consumer onboarding (role guides RG07 / RG10)', () => {
  it('public and internal data: one review by Security or a design approver – never automatic', () => {
    const r = requiredApprovals('INTERNAL', [p('a', 'PUBLIC'), p('b', 'INTERNAL')]);
    expect(steps(r)).toEqual(['GOVERNANCE']);
    expect(r.dpoRequired).toBe(false);
    expect(requiredApprovals('BROWSER_APP', [p('a', 'INTERNAL')]).approvals[0].step).toBe('GOVERNANCE');
  });

  it('confidential data: the product owner of the API', () => {
    const r = requiredApprovals('INTERNAL', [p('a', 'CONFIDENTIAL', 'po-7')]);
    expect(r.approvals).toEqual([{ step: 'PRODUCT_OWNER', productNames: ['a'], assignedUserId: 'po-7' }]);
    expect(r.classification).toBe('CONFIDENTIAL');
  });

  it('restricted data: product owner + Security, and the DPO confirmation', () => {
    const r = requiredApprovals('INTERNAL', [p('a', 'RESTRICTED')]);
    expect(steps(r)).toEqual(['PRODUCT_OWNER', 'SECURITY']);
    expect(r.dpoRequired).toBe(true);
  });

  it('partners and external consumers: product owner + Security for every API', () => {
    for (const t of ['PARTNER', 'EXTERNAL']) expect(steps(requiredApprovals(t, [p('a', 'PUBLIC')]))).toEqual(['PRODUCT_OWNER', 'SECURITY']);
  });

  it('one product-owner approval per owner, only for the products that need it', () => {
    const r = requiredApprovals('INTERNAL', [p('a', 'CONFIDENTIAL', 'po-1'), p('b', 'CONFIDENTIAL', 'po-2'), p('c', 'CONFIDENTIAL', 'po-1'), p('d', 'PUBLIC', 'po-3')]);
    expect(r.approvals).toEqual([
      { step: 'PRODUCT_OWNER', productNames: ['a', 'c'], assignedUserId: 'po-1' },
      { step: 'PRODUCT_OWNER', productNames: ['b'], assignedUserId: 'po-2' },
    ]);
  });

  it('the strictest classification of the requested APIs wins; missing counts as INTERNAL', () => {
    expect(strictestClassification(['PUBLIC', 'restricted', 'INTERNAL'])).toBe('RESTRICTED');
    expect(strictestClassification([null, 'PUBLIC'])).toBe('INTERNAL');
  });
});

describe('which approval step a user decides', () => {
  const rows = (...r: Partial<ApprovalRow>[]): ApprovalRow[] =>
    r.map((x, i) => ({ id: `r${i}`, status: 'PENDING', assigned_user_id: null, decided_by: null, step: 'GOVERNANCE', ...x }) as ApprovalRow);
  const po = { id: 'po-1', roles: ['PRODUCT_OWNER' as const] };
  const sec = { id: 'sec-1', roles: ['SECURITY' as const] };

  it('the assigned product owner decides their step; another product owner cannot', () => {
    const a = rows({ step: 'PRODUCT_OWNER', assigned_user_id: 'po-1' }, { step: 'SECURITY' });
    expect(stepForUser(po, 'requester', a)).toEqual({ step: 'PRODUCT_OWNER', ids: ['r0'] });
    expect(stepForUser({ id: 'po-2', roles: ['PRODUCT_OWNER'] }, 'requester', a)).toBeNull();
    expect(stepForUser(sec, 'requester', a)).toEqual({ step: 'SECURITY', ids: ['r1'] });
  });

  it('no product owner on the API: any product owner may decide', () => {
    expect(stepForUser({ id: 'po-9', roles: ['PRODUCT_OWNER'] }, 'requester', rows({ step: 'PRODUCT_OWNER' }))?.step).toBe('PRODUCT_OWNER');
  });

  it('a design approver can do the standard review but not the Security step', () => {
    const appr = { id: 'ap-1', roles: ['APPROVER' as const] };
    expect(stepForUser(appr, 'requester', rows({ step: 'GOVERNANCE' }))?.step).toBe('GOVERNANCE');
    expect(stepForUser(appr, 'requester', rows({ step: 'SECURITY' }))).toBeNull();
  });

  it('segregation of duties: not your own request, and only one step per person', () => {
    const both = { id: 'x', roles: ['PRODUCT_OWNER' as const, 'SECURITY' as const] };
    const a = rows({ step: 'PRODUCT_OWNER', assigned_user_id: 'x' }, { step: 'SECURITY' });
    expect(stepForUser(both, 'x', a)).toBeNull();
    expect(stepForUser(both, 'requester', a)?.step).toBe('SECURITY');
    a[1] = { ...a[1], status: 'APPROVED', decided_by: 'x' };
    expect(stepForUser(both, 'requester', a)).toBeNull();
  });
});

describe('security review of designs before approval (RG03 / RG07)', () => {
  it('needed for confidential, restricted and partner / external APIs', () => {
    expect(securityReviewRequired('INTERNAL', 'CONFIDENTIAL')).toBe(true);
    expect(securityReviewRequired('INTERNAL', 'RESTRICTED')).toBe(true);
    expect(securityReviewRequired('PARTNER', 'PUBLIC')).toBe(true);
    expect(securityReviewRequired('INTERNAL', 'INTERNAL')).toBe(false);
    expect(securityReviewRequired('BROWSER_APP', null)).toBe(false);
  });
});
