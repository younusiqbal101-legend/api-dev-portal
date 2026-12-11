import { BadRequest, Conflict, Forbidden, GovernanceViolation, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser, DesignStatus } from '../../types/domain';
import { parseSpec } from '../governance/ruleEngine';
import { lintWithActiveRuleset } from '../governance/governance.service';
import { summarizeSpec } from './specParser';
import { designsRepo } from './designs.repository';
import { confluenceService } from '../confluence/confluence.service';
import { devRequestsRepo } from '../devrequests/devRequests.repository';
import { notify, notifyRole } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { logger } from '../../common/logger';
import { query } from '../../db/pool';
import { DevRequestConfig } from '../devrequests/devRequest.schema';
import { publicationsService } from '../publications/publications.service';
import type { Audience } from '../publications/publication.rules';
import { normalizeClassification, securityReviewRequired } from '../onboarding/approval.rules';
import { queryOne } from '../../db/pool';

/** Where an approved API can be published. */
export const PUBLISH_TARGETS = ['DEV_PORTAL', 'CONFLUENCE'] as const;
export type PublishTarget = (typeof PUBLISH_TARGETS)[number];

/** Parse + lint. Throws 422 (blocks upload) if any error-severity violation exists. */
async function governSpec(specText: string) {
  let parsed;
  try {
    parsed = parseSpec(specText);
  } catch (e: any) {
    throw GovernanceViolation(e.report);
  }
  const report = await lintWithActiveRuleset(parsed.doc);
  if (!report.valid) throw GovernanceViolation(report);
  return { doc: parsed.doc, report, summary: summarizeSpec(parsed.doc) };
}

const EDITABLE: DesignStatus[] = ['DRAFT', 'CHANGES_REQUESTED'];

/** Security review state of a design (RG03 / RG07): required for confidential, restricted and partner / external APIs. */
async function securityReviewState(d: { id: string; consumer_type: string; data_classification: string | null; status: string; submitted_at: string | null }) {
  const required = securityReviewRequired(d.consumer_type, d.data_classification);
  const current = d.status === 'DRAFT' ? null : await designsRepo.currentSecurityReview(d.id, d.submitted_at);
  const status = !required ? 'NOT_REQUIRED' : !current ? 'PENDING' : current.decision === 'SECURITY_OK' ? 'CLEARED' : 'CONCERNS';
  return { required, status, dpoRequired: normalizeClassification(d.data_classification) === 'RESTRICTED', review: current };
}

