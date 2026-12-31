import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  /** listen address; 127.0.0.1 = this computer only, 0.0.0.0 = all interfaces (containers) */
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  /**
   * Express "trust proxy": which proxies may set the client address (X-Forwarded-For) that the login rate limit counts
   * per client. "loopback" (default) trusts only proxies on this computer (the Vite dev proxy, a local tunnel such as
   * cloudflared), so each remote user counts separately; a direct client cannot fake its address. Behind a load balancer
   * use the number of proxy hops (e.g. 1); "false" ignores X-Forwarded-For.
   */
  TRUST_PROXY: z.string().default('loopback'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 chars'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  TEMPLATES_DIR: z.string().default('../../templates'),

  DATABASE_URL: z.string(),

  INTEGRATIONS_MODE: z.enum(['mock', 'live']).default('mock'),
  /** live mode only: comma-separated integrations that stay mocked while the rest is live,
   *  e.g. "confluence,mail". Names: apigee, secrets, github, jenkins, confluence, mail, sandbox */
  MOCK_INTEGRATIONS: z.string().default(''),

  APIGEE_ORG: z.string().default('my-gcp-project'),
  APIGEE_DEV_ENV: z.string().default('dev'),
  APIGEE_SANDBOX_ENV: z.string().default('sandbox'),
  APIGEE_HOSTNAME_DEV: z.string().default('api-dev.example.com'),
  APIGEE_HOSTNAME_SANDBOX: z.string().default('api-sandbox.example.com'),
  /** optional service account proxies are deployed with (needed for Google ID token backends / Cloud Logging) */
  APIGEE_PROXY_SERVICE_ACCOUNT: z.string().default(''),
  /** GCP project holding Secret Manager secrets; defaults to the Apigee org (= project id) */
  SECRETS_PROJECT: z.string().default(''),
  /** Non-production environments the manual branch pipeline may deploy to (comma-separated).
   *  Default: APIGEE_DEV_ENV,APIGEE_SANDBOX_ENV. Production is never allowed here. */
  APIGEE_NONPROD_ENVS: z.string().default(''),
  /** Production Apigee env / org – only used to VERIFY what is live (deployments to prod run in Jenkins). Optional. */
  APIGEE_PROD_ENV: z.string().default(''),
  APIGEE_PROD_ORG: z.string().default(''),

  GITHUB_API_URL: z.string().default('https://api.github.com'),
  GITHUB_TOKEN: z.string().default(''),
  GITHUB_APIM_OWNER: z.string().default('my-org'),
  GITHUB_APIM_REPO: z.string().default('apigee-apim'),
  GITHUB_APIM_BASE_BRANCH: z.string().default('develop'),

  JENKINS_URL: z.string().default('https://jenkins.example.com'),
  JENKINS_USER: z.string().default(''),
  JENKINS_API_TOKEN: z.string().default(''),
  JENKINS_FOLDER: z.string().default('apigee'),
  /** Folders inside JENKINS_FOLDER for the manual jobs. Job names are the same in every folder, so these cannot be empty. */
  JENKINS_BRANCH_FOLDER: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/, 'needs a folder name').default('release-nonprod'),
  JENKINS_PROD_FOLDER: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/, 'needs a folder name').default('release-prod'),
  /** Folder inside JENKINS_FOLDER for the jobs the portal runs. Empty = directly in JENKINS_FOLDER. */
  JENKINS_PORTAL_FOLDER: z.string().regex(/^[A-Za-z0-9_-]{0,60}$/).default(''),
  JENKINS_GIT_CREDENTIALS_ID: z.string().default('github-apim'),
  JENKINS_BUILD_TIMEOUT_SEC: z.coerce.number().default(1200),
  JENKINS_TRUSTSTORE_JOB: z.string().default('apigee-truststore'),
  /** Create the manual release jobs (release-prod from the default branch, release-nonprod for any branch to non-prod). */
  JENKINS_MANUAL_PIPELINES: z.enum(['true', 'false']).default('true'),
  /** true once sf-mtls-cert-binding-v1 accepting several fingerprints per app is deployed: enables certificate renewal with overlap */
  APIGEE_CERT_BINDING_MULTI: z.enum(['true', 'false']).default('false'),
  /** Branch selection in the manual branch job: dropdown (Git Parameter plugin), text, or auto-detect. */
  JENKINS_BRANCH_PICKER: z.enum(['auto', 'dropdown', 'text']).default('auto'),
  /** Environment KVM holding the error catalogue. Must match mapIdentifier in sf-error-handler-v1. */
  ERROR_KVM_NAME: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/).default('error-catalog'),
  /** Environment KVM holding the traffic limits (F4). Must match mapIdentifier in sf-traffic-policy-v1. */
  TRAFFIC_KVM_NAME: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/).default('traffic-limits'),

  CONFLUENCE_BASE_URL: z.string().default(''),
  CONFLUENCE_USER: z.string().default(''),
  CONFLUENCE_API_TOKEN: z.string().default(''),
  CONFLUENCE_SPACE_KEY: z.string().default('APIDESIGN'),
  CONFLUENCE_PARENT_PAGE_ID: z.string().optional(),
  /** The two folder pages under the parent page: designer pages and developer pages of every API */
  CONFLUENCE_DESIGN_FOLDER: z.string().trim().min(1).max(200).default('API Design Pages'),
  CONFLUENCE_DEVELOPER_FOLDER: z.string().trim().min(1).max(200).default('API Developer Pages'),
  /** basic = Confluence Cloud (email + API token) · bearer = Data Center / Server personal access token */
  CONFLUENCE_AUTH: z.enum(['basic', 'bearer']).default('basic'),

  // YAML generator (designer document analysis)
  SPEC_AI_PROVIDER: z.enum(['auto', 'anthropic', 'heuristic']).default('auto'),
  ANTHROPIC_API_KEY: z.string().default(''),
  SPEC_AI_MODEL: z.string().default('claude-sonnet-5-5'),
  SPEC_AI_MAX_INPUT_CHARS: z.coerce.number().default(400000),

  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  MAIL_FROM: z.string().default('api-portal@example.com'),
  PORTAL_BASE_URL: z.string().default('http://localhost:5173'),
});

