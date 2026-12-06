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

export const onboardingService = {
  /** Products that can be requested = products deployed through the portal. */
  /** API products a user can request: deployed APIs with a publisher-approved spec on the developer portal for their audience. */
  async availableProducts(user: AuthUser) {
    return query(
      `SELECT DISTINCT ON (p.product_name) p.product_name AS name, d.title, d.version, d.consumer_type, d.id AS design_id, p.environment
       FROM api_deployments p JOIN api_designs d ON d.id=p.design_id
       WHERE p.product_name IS NOT NULL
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
    const row = await queryOne(
      `INSERT INTO onboarding_requests(requester_id, org_name, consumer_type, contact, app_name, requested_products, environment,
         callback_urls, allowed_origins, ip_allowlist, mtls_cert_pem, cert_fingerprint, cert_subject, cert_not_after, justification)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id, status`,
      [user.id, input.orgName, input.consumerType, input.contact, input.appName, input.requestedProducts, input.environment, input.callbackUrls,
       input.allowedOrigins, input.ipAllowlist, input.mtlsCertPem ?? null, cert?.fingerprint256 ?? null, cert?.subject ?? null, cert?.validTo ?? null, input.justification],
    );
    await audit(user.id, 'ONBOARDING_SUBMITTED', 'onboarding', row!.id);
    await notifyRole('SECURITY', `Consumer onboarding: ${input.orgName}`, `${input.consumerType} consumer requests ${input.requestedProducts.join(', ')}`, `/onboarding/${row!.id}`);
    return row;
  },

  list: (user: AuthUser) =>
    query(
      `SELECT id, org_name, consumer_type, app_name, requested_products, environment, status, created_at FROM onboarding_requests
       WHERE ($1::uuid IS NULL OR requester_id=$1) ORDER BY created_at DESC`,
      [hasRole(user, 'SECURITY', 'APPROVER') ? null : user.id],
    ),

  async get(id: string, user: AuthUser) {
    const r = await mustGet(id);
    if (r.requester_id !== user.id && !hasRole(user, 'SECURITY', 'APPROVER')) throw Forbidden();
    const creds = await query('SELECT id, app_name, environment, client_id, api_products, status, created_at FROM consumer_credentials WHERE source_id=$1', [id]);
    return { ...r, mtls_cert_pem: undefined, credentials: creds, provisioning: await latestRunFor(id) };
  },

  async review(id: string, decision: 'APPROVED' | 'REJECTED', comments: string | undefined, user: AuthUser) {
    const r = await mustGet(id);
    if (r.status !== 'SUBMITTED') throw InvalidState('Only submitted requests can be reviewed');
    if (r.requester_id === user.id) throw Forbidden('Segregation of duties: you cannot approve your own request');
    if (decision === 'REJECTED' && !comments) throw BadRequest('Comments are mandatory when rejecting');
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