export const designsService = {
  list: designsRepo.list,

  async get(id: string) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    return {
      ...d,
      reviews: await designsRepo.reviews(id),
      devRequests: await devRequestsRepo.listByDesign(id),
      publications: await publicationsService.forDesign(id),
      security_review: await securityReviewState(d),
    };
  },

  async create(specText: string, user: AuthUser) {
    const { doc, report, summary } = await governSpec(specText);
    if (await designsRepo.findByNameVersion(summary.name, summary.version))
      throw Conflict(`API ${summary.name} version ${summary.version} already exists – bump info.version or edit the existing design`);
    const row = await designsRepo.insert({
      name: summary.name,
      version: summary.version,
      title: summary.title,
      description: summary.description ?? null,
      domain: summary.domain ?? null,
      consumer_type: summary.consumerType,
      data_classification: summary.dataClassification ?? null,
      spec_yaml: specText,
      spec_json: doc,
      resources: summary.resources,
      lint_report: report,
      ruleset_id: report.rulesetId ?? null,
      owner_id: user.id,
    });
    await audit(user.id, 'DESIGN_CREATED', 'design', row!.id, { name: summary.name, version: summary.version });
    return row;
  },

  async updateSpec(id: string, specText: string, user: AuthUser) {
    const existing = await designsRepo.get(id);
    if (!existing) throw NotFound('API design');
    if (existing.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the design owner can edit');
    if (!EDITABLE.includes(existing.status)) throw InvalidState(`Design in status ${existing.status} cannot be edited`);
    const { doc, report, summary } = await governSpec(specText);
    if (summary.name !== existing.name || summary.version !== existing.version)
      throw BadRequest('apiName and info.version cannot change on an existing design; create a new design for a new version');
    const row = await designsRepo.updateSpec(id, {
      title: summary.title,
      description: summary.description ?? null,
      domain: summary.domain ?? null,
      consumer_type: summary.consumerType,
      data_classification: summary.dataClassification ?? null,
      spec_yaml: specText,
      spec_json: doc,
      resources: summary.resources,
      lint_report: report,
      ruleset_id: report.rulesetId ?? null,
    });
    await audit(user.id, 'DESIGN_UPDATED', 'design', id);
    return row;
  },

  /**
   * Submit for design-governance review. No Confluence pages are created here any more: the reviewer uses the
   * Confluence preview, and pages are created only when the approved API is published to Confluence.
   */
  async submit(id: string, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the design owner can submit');
    if (!EDITABLE.includes(d.status)) throw InvalidState(`Design in status ${d.status} cannot be submitted`);
    if (!d.product_owner_id) throw BadRequest('Choose the product owner of this API before you submit it for review');
    // Re-lint: the active ruleset may have changed since the upload.
    const report = await lintWithActiveRuleset(d.spec_json);
    if (!report.valid) throw GovernanceViolation(report);
    const row = await designsRepo.setStatus(id, 'SUBMITTED');
    await audit(user.id, 'DESIGN_SUBMITTED', 'design', id);
    await notifyRole('APPROVER', `Design review: ${d.title} v${d.version}`, `${user.name} submitted an API design for review.`, `/designs/${id}`);
    if (securityReviewRequired(d.consumer_type, d.data_classification))
      await notifyRole(
        'SECURITY',
        `Security review: ${d.title} v${d.version}`,
        `${d.data_classification ?? 'INTERNAL'} data, ${d.consumer_type} consumers – the design reviewer needs your security review before approving.`,
        `/designs/${id}`,
      );
    await notify(d.product_owner_id, `Design submitted: ${d.title} v${d.version}`, 'An API you own was submitted for design review.', `/designs/${id}`);
    return row;
  },

  async review(id: string, decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED', comments: string | undefined, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.status !== 'SUBMITTED') throw InvalidState('Only submitted designs can be reviewed');
    if (d.owner_id === user.id) throw Forbidden('Segregation of duties: you cannot review your own design');
    if (decision !== 'APPROVED' && !comments) throw BadRequest('Comments are mandatory when requesting changes or rejecting');
    if (decision === 'APPROVED') {
      const sec = await securityReviewState(d);
      if (sec.status === 'PENDING') throw InvalidState('Security must review this API (confidential / restricted data or partner consumers) before it can be approved');
      if (sec.status === 'CONCERNS') throw InvalidState('Security raised concerns about this API – request changes, or ask Security to review it again');
    }
    await designsRepo.addReview(id, user.id, decision, comments);
    const row = await designsRepo.setStatus(id, decision, user.id);
    await audit(user.id, `DESIGN_${decision}`, 'design', id, { comments });
    await notify(d.owner_id, `Design ${decision.replace('_', ' ').toLowerCase()}: ${d.title}`, comments ?? 'Your API design was approved.', `/designs/${id}`);
    return row;
  },

  /** Security's review of a submitted design (RG07). It does not decide G1; the design reviewer does. */
  async securityReview(id: string, decision: 'SECURITY_OK' | 'SECURITY_CONCERNS', comments: string | undefined, dpoReference: string | undefined, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.status !== 'SUBMITTED') throw InvalidState('Only submitted designs can get a security review');
    if (d.owner_id === user.id) throw Forbidden('Segregation of duties: you cannot review your own design');
    if (decision === 'SECURITY_CONCERNS' && !comments) throw BadRequest('Describe the security concerns');
    const ref = dpoReference?.trim();
    if (decision === 'SECURITY_OK' && normalizeClassification(d.data_classification) === 'RESTRICTED' && !ref)
      throw BadRequest('Restricted data: enter the reference of the DPO agreement before clearing this API');
    await designsRepo.addReview(id, user.id, decision, comments, ref);
    await audit(user.id, `DESIGN_${decision}`, 'design', id, { comments, dpoReference: ref });
    const text = decision === 'SECURITY_OK' ? 'Security cleared this API for design approval.' : `Security concerns: ${comments}`;
    await notifyRole('APPROVER', `Security review done: ${d.title} v${d.version}`, text, `/designs/${id}`);
    await notify(d.owner_id, `Security review: ${d.title} v${d.version}`, text, `/designs/${id}`);
    return this.get(id);
  },

  /** The designer (or the design reviewer) sets the product owner who is accountable for the API (RG01). */
  async setProductOwner(id: string, productOwnerId: string, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    const reviewer = hasRole(user, 'APPROVER');
    if (!reviewer && d.owner_id !== user.id) throw Forbidden('Only the designer who owns this API or a design reviewer can set its product owner');
    if (!reviewer && ![...EDITABLE, 'SUBMITTED'].includes(d.status)) throw InvalidState('Ask a design reviewer to change the product owner of an approved API');
    const po = await queryOne('SELECT id, name FROM users WHERE id=$1 AND active AND $2 = ANY(roles)', [productOwnerId, 'PRODUCT_OWNER']);
    if (!po) throw BadRequest('Choose an active user with the PRODUCT_OWNER role');
    await designsRepo.setProductOwner(id, productOwnerId);
    await audit(user.id, 'DESIGN_PRODUCT_OWNER_SET', 'design', id, { productOwnerId });
    if (productOwnerId !== d.product_owner_id)
      await notify(productOwnerId, `You are the product owner of ${d.title} v${d.version}`, `${user.name} named you the product owner of this API.`, `/designs/${id}`);
    return this.get(id);
  },

  /** Design governance assigns an approved design to a developer -> creates a development request. */
  async assign(id: string, input: { assigneeId: string; dueDate?: string; notes?: string }, user: AuthUser) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.status !== 'APPROVED') throw InvalidState('Only approved designs can be assigned for development');
    const req = await devRequestsRepo.insert({ design_id: id, assignee_id: input.assigneeId, assigned_by: user.id, due_date: input.dueDate, notes: input.notes });
    await audit(user.id, 'DEV_REQUEST_ASSIGNED', 'dev_request', req!.id, { designId: id, assigneeId: input.assigneeId });
    await notify(input.assigneeId, `New development request: ${d.title} v${d.version}`, input.notes ?? 'An approved API design has been assigned to you.', `/dev-requests/${req!.id}`);
    return req;
  },

  /**
   * Publish an approved API. CONFLUENCE creates (or refreshes) its Confluence pages straight away. DEV_PORTAL creates a
   * publishing request for the chosen audience: the API appears in the API Catalog only after a PUBLISHER approves it.
   */
  async publish(id: string, targets: PublishTarget[], user: AuthUser, audience?: Audience) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    if (d.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the designer who owns this API (or an admin) can publish it');
    if (d.status !== 'APPROVED') throw InvalidState('Only approved APIs can be published');
    const wanted = [...new Set(targets)];
    if (!wanted.length) throw BadRequest('Choose where to publish: developer portal, Confluence or both');
    if (wanted.includes('DEV_PORTAL') && !audience) throw BadRequest('Choose the audience for the developer portal: internal, public or both');

    // developer portal: request first, so a guideline violation or an open request stops before anything is created
    const publication = wanted.includes('DEV_PORTAL') ? await publicationsService.requestFromDesign(id, audience!, undefined, user) : null;

    if (wanted.includes('CONFLUENCE')) {
      // include development details when the API has already been built
      const [dev] = await query(
        `SELECT r.config FROM api_deployments p JOIN dev_requests r ON r.id = p.dev_request_id WHERE p.design_id=$1 ORDER BY p.deployed_at DESC LIMIT 1`,
        [id],
      );
      const cfg = dev ? DevRequestConfig.safeParse(dev.config) : undefined;
      try {
        const pages = await confluenceService.publishDesignPages(summarizeSpec(d.spec_json), cfg?.success ? cfg.data : undefined, d.confluence);
        await designsRepo.setConfluence(id, pages);
      } catch (e: any) {
        logger.error({ e, designId: id }, 'confluence publish failed');
        throw BadRequest(`Confluence page generation failed: ${e.message}`);
      }
    }
    // DEV_PORTAL is added to published_targets when the publisher approves the request
    const row = wanted.includes('CONFLUENCE') ? await designsRepo.addPublishedTargets(id, ['CONFLUENCE'], user.id) : d;
    await audit(user.id, 'DESIGN_PUBLISHED', 'design', id, { targets: wanted, audience });
    return { ...row, publicationRequest: publication };
  },

  async confluencePreview(id: string) {
    const d = await designsRepo.get(id);
    if (!d) throw NotFound('API design');
    return confluenceService.renderDesignPages(summarizeSpec(d.spec_json));
  },
};
