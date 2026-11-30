/**
 * Automated consumer onboarding (no manual Apigee console work):
 *  EXTERNAL / PARTNER -> AppGroup (company) + AppGroup app, mTLS client cert registered in the LB trust config,
 *                        cert fingerprint stored as app attribute (token-to-certificate binding), OAuth2 client credentials.
 *  BROWSER_APP        -> Developer app with https callback URLs (Authorization Code + PKCE at the IdP), CORS origins recorded.
 *  INTERNAL           -> Developer app (API key / JWT).
 */
import { config } from '../../config';
import { query, queryOne } from '../../db/pool';
import { registerWorkflow, StepContext } from './engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { githubClient } from '../../integrations/github/github.client';
import { jenkinsClient, jobName } from '../../integrations/jenkins/jenkins.client';
import { secretService } from '../../integrations/secrets/secret.service';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

async function load(ctx: StepContext) {
  const r = await queryOne('SELECT * FROM onboarding_requests WHERE id=$1', [ctx.subjectId]);
  if (!r) throw new Error('Onboarding request not found');
  const external = ['EXTERNAL', 'PARTNER'].includes(r.consumer_type);
  return { r, external, env: r.environment === 'dev' ? config.apigee.devEnv : config.apigee.sandboxEnv };
}

registerWorkflow({
  kind: 'ONBOARDING',
  steps: [
    {
      key: 'REGISTER_CLIENT_CERT',
      title: 'Register client certificate in mTLS trust store',
      skip: async (ctx) => !(await load(ctx)).r.mtls_cert_pem,
      run: async (ctx) => {
        const { r, env } = await load(ctx);
        const branch = `portal/onboarding-${r.app_name}`;
        const commit = await githubClient.commitFiles(
          branch,
          [{ path: `truststore/${env}/${r.app_name}.pem`, content: r.mtls_cert_pem }],
          `chore(truststore): client certificate for ${r.org_name} / ${r.app_name}`,
        );
        const params = { BRANCH: branch, APIGEE_ENV: env, CERT_PATH: `truststore/${env}/${r.app_name}.pem` };
        const job = jobName('truststore', '');
        await jenkinsClient.upsertJob('truststore', job, params, githubClient.cloneUrl); // created on first use
        const build = await jenkinsClient.runAndWait(job, params);
        if (build.result !== 'SUCCESS') throw new Error(`Truststore pipeline failed: ${build.url}`);
        return { certCommit: commit.commitSha, truststoreBuild: build.url };
      },
    },
    {
      key: 'APIGEE_OWNER',
      title: 'Create developer / AppGroup',
      run: async (ctx) => {
        const { r, external } = await load(ctx);
        if (external) {
          const ag = await apigeeClient.ensureAppGroup(slug(r.org_name), r.org_name, { consumerType: r.consumer_type, contactEmail: r.contact.email });
          return { ownerKind: 'APP_GROUP', ownerId: ag.name };
        }
        const dev = await apigeeClient.ensureDeveloper({ email: r.contact.email, firstName: r.contact.firstName, lastName: r.contact.lastName, attributes: { organization: r.org_name } });
        return { ownerKind: 'DEVELOPER', ownerId: dev.email };
      },
    },
    {
      key: 'APIGEE_APP',
      title: 'Create app and credentials',
      run: async (ctx) => {
        const { r } = await load(ctx);
        const attributes: Record<string, string> = { consumerType: r.consumer_type, onboardingId: r.id };
        if (r.cert_fingerprint) attributes.certFingerprint = r.cert_fingerprint;
        if (r.allowed_origins?.length) attributes.allowedOrigins = r.allowed_origins.join(',');
        if (r.ip_allowlist?.length) attributes.ipAllowlist = r.ip_allowlist.join(',');
        const cred = await apigeeClient.ensureApp({ kind: ctx.vars.ownerKind, id: ctx.vars.ownerId }, { name: r.app_name, callbackUrl: r.callback_urls?.[0], attributes });
        const secretRef = await secretService.put(`apigee-${r.environment}-${r.app_name}-secret`, cred.consumerSecret, { app: r.app_name });
        return { clientId: cred.consumerKey, secretRef };
      },
    },
    {
      key: 'GRANT_PRODUCTS',
      title: 'Grant access to requested APIs',
      run: async (ctx) => {
        const { r } = await load(ctx);
        await apigeeClient.addProductsToAppKey({ kind: ctx.vars.ownerKind, id: ctx.vars.ownerId }, r.app_name, ctx.vars.clientId, r.requested_products);
        return { products: r.requested_products };
      },
    },
    {
      key: 'STORE_CREDENTIALS',
      title: 'Store credential references',
      run: async (ctx) => {
        const { r } = await load(ctx);
        await query(
          `INSERT INTO consumer_credentials(source, source_id, owner_user_id, consumer_name, developer_email, app_group, app_name, environment, client_id, secret_ref, api_products)
           SELECT 'ONBOARDING',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10 WHERE NOT EXISTS (SELECT 1 FROM consumer_credentials WHERE client_id=$8)`,
          [r.id, r.requester_id, r.org_name, ctx.vars.ownerKind === 'DEVELOPER' ? ctx.vars.ownerId : null, ctx.vars.ownerKind === 'APP_GROUP' ? ctx.vars.ownerId : null,
           r.app_name, r.environment, ctx.vars.clientId, ctx.vars.secretRef, r.requested_products],
        );
        return {};
      },
    },
  ],
  onSuccess: async (ctx) => {
    const { r } = await load(ctx);
    await query(`UPDATE onboarding_requests SET status='ACTIVE', updated_at=now() WHERE id=$1`, [r.id]);
    await audit(null, 'ONBOARDING_ACTIVE', 'onboarding', r.id);
    await notify(r.requester_id, `Credentials ready: ${r.app_name}`, `Your ${r.environment} credentials are ready. Use the Sandbox page to test.`, `/onboarding/${r.id}`);
  },
  onFailure: async (ctx, err) => {
    const { r } = await load(ctx);
    await query(`UPDATE onboarding_requests SET status='FAILED', updated_at=now() WHERE id=$1`, [r.id]);
    await notify(r.requester_id, `Onboarding failed: ${r.app_name}`, err.message, `/onboarding/${r.id}`);
  },
});
