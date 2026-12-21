import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { CFG_EDITORS, CFG_OPERATORS, CFG_SECRET_OWNERS, CFG_STAFF, configService as svc } from './config.service';
import { ConfigChangeInput, DriftRunInput, EnvironmentInput, ResolveInput } from './config.schema';

/**
 * F7 Configuration, Environments & Secrets (RACI F7: SEC accountable, OPS + DEV responsible, ARCH consulted, TEST informed).
 * Every staff role reads; the service checks who may change what (environment matrix: OPS / ARCHITECT, rotation policy:
 * SECURITY, API configuration: DEVELOPER / OPS / ARCHITECT, drift resolution: OPS / ARCHITECT, secret findings: + SECURITY).
 */
const qs = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export const configRouter = Router();
configRouter.use(requireRole(...CFG_STAFF));

configRouter.get('/standard', (_req, res) => res.json(svc.standard()));
configRouter.get('/environments', asyncHandler(async (_req, res) => res.json(await svc.environments())));
configRouter.put('/environments/:env', requireRole(...CFG_OPERATORS, ...CFG_SECRET_OWNERS), validateBody(EnvironmentInput),
  asyncHandler(async (req, res) => res.json(await svc.updateEnvironment(param(req, 'env'), req.body, req.user!))));

configRouter.get('/apis', asyncHandler(async (_req, res) => res.json(await svc.apis())));
configRouter.get('/apis/:proxy', asyncHandler(async (req, res) => res.json(await svc.apiConfig(param(req, 'proxy')))));

configRouter.get('/changes', asyncHandler(async (req, res) => res.json(await svc.listChanges({ environment: qs(req.query.environment), proxy: qs(req.query.proxy) }))));
configRouter.get('/changes/:id', asyncHandler(async (req, res) => res.json(await svc.getChange(param(req, 'id')))));
configRouter.post('/changes', requireRole(...CFG_EDITORS), validateBody(ConfigChangeInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createChange(req.body, req.user!))));
configRouter.post('/changes/:id/retry', requireRole(...CFG_EDITORS), asyncHandler(async (req, res) => res.json(await svc.retryChange(param(req, 'id'), req.user!))));

configRouter.get('/drift', asyncHandler(async (req, res) => res.json(await svc.listDriftRuns(qs(req.query.environment)))));
configRouter.get('/drift/:id', asyncHandler(async (req, res) => res.json(await svc.getDriftRun(param(req, 'id')))));
// a drift check only reads: OPS, ARCHITECT, SECURITY and DEVELOPER may start one
configRouter.post('/drift', requireRole(...CFG_OPERATORS, ...CFG_SECRET_OWNERS, 'DEVELOPER'), validateBody(DriftRunInput),
  asyncHandler(async (req, res) => res.status(201).json(await svc.startDrift(req.body, req.user!))));
configRouter.post('/drift/findings/:id/resolve', requireRole(...CFG_OPERATORS, ...CFG_SECRET_OWNERS), validateBody(ResolveInput),
  asyncHandler(async (req, res) => res.json(await svc.resolveFinding(param(req, 'id'), req.body, req.user!))));

configRouter.get('/secrets/:env', asyncHandler(async (req, res) => res.json(await svc.secrets(param(req, 'env')))));
