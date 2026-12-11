/**
 * Keeps the partner trust store in the APIM repository and the load balancer trust config in step with the portal.
 *
 * All certificates live on ONE branch (GITHUB_TRUSTSTORE_BRANCH, default portal/truststore) that is first brought up to
 * date with the base branch. Every sync commits the complete set of an environment (truststore.rules.ts) and then runs
 * the apigee-truststore job on that branch, which rebuilds the trust config from all files. Before this, each onboarding
 * used its own branch and the job rebuilt the trust config from that branch alone – dropping every other partner.
 * A pull request to the base branch keeps the certificates reviewable and in the repository's history.
 * Idempotent: the same database state gives the same files, so runs can be retried at any time.
 */
import { config } from '../../config';
import { logger } from '../../common/logger';
import { query } from '../../db/pool';
import { githubClient } from '../../integrations/github/github.client';
import { jenkinsClient, jobName } from '../../integrations/jenkins/jenkins.client';
import { desiredTruststore, OnboardingCert, RenewalCert, TruststoreState, validationPath } from './truststore.rules';

/** Apigee environment of an onboarding request / its credentials ('dev' or 'sandbox' in the portal). */
export const onboardingApigeeEnv = (environment: string) => (environment === 'dev' ? config.apigee.devEnv : config.apigee.sandboxEnv);

async function loadCertificates(): Promise<{ onboardings: OnboardingCert[]; renewals: RenewalCert[] }> {
  const o = await query(
    `SELECT o.app_name, o.environment, o.status, o.mtls_cert_pem, o.created_at,
            EXISTS (SELECT 1 FROM consumer_credentials c WHERE c.source='ONBOARDING' AND c.source_id=o.id) AS has_credentials,
            EXISTS (SELECT 1 FROM consumer_credentials c WHERE c.source='ONBOARDING' AND c.source_id=o.id AND c.status <> 'DELETED') AS has_live_credentials
     FROM onboarding_requests o WHERE o.mtls_cert_pem IS NOT NULL`,
  );
  const r = await query(
    `SELECT app_name, environment, status, cert_pem, created_at FROM consumer_change_requests WHERE kind='CERT_RENEWAL' AND cert_pem IS NOT NULL`,
  );
  return {
    onboardings: o.map((x: any) => ({
      appName: x.app_name, apigeeEnv: onboardingApigeeEnv(x.environment), status: x.status, pem: x.mtls_cert_pem,
      createdAt: new Date(x.created_at).toISOString(), hasCredentials: x.has_credentials, hasLiveCredentials: x.has_live_credentials,
    })),
    renewals: r.map((x: any) => ({ appName: x.app_name, apigeeEnv: onboardingApigeeEnv(x.environment), status: x.status, pem: x.cert_pem, createdAt: new Date(x.created_at).toISOString() })),
  };
}

/** The certificates the portal wants trusted in one environment (no side effects). */
export async function truststoreState(env: string): Promise<TruststoreState> {
  const { onboardings, renewals } = await loadCertificates();
  return desiredTruststore(env, onboardings, renewals);
}

/** Environments that have (or had) portal-managed partner certificates. */
export async function truststoreEnvironments(): Promise<string[]> {
  const rows = await query(`SELECT DISTINCT environment FROM onboarding_requests WHERE mtls_cert_pem IS NOT NULL`);
  return [...new Set(rows.map((x: any) => onboardingApigeeEnv(x.environment)))].sort();
}

/**
 * Writes the complete trust store of `env` to the trust-store branch and rebuilds the trust config.
 * @param preferredCert the certificate that changed – the job validates it (expiry, format) before importing
 */
export async function syncTruststore(env: string, reason: string, preferredCert?: string) {
  const state = await truststoreState(env);
  if (state.skipped.length) logger.warn({ env, apps: state.skipped }, 'truststore: app names that are not safe file names were skipped');
  const branch = config.github.truststoreBranch;
  await githubClient.updateFromBase(branch);
  const commit = await githubClient.commitFiles(branch, state.files, `chore(truststore): ${reason} (${env})`, { remove: state.remove });
  let pullRequest: string | null = null;
  try {
    pullRequest = await githubClient.ensurePullRequest(
      branch,
      'Partner client certificates (trust store)',
      'Maintained by the API Developer Portal: the approved partner client certificates per environment (`truststore/<env>/`).\n\n' +
        'The portal rebuilds the load balancer trust config from this branch, so merging is not needed for the certificates to work; ' +
        'merge it to keep the base branch and the repository history complete.',
    );
  } catch (e: any) {
    if (e.status !== 422) throw e; // 422: nothing to merge (branch equals the base branch)
  }
  const params = { BRANCH: branch, APIGEE_ENV: env, CERT_PATH: validationPath(state, preferredCert) };
  const job = jobName('truststore', '');
  await jenkinsClient.upsertJob('truststore', job, params, githubClient.cloneUrl); // created on first use
  const build = await jenkinsClient.runAndWait(job, params);
  if (build.result !== 'SUCCESS') throw new Error(`Truststore pipeline failed: ${build.url}`);
  return { branch, commit: commit.commitSha, certificates: state.files.length, removed: state.remove.length, pullRequest, build: build.url };
}
