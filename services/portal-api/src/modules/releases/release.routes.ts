import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { releaseService as svc } from './release.service';
import { REL_POLICY_OWNERS, REL_REQUESTERS, REL_SECURITY_OWNERS, REL_STAFF } from './release.standard';
import { DecisionInput, EvidenceInput, PolicyInput, PromotionInput, RollbackInput } from './release.schema';

/**
 * F8 CI/CD & Release Management (RACI F8: ARCH accountable, OPS responsible, DEV / TEST / SEC consulted, PO approves
 * production). Every staff role reads; the service checks who may change what (policy: ARCHITECT, security gate: + SECURITY,
 * requests: DEVELOPER / OPS / ARCHITECT, approvals: the roles the policy names, never the requester).
 */
const qs = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const days = (v: unknown) => (typeof v === 'string' && /^[0-9]{1,3}$/.test(v) ? Number(v) : 30);

export const releaseRouter = Router();
releaseRouter.use(requireRole(...REL_STAFF));

releaseRouter.get('/overview', asyncHandler(async (req, res) => res.json(await svc.overview(days(req.query.days)))));
releaseRouter.get('/dora/:env', asyncHandler(async (req, res) => res.json(await svc.dora(param(req, 'env'), days(req.query.days)))));

releaseRouter.get('/policy', asyncHandler(async (_req, res) => res.json(await svc.getPolicy())));
releaseRouter.put('/policy', requireRole(...REL_POLICY_OWNERS, ...REL_SECURITY_OWNERS), validateBody(PolicyInput), asyncHandler(async (req, res) => res.json(await svc.updatePolicy(req.body, req.user!))));
releaseRouter.post('/policy/publish', requireRole(...REL_POLICY_OWNERS, ...REL_SECURITY_OWNERS), asyncHandler(async (req, res) => res.json(await svc.publishGates(req.user!))));

releaseRouter.get('/apis/:proxy', asyncHandler(async (req, res) => res.json(await svc.apiReleases(param(req, 'proxy')))));
releaseRouter.post('/apis/:proxy/sync', requireRole(...REL_REQUESTERS), asyncHandler(async (req, res) => res.json(await svc.syncProxy(param(req, 'proxy')))));

releaseRouter.get('/requests', asyncHandler(async (req, res) =>
  res.json(await svc.listRequests({ status: qs(req.query.status), proxy: qs(req.query.proxy), awaiting: req.query.awaiting === 'me' }, req.user!))));
releaseRouter.get('/requests/:id', asyncHandler(async (req, res) => {
  const r = await svc.getRequest(param(req, 'id'));
  res.json({ ...r, canDecide: await svc.rolesUserCanDecide(r, req.user!) });
}));
releaseRouter.post('/promotions', requireRole(...REL_REQUESTERS), validateBody(PromotionInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createPromotion(req.body, req.user!))));
releaseRouter.post('/rollbacks', requireRole(...REL_REQUESTERS), validateBody(RollbackInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createRollback(req.body, req.user!))));
releaseRouter.post('/requests/:id/decision', validateBody(DecisionInput), asyncHandler(async (req, res) => res.json(await svc.decide(param(req, 'id'), req.body, req.user!))));
releaseRouter.post('/requests/:id/evidence', validateBody(EvidenceInput), asyncHandler(async (req, res) => res.json(await svc.addEvidence(param(req, 'id'), req.body, req.user!))));
releaseRouter.post('/requests/:id/cancel', asyncHandler(async (req, res) => res.json(await svc.cancel(param(req, 'id'), req.user!))));
releaseRouter.post('/requests/:id/retry', asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id'), req.user!))));
releaseRouter.post('/requests/:id/check-production', asyncHandler(async (req, res) => res.json(await svc.checkProduction(param(req, 'id'), req.user!))));
