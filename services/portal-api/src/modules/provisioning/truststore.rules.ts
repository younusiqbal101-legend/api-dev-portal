/**
 * Which partner certificates the load balancer must trust (truststore/<env>/*.pem in the APIM repository).
 * Pure functions – unit tested. The portal database is the source of truth: every sync writes the complete set for an
 * environment, so a run can never drop the certificates of other partners.
 *
 *   per app (portal-managed files only: <app>.pem and <app>-renewal.pem)
 *   - live onboarding (PROVISIONING / ACTIVE / FAILED, app not deleted) -> <app>.pem = current certificate
 *       current = the newest of: the onboarding certificate, a finished renewal (FINISHING / COMPLETED)
 *   - open renewal (PROVISIONING / OVERLAP / FAILED)                     -> also <app>-renewal.pem (overlap: both trusted)
 *   - app deleted, or no live onboarding                                  -> both files removed
 * Files the portal does not manage (other names, ca/ anchors) are never touched.
 */

export interface OnboardingCert {
  appName: string;
  apigeeEnv: string;
  status: string;
  pem: string;
  createdAt: string;
  /** credentials were created for this request */
  hasCredentials: boolean;
  /** at least one of them is not DELETED */
  hasLiveCredentials: boolean;
}

export interface RenewalCert {
  appName: string;
  apigeeEnv: string;
  status: string;
  pem: string;
  createdAt: string;
}

export interface TruststoreState {
  files: { path: string; content: string }[];
  remove: string[];
  /** app names skipped because they are not safe file names */
  skipped: string[];
}

const LIVE_ONBOARDING = ['PROVISIONING', 'ACTIVE', 'FAILED'];
const DONE_RENEWAL = ['FINISHING', 'COMPLETED'];
const OPEN_RENEWAL = ['PROVISIONING', 'OVERLAP', 'FAILED'];
const SAFE_NAME = /^[a-z0-9][a-z0-9-]{0,99}$/i;
const SAFE_ENV = /^[a-z0-9][a-z0-9-]{0,62}$/i;

export const truststoreDir = (env: string) => `truststore/${env}`;
export const certPath = (env: string, app: string) => `${truststoreDir(env)}/${app}.pem`;
export const renewalPath = (env: string, app: string) => `${truststoreDir(env)}/${app}-renewal.pem`;

const newest = <T extends { createdAt: string }>(list: T[]) =>
  list.reduce<T | undefined>((a, b) => (!a || Date.parse(b.createdAt) >= Date.parse(a.createdAt) ? b : a), undefined);

/** The complete set of portal-managed certificate files for one Apigee environment. */
export function desiredTruststore(env: string, onboardings: OnboardingCert[], renewals: RenewalCert[]): TruststoreState {
  if (!SAFE_ENV.test(env)) throw new Error(`Invalid environment name "${env}"`);
  const out: TruststoreState = { files: [], remove: [], skipped: [] };
  const apps = [...new Set(onboardings.filter((o) => o.apigeeEnv === env).map((o) => o.appName))].sort();
  for (const app of apps) {
    if (!SAFE_NAME.test(app)) {
      out.skipped.push(app);
      continue;
    }
    const live = onboardings.filter(
      (o) => o.apigeeEnv === env && o.appName === app && LIVE_ONBOARDING.includes(o.status) && !(o.hasCredentials && !o.hasLiveCredentials) && o.pem,
    );
    if (!live.length) {
      out.remove.push(certPath(env, app), renewalPath(env, app));
      continue;
    }
    const mine = renewals.filter((r) => r.apigeeEnv === env && r.appName === app && r.pem);
    const onboarding = newest(live)!;
    const done = newest(mine.filter((r) => DONE_RENEWAL.includes(r.status)));
    const current = done && Date.parse(done.createdAt) >= Date.parse(onboarding.createdAt) ? done : onboarding;
    const open = newest(mine.filter((r) => OPEN_RENEWAL.includes(r.status) && Date.parse(r.createdAt) >= Date.parse(current.createdAt)));
    out.files.push({ path: certPath(env, app), content: current.pem });
    if (open && open.pem !== current.pem) out.files.push({ path: renewalPath(env, app), content: open.pem });
    else out.remove.push(renewalPath(env, app));
  }
  return out;
}

/** CERT_PATH for the job (it validates that certificate): the one that changed, else any trusted one, else none. */
export function validationPath(state: TruststoreState, preferred?: string) {
  if (preferred && state.files.some((f) => f.path === preferred)) return preferred;
  return state.files[0]?.path ?? '';
}
