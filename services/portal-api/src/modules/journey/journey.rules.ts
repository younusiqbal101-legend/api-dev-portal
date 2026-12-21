import type { Role } from '../../types/domain';
import { securityReviewRequired } from '../onboarding/approval.rules';

/**
 * API journey: the whole lifecycle of one API design as a graph, from the first draft to its consumers – what happened,
 * where it stands now, who has to act next and where the work goes back to when it is rejected.
 *
 * Pure function of the facts loaded by journey.service.ts, so it is unit-tested without a database. The graph is a list
 * of nodes in display order; nodes of one `lane` are joined by a line, `from` adds an edge from another lane (a branch
 * that forks off, or a rework branch that merges back) – the same model as a git commit graph.
 */

export interface Person { id: string; name: string }

/** done · changes (rework asked) · rejected · failed · current (waiting now) · pending (later step) */
export type NodeState = 'done' | 'changes' | 'rejected' | 'failed' | 'current' | 'pending';
export type Track = 'design' | 'development' | 'publishing' | 'consumers' | 'lifecycle';
export type Actor = Role | 'SYSTEM';

export interface JourneyNode {
  id: string;
  lane: string;
  laneLabel: string;
  track: Track;
  state: NodeState;
  title: string;
  detail?: string | null;
  actor?: Person | null;
  role?: Actor;
  at?: string | null;
  waitingOn?: Person[];
  onReject?: string;
  from?: string[];
  link?: string;
}

export interface WaitingItem {
  nodeId: string;
  track: Track;
  title: string;
  role?: Actor;
  people: Person[];
  since: string | null;
  link?: string;
  onReject?: string;
  kind: 'action' | 'rework' | 'failure' | 'automation';
}

export interface Milestone { key: string; label: string; done: boolean }

export type Phase = 'DESIGN' | 'BUILD' | 'LIVE' | 'REJECTED' | 'DEPRECATED' | 'RETIRED';

export interface Journey {
  designId: string;
  title: string;
  name: string;
  version: string;
  status: string;
  owner: Person;
  phase: Phase;
  headline: string;
  blocked: boolean;
  milestones: Milestone[];
  waiting: WaitingItem[];
  nodes: JourneyNode[];
  updatedAt: string;
}

export interface JourneyFacts {
  design: {
    id: string; name: string; title: string; version: string; status: string;
    consumer_type: string; data_classification: string | null;
    /** F3: DATA review needed (snapshot at submission) */
    data_review_required?: boolean;
    owner: Person; productOwner: Person | null;
    created_at: string; submitted_at: string | null; approved_at: string | null;
    deprecated_at: string | null; deprecated_by: Person | null; deprecation_reason: string | null; sunset_date: string | null;
    retired_at: string | null; retired_by: Person | null;
  };
  submissions: { at: string; actor: Person | null }[];
  confluencePublished: { at: string; actor: Person | null }[];
  designReviews: { decision: string; reviewer: Person; comments: string | null; at: string }[];
  devRequests: {
    id: string; status: string; assignee: Person; assignedBy: Person; created_at: string;
    submissions: { at: string; actor: Person | null }[];
    reviews: { decision: string; reviewer: Person; comments: string | null; at: string }[];
    provisioning: { kind: 'FAILED' | 'SUCCEEDED' | 'RETRY'; at: string; actor: Person | null; detail?: string | null }[];
    failedStep: string | null;
    deployments: { environment: string; revision: string | null; proxy_name: string; deployed_at: string }[];
  }[];
  publications: {
    id: string; status: string; audience: string; version: string; requestedBy: Person; created_at: string;
    reviewedBy: Person | null; reviewed_at: string | null; review_comments: string | null;
  }[];
  onboardings: {
    id: string; org_name: string; app_name: string; status: string; requester: Person; created_at: string; updated_at: string;
    approvals: { step: string; status: string; assigned: Person | null; decidedBy: Person | null; comments: string | null; decided_at: string | null }[];
  }[];
  roleHolders: Partial<Record<Role, Person[]>>;
  now?: Date;
}

