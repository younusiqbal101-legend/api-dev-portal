/**
 * Consumer change requests (role guide RG10 step 8):
 *   QUOTA         – higher quota with justification and expected volume (optionally temporary, with an end date); the
 *                   API's product owner approves. Approval creates an approved product-level consumer limit (F4 traffic
 *                   framework); the API team deploys the set consumer-<app>, so no proxy or product changes.
 *   CERT_RENEWAL  – new partner client certificate; Security approves; automation trusts old + new (overlap); the consumer
 *                   finishes the renewal after switching, which removes the old certificate.
 */
import { z } from 'zod';
import { BadRequest, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { config } from '../../config';
import { query, queryOne } from '../../db/pool';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { inspectClientCert } from '../onboarding/certificate';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { currentCertificate, getCredential } from './credentials.service';
import { trafficService } from '../traffic/traffic.service';
import { canDecideQuota, canDecideRenewal } from './selfservice.rules';

export const QuotaInput = z.object({
  credentialId: z.string().uuid(),
  apiProduct: z.string().min(1),
  requestedLimit: z.number().int().positive().max(100_000_000),
  timeUnit: z.enum(['minute', 'hour', 'day', 'month']),
  expectedVolume: z.string().trim().min(3).max(500),
  justification: z.string().trim().min(10).max(2000),
  /** temporary uplift (F4): the limit ends on this date, at most 90 days ahead */
  validTo: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Date such as 2027-03-31')
    .refine((v) => Date.parse(v) > Date.now() && Date.parse(v) - Date.now() <= 90 * 86_400_000, 'The end date must be within the next 90 days')
    .optional(),
});
export const RenewalInput = z.object({ credentialId: z.string().uuid(), certPem: z.string().min(1) });

async function mustGet(id: string) {
  const r = await queryOne(
    `SELECT r.*, u.name AS requester_name, d.name AS decided_by_name, a.name AS approver_name
     FROM consumer_change_requests r JOIN users u ON u.id = r.requester_id LEFT JOIN users d ON d.id = r.decided_by
       LEFT JOIN users a ON a.id = r.approver_user_id WHERE r.id=$1`,
    [id],
  );
  if (!r) throw NotFound('Change request');
  return r;
}

const canDecide = (r: any, user: AuthUser) =>
  r.status === 'SUBMITTED' && r.requester_id !== user.id && (r.kind === 'QUOTA' ? canDecideQuota(r.approver_user_id, user) : canDecideRenewal(user));

/** The design behind an API product: its product owner approves quota requests, its team applies them. */
const designOfProduct = (product: string) =>
  queryOne(
    `SELECT d.id, d.title, d.version, d.owner_id, d.product_owner_id, r.assignee_id
     FROM api_deployments p JOIN api_designs d ON d.id = p.design_id LEFT JOIN dev_requests r ON r.id = p.dev_request_id
     WHERE p.product_name=$1 ORDER BY p.deployed_at DESC LIMIT 1`,
    [product],
  );

export const changeRequestsService = {
  async createQuota(input: z.infer<typeof QuotaInput>, user: AuthUser) {
    const c = await getCredential(input.credentialId, user);
    if (c.owner_user_id !== user.id) throw Forbidden('Only the owner of the app can request a higher quota');
    if (c.status !== 'ACTIVE') throw InvalidState('This credential is not active');
    if (!c.api_products.includes(input.apiProduct)) throw BadRequest('This app has no access to that API product');
    const design = await designOfProduct(input.apiProduct);
    const row = await queryOne(
      `INSERT INTO consumer_change_requests(kind, credential_id, app_name, environment, requester_id, api_product, requested_limit, time_unit,
         expected_volume, justification, approver_user_id, valid_to)
       VALUES ('QUOTA',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, status`,
      [c.id, c.app_name, c.environment, user.id, input.apiProduct, input.requestedLimit, input.timeUnit, input.expectedVolume, input.justification,
       design?.product_owner_id ?? null, input.validTo ?? null],
    );
    await audit(user.id, 'QUOTA_REQUESTED', 'change_request', row!.id, { app: c.app_name, product: input.apiProduct, limit: input.requestedLimit, timeUnit: input.timeUnit });
    const title = `Approve quota: ${c.app_name}`;
    const body = `${c.consumer_name} asks for ${input.requestedLimit} requests per ${input.timeUnit} on ${input.apiProduct}. Expected volume: ${input.expectedVolume}`;
    if (design?.product_owner_id) await notify(design.product_owner_id, title, body, `/consumer-requests/${row!.id}`);
    else await notifyRole('PRODUCT_OWNER', title, body, `/consumer-requests/${row!.id}`);
    return row;
  },

  async createRenewal(input: z.infer<typeof RenewalInput>, user: AuthUser) {
    const c = await getCredential(input.credentialId, user);
    if (c.owner_user_id !== user.id) throw Forbidden('Only the owner of the app can renew its certificate');
    if (c.status !== 'ACTIVE') throw InvalidState('This credential is not active');
    const current = await currentCertificate(c);
    if (!current) throw BadRequest('This app has no client certificate registered in the portal');
    const cert = inspectClientCert(input.certPem); // leaf, not expired, RSA >= 2048, validity <= 825 days
    if (cert.fingerprint256 === current.cert_fingerprint) throw BadRequest('This is the certificate already registered – upload the new one');
    const open = await queryOne(
      `SELECT id FROM consumer_change_requests WHERE kind='CERT_RENEWAL' AND app_name=$1 AND environment=$2 AND status NOT IN ('COMPLETED','REJECTED')`,
      [c.app_name, c.environment],
    );
    if (open) throw InvalidState('A certificate renewal for this app is already in progress');
    const row = await queryOne(
      `INSERT INTO consumer_change_requests(kind, credential_id, app_name, environment, requester_id, cert_pem, cert_fingerprint, cert_subject,
         cert_not_after, old_fingerprint)
       VALUES ('CERT_RENEWAL',$1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, status`,
      [c.id, c.app_name, c.environment, user.id, input.certPem, cert.fingerprint256, cert.subject, cert.validTo, current.cert_fingerprint],
    );
    await audit(user.id, 'CERT_RENEWAL_REQUESTED', 'change_request', row!.id, { app: c.app_name, fingerprint: cert.fingerprint256 });
    await notifyRole('SECURITY', `Approve certificate renewal: ${c.app_name}`, `${c.consumer_name} uploaded a new client certificate (${cert.subject}).`, `/consumer-requests/${row!.id}`);
    return row;
  },

  /** Requesters see theirs; product owners the quota requests they decide; Security the renewals. */
  async list(user: AuthUser) {
    const rows = await query(
      `SELECT r.id, r.kind, r.app_name, r.environment, r.status, r.api_product, r.requested_limit, r.time_unit, r.cert_subject, r.created_at,
              r.requester_id, r.approver_user_id, u.name AS requester_name
       FROM consumer_change_requests r JOIN users u ON u.id = r.requester_id
       WHERE $1 OR r.requester_id = $2 OR ($3 AND r.kind='CERT_RENEWAL')
          OR ($4 AND r.kind='QUOTA' AND (r.approver_user_id = $2 OR r.approver_user_id IS NULL OR r.decided_by = $2))
       ORDER BY r.created_at DESC`,
      [hasRole(user, 'ADMIN'), user.id, user.roles.includes('SECURITY'), user.roles.includes('PRODUCT_OWNER')],
    );
    return rows.map(({ requester_id, approver_user_id, ...r }: any) => ({
      ...r,
      mine: requester_id === user.id,
      awaiting_me: canDecide({ ...r, requester_id, approver_user_id }, user),
    }));
  },

  async get(id: string, user: AuthUser) {
    const r = await mustGet(id);
    const visible =
      r.requester_id === user.id || hasRole(user, 'ADMIN') || (r.kind === 'CERT_RENEWAL' && user.roles.includes('SECURITY')) ||
      (r.kind === 'QUOTA' && user.roles.includes('PRODUCT_OWNER') && (!r.approver_user_id || r.approver_user_id === user.id || r.decided_by === user.id));
    if (!visible) throw Forbidden();
    return {
      ...r,
      cert_pem: undefined,
      can_decide: canDecide(r, user),
      can_finish: r.kind === 'CERT_RENEWAL' && r.status === 'OVERLAP' && (r.requester_id === user.id || canDecideRenewal(user)),
      renewal_enabled: config.apigee.certBindingMulti,
      provisioning: await latestRunFor(id),
    };
  },

  async review(id: string, decision: 'APPROVED' | 'REJECTED', comments: string | undefined, user: AuthUser) {
    const r = await mustGet(id);
    if (r.status !== 'SUBMITTED') throw InvalidState('Only submitted requests can be decided');
    if (r.requester_id === user.id) throw Forbidden('Segregation of duties: you cannot decide your own request');
    if (!canDecide(r, user)) throw Forbidden(r.kind === 'QUOTA' ? "Only the API's product owner decides quota requests" : 'Only Security decides certificate renewals');
    if (decision === 'REJECTED' && !comments) throw BadRequest('Give the reason for rejecting');
    if (decision === 'APPROVED' && r.kind === 'CERT_RENEWAL' && !config.apigee.certBindingMulti)
      throw InvalidState(
        'Certificate renewal with an overlap needs the updated platform shared flow sf-mtls-cert-binding-v1 (several fingerprints per app). ' +
          'Deploy it, then set APIGEE_CERT_BINDING_MULTI=true.',
      );
    const next = decision === 'REJECTED' ? 'REJECTED' : r.kind === 'QUOTA' ? 'APPROVED' : 'PROVISIONING';
    await query(`UPDATE consumer_change_requests SET status=$2, decided_by=$3, comments=$4, decided_at=now(), updated_at=now() WHERE id=$1`, [id, next, user.id, comments ?? null]);
    await audit(user.id, `${r.kind}_${decision}`, 'change_request', id, { comments });
    if (decision === 'REJECTED') {
      await notify(r.requester_id, `${r.kind === 'QUOTA' ? 'Quota request' : 'Certificate renewal'} rejected: ${r.app_name}`, comments!, `/consumer-requests/${id}`);
    } else if (r.kind === 'QUOTA') {
      const limit = `${r.requested_limit} requests per ${r.time_unit}${r.valid_to ? ` until ${new Date(r.valid_to).toISOString().slice(0, 10)}` : ''}`;
      // F4: the approval becomes an approved consumer limit (product level); the API team deploys it
      const limitId = await trafficService.fromQuotaRequest(r, user).catch(() => null);
      await notify(r.requester_id, `Quota approved: ${r.app_name}`, `${limit} on ${r.api_product} was approved. It is live once the API team deploys it; see My Limits.`, `/consumer-requests/${id}`);
      const d = await designOfProduct(r.api_product);
      for (const u of new Set([d?.owner_id, d?.assignee_id].filter((x): x is string => !!x)))
        await notify(
          u,
          `Deploy approved quota: ${r.app_name}`,
          limitId
            ? `${user.name} approved ${limit} for app ${r.app_name}. It is an approved consumer limit now: deploy the set consumer-${r.app_name} (Traffic & consumption → Traffic Deployments).`
            : `${user.name} approved ${limit} for app ${r.app_name}, but the consumer limit could not be created automatically. Create it under Traffic & consumption → Consumer Limits.`,
          limitId ? `/traffic/consumers/${limitId}` : `/consumer-requests/${id}`,
        );
    } else {
      const runId = await createRun('CERT_RENEWAL', id);
      startRun(runId);
    }
    return this.get(id, user);
  },

  /** After switching to the new certificate the consumer (or Security) removes the old one. */
  async finish(id: string, user: AuthUser) {
    const r = await mustGet(id);
    if (r.kind !== 'CERT_RENEWAL' || r.status !== 'OVERLAP') throw InvalidState('Only a renewal in its overlap period can be finished');
    if (r.requester_id !== user.id && !canDecideRenewal(user)) throw Forbidden();
    await query(`UPDATE consumer_change_requests SET status='FINISHING', updated_at=now() WHERE id=$1`, [id]);
    await audit(user.id, 'CERT_RENEWAL_FINISHED', 'change_request', id);
    startRun(await createRun('CERT_RENEWAL_FINISH', id));
    return this.get(id, user);
  },

  async retry(id: string, user: AuthUser) {
    const r = await mustGet(id);
    if (r.status !== 'FAILED') throw InvalidState('Only a failed renewal can be retried');
    if (!canDecideRenewal(user)) throw Forbidden();
    const run = await latestRunFor(id);
    if (!run) throw InvalidState('Nothing to retry');
    await query(`UPDATE consumer_change_requests SET status=$2, updated_at=now() WHERE id=$1`, [id, run.kind === 'CERT_RENEWAL_FINISH' ? 'FINISHING' : 'PROVISIONING']);
    startRun(run.id);
    return this.get(id, user);
  },
};
