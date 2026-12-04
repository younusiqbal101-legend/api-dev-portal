import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  /** listen address; 127.0.0.1 = this computer only, 0.0.0.0 = all interfaces (containers) */
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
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

  GITHUB_API_URL: z.string().default('https://api.github.com'),
  GITHUB_TOKEN: z.string().default(''),
  GITHUB_APIM_OWNER: z.string().default('my-org'),
  GITHUB_APIM_REPO: z.string().default('apigee-apim'),
  GITHUB_APIM_BASE_BRANCH: z.string().default('develop'),

  JENKINS_URL: z.string().default('https://jenkins.example.com'),
  JENKINS_USER: z.string().default(''),
  JENKINS_API_TOKEN: z.string().default(''),
  JENKINS_FOLDER: z.string().default('apigee'),
  JENKINS_GIT_CREDENTIALS_ID: z.string().default('github-apim'),
  JENKINS_BUILD_TIMEOUT_SEC: z.coerce.number().default(1200),
  JENKINS_TRUSTSTORE_JOB: z.string().default('apigee-truststore'),

  CONFLUENCE_BASE_URL: z.string().default(''),
  CONFLUENCE_USER: z.string().default(''),
  CONFLUENCE_API_TOKEN: z.string().default(''),
  CONFLUENCE_SPACE_KEY: z.string().default('APIDESIGN'),
  CONFLUENCE_PARENT_PAGE_ID: z.string().optional(),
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

export const config = {
  env: env.NODE_ENV,
  port: env.PORT,
  host: env.HOST,
  corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()),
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
    gitCredentialsId: env.JENKINS_GIT_CREDENTIALS_ID,
    buildTimeoutSec: env.JENKINS_BUILD_TIMEOUT_SEC,
    truststoreJob: env.JENKINS_TRUSTSTORE_JOB,
  },
  confluence: {
    baseUrl: env.CONFLUENCE_BASE_URL,
    user: env.CONFLUENCE_USER,
    token: env.CONFLUENCE_API_TOKEN,
    spaceKey: env.CONFLUENCE_SPACE_KEY,
    parentPageId: env.CONFLUENCE_PARENT_PAGE_ID,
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
