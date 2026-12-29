import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { config } from './config';
import { logger } from './common/logger';
import { authenticate } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './modules/auth/auth.routes';
import { usersRouter } from './modules/users/users.routes';
import { governanceRouter } from './modules/governance/governance.routes';
import { designsRouter } from './modules/designs/designs.routes';
import { devRequestsRouter } from './modules/devrequests/devRequests.routes';
import { onboardingRouter } from './modules/onboarding/onboarding.routes';
import { catalogRouter } from './modules/catalog/catalog.routes';
import { publicationsRouter } from './modules/publications/publications.routes';
import { credentialsRouter } from './modules/credentials/credentials.routes';
import { changeRequestsRouter } from './modules/credentials/changeRequests.routes';
import { adminRouter, notificationsRouter } from './modules/admin/admin.routes';
import { specgenRouter } from './modules/specgen/specgen.routes';
import { analyticsRouter } from './modules/analytics/analytics.routes';
import { journeyRouter } from './modules/journey/journey.routes';
import { errorDeploymentsRouter, errorsRouter, errorSystemsRouter } from './modules/errors/errors.routes';
import { trafficRouter } from './modules/traffic/traffic.routes';
import { usageRouter } from './modules/usage/usage.routes';
import { observabilityRouter } from './modules/observability/observability.routes';
import { configRouter } from './modules/config/config.routes';
import { releaseRouter } from './modules/releases/release.routes';
import { securityRouter } from './modules/security/security.routes';
import { dataRouter } from './modules/data/data.routes';
import { patternsRouter } from './modules/patterns/patterns.routes';
import { designGovRouter } from './modules/designgov/designgov.routes';
import { testingRouter } from './modules/testing/testing.routes';
import { lifecycleRouter } from './modules/lifecycle/lifecycle.routes';
import { kvmConfigRouter } from './modules/kvmconfig/kvmconfig.routes';
import { sqliRouter } from './modules/sqli/sqli.routes';
// workflows register themselves with the provisioning engine on import
import './modules/provisioning/devRequest.workflow';
import './modules/provisioning/onboarding.workflow';
import './modules/provisioning/specGeneration.workflow';
import './modules/provisioning/certRenewal.workflow';
import './modules/provisioning/errorDeployment.workflow';
import './modules/provisioning/platformDeployment.workflow';
import './modules/provisioning/trafficDeployment.workflow';
import './modules/provisioning/observabilityDeployment.workflow';
import './modules/provisioning/configChange.workflow';
import './modules/provisioning/releaseRequest.workflow';
import './modules/provisioning/securityDeployment.workflow';
import './modules/provisioning/dataDeployment.workflow';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy); // client address the login rate limit counts per client
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins, credentials: false }));
  app.use(express.json({ limit: '2mb' }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));

  app.get('/health', (_req, res) => res.json({ status: 'UP', integrations: config.mockIntegrations ? 'mock' : 'live', mocked: config.mockIntegrations ? 'all' : config.partiallyMocked }));

  const api = express.Router();
  api.use('/auth', authRouter);
  api.use(authenticate); // everything below requires a valid portal token
  api.use('/users', usersRouter);
  api.use('/governance', governanceRouter);
  api.use('/designs', designsRouter);
  api.use('/spec-generation', specgenRouter); // DESIGNER only
  api.use('/dev-requests', devRequestsRouter);
  api.use('/onboarding', onboardingRouter);
  api.use('/catalog', catalogRouter);
  api.use('/publications', publicationsRouter);
  api.use('/credentials', credentialsRouter);
  api.use('/consumer-requests', changeRequestsRouter);
  api.use('/error-systems', errorSystemsRouter);
  api.use('/errors', errorsRouter);
  api.use('/error-deployments', errorDeploymentsRouter);
  api.use('/traffic', trafficRouter); // F4 Traffic & Consumption framework
  api.use('/usage', usageRouter); // consumer usage dashboard (Apigee analytics, read only)
  api.use('/observability', observabilityRouter); // F5 Observability & Logging framework
  api.use('/config', configRouter); // F7 Configuration, Environments & Secrets framework
  api.use('/releases', releaseRouter); // F8 CI/CD & Release Management framework
  api.use('/security', securityRouter); // F2 API Security Profiles framework
  api.use('/data', dataRouter); // F3 Data Governance & Privacy framework
  api.use('/design-governance', designGovRouter); // F1 API Design Governance framework
  api.use('/patterns', patternsRouter); // F6 reusable mediation & integration patterns
  api.use('/testing', testingRouter); // F9 API testing & quality framework
  api.use('/lifecycle', lifecycleRouter); // F10 API lifecycle, versioning & deprecation framework
  api.use('/sqli', sqliRouter); // SQL injection protection (patterns, settings per API, deployments)
  api.use('/kvm-config', kvmConfigRouter); // Configuration management framework (environment KVM entries)
  api.use('/admin', adminRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/analytics', analyticsRouter);
  api.use('/journey', journeyRouter);
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
