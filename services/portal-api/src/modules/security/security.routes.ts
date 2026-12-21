import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { securityService as svc } from './security.service';
import { DeploymentInput, ExceptionDecisionInput, ExceptionInput, ProfileUpdateInput, RevokeInput, SettingsInput } from './security.schema';
import { EXCEPTION_REQUESTERS, SEC_DEPLOYERS, SEC_OWNERS, SEC_STAFF } from './security.standard';

/**
 * F2 API Security Profiles (RACI F2: SEC accountable, ARCH + DEV responsible, OPS / DES consulted, PO / TEST informed).
 * Everybody on the API team reads the standard, the profiles, coverage and exceptions. SECURITY changes profiles and
 * environment settings and decides exceptions; DEVELOPER / ARCHITECT / OPS request exceptions; SECURITY / OPS / ARCHITECT
 * run security deployments. ADMIN passes every role check.
 */
export const securityRouter = Router();
securityRouter.use(requireRole(...SEC_STAFF));

const q = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

securityRouter.get('/standard', (_req, res) => res.json(svc.standard()));
securityRouter.get('/profiles', asyncHandler(async (_req, res) => res.json(await svc.listProfiles())));
securityRouter.get('/profiles/options', asyncHandler(async (req, res) => res.json(await svc.options(q(req.query.consumerType)))));
securityRouter.get('/profiles/:name', asyncHandler(async (req, res) => res.json(await svc.getProfile(param(req, 'name')))));
securityRouter.put('/profiles/:name', requireRole(...SEC_OWNERS), validateBody(ProfileUpdateInput), asyncHandler(async (req, res) => res.json(await svc.updateProfile(param(req, 'name'), req.body, req.user!))));

securityRouter.get('/settings', asyncHandler(async (_req, res) => res.json(await svc.listSettings())));
securityRouter.get('/settings/:env', asyncHandler(async (req, res) => res.json(await svc.getSettings(param(req, 'env')))));
securityRouter.put('/settings/:env', requireRole(...SEC_OWNERS), validateBody(SettingsInput), asyncHandler(async (req, res) => res.json(await svc.updateSettings(param(req, 'env'), req.body, req.user!))));

securityRouter.get('/coverage', asyncHandler(async (_req, res) => res.json(await svc.coverage())));
securityRouter.get('/status/:env', asyncHandler(async (req, res) => res.json(await svc.status(param(req, 'env')))));

securityRouter.get('/exceptions', asyncHandler(async (req, res) => res.json(await svc.listExceptions({ status: q(req.query.status), proxy: q(req.query.proxy) }))));
securityRouter.get('/exceptions/:id', asyncHandler(async (req, res) => res.json(await svc.getException(param(req, 'id')))));
securityRouter.post('/exceptions', requireRole(...EXCEPTION_REQUESTERS, ...SEC_OWNERS), validateBody(ExceptionInput), asyncHandler(async (req, res) => res.status(201).json(await svc.requestException(req.body, req.user!))));
securityRouter.post('/exceptions/:id/decision', requireRole(...SEC_OWNERS), validateBody(ExceptionDecisionInput), asyncHandler(async (req, res) => res.json(await svc.decideException(param(req, 'id'), req.body, req.user!))));
securityRouter.post('/exceptions/:id/revoke', requireRole(...SEC_OWNERS), validateBody(RevokeInput), asyncHandler(async (req, res) => res.json(await svc.revokeException(param(req, 'id'), req.body.comment, req.user!))));

securityRouter.get('/deployments', asyncHandler(async (req, res) => res.json(await svc.list(q(req.query.environment)))));
securityRouter.get('/deployments/preview/:env', asyncHandler(async (req, res) => res.json(await svc.preview(param(req, 'env')))));
securityRouter.get('/deployments/:id', asyncHandler(async (req, res) => res.json(await svc.getDeployment(param(req, 'id')))));
securityRouter.post('/deployments', requireRole(...SEC_DEPLOYERS), validateBody(DeploymentInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createDeployment(req.body, req.user!))));
securityRouter.post('/deployments/:id/retry', requireRole(...SEC_DEPLOYERS), asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id'), req.user!))));
