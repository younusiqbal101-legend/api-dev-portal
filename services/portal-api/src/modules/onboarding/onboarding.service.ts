import { z } from 'zod';
import { visibleAudiences } from '../publications/publication.rules';
import { BadRequest, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { query, queryOne } from '../../db/pool';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { inspectClientCert } from './certificate';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { notify, notifyRole } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { ApprovalRow, requiredApprovals, stepForUser } from './approval.rules';

const httpsUrl = z.string().url().refine((u) => u.startsWith('https://'), 'Must be https');

export const OnboardingInput = z
  .object({
    orgName: z.string().min(2).max(100),
    consumerType: z.enum(['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP']),
    contact: z.object({ firstName: z.string().min(1), lastName: z.string().min(1), email: z.string().email(), phone: z.string().optional() }),
    appName: z.string().regex(/^[a-z][a-z0-9-]{2,62}$/, 'lowercase kebab-case'),
    requestedProducts: z.array(z.string()).min(1, 'Select at least one API'),
    environment: z.enum(['sandbox', 'dev']).default('sandbox'),
    callbackUrls: z.array(httpsUrl).default([]),
    allowedOrigins: z.array(httpsUrl).default([]),
    ipAllowlist: z.array(z.string().regex(/^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/, 'IPv4 CIDR')).default([]),
    mtlsCertPem: z.string().optional(),
    justification: z.string().min(10).max(2000),
  })
  .superRefine((v, ctx) => {
    if (['EXTERNAL', 'PARTNER'].includes(v.consumerType) && !v.mtlsCertPem)
      ctx.addIssue({ code: 'custom', path: ['mtlsCertPem'], message: 'External / partner consumers must provide a client certificate for mTLS (OAuth 2.0 client credentials + mTLS)' });
    if (v.consumerType === 'BROWSER_APP') {
      if (!v.callbackUrls.length) ctx.addIssue({ code: 'custom', path: ['callbackUrls'], message: 'Browser / mobile apps need at least one https redirect URI (Authorization Code + PKCE)' });
      if (!v.allowedOrigins.length) ctx.addIssue({ code: 'custom', path: ['allowedOrigins'], message: 'Browser apps need allowed CORS origins' });
    }
  });
export type OnboardingInput = z.infer<typeof OnboardingInput>;

async function mustGet(id: string) {
  const r = await queryOne('SELECT o.*, u.name AS requester_name, u.email AS requester_email FROM onboarding_requests o JOIN users u ON u.id=o.requester_id WHERE o.id=$1', [id]);
  if (!r) throw NotFound('Onboarding request');
  return r;
}

/** Approval rows of a request; a waiting request without any (e.g. restored from an older backup) gets the standard review. */
async function approvalsFor(r: { id: string; status: string }) {
  const sql = `SELECT a.*, u.name AS decided_by_name, o.name AS assigned_user_name FROM onboarding_approvals a
     LEFT JOIN users u ON u.id = a.decided_by LEFT JOIN users o ON o.id = a.assigned_user_id
     WHERE a.onboarding_id = $1 ORDER BY a.created_at, a.step`;
  let rows = await query(sql, [r.id]);
  if (!rows.length && r.status === 'SUBMITTED') {
    await query(`INSERT INTO onboarding_approvals(onboarding_id, step) VALUES ($1, 'GOVERNANCE')`, [r.id]);
    rows = await query(sql, [r.id]);
  }
  return rows as (ApprovalRow & Record<string, any>)[];
}

/** Product owners see the requests they have (or had) to approve. */
const isProductOwnerOf = (approvals: ApprovalRow[], user: AuthUser) =>
  hasRole(user, 'PRODUCT_OWNER') && approvals.some((a) => a.step === 'PRODUCT_OWNER' && (a.assigned_user_id === user.id || !a.assigned_user_id || a.decided_by === user.id));

export const onboardingService = {
  /** Products that can be requested = products deployed through the portal. */
  /** API products a user can request: deployed APIs with a publisher-approved spec on the developer portal for their audience. */
  async availableProducts(user: AuthUser) {
    return query(
      `SELECT DISTINCT ON (p.product_name) p.product_name AS name, d.title, d.version, d.consumer_type, d.id AS design_id, p.environment,
              d.status AS lifecycle_status, d.sunset_date
       FROM api_deployments p JOIN api_designs d ON d.id=p.design_id
       WHERE p.product_name IS NOT NULL AND d.status <> 'RETIRED'
         AND EXISTS (SELECT 1 FROM api_publications pb WHERE pb.design_id = d.id AND pb.status = 'APPROVED' AND pb.audience = ANY($1))
       ORDER BY p.product_name, p.deployed_at DESC`,
      [visibleAudiences(user.roles)],
    );
  },

  async create(input: OnboardingInput, user: AuthUser) {
    const products = new Set((await this.availableProducts(user)).map((p: any) => p.name));
    const unknown = input.requestedProducts.filter((p) => !products.has(p));
    if (unknown.length) throw BadRequest(`Unknown API products: ${unknown.join(', ')}`);
    const cert = input.mtlsCertPem ? inspectClientCert(input.mtlsCertPem) : null;
    // classification and product owner of each requested API decide who approves (RG07 / RG10)
    const infos = await query(
      `SELECT DISTINCT ON (p.product_name) p.product_name, d.data_classification, d.product_owner_id
       FROM api_deployments p JOIN api_designs d ON d.id = p.design_id WHERE p.product_name = ANY($1)
       ORDER BY p.product_name, p.deployed_at DESC`,
      [input.requestedProducts],
    );
    const plan = requiredApprovals(
      input.consumerType,
      infos.map((i: any) => ({ productName: i.product_name, classification: i.data_classification, productOwnerId: i.product_owner_id })),
    );
    const row = await queryOne(
      `INSERT INTO onboarding_requests(requester_id, org_name, consumer_type, contact, app_name, requested_products, environment,
         callback_urls, allowed_origins, ip_allowlist, mtls_cert_pem, cert_fingerprint, cert_subject, cert_not_after, justification,
         data_classification, dpo_required)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id, status`,
      [user.id, input.orgName, input.consumerType, input.contact, input.appName, input.requestedProducts, input.environment, input.callbackUrls,
       input.allowedOrigins, input.ipAllowlist, input.mtlsCertPem ?? null, cert?.fingerprint256 ?? null, cert?.subject ?? null, cert?.validTo ?? null, input.justification,
       plan.classification, plan.dpoRequired],
    );
    const id = row!.id;
    for (const a of plan.approvals)
      await query('INSERT INTO onboarding_approvals(onboarding_id, step, product_names, assigned_user_id) VALUES ($1,$2,$3,$4)', [id, a.step, a.productNames, a.assignedUserId]);
    await audit(user.id, 'ONBOARDING_SUBMITTED', 'onboarding', id, { classification: plan.classification, approvals: plan.approvals.map((a) => a.step) });
    const title = `Approve onboarding: ${input.orgName}`;
    const body = `${input.consumerType} consumer requests ${input.requestedProducts.join(', ')} (${plan.classification} data)`;
    for (const a of plan.approvals) {
      if (a.step === 'PRODUCT_OWNER') {
        if (a.assignedUserId) await notify(a.assignedUserId, title, `${body}. You are the product owner of ${a.productNames.join(', ')}.`, `/onboarding/${id}`);
        else await notifyRole('PRODUCT_OWNER', title, body, `/onboarding/${id}`);
      } else await notifyRole('SECURITY', title, plan.dpoRequired ? `${body}. Restricted data: confirm the DPO approval and the contract.` : body, `/onboarding/${id}`);
    }
    return row;
  },

  /** Requesters see their own requests, Security / design approvers all, product owners the ones they approve. */
  async list(user: AuthUser) {
    const all = hasRole(user, 'SECURITY', 'APPROVER');
    const rows = await query(
      `SELECT o.id, o.org_name, o.consumer_type, o.app_name, o.requested_products, o.environment, o.status, o.data_classification,
              o.requester_id, o.created_at
       FROM onboarding_requests o
       WHERE $1 OR o.requester_id = $2
          OR ($3 AND EXISTS (SELECT 1 FROM onboarding_approvals a WHERE a.onboarding_id = o.id AND a.step = 'PRODUCT_OWNER'
                              AND (a.assigned_user_id = $2 OR a.assigned_user_id IS NULL OR a.decided_by = $2)))
       ORDER BY o.created_at DESC`,
      [all, user.id, hasRole(user, 'PRODUCT_OWNER')],
    );
    const ids = rows.filter((r: any) => r.status === 'SUBMITTED').map((r: any) => r.id);
    const approvals = ids.length ? await query('SELECT * FROM onboarding_approvals WHERE onboarding_id = ANY($1)', [ids]) : [];
    return rows.map(({ requester_id, ...r }: any) => {
      const mine = approvals.filter((a: any) => a.onboarding_id === r.id);
      return {
        ...r,
        pending_steps: [...new Set(mine.filter((a: any) => a.status === 'PENDING').map((a: any) => a.step))],
        awaiting_me: r.status === 'SUBMITTED' && !!stepForUser(user, requester_id, mine),
      };
    });
  },

  async get(id: string, user: AuthUser) {
    const r = await mustGet(id);
    const approvals = await approvalsFor(r);
    if (r.requester_id !== user.id && !hasRole(user, 'SECURITY', 'APPROVER') && !isProductOwnerOf(approvals, user)) throw Forbidden();
    const creds = await query('SELECT id, app_name, environment, client_id, api_products, status, created_at FROM consumer_credentials WHERE source_id=$1', [id]);
    const my = r.status === 'SUBMITTED' ? stepForUser(user, r.requester_id, approvals) : null;
    return { ...r, mtls_cert_pem: undefined, credentials: creds, provisioning: await latestRunFor(id), approvals, my_step: my?.step ?? null };
  },

  /**
   * One approver decides their step. A rejection rejects the request; the request is approved – and provisioning starts –
   * when every required step is approved.
   */
  async review(id: string, decision: 'APPROVED' | 'REJECTED', comments: string | undefined, user: AuthUser, dpo?: { confirmed?: boolean; reference?: string }) {
    const r = await mustGet(id);
    if (r.status !== 'SUBMITTED') throw InvalidState('Only submitted requests can be reviewed');
    if (r.requester_id === user.id) throw Forbidden('Segregation of duties: you cannot approve your own request');
    const approvals = await approvalsFor(r);
    const mine = stepForUser(user, r.requester_id, approvals);
    if (!mine)
      throw Forbidden(
        approvals.some((a) => a.decided_by === user.id)
          ? 'Segregation of duties: you have already decided one approval step of this request'
          : 'There is no approval step waiting for you on this request',
      );
    if (decision === 'REJECTED' && !comments) throw BadRequest('Comments are mandatory when rejecting');
    const dpoReference = dpo?.reference?.trim();
    if (decision === 'APPROVED' && mine.step === 'SECURITY' && r.dpo_required && !(dpo?.confirmed && dpoReference))
      throw BadRequest('Restricted data: confirm the DPO approval and the contract, and enter their reference');
    await query(
      `UPDATE onboarding_approvals SET status=$2, decided_by=$3, comments=$4, dpo_reference=$5, decided_at=now() WHERE id = ANY($1)`,
      [mine.ids, decision, user.id, comments ?? null, mine.step === 'SECURITY' ? dpoReference ?? null : null],
    );
    await audit(user.id, `ONBOARDING_${mine.step}_${decision}`, 'onboarding', id, { comments, dpoReference });
    const waiting = decision === 'APPROVED' && approvals.some((a) => a.status === 'PENDING' && !mine.ids.includes(a.id));
    if (waiting) return this.get(id, user);
    await query('UPDATE onboarding_requests SET status=$2, reviewer_id=$3, review_comments=$4, updated_at=now() WHERE id=$1', [id, decision, user.id, comments ?? null]);
    await audit(user.id, `ONBOARDING_${decision}`, 'onboarding', id, { comments });
    if (decision === 'REJECTED') {
      await notify(r.requester_id, `Onboarding rejected: ${r.org_name}`, comments!, `/onboarding/${id}`);
      return mustGet(id);
    }
    const runId = await createRun('ONBOARDING', id);
    await query(`UPDATE onboarding_requests SET status='PROVISIONING' WHERE id=$1`, [id]);
    startRun(runId);
    return { ...(await mustGet(id)), runId };
  },

  async retry(id: string) {
    const r = await mustGet(id);
    if (r.status !== 'FAILED') throw InvalidState('Only failed onboarding can be retried');
    const run = await latestRunFor(id);
    await query(`UPDATE onboarding_requests SET status='PROVISIONING' WHERE id=$1`, [id]);
    startRun(run!.id);
    return { runId: run!.id };
  },
};
