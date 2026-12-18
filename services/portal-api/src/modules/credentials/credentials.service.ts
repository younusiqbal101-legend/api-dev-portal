/**
 * Consumer self-service on credentials (role guide RG10 steps 8-9, RG07 incident response):
 *   rotate  – a new key on the same app next to the old one (no downtime), then the owner revokes the old key
 *   revoke  – deletes one key in Apigee
 *   delete  – deletes the app with all its keys (offboarding)
 */
import { BadRequest, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { query, queryOne } from '../../db/pool';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { secretService } from '../../integrations/secrets/secret.service';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify } from '../notifications/notification.service';
import { trafficDeploymentsService } from '../traffic/trafficDeployments.service';
import { CredentialRow, canManageCredential, canRotate, generateKeyPair, ownerOf, revokeCheck } from './selfservice.rules';

export async function getCredential(id: string, user: AuthUser) {
  const c = await queryOne<CredentialRow & Record<string, any>>('SELECT * FROM consumer_credentials WHERE id=$1', [id]);
  if (!c) throw NotFound('Credential');
  if (!canManageCredential(c, user)) throw Forbidden();
  return c;
}

/** Keys of the same app (same owner, app name and environment) with one of the given statuses. */
const keysOfApp = (c: CredentialRow, statuses: string[]) =>
  query<CredentialRow & Record<string, any>>(
    `SELECT * FROM consumer_credentials WHERE status = ANY($5) AND app_name=$1 AND environment=$2
       AND coalesce(app_group,'') = coalesce($3,'') AND coalesce(developer_email,'') = coalesce($4,'') ORDER BY created_at`,
    [c.app_name, c.environment, c.app_group, c.developer_email, statuses],
  );
export const activeKeysOfApp = (c: CredentialRow) => keysOfApp(c, ['ACTIVE']);

function apigeeOwner(c: CredentialRow) {
  const owner = ownerOf(c);
  if (!owner) throw BadRequest('This credential has no Apigee developer or AppGroup recorded; ask the platform team');
  return owner;
}

/** Current client certificate of an app: the latest finished renewal, otherwise the one from onboarding. */
export async function currentCertificate(c: CredentialRow) {
  const renewed = await queryOne(
    `SELECT cert_pem, cert_fingerprint, cert_subject, cert_not_after FROM consumer_change_requests
     WHERE kind='CERT_RENEWAL' AND status='COMPLETED' AND app_name=$1 AND environment=$2 ORDER BY updated_at DESC LIMIT 1`,
    [c.app_name, c.environment],
  );
  if (renewed) return renewed;
  if (c.source !== 'ONBOARDING') return null;
  return queryOne(
    `SELECT mtls_cert_pem AS cert_pem, cert_fingerprint, cert_subject, cert_not_after FROM onboarding_requests WHERE id=$1 AND cert_fingerprint IS NOT NULL`,
    [(c as any).source_id],
  );
}