const env = EnvSchema.parse(process.env);
const PROD_NAMES = ['prod', 'production', 'prd'];
const nonProdEnvs = (env.APIGEE_NONPROD_ENVS || `${env.APIGEE_DEV_ENV},${env.APIGEE_SANDBOX_ENV}`)
  .split(',')
  .map((s) => s.trim())
  .filter((s, i, all) => s && all.indexOf(s) === i);
const prodLike = nonProdEnvs.filter((e) => PROD_NAMES.includes(e.toLowerCase()));
if (env.APIGEE_PROD_ENV && nonProdEnvs.includes(env.APIGEE_PROD_ENV)) prodLike.push(env.APIGEE_PROD_ENV);
if (prodLike.length) throw new Error(`APIGEE_NONPROD_ENVS must not contain production environments: ${prodLike.join(', ')}`);

const jenkinsFolders = [env.JENKINS_BRANCH_FOLDER, env.JENKINS_PROD_FOLDER, env.JENKINS_PORTAL_FOLDER];
if (new Set(jenkinsFolders).size !== 3) throw new Error('JENKINS_BRANCH_FOLDER, JENKINS_PROD_FOLDER and JENKINS_PORTAL_FOLDER must be three different folders');

/** "false" / "true" / a hop count / an address list ("loopback", "10.0.0.0/8, loopback") as Express accepts it. */
export function parseTrustProxy(v: string): boolean | number | string {
  const t = v.trim();
  if (t === 'false' || t === '') return false;
  if (t === 'true') return true;
  if (/^\d+$/.test(t)) return Number(t);
  return t;
}