const STEP_LABEL: Record<string, string> = { GOVERNANCE: 'Governance', SECURITY: 'Security', PRODUCT_OWNER: 'Product owner' };
const STEP_ROLES: Record<string, Role[]> = { GOVERNANCE: ['APPROVER', 'SECURITY'], SECURITY: ['SECURITY'], PRODUCT_OWNER: ['PRODUCT_OWNER'] };
const AUDIENCE: Record<string, string> = { INTERNAL: 'internal developers', PUBLIC: 'public developers', BOTH: 'internal + public developers' };

const byTime = <T extends { at: string }>(list: T[]) => [...list].sort((a, b) => a.at.localeCompare(b.at));

export function buildJourney(f: JourneyFacts): Journey {
  const d = f.design;
  const now = f.now ?? new Date();
  const history: JourneyNode[] = [];   // things that happened (and open rework branches), shown in time order
  const open: JourneyNode[] = [];      // what is waiting now and the steps after it, shown after the history
  let seq = 0;
  const id = (p: string) => `${p}${++seq}`;
  const hist = (n: Omit<JourneyNode, 'id'>, prefix = 'n') => { const node = { id: id(prefix), ...n }; history.push(node); return node; };
  const next = (n: Omit<JourneyNode, 'id'>, prefix = 'p') => { const node = { id: id(prefix), ...n }; open.push(node); return node; };
  const holders = (...roles: Role[]) => {
    const seen = new Map<string, Person>();
    for (const r of roles) for (const p of f.roleHolders[r] ?? []) seen.set(p.id, p);
    return [...seen.values()];
  };
  const designLink = `/designs/${d.id}`;
  const secRequired = securityReviewRequired(d.consumer_type, d.data_classification);
  const dataRequired = !!d.data_review_required;

  // ---------------- Design (the trunk) ----------------
  const DL = 'design';
  const design = { lane: DL, laneLabel: 'Design', track: 'design' as const, link: designLink };
  hist({ ...design, state: 'done', title: 'Design drafted', actor: d.owner, role: 'DESIGNER', at: d.created_at });

  let submissions = f.submissions;
  if (!submissions.length && (d.submitted_at || f.designReviews.length))
    submissions = [{ at: d.submitted_at ?? f.designReviews[0]!.at, actor: d.owner }];

  type DesignEvent = { at: string; submit?: { actor: Person | null }; review?: JourneyFacts['designReviews'][number] };
  const designEvents: DesignEvent[] = byTime([
    ...submissions.map((s) => ({ at: s.at, submit: { actor: s.actor } })),
    ...f.designReviews.map((r) => ({ at: r.at, review: r })),
  ]);
  let designRework: JourneyNode | null = null;
  let reworks = 0;
  let lastSubmitAt: string | null = null;
  let approvalNode: JourneyNode | null = null;
  let securityState: 'NONE' | 'CLEARED' | 'CONCERNS' = 'NONE';
  let dataState: 'NONE' | 'CLEARED' | 'CONCERNS' = 'NONE';
  const designRework$ = (from: JourneyNode, at: string) => {
    designRework = hist({
      lane: `design-rework-${++reworks}`, laneLabel: 'Design rework', track: 'design', link: designLink,
      state: 'current', title: `Rework by ${d.owner.name}`, detail: 'Update the specification and resubmit it for review',
      actor: d.owner, role: 'DESIGNER', at, waitingOn: [d.owner], from: [from.id],
    });
  };
  for (const e of designEvents) {
    if (e.submit) {
      const rework = designRework as JourneyNode | null;
      hist({ ...design, state: 'done', title: rework ? 'Resubmitted for review' : 'Submitted for review', actor: e.submit.actor ?? d.owner, role: 'DESIGNER', at: e.at, from: rework ? [rework.id] : undefined });
      if (rework) { rework.state = 'done'; rework.title = `Reworked by ${d.owner.name}`; rework.detail = null; rework.waitingOn = undefined; }
      designRework = null;
      lastSubmitAt = e.at;
      securityState = 'NONE';
      dataState = 'NONE';
      continue;
    }
    const r = e.review!;
    const base = { ...design, actor: r.reviewer, at: e.at, detail: r.comments };
    if (r.decision === 'SECURITY_OK') { hist({ ...base, state: 'done', title: 'Security review: cleared', role: 'SECURITY' }); securityState = 'CLEARED'; }
    else if (r.decision === 'SECURITY_CONCERNS') { hist({ ...base, state: 'changes', title: 'Security review: concerns raised', role: 'SECURITY' }); securityState = 'CONCERNS'; }
    else if (r.decision === 'DATA_OK') { hist({ ...base, state: 'done', title: 'Data review: cleared', role: 'DATA' }); dataState = 'CLEARED'; }
    else if (r.decision === 'DATA_CONCERNS') { hist({ ...base, state: 'changes', title: 'Data review: concerns raised', role: 'DATA' }); dataState = 'CONCERNS'; }
    else if (r.decision === 'APPROVED') approvalNode = hist({ ...base, state: 'done', title: 'Design approved', role: 'APPROVER' });
    else if (r.decision === 'CHANGES_REQUESTED') designRework$(hist({ ...base, state: 'changes', title: 'Changes requested', role: 'APPROVER' }), e.at);
    else if (r.decision === 'REJECTED') hist({ ...base, state: 'rejected', title: 'Design rejected', role: 'APPROVER' });
  }
  const approved = ['APPROVED', 'DEPRECATED', 'RETIRED'].includes(d.status);
  if (approved && !approvalNode)
    approvalNode = hist({ ...design, state: 'done', title: 'Design approved', role: 'APPROVER', at: d.approved_at ?? d.created_at });
  const openDesignRework = designRework as JourneyNode | null;
  if (openDesignRework && d.status !== 'CHANGES_REQUESTED' && d.status !== 'DRAFT') {
    openDesignRework.state = 'done'; openDesignRework.waitingOn = undefined;
  }

  const approverReject = `Changes requested → back to ${d.owner.name} (designer) · Rejected → the design stops here`;
  const securityStep = (state: 'current' | 'pending', from?: string[]) => next({
    ...design, state, title: 'Security review', role: 'SECURITY', at: state === 'current' ? lastSubmitAt : null,
    waitingOn: state === 'current' ? holders('SECURITY') : undefined, from,
    detail: `Required for ${d.data_classification ?? 'INTERNAL'} data / ${d.consumer_type} consumers before the design can be approved`,
    onReject: `Concerns → the design reviewer asks ${d.owner.name} for changes`,
  });
  const dataStep = (state: 'current' | 'pending', from?: string[]) => next({
    ...design, state, title: 'Data review', role: 'DATA', at: state === 'current' ? lastSubmitAt : null,
    waitingOn: state === 'current' ? holders('DATA') : undefined, from,
    detail: `Required for ${d.data_classification ?? 'INTERNAL'} data (classification, catalogue terms, masking) before the design can be approved`,
    onReject: `Concerns → the design reviewer asks ${d.owner.name} for changes`,
  });
  const approvalStep = (state: 'current' | 'pending', detail?: string, from?: string[]) => next({
    ...design, state, title: 'Design approval', role: 'APPROVER', at: state === 'current' ? lastSubmitAt : null,
    waitingOn: state === 'current' ? holders('APPROVER') : undefined, detail, onReject: approverReject, from,
  });
  if (d.status === 'DRAFT') {
    next({ ...design, state: 'current', title: 'Submit the design for review', role: 'DESIGNER', at: d.created_at, waitingOn: [d.owner],
      detail: d.productOwner ? null : 'Choose a product owner first – it is required to submit' });
    if (secRequired) securityStep('pending');
    approvalStep('pending');
  } else if (d.status === 'SUBMITTED') {
    const secOpen = secRequired && securityState === 'NONE';
    const dataOpen = dataRequired && dataState === 'NONE';
    if (secOpen) securityStep('current');
    if (dataOpen) dataStep('current');
    if (secOpen || dataOpen) approvalStep('pending');
    else approvalStep('current', securityState === 'CONCERNS'
      ? 'Security raised concerns: request changes from the designer, or ask Security to review again'
      : dataState === 'CONCERNS' ? 'Data governance raised concerns: request changes from the designer, or ask DATA to review again' : undefined);
  } else if (d.status === 'CHANGES_REQUESTED') {
    const rework = openDesignRework ? [openDesignRework.id] : undefined;
    next({ ...design, state: 'pending', title: 'Resubmit for review', role: 'DESIGNER', from: rework });
    if (secRequired) securityStep('pending');
    approvalStep('pending');
  }

  // ---------------- Development (branch per development request) ----------------
  const build = approved && approvalNode ? approvalNode : null;
  let deployed = false;
  let devAssigned = f.devRequests.length > 0;
  let devReviewed = false;
  if (build) {
    const devs = [...f.devRequests].sort((a, b) => a.created_at.localeCompare(b.created_at));
    devs.forEach((r, i) => {
      const lane = `dev-${r.id}`;
      const dev = { lane, laneLabel: devs.length > 1 ? `Development ${i + 1}` : 'Development', track: 'development' as const, link: `/dev-requests/${r.id}` };
      const devReject = `Changes requested → back to ${r.assignee.name} (developer)`;
      const assigned = hist({ ...dev, state: 'done', title: `Developer assigned: ${r.assignee.name}`, actor: r.assignedBy, role: 'APPROVER', at: r.created_at, from: [build.id] });
      let rework: JourneyNode | null = null;
      let k = 0;
      let lastAt = assigned.at!;
      let lastSubmit: string | null = null;
      let failedNode: JourneyNode | null = null;
      const subs = r.submissions.length || !r.reviews.length ? r.submissions : [{ at: r.reviews[0]!.at, actor: r.assignee }];
      type DevEvent = { at: string; submit?: Person | null; review?: (typeof r.reviews)[number]; prov?: (typeof r.provisioning)[number] };
      const events: DevEvent[] = byTime([
        ...subs.map((s) => ({ at: s.at, submit: s.actor })),
        ...r.reviews.map((v) => ({ at: v.at, review: v })),
        ...r.provisioning.map((p) => ({ at: p.at, prov: p })),
      ]);
      let succeeded = false;
      for (const e of events) {
        lastAt = e.at;
        if (e.submit !== undefined) {
          const rw = rework as JourneyNode | null;
          hist({ ...dev, state: 'done', title: rw ? 'Resubmitted for development review' : 'Submitted for development review', actor: e.submit ?? r.assignee, role: 'DEVELOPER', at: e.at, from: rw ? [rw.id] : undefined });
          if (rw) { rw.state = 'done'; rw.title = `Reworked by ${r.assignee.name}`; rw.detail = null; rw.waitingOn = undefined; }
          rework = null;
          lastSubmit = e.at;
        } else if (e.review) {
          if (e.review.decision === 'APPROVED') { devReviewed = true; hist({ ...dev, state: 'done', title: 'Development review passed', actor: e.review.reviewer, role: 'REVIEWER', at: e.at, detail: e.review.comments }); }
          else {
            const asked = hist({ ...dev, state: 'changes', title: 'Changes requested in review', actor: e.review.reviewer, role: 'REVIEWER', at: e.at, detail: e.review.comments });
            rework = hist({ lane: `${lane}-rework-${++k}`, laneLabel: 'Development rework', track: 'development', link: dev.link,
              state: 'current', title: `Rework by ${r.assignee.name}`, detail: 'Fix the configuration and resubmit', actor: r.assignee,
              role: 'DEVELOPER', at: e.at, waitingOn: [r.assignee], from: [asked.id] });
          }
        } else if (e.prov) {
          if (e.prov.kind === 'FAILED') failedNode = hist({ ...dev, state: 'failed', title: 'Automated deployment failed', role: 'SYSTEM', at: e.at, detail: e.prov.detail ?? null });
          else if (e.prov.kind === 'RETRY') hist({ ...dev, state: 'done', title: 'Deployment retried', actor: e.prov.actor, at: e.at });
          else {
            succeeded = true;
            const dep = r.deployments[0];
            hist({ ...dev, state: 'done', title: `Deployed to ${dep?.environment ?? 'dev'}`, role: 'SYSTEM', at: e.at,
              detail: dep ? `Proxy ${dep.proxy_name}${dep.revision ? ` revision ${dep.revision}` : ''}` : null });
          }
        }
      }
      if (!succeeded && r.deployments.length) {
        const dep = r.deployments[0]!;
        hist({ ...dev, state: 'done', title: `Deployed to ${dep.environment}`, role: 'SYSTEM', at: dep.deployed_at, detail: `Proxy ${dep.proxy_name}${dep.revision ? ` revision ${dep.revision}` : ''}` });
        succeeded = true;
      }
      if (succeeded || r.status === 'DEPLOYED_DEV') deployed = true;
      const openRework = rework as JourneyNode | null;
      if (openRework && r.status !== 'CHANGES_REQUESTED') { openRework.state = 'done'; openRework.waitingOn = undefined; }

      const review = (state: 'current' | 'pending', from?: string[]) => next({ ...dev, state, title: 'Development review', role: 'REVIEWER',
        at: state === 'current' ? lastSubmit ?? lastAt : null, waitingOn: state === 'current' ? holders('REVIEWER') : undefined,
        detail: 'Mandatory checklist: security, policies, quotas, naming', onReject: devReject, from });
      const automation = (state: 'current' | 'pending') => next({ ...dev, state, title: state === 'current' ? 'Automated deployment running' : 'Automated deployment',
        role: 'SYSTEM', at: state === 'current' ? lastAt : null, detail: 'Apigee app and product, GitHub commit and pull request, Jenkins pipelines, deploy to dev' });
      if (d.status !== 'RETIRED') switch (r.status) {
        case 'ASSIGNED':
        case 'IN_PROGRESS':
          next({ ...dev, state: 'current', title: 'Build the proxy configuration and submit', role: 'DEVELOPER', at: lastAt, waitingOn: [r.assignee] });
          review('pending');
          automation('pending');
          break;
        case 'SUBMITTED':
          review('current');
          automation('pending');
          break;
        case 'CHANGES_REQUESTED':
          next({ ...dev, state: 'pending', title: 'Resubmit for development review', role: 'DEVELOPER', from: openRework ? [openRework.id] : undefined });
          review('pending');
          automation('pending');
          break;
        case 'APPROVED':
        case 'PROVISIONING':
          automation('current');
          break;
        case 'FAILED':
          if (!failedNode) failedNode = hist({ ...dev, state: 'failed', title: 'Automated deployment failed', role: 'SYSTEM', at: lastAt });
          next({ ...dev, state: 'current', title: 'Fix the cause and retry the deployment', role: 'DEVELOPER', at: failedNode.at,
            waitingOn: uniq([r.assignee, ...holders('REVIEWER')]),
            detail: `${r.failedStep ? `Failed step: ${r.failedStep}. ` : ''}The error and the external response are on the Provisioning tab; administrators were alerted. Retry repeats only the failed and later steps.` });
          break;
      }
    });
    if (!devs.length && d.status === 'APPROVED') {
      const dev = { lane: 'dev', laneLabel: 'Development', track: 'development' as const, link: designLink };
      next({ ...dev, state: 'current', title: 'Assign a developer', role: 'APPROVER', at: build.at, waitingOn: holders('APPROVER'), from: [build.id],
        detail: 'Design detail page → Assign to developer' });
      next({ ...dev, state: 'pending', title: 'Build the proxy configuration', role: 'DEVELOPER' });
      next({ ...dev, state: 'pending', title: 'Development review', role: 'REVIEWER' });
      next({ ...dev, state: 'pending', title: 'Automated deployment', role: 'SYSTEM' });
      devAssigned = false;
    }
  }

  // ---------------- Publishing to the developer portal ----------------
  let published = false;
  if (build) {
    const pub = { lane: 'publishing', laneLabel: 'Publishing', track: 'publishing' as const, link: '/publishing' };
    for (const c of f.confluencePublished)
      hist({ ...pub, state: 'done', title: 'Design pages published to Confluence', actor: c.actor, role: 'DESIGNER', at: c.at });
    const pubs = [...f.publications].sort((a, b) => a.created_at.localeCompare(b.created_at));
    let rework: JourneyNode | null = null;
    let k = 0;
    pubs.forEach((p, i) => {
      const rw = rework as JourneyNode | null;
      hist({ ...pub, state: 'done', title: `Publishing requested (${AUDIENCE[p.audience] ?? p.audience})`, actor: p.requestedBy, role: 'DESIGNER', at: p.created_at,
        from: rw ? [rw.id] : undefined });
      if (rw) { rw.state = 'done'; rw.title = `Reworked by ${rw.actor?.name ?? 'the designer'}`; rw.detail = null; rw.waitingOn = undefined; }
      rework = null;
      const at = p.reviewed_at ?? p.created_at;
      if (p.status === 'APPROVED' || (p.status === 'SUPERSEDED' && p.reviewedBy)) {
        published = published || p.status === 'APPROVED';
        hist({ ...pub, state: 'done', title: 'Published to the developer portal', actor: p.reviewedBy, role: 'PUBLISHER', at, detail: p.review_comments });
        if (p.status === 'SUPERSEDED') hist({ ...pub, state: 'done', title: 'Replaced by a newer version in the catalog', role: 'SYSTEM', at });
      } else if (p.status === 'REJECTED') {
        const rej = hist({ ...pub, state: 'rejected', title: 'Publishing rejected', actor: p.reviewedBy, role: 'PUBLISHER', at, detail: p.review_comments });
        const latest = i === pubs.length - 1;
        rework = hist({ lane: `publishing-rework-${++k}`, laneLabel: 'Publishing rework', track: 'publishing', link: '/publishing',
          state: latest ? 'current' : 'done', title: latest ? `Fix and request again: ${p.requestedBy.name}` : `Reworked by ${p.requestedBy.name}`,
          detail: latest ? 'Address the publisher’s comments, then request publishing again' : null, actor: p.requestedBy, role: 'DESIGNER',
          at, waitingOn: latest ? [p.requestedBy] : undefined, from: [rej.id] });
      } else if (p.status === 'PENDING') {
        next({ ...pub, state: 'current', title: 'Publisher approval', role: 'PUBLISHER', at: p.created_at, waitingOn: holders('PUBLISHER'),
          detail: `Listing for ${AUDIENCE[p.audience] ?? p.audience}`, onReject: `Rejected → back to ${p.requestedBy.name} to fix and request again` });
      }
    });
    const pending = pubs.some((p) => p.status === 'PENDING');
    const openRework = rework as JourneyNode | null;
    if (!published && !pending && d.status === 'APPROVED') {
      next({ ...pub, state: openRework ? 'pending' : 'current', title: openRework ? 'Request publishing again' : 'Request publishing to the developer portal',
        role: 'DESIGNER', at: openRework ? null : build.at, waitingOn: openRework ? undefined : [d.owner], from: openRework ? [openRework.id] : undefined,
        detail: openRework ? null : 'API Publishing → choose the audience (internal, public or both)' });
      next({ ...pub, state: 'pending', title: 'Publisher approval', role: 'PUBLISHER' });
    }
  }

  // ---------------- Consumers (branch per onboarding request) ----------------
  let consumerLive = false;
  const consumerNodes: { forkAt: string; first: JourneyNode }[] = [];
  if (build) {
    for (const o of [...f.onboardings].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      const c = { lane: `onb-${o.id}`, laneLabel: `Consumer: ${o.org_name}`, track: 'consumers' as const, link: `/onboarding/${o.id}` };
      const first = hist({ ...c, state: 'done', title: `Access requested: ${o.org_name} · ${o.app_name}`, actor: o.requester, role: 'CONSUMER', at: o.created_at });
      consumerNodes.push({ forkAt: o.created_at, first });
      const decided = o.approvals.filter((a) => a.status !== 'PENDING' && a.decided_at).sort((a, b) => a.decided_at!.localeCompare(b.decided_at!));
      for (const a of decided)
        hist({ ...c, state: a.status === 'APPROVED' ? 'done' : 'rejected', title: `${STEP_LABEL[a.step] ?? a.step} ${a.status === 'APPROVED' ? 'approved' : 'rejected'}`,
          actor: a.decidedBy, role: STEP_ROLES[a.step]?.[0] ?? 'APPROVER', at: a.decided_at, detail: a.comments });
      const reqReject = `Rejected → the request is closed; ${o.requester.name} can submit a new one`;
      if (o.status === 'SUBMITTED') {
        for (const a of o.approvals.filter((x) => x.status === 'PENDING'))
          next({ ...c, state: 'current', title: `${STEP_LABEL[a.step] ?? a.step} approval`, role: STEP_ROLES[a.step]?.[0] ?? 'APPROVER', at: o.created_at,
            waitingOn: a.assigned ? [a.assigned] : holders(...(STEP_ROLES[a.step] ?? ['APPROVER'])), onReject: reqReject });
        next({ ...c, state: 'pending', title: 'App and credentials created', role: 'SYSTEM' });
      } else if (o.status === 'APPROVED' || o.status === 'PROVISIONING') {
        next({ ...c, state: 'current', title: 'Creating the app and credentials', role: 'SYSTEM', at: o.updated_at });
      } else if (o.status === 'FAILED') {
        hist({ ...c, state: 'failed', title: 'Creating the app failed', role: 'SYSTEM', at: o.updated_at });
        next({ ...c, state: 'current', title: 'Fix the cause and retry', role: 'SECURITY', at: o.updated_at, waitingOn: holders('SECURITY', 'APPROVER'),
          detail: 'The onboarding request shows the failed step and the error' });
      } else if (o.status === 'ACTIVE') {
        consumerLive = true;
        hist({ ...c, state: 'done', title: 'Credentials issued – consumer is live', role: 'SYSTEM', at: o.updated_at });
      } else if (o.status === 'REJECTED' && !decided.some((a) => a.status === 'REJECTED')) {
        hist({ ...c, state: 'rejected', title: 'Access request rejected', role: 'APPROVER', at: o.updated_at });
      }
    }
    if (!f.onboardings.length && deployed && published && d.status === 'APPROVED')
      next({ lane: 'consumers', laneLabel: 'Consumers', track: 'consumers', state: 'pending', title: 'First consumer requests access', role: 'CONSUMER', link: '/catalog',
        detail: 'Consumers find the API in the catalog and request access (Onboarding)' });
  }

  // ---------------- Deprecation and retirement (trunk) ----------------
  if (d.deprecated_at) {
    hist({ ...design, state: 'done', title: `Deprecated${d.sunset_date ? ` – sunset ${d.sunset_date}` : ''}`, actor: d.deprecated_by, role: 'PRODUCT_OWNER', at: d.deprecated_at, detail: d.deprecation_reason });
  }
  if (d.status === 'DEPRECATED') {
    const due = !d.sunset_date || new Date(`${d.sunset_date}T00:00:00Z`) <= now;
    next({ ...design, state: due ? 'current' : 'pending', title: due ? 'Retire the API (sunset date reached)' : `Retire after the sunset date (${d.sunset_date})`,
      role: 'PRODUCT_OWNER', at: due ? d.sunset_date ?? d.deprecated_at : null,
      waitingOn: due ? (d.productOwner ? [d.productOwner] : holders('PRODUCT_OWNER')) : undefined });
  }
  if (d.retired_at || d.status === 'RETIRED')
    hist({ ...design, state: 'done', title: 'Retired', actor: d.retired_by, role: 'PRODUCT_OWNER', at: d.retired_at ?? d.deprecated_at ?? d.created_at });

  // ---------------- Order and wiring ----------------
  const ordered = history.map((n, i) => ({ n, i })).sort((a, b) => (a.n.at ?? '').localeCompare(b.n.at ?? '') || a.i - b.i).map((x) => x.n);
  // A consumer branch forks off the latest development / publishing step before the request (or the approval).
  for (const { forkAt, first } of consumerNodes) {
    const parent = [...ordered].reverse().find((n) => (n.track === 'development' || n.track === 'publishing') && (n.at ?? '') <= forkAt
      && !n.lane.includes('rework')) ?? build;
    if (parent) first.from = [parent.id];
  }
  const nodes = [...ordered, ...open];
  // The publishing branch forks off the approval at whichever of its steps comes first once sorted by time.
  const firstPublishing = nodes.find((n) => n.lane === 'publishing');
  if (build && firstPublishing && !firstPublishing.from) firstPublishing.from = [build.id];
  // "First consumer requests access" (no consumers yet) hangs off the last development / publishing step.
  const awaitingConsumer = open.find((n) => n.lane === 'consumers');
  if (awaitingConsumer) {
    const parent = [...ordered].reverse().find((n) => (n.track === 'development' || n.track === 'publishing') && !n.lane.includes('rework')) ?? build;
    if (parent) awaitingConsumer.from = [parent.id];
  }

  // ---------------- Summary ----------------
  const waiting: WaitingItem[] = nodes.filter((n) => n.state === 'current').map((n) => ({
    nodeId: n.id, track: n.track, title: n.title, role: n.role, people: n.waitingOn ?? [], since: n.at ?? null, link: n.link, onReject: n.onReject,
    kind: n.role === 'SYSTEM' ? 'automation' : n.lane.includes('rework') ? 'rework' : /retry/i.test(n.title) ? 'failure' : 'action',
  }));
  const milestones: Milestone[] = [
    { key: 'drafted', label: 'Drafted', done: true },
    { key: 'submitted', label: 'Submitted', done: submissions.length > 0 },
    ...(secRequired ? [{ key: 'security', label: 'Security cleared', done: approved || securityState === 'CLEARED' }] : []),
    { key: 'approved', label: 'Design approved', done: approved },
    { key: 'assigned', label: 'Developer assigned', done: approved && devAssigned },
    { key: 'reviewed', label: 'Development reviewed', done: devReviewed || deployed },
    { key: 'deployed', label: 'Deployed', done: deployed },
    { key: 'published', label: 'Published', done: published },
    { key: 'consumer', label: 'First consumer live', done: consumerLive },
  ];
  const phase: Phase = d.status === 'REJECTED' ? 'REJECTED' : d.status === 'RETIRED' ? 'RETIRED' : d.status === 'DEPRECATED' ? 'DEPRECATED'
    : !approved ? 'DESIGN' : deployed && published ? 'LIVE' : 'BUILD';
  const people = (w: WaitingItem) => (w.people.length === 1 ? ` – ${w.people[0]!.name}` : '');
  const headline = phase === 'REJECTED' ? 'Design rejected'
    : phase === 'RETIRED' ? 'Retired'
    : waiting.length ? `${waiting[0]!.title}${people(waiting[0]!)}${waiting.length > 1 ? ` (+${waiting.length - 1} more)` : ''}`
    : phase === 'LIVE' ? 'Live – nothing waiting'
    : 'Nothing waiting';
  const updatedAt = ordered.reduce((m, n) => ((n.at ?? '') > m ? n.at! : m), d.created_at);

  return {
    designId: d.id, title: d.title, name: d.name, version: d.version, status: d.status, owner: d.owner,
    phase, headline, blocked: waiting.some((w) => w.kind === 'rework' || w.kind === 'failure'),
    milestones, waiting, nodes, updatedAt,
  };
}

function uniq(list: Person[]) {
  return [...new Map(list.map((p) => [p.id, p])).values()];
}
