/**
 * Partner client certificate renewal with an overlap (role guide RG10 step 8 "Renew certificates"):
 *
 *   CERT_RENEWAL (after Security approves)
 *     1. trust store: the current certificate (<app>.pem) and the new one (<app>-renewal.pem) are trusted (truststore.ts)
 *     2. app attribute certFingerprint = "<old>,<new>" – sf-mtls-cert-binding-v1 accepts either certificate
 *     -> OVERLAP: the partner switches to the new certificate
 *   CERT_RENEWAL_FINISH (the partner, or Security, finishes)
 *     1. app attribute certFingerprint = "<new>" – the old certificate is no longer bound to the app
 *     2. trust store: <app>.pem = new certificate, <app>-renewal.pem removed (status FINISHING), trust config rebuilt
 *     -> COMPLETED
 * Every step is idempotent (same files, same attribute value), so failed runs can be retried.
 */
import { config } from '../../config';
import { query, queryOne } from '../../db/pool';
import { registerWorkflow, StepContext } from './engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { apigeeEnvOf, overlapFingerprints, ownerOf } from '../credentials/selfservice.rules';
import { syncTruststore } from './truststore';
import { certPath, renewalPath } from './truststore.rules';

async function load(ctx: StepContext) {
  const r = await queryOne('SELECT * FROM consumer_change_requests WHERE id=$1', [ctx.subjectId]);
  if (!r) throw new Error('Change request not found');
  const c = await queryOne('SELECT * FROM consumer_credentials WHERE id=$1', [r.credential_id]);
  if (!c) throw new Error('Credential not found');
  const owner = ownerOf(c);
  if (!owner) throw new Error('The app has no Apigee developer or AppGroup recorded');
  const env = apigeeEnvOf(c, config.apigee);
  return { r, c, owner, env };
}

registerWorkflow({
  kind: 'CERT_RENEWAL',
  steps: [
    {
      key: 'TRUSTSTORE_ADD',
      title: 'Trust the new certificate next to the current one',
      // status PROVISIONING: the trust store keeps <app>.pem and adds <app>-renewal.pem
      run: async (ctx) => {
        const { r, env } = await load(ctx);
        const s = await syncTruststore(env, `renew client certificate of ${r.app_name} (overlap)`, renewalPath(env, r.app_name));
        if (!s.certificates) throw new Error('The trust store is empty – the current certificate of the app is not stored in the portal');
        return { renewalCommit: s.commit, truststoreBuild: s.build };
      },
    },
    {
      key: 'APP_BOTH_FINGERPRINTS',
      title: 'Bind both certificates to the app',
      run: async (ctx) => {
        const { r, owner } = await load(ctx);
        const value = overlapFingerprints(r.old_fingerprint, r.cert_fingerprint);
        await apigeeClient.setAppAttribute(owner, r.app_name, 'certFingerprint', value);
        return { certFingerprint: value };
      },
    },
  ],
  onSuccess: async (ctx) => {
    const { r } = await load(ctx);
    await query(`UPDATE consumer_change_requests SET status='OVERLAP', updated_at=now() WHERE id=$1`, [r.id]);
    await audit(null, 'CERT_RENEWAL_OVERLAP', 'change_request', r.id);
    await notify(r.requester_id, `New certificate active: ${r.app_name}`,
      'Both your old and new client certificates work now. Switch your systems to the new one, then click "Finish renewal" to remove the old certificate.', `/consumer-requests/${r.id}`);
  },
  onFailure: async (ctx, err) => {
    const { r } = await load(ctx);
    await query(`UPDATE consumer_change_requests SET status='FAILED', updated_at=now() WHERE id=$1`, [r.id]);
    await notify(r.requester_id, `Certificate renewal failed: ${r.app_name}`, err.message, `/consumer-requests/${r.id}`);
  },
});

registerWorkflow({
  kind: 'CERT_RENEWAL_FINISH',
  steps: [
    {
      key: 'APP_NEW_FINGERPRINT',
      title: 'Bind only the new certificate to the app',
      run: async (ctx) => {
        const { r, owner } = await load(ctx);
        await apigeeClient.setAppAttribute(owner, r.app_name, 'certFingerprint', r.cert_fingerprint);
        return { certFingerprint: r.cert_fingerprint };
      },
    },
    {
      key: 'TRUSTSTORE_REMOVE_OLD',
      title: 'Remove the old certificate from the trust store',
      // status FINISHING: <app>.pem becomes the new certificate and <app>-renewal.pem is removed
      run: async (ctx) => {
        const { r, env } = await load(ctx);
        const s = await syncTruststore(env, `finish certificate renewal of ${r.app_name}`, certPath(env, r.app_name));
        return { finishCommit: s.commit, truststoreBuild: s.build };
      },
    },
  ],
  onSuccess: async (ctx) => {
    const { r } = await load(ctx);
    await query(`UPDATE consumer_change_requests SET status='COMPLETED', updated_at=now() WHERE id=$1`, [r.id]);
    await audit(null, 'CERT_RENEWAL_COMPLETED', 'change_request', r.id);
    await notify(r.requester_id, `Certificate renewal finished: ${r.app_name}`, 'Only the new client certificate is accepted now.', `/consumer-requests/${r.id}`);
  },
  onFailure: async (ctx, err) => {
    const { r } = await load(ctx);
    await query(`UPDATE consumer_change_requests SET status='FAILED', updated_at=now() WHERE id=$1`, [r.id]);
    await notify(r.requester_id, `Finishing the certificate renewal failed: ${r.app_name}`, err.message, `/consumer-requests/${r.id}`);
  },
});