export const credentialsService = {
  /** Credentials of the user, with the app's certificate (partners) and open change requests. */
  async mine(user: AuthUser) {
    const rows = await query(
      `SELECT c.id, c.source, c.source_id, c.consumer_name, c.app_name, c.app_group, c.developer_email, c.environment, c.client_id,
              c.api_products, c.status, c.created_at, c.rotated_from, c.revoked_at, c.owner_user_id
       FROM consumer_credentials c WHERE c.owner_user_id=$1 AND c.status <> 'DELETED' ORDER BY c.app_name, c.created_at`,
      [user.id],
    );
    const out = [];
    for (const r of rows) {
      const cert = await currentCertificate(r);
      const open = await query(
        `SELECT id, kind, status FROM consumer_change_requests WHERE app_name=$1 AND environment=$2 AND requester_id=$3
           AND status NOT IN ('APPROVED','REJECTED','COMPLETED') ORDER BY created_at DESC`,
        [r.app_name, r.environment, user.id],
      );
      const { source_id, app_group, developer_email, owner_user_id, ...pub } = r;
      out.push({ ...pub, certificate: cert ? { fingerprint: cert.cert_fingerprint, subject: cert.cert_subject, notAfter: cert.cert_not_after } : null, openRequests: open });
    }
    return out;
  },

  async rotate(id: string, user: AuthUser) {
    const c = await getCredential(id, user);
    if (c.status !== 'ACTIVE') throw InvalidState('Only an active credential can be rotated');
    const owner = apigeeOwner(c);
    if (!canRotate((await activeKeysOfApp(c)).length)) throw InvalidState('This app already has a new credential – revoke the old one before rotating again');
    const key = generateKeyPair();
    // secret first: if Apigee fails, only an unused secret version is left behind
    const secretRef = await secretService.put(`apigee-${c.environment}-${c.app_name}-secret`, key.consumerSecret, { app: c.app_name });
    await apigeeClient.createAppKey(owner, c.app_name, key, c.api_products);
    const row = await queryOne(
      `INSERT INTO consumer_credentials(source, source_id, owner_user_id, consumer_name, developer_email, app_group, app_name, environment,
         client_id, secret_ref, api_products, rotated_from)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, app_name, environment, client_id, api_products, status, created_at`,
      [c.source, c.source_id, c.owner_user_id, c.consumer_name, c.developer_email, c.app_group, c.app_name, c.environment, key.consumerKey, secretRef,
       c.api_products, c.id],
    );
    await audit(user.id, 'CREDENTIAL_ROTATED', 'credential', row!.id, { app: c.app_name, previous: c.id });
    await trafficDeploymentsService.onCredentialChange(c, user); // F4: C.<client_id> follows the keys
    return row;
  },

  async revoke(id: string, user: AuthUser) {
    const c = await getCredential(id, user);
    if (c.status !== 'ACTIVE') throw InvalidState('This credential is not active');
    const check = revokeCheck((await activeKeysOfApp(c)).length, c.owner_user_id === user.id && !hasRole(user, 'SECURITY'));
    if (!check.ok) throw InvalidState(check.reason!);
    await apigeeClient.deleteAppKey(apigeeOwner(c), c.app_name, c.client_id);
    await query(`UPDATE consumer_credentials SET status='REVOKED', revoked_at=now(), revoked_by=$2 WHERE id=$1`, [id, user.id]);
    await audit(user.id, 'CREDENTIAL_REVOKED', 'credential', id, { app: c.app_name });
    await trafficDeploymentsService.onCredentialChange(c, user);
    if (c.owner_user_id && c.owner_user_id !== user.id)
      await notify(c.owner_user_id, `Credential revoked: ${c.app_name}`, `${user.name} revoked client ID ${c.client_id}. Contact Security if you did not expect this.`, '/my-apps');
    return { id, status: 'REVOKED' };
  },

  async deleteApp(id: string, user: AuthUser) {
    const c = await getCredential(id, user);
    if (c.status === 'DELETED') throw InvalidState('This app is already deleted');
    const keys = await keysOfApp(c, ['ACTIVE', 'REVOKED']); // revoked keys of the app are listed too until the app is deleted
    await apigeeClient.deleteApp(apigeeOwner(c), c.app_name);
    await query(
      `UPDATE consumer_credentials SET status='DELETED', revoked_at=coalesce(revoked_at, now()), revoked_by=coalesce(revoked_by, $2) WHERE id = ANY($1)`,
      [[c.id, ...keys.map((k) => k.id)], user.id],
    );
    await audit(user.id, 'APP_DELETED', 'credential', id, { app: c.app_name, environment: c.environment, keys: keys.length });
    await trafficDeploymentsService.onCredentialChange(c, user);
    if (c.owner_user_id && c.owner_user_id !== user.id)
      await notify(c.owner_user_id, `App deleted: ${c.app_name}`, `${user.name} deleted the app and all its credentials.`, '/my-apps');
    return { app: c.app_name, deletedKeys: keys.filter((k) => k.status === 'ACTIVE').length };
  },
};