export const config = {
  env: env.NODE_ENV,
  port: env.PORT,
  host: env.HOST,
  corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()),
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  jwt: { secret: env.JWT_SECRET, expiresIn: env.JWT_EXPIRES_IN },
  templatesDir: path.resolve(process.cwd(), env.TEMPLATES_DIR),
  databaseUrl: env.DATABASE_URL,
  mockIntegrations: env.INTEGRATIONS_MODE === 'mock',
  partiallyMocked: env.MOCK_INTEGRATIONS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  apigee: {
    org: env.APIGEE_ORG,
    devEnv: env.APIGEE_DEV_ENV,
    sandboxEnv: env.APIGEE_SANDBOX_ENV,
    hostnames: { dev: env.APIGEE_HOSTNAME_DEV, sandbox: env.APIGEE_HOSTNAME_SANDBOX } as Record<string, string>,
    baseUrl: 'https://apigee.googleapis.com/v1',
    proxyServiceAccount: env.APIGEE_PROXY_SERVICE_ACCOUNT,
    /** targets offered by the manual branch pipeline; production is deployed only by the release-prod job */
    nonProdEnvs,
    /** repo folder holding production target server / KVM files (targetservers/prod, kvms/prod) */
    prodConfigFolder: 'prod',
    errorKvm: env.ERROR_KVM_NAME,
    trafficKvm: env.TRAFFIC_KVM_NAME,
    prodEnv: env.APIGEE_PROD_ENV,
    prodOrg: env.APIGEE_PROD_ORG,
    certBindingMulti: env.APIGEE_CERT_BINDING_MULTI === 'true',
  },
  github: {
    apiUrl: env.GITHUB_API_URL,
    token: env.GITHUB_TOKEN,
    owner: env.GITHUB_APIM_OWNER,
    repo: env.GITHUB_APIM_REPO,
    baseBranch: env.GITHUB_APIM_BASE_BRANCH,
  },
  jenkins: {
    url: env.JENKINS_URL,
    user: env.JENKINS_USER,
    token: env.JENKINS_API_TOKEN,
    folder: env.JENKINS_FOLDER,
    branchFolder: env.JENKINS_BRANCH_FOLDER,
    prodFolder: env.JENKINS_PROD_FOLDER,
    portalFolder: env.JENKINS_PORTAL_FOLDER,
    gitCredentialsId: env.JENKINS_GIT_CREDENTIALS_ID,
    buildTimeoutSec: env.JENKINS_BUILD_TIMEOUT_SEC,
    truststoreJob: env.JENKINS_TRUSTSTORE_JOB,
    manualPipelines: env.JENKINS_MANUAL_PIPELINES === 'true',
    branchPicker: env.JENKINS_BRANCH_PICKER,
  },
  confluence: {
    baseUrl: env.CONFLUENCE_BASE_URL,
    user: env.CONFLUENCE_USER,
    token: env.CONFLUENCE_API_TOKEN,
    spaceKey: env.CONFLUENCE_SPACE_KEY,
    parentPageId: env.CONFLUENCE_PARENT_PAGE_ID,
    folders: { DESIGN: env.CONFLUENCE_DESIGN_FOLDER, DEVELOPER: env.CONFLUENCE_DEVELOPER_FOLDER },
    auth: env.CONFLUENCE_AUTH,
  },
  secrets: { project: env.SECRETS_PROJECT || env.APIGEE_ORG },
  specgen: {
    /** auto = Claude when ANTHROPIC_API_KEY is set, otherwise the rule-based analyzer */
    provider: (env.SPEC_AI_PROVIDER === 'auto' ? (env.ANTHROPIC_API_KEY ? 'anthropic' : 'heuristic') : env.SPEC_AI_PROVIDER) as 'anthropic' | 'heuristic',
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    model: env.SPEC_AI_MODEL,
    maxInputChars: env.SPEC_AI_MAX_INPUT_CHARS,
  },
  mail: {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
    from: env.MAIL_FROM,
  },
  portalBaseUrl: env.PORTAL_BASE_URL,
};

export type AppConfig = typeof config;

export type IntegrationName = 'apigee' | 'secrets' | 'github' | 'jenkins' | 'confluence' | 'mail' | 'sandbox';

/** true when the integration must be simulated (global mock mode, or listed in MOCK_INTEGRATIONS in live mode). */
export const isMock = (name: IntegrationName) => config.mockIntegrations || config.partiallyMocked.includes(name);
