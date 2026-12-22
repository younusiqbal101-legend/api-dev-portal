import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import type { Role } from '../../types/domain';
import { observabilityService as svc } from './observability.service';
import { DeploymentInput, FindInput, PayloadLoggingInput, SettingsInput } from './observability.schema';

/**
 * F5 Observability & Logging (RACI F5: ARCH accountable, OPS + DEV responsible, SEC / DATA consulted, PO / DES / TEST informed).
 * Everybody on the API team can read the standard, what is live and use Find a call; OPS and ARCHITECT change settings
 * and run deployments; SECURITY and DATA decide payload logging of the target / callout entries (ADMIN passes every
 * role check).
 */
export const OBS_STAFF: Role[] = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DATA', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'PUBLISHER'];
export const OBS_OPERATORS: Role[] = ['OPS', 'ARCHITECT'];
export const PAYLOAD_DECIDERS: Role[] = ['SECURITY', 'DATA'];

export const observabilityRouter = Router();
observabilityRouter.use(requireRole(...OBS_STAFF));

observabilityRouter.get('/standard', (_req, res) => res.json(svc.standard()));
observabilityRouter.get('/settings', asyncHandler(async (_req, res) => res.json(await svc.listSettings())));
observabilityRouter.get('/settings/:env', asyncHandler(async (req, res) => res.json(await svc.getSettings(param(req, 'env')))));
observabilityRouter.put('/settings/:env', requireRole(...OBS_OPERATORS), validateBody(SettingsInput), asyncHandler(async (req, res) => res.json(await svc.updateSettings(param(req, 'env'), req.body, req.user!))));
observabilityRouter.put('/settings/:env/payload-logging', requireRole(...PAYLOAD_DECIDERS), validateBody(PayloadLoggingInput), asyncHandler(async (req, res) => res.json(await svc.updatePayloadLogging(param(req, 'env'), req.body, req.user!))));
observabilityRouter.get('/status/:env', asyncHandler(async (req, res) => res.json(await svc.status(param(req, 'env')))));
observabilityRouter.post('/find', validateBody(FindInput), asyncHandler(async (req, res) => res.json(await svc.find(req.body.id, req.body.environment))));
observabilityRouter.get('/apis/:proxy/links', (req, res, next) => {
  try {
    res.json(svc.apiLinks(param(req, 'proxy')));
  } catch (e) {
    next(e);
  }
});

observabilityRouter.get('/deployments', asyncHandler(async (req, res) => res.json(await svc.list(typeof req.query.environment === 'string' ? req.query.environment : undefined))));
observabilityRouter.get('/deployments/preview/:env', asyncHandler(async (req, res) => res.json(await svc.preview(param(req, 'env')))));
observabilityRouter.get('/deployments/:id', asyncHandler(async (req, res) => res.json(await svc.getDeployment(param(req, 'id')))));
observabilityRouter.post('/deployments', requireRole(...OBS_OPERATORS), validateBody(DeploymentInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createDeployment(req.body, req.user!))));
observabilityRouter.post('/deployments/:id/retry', requireRole(...OBS_OPERATORS), asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id'), req.user!))));
