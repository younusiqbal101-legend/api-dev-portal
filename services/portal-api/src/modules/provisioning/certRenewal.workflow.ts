/**
 * Partner client certificate renewal with an overlap (role guide RG10 step 8 "Renew certificates"):
 *
 *   CERT_RENEWAL (after Security approves)
 *     1. trust store: commit the current certificate (<app>.pem) and the new one (<app>-renewal.pem) and rebuild the trust config
 *     2. app attribute certFingerprint = "<old>,<new>" – sf-mtls-cert-binding-v1 accepts either certificate
 *     -> OVERLAP: the partner switches to the new certificate
 *   CERT_RENEWAL_FINISH (the partner, or Security, finishes)
 *     1. app attribute certFingerprint = "<new>" – the old certificate is no longer bound to the app
 *     2. trust store: <app>.pem = new certificate, <app>-renewal.pem removed, trust config rebuilt
 *     -> COMPLETED
 * Every step is idempotent (same files, same attribute value), so failed runs can be retried.
 */
import { config } from '../../config';
import { query, queryOne } from '../../db/pool';
import { registerWorkflow, StepContext } from './engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { githubClient } from '../../integrations/github/github.client';
import { jenkinsClient, jobName } from '../../integrations/jenkins/jenkins.client';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';
import { apigeeEnvOf, overlapFingerprints, ownerOf } from '../credentials/selfservice.rules';
import { currentCertificate } from '../credentials/credentials.service';

async function load(ctx: StepContext) {
  const r = await queryOne('SELECT * FROM consumer_change_requests WHERE id=$1', [ctx.subjectId]);
  if (!r) throw new Error('Change request not found');
  const c = await queryOne('SELECT * FROM consumer_credentials WHERE id=$1', [r.credential_id]);
  if (!c) throw new Error('Credential not found');
  const owner = ownerOf(c);
  if (!owner) throw new Error('The app has no Apigee developer or AppGroup recorded');
  const env = apigeeEnvOf(c, config.apigee);
  const dir = `truststore/${env}`;
  return { r, c, owner, env, branch: `portal/cert-renewal-${r.app_name}-${String(r.id).slice(0, 8)}`, current: `${dir}/${r.app_name}.pem`, next: `${dir}/${r.app_name}-renewal.pem` };
}

async function rebuildTrustConfig(branch: string, env: string, certPath: string) {
  const params = { BRANCH: branch, APIGEE_ENV: env, CERT_PATH: certPath };
  const job = jobName('truststore', '');
  await jenkinsClient.upsertJob('truststore', job, params, githubClient.cloneUrl);
  const build = await jenkinsClient.runAndWait(job, params);
  if (build.result !== 'SUCCESS') throw new Error(`Truststore pipeline failed: ${build.url}`);
  return build.url;
}

registerWorkflow({
  kind: 'CERT_RENEWAL',
  steps: [
    {
      key: 'TRUSTSTORE_ADD',
      title: 'Trust the new certificate next to the current one',
      run: async (ctx) => {
        const { r, c, env, branch, current, next } = await load(ctx);
        const cur = await currentCertificate(c);
        if (!cur?.cert_pem) throw new Error('The current certificate of the app is not stored in the portal');
        const commit = await githubClient.commitFiles(
          branch,
          [{ path: current, content: cur.cert_pem }, { path: next, content: r.cert_pem }],
          `chore(truststore): renew client certificate of ${r.app_name} (overlap)`,
        );
        return { renewalCommit: commit.commitSha, truststoreBuild: await rebuildTrustConfig(branch, env, next) };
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
      run: async (ctx) => {
        const { r, env, branch, current, next } = await load(ctx);
        const commit = await githubClient.commitFiles(branch, [{ path: current, content: r.cert_pem }], `chore(truststore): finish certificate renewal of ${r.app_name}`, {
          remove: [next],
        });
        return { finishCommit: commit.commitSha, truststoreBuild: await rebuildTrustConfig(branch, env, current) };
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
