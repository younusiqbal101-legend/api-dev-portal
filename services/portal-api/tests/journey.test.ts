import { describe, expect, it } from 'vitest';
import { buildJourney, type JourneyFacts, type JourneyNode, type Person } from '../src/modules/journey/journey.rules';

const p = (name: string): Person => ({ id: name.toLowerCase().replace(/\s+/g, '-'), name });
const dana = p('Dana Designer');
const gita = p('Gita Governance');
const sam = p('Sam Security');
const diya = p('Diya Developer');
const rob = p('Rob Reviewer');
const priya = p('Priya Publisher');
const olga = p('Olga Owner');
const carl = p('Carl Consumer');

const at = (h: number) => `2026-12-01T${String(h).padStart(2, '0')}:00:00.000Z`;

function facts(over: Partial<JourneyFacts> & { design?: Partial<JourneyFacts['design']> } = {}): JourneyFacts {
  const { design, ...rest } = over;
  return {
    design: {
      id: 'd1', name: 'orders', title: 'Orders API', version: '1.0.0', status: 'DRAFT', consumer_type: 'INTERNAL',
      data_classification: 'INTERNAL', owner: dana, productOwner: olga, created_at: at(1), submitted_at: null, approved_at: null,
      deprecated_at: null, deprecated_by: null, deprecation_reason: null, sunset_date: null, retired_at: null, retired_by: null,
      ...design,
    },
    submissions: [], confluencePublished: [], designReviews: [], devRequests: [], publications: [], onboardings: [],
    roleHolders: { APPROVER: [gita], SECURITY: [sam], REVIEWER: [rob], PUBLISHER: [priya], PRODUCT_OWNER: [olga] },
    now: new Date('2026-12-15T00:00:00Z'),
    ...rest,
  };
}

const titles = (nodes: JourneyNode[]) => nodes.map((n) => `${n.state}:${n.title}`);
const byTitle = (nodes: JourneyNode[], title: string) => nodes.find((n) => n.title === title)!;

const approvedDesign = {
  design: { status: 'APPROVED', submitted_at: at(2), approved_at: at(3) },
  submissions: [{ at: at(2), actor: dana }],
  designReviews: [{ decision: 'APPROVED', reviewer: gita, comments: null, at: at(3) }],
} satisfies Partial<JourneyFacts> & { design: Partial<JourneyFacts['design']> };

const devRequest = (over: Partial<JourneyFacts['devRequests'][number]> = {}): JourneyFacts['devRequests'][number] => ({
  id: 'r1', status: 'ASSIGNED', assignee: diya, assignedBy: gita, created_at: at(4), submissions: [], reviews: [], provisioning: [],
  failedStep: null, deployments: [], ...over,
});

describe('API journey (lifecycle tracker)', () => {
  it('draft: waiting on the designer to submit, later steps pending', () => {
    const j = buildJourney(facts());
    expect(j.phase).toBe('DESIGN');
    expect(titles(j.nodes)).toEqual(['done:Design drafted', 'current:Submit the design for review', 'pending:Design approval']);
    expect(j.headline).toBe('Submit the design for review – Dana Designer');
    expect(j.waiting[0]).toMatchObject({ people: [dana], kind: 'action', track: 'design' });
    expect(j.blocked).toBe(false);
  });

  it('submitted partner design: security review first, with who acts and where a rejection goes', () => {
    const j = buildJourney(facts({ design: { status: 'SUBMITTED', consumer_type: 'PARTNER', submitted_at: at(2) }, submissions: [{ at: at(2), actor: dana }] }));
    const sec = byTitle(j.nodes, 'Security review');
    expect(sec.state).toBe('current');
    expect(sec.waitingOn).toEqual([sam]);
    expect(sec.onReject).toMatch(/Dana Designer/);
    expect(byTitle(j.nodes, 'Design approval').state).toBe('pending');
    expect(j.milestones.map((m) => m.key)).toContain('security');
  });

  it('security cleared: design approval is current and lists the approvers', () => {
    const j = buildJourney(facts({
      design: { status: 'SUBMITTED', data_classification: 'CONFIDENTIAL', submitted_at: at(2) },
      submissions: [{ at: at(2), actor: dana }],
      designReviews: [{ decision: 'SECURITY_OK', reviewer: sam, comments: null, at: at(3) }],
    }));
    const approval = byTitle(j.nodes, 'Design approval');
    expect(approval).toMatchObject({ state: 'current', waitingOn: [gita] });
    expect(approval.onReject).toMatch(/Changes requested → back to Dana Designer/);
  });

  it('changes requested then resubmitted: the rework branch merges back into the trunk', () => {
    const j = buildJourney(facts({
      design: { status: 'SUBMITTED', submitted_at: at(4) },
      submissions: [{ at: at(2), actor: dana }, { at: at(4), actor: dana }],
      designReviews: [{ decision: 'CHANGES_REQUESTED', reviewer: gita, comments: 'Add pagination', at: at(3) }],
    }));
    const asked = byTitle(j.nodes, 'Changes requested');
    const rework = j.nodes.find((n) => n.lane === 'design-rework-1')!;
    const resubmit = byTitle(j.nodes, 'Resubmitted for review');
    expect(asked).toMatchObject({ state: 'changes', detail: 'Add pagination', actor: gita });
    expect(rework).toMatchObject({ state: 'done', title: 'Reworked by Dana Designer', from: [asked.id] });
    expect(resubmit.from).toEqual([rework.id]);
    expect(byTitle(j.nodes, 'Design approval').state).toBe('current');
  });

  it('changes requested and not yet resubmitted: blocked, waiting on the designer', () => {
    const j = buildJourney(facts({
      design: { status: 'CHANGES_REQUESTED', submitted_at: at(2) },
      submissions: [{ at: at(2), actor: dana }],
      designReviews: [{ decision: 'CHANGES_REQUESTED', reviewer: gita, comments: null, at: at(3) }],
    }));
    const rework = j.nodes.find((n) => n.lane === 'design-rework-1')!;
    expect(rework).toMatchObject({ state: 'current', waitingOn: [dana] });
    expect(byTitle(j.nodes, 'Resubmit for review')).toMatchObject({ state: 'pending', from: [rework.id] });
    expect(j.blocked).toBe(true);
    expect(j.waiting[0]!.kind).toBe('rework');
  });

  it('rejected design: phase REJECTED, nothing waiting', () => {
    const j = buildJourney(facts({
      design: { status: 'REJECTED', submitted_at: at(2) },
      submissions: [{ at: at(2), actor: dana }],
      designReviews: [{ decision: 'REJECTED', reviewer: gita, comments: 'Duplicate of Orders v2', at: at(3) }],
    }));
    expect(j.phase).toBe('REJECTED');
    expect(j.headline).toBe('Design rejected');
    expect(j.waiting).toEqual([]);
    expect(byTitle(j.nodes, 'Design rejected').state).toBe('rejected');
  });

  it('approved without a developer: development and publishing branch off the approval', () => {
    const j = buildJourney(facts(approvedDesign));
    const approval = byTitle(j.nodes, 'Design approved');
    expect(byTitle(j.nodes, 'Assign a developer')).toMatchObject({ state: 'current', waitingOn: [gita], from: [approval.id], lane: 'dev' });
    expect(byTitle(j.nodes, 'Request publishing to the developer portal')).toMatchObject({ state: 'current', waitingOn: [dana], from: [approval.id] });
    expect(j.phase).toBe('BUILD');
    expect(j.milestones.find((m) => m.key === 'assigned')!.done).toBe(false);
  });

  it('development review with changes requested and a resubmission', () => {
    const j = buildJourney(facts({
      ...approvedDesign,
      devRequests: [devRequest({
        status: 'SUBMITTED',
        submissions: [{ at: at(5), actor: diya }, { at: at(7), actor: diya }],
        reviews: [{ decision: 'CHANGES_REQUESTED', reviewer: rob, comments: 'Quota missing', at: at(6) }],
      })],
    }));
    const lane = 'dev-r1';
    expect(byTitle(j.nodes, 'Developer assigned: Diya Developer').from).toEqual([byTitle(j.nodes, 'Design approved').id]);
    const rework = j.nodes.find((n) => n.lane === `${lane}-rework-1`)!;
    expect(rework.state).toBe('done');
    expect(byTitle(j.nodes, 'Resubmitted for development review').from).toEqual([rework.id]);
    const review = byTitle(j.nodes, 'Development review');
    expect(review).toMatchObject({ state: 'current', waitingOn: [rob], lane });
    expect(review.onReject).toMatch(/Diya Developer/);
  });

  it('failed deployment: waiting on the developer and reviewers, then retried and deployed', () => {
    const failed = buildJourney(facts({
      ...approvedDesign,
      devRequests: [devRequest({
        status: 'FAILED', failedStep: 'jenkins.pipeline',
        submissions: [{ at: at(5), actor: diya }],
        reviews: [{ decision: 'APPROVED', reviewer: rob, comments: null, at: at(6) }],
        provisioning: [{ kind: 'FAILED', at: at(7), actor: null, detail: 'Jenkins 500' }],
      })],
    }));
    const fix = byTitle(failed.nodes, 'Fix the cause and retry the deployment');
    expect(fix.waitingOn).toEqual([diya, rob]);
    expect(fix.detail).toMatch(/jenkins\.pipeline/);
    expect(failed.blocked).toBe(true);
    expect(failed.waiting.find((w) => w.nodeId === fix.id)!.kind).toBe('failure');

    const fixed = buildJourney(facts({
      ...approvedDesign,
      devRequests: [devRequest({
        status: 'DEPLOYED_DEV',
        submissions: [{ at: at(5), actor: diya }],
        reviews: [{ decision: 'APPROVED', reviewer: rob, comments: null, at: at(6) }],
        provisioning: [{ kind: 'FAILED', at: at(7), actor: null }, { kind: 'RETRY', at: at(8), actor: diya }, { kind: 'SUCCEEDED', at: at(9), actor: null }],
        deployments: [{ environment: 'dev', revision: '3', proxy_name: 'orders-v1', deployed_at: at(9) }],
      })],
    }));
    expect(titles(fixed.nodes.filter((n) => n.lane === 'dev-r1')).slice(-3)).toEqual([
      'failed:Automated deployment failed', 'done:Deployment retried', 'done:Deployed to dev']);
    expect(byTitle(fixed.nodes, 'Deployed to dev').detail).toBe('Proxy orders-v1 revision 3');
    expect(fixed.milestones.find((m) => m.key === 'deployed')!.done).toBe(true);
  });

  it('publishing rejected: a rework branch back to the designer that merges at the next request', () => {
    const rejectedOnly = buildJourney(facts({
      ...approvedDesign,
      publications: [{ id: 'p1', status: 'REJECTED', audience: 'PUBLIC', version: '1.0.0', requestedBy: dana, created_at: at(5), reviewedBy: priya, reviewed_at: at(6), review_comments: 'Add examples' }],
    }));
    const rw = rejectedOnly.nodes.find((n) => n.lane === 'publishing-rework-1')!;
    expect(rw).toMatchObject({ state: 'current', waitingOn: [dana], from: [byTitle(rejectedOnly.nodes, 'Publishing rejected').id] });
    expect(byTitle(rejectedOnly.nodes, 'Request publishing again')).toMatchObject({ state: 'pending', from: [rw.id] });
    expect(rejectedOnly.blocked).toBe(true);

    const again = buildJourney(facts({
      ...approvedDesign,
      publications: [
        { id: 'p1', status: 'REJECTED', audience: 'PUBLIC', version: '1.0.0', requestedBy: dana, created_at: at(5), reviewedBy: priya, reviewed_at: at(6), review_comments: null },
        { id: 'p2', status: 'PENDING', audience: 'PUBLIC', version: '1.0.0', requestedBy: dana, created_at: at(7), reviewedBy: null, reviewed_at: null, review_comments: null },
      ],
    }));
    const done = again.nodes.find((n) => n.lane === 'publishing-rework-1')!;
    expect(done.state).toBe('done');
    const requests = again.nodes.filter((n) => n.title.startsWith('Publishing requested'));
    expect(requests[1]!.from).toEqual([done.id]);
    expect(byTitle(again.nodes, 'Publisher approval')).toMatchObject({ state: 'current', waitingOn: [priya] });
  });

  it('live API: consumer onboarding branch with pending approvals, phase LIVE', () => {
    const j = buildJourney(facts({
      ...approvedDesign,
      devRequests: [devRequest({ status: 'DEPLOYED_DEV', deployments: [{ environment: 'dev', revision: '1', proxy_name: 'orders-v1', deployed_at: at(6) }] })],
      publications: [{ id: 'p1', status: 'APPROVED', audience: 'INTERNAL', version: '1.0.0', requestedBy: dana, created_at: at(7), reviewedBy: priya, reviewed_at: at(8), review_comments: null }],
      onboardings: [{
        id: 'o1', org_name: 'Acme', app_name: 'acme-app', status: 'SUBMITTED', requester: carl, created_at: at(9), updated_at: at(10),
        approvals: [
          { step: 'GOVERNANCE', status: 'APPROVED', assigned: null, decidedBy: gita, comments: null, decided_at: at(10) },
          { step: 'PRODUCT_OWNER', status: 'PENDING', assigned: olga, decidedBy: null, comments: null, decided_at: null },
        ],
      }],
    }));
    expect(j.phase).toBe('LIVE');
    const first = byTitle(j.nodes, 'Access requested: Acme · acme-app');
    expect(first.from).toEqual([byTitle(j.nodes, 'Published to the developer portal').id]);
    expect(byTitle(j.nodes, 'Governance approved').state).toBe('done');
    expect(byTitle(j.nodes, 'Product owner approval')).toMatchObject({ state: 'current', waitingOn: [olga] });
    expect(j.headline).toBe('Product owner approval – Olga Owner');
    expect(j.milestones.find((m) => m.key === 'consumer')!.done).toBe(false);
  });

  it('live API without consumers: first consumer is the next (pending) step', () => {
    const j = buildJourney(facts({
      ...approvedDesign,
      devRequests: [devRequest({ status: 'DEPLOYED_DEV', deployments: [{ environment: 'dev', revision: '1', proxy_name: 'orders-v1', deployed_at: at(6) }] })],
      publications: [{ id: 'p1', status: 'APPROVED', audience: 'INTERNAL', version: '1.0.0', requestedBy: dana, created_at: at(7), reviewedBy: priya, reviewed_at: at(8), review_comments: null }],
    }));
    expect(j.headline).toBe('Live – nothing waiting');
    expect(j.nodes.at(-1)).toMatchObject({ state: 'pending', title: 'First consumer requests access', from: [byTitle(j.nodes, 'Published to the developer portal').id] });
  });

  it('deprecated past its sunset date: waiting on the product owner to retire it; retired closes the trunk', () => {
    const dep = buildJourney(facts({
      ...approvedDesign,
      design: { ...approvedDesign.design, status: 'DEPRECATED', deprecated_at: at(10), deprecated_by: olga, sunset_date: '2026-12-10' },
    }));
    expect(dep.phase).toBe('DEPRECATED');
    expect(byTitle(dep.nodes, 'Retire the API (sunset date reached)')).toMatchObject({ state: 'current', waitingOn: [olga] });

    const future = buildJourney(facts({
      ...approvedDesign,
      design: { ...approvedDesign.design, status: 'DEPRECATED', deprecated_at: at(10), deprecated_by: olga, sunset_date: '2027-06-30' },
    }));
    expect(byTitle(future.nodes, 'Retire after the sunset date (2027-06-30)').state).toBe('pending');

    const retired = buildJourney(facts({
      ...approvedDesign,
      design: { ...approvedDesign.design, status: 'RETIRED', deprecated_at: at(10), deprecated_by: olga, retired_at: at(12), retired_by: olga },
    }));
    expect(retired.phase).toBe('RETIRED');
    expect(retired.headline).toBe('Retired');
    expect(retired.nodes.at(-1)).toMatchObject({ title: 'Retired', state: 'done', lane: 'design' });
  });

  it('history is in time order and every edge points at an earlier node', () => {
    const j = buildJourney(facts({
      ...approvedDesign,
      confluencePublished: [{ at: at(4), actor: dana }],
      devRequests: [devRequest({ status: 'SUBMITTED', submissions: [{ at: at(5), actor: diya }] })],
      publications: [{ id: 'p1', status: 'PENDING', audience: 'BOTH', version: '1.0.0', requestedBy: dana, created_at: at(6), reviewedBy: null, reviewed_at: null, review_comments: null }],
    }));
    const done = j.nodes.filter((n) => n.state !== 'current' && n.state !== 'pending');
    expect(done.map((n) => n.at)).toEqual([...done.map((n) => n.at)].sort());
    const index = new Map(j.nodes.map((n, i) => [n.id, i]));
    for (const [i, n] of j.nodes.entries()) for (const f of n.from ?? []) expect(index.get(f)!).toBeLessThan(i);
  });

  it('every branch starts from a node of another lane, even when the publishing steps arrive out of order', () => {
    const j = buildJourney(facts({
      ...approvedDesign,
      confluencePublished: [{ at: at(8), actor: dana }],   // pages published after the publishing request
      devRequests: [devRequest({ status: 'ASSIGNED' })],
      publications: [{ id: 'p1', status: 'PENDING', audience: 'INTERNAL', version: '1.0.0', requestedBy: dana, created_at: at(6), reviewedBy: null, reviewed_at: null, review_comments: null }],
      onboardings: [{ id: 'o1', org_name: 'Acme', app_name: 'a', status: 'SUBMITTED', requester: carl, created_at: at(9), updated_at: at(9), approvals: [] }],
    }));
    const approval = byTitle(j.nodes, 'Design approved');
    const firstOf = new Map<string, JourneyNode>();
    for (const n of j.nodes) if (!firstOf.has(n.lane)) firstOf.set(n.lane, n);
    for (const [lane, n] of firstOf) {
      if (lane === 'design') continue;
      expect(n.from?.length, `${lane} starts without a fork`).toBeTruthy();
    }
    const publishing = j.nodes.filter((n) => n.lane === 'publishing');
    expect(publishing[0]).toMatchObject({ title: 'Publishing requested (internal developers)', from: [approval.id] });
    expect(publishing.slice(1).every((n) => !n.from)).toBe(true);
  });
});
