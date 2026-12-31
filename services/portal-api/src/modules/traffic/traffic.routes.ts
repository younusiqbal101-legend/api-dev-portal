/**
 * /api/v1/traffic – F4 Traffic & Consumption framework. Role rules (who does what) follow F4.6:
 *   tiers            read: everyone signed in · write: PRODUCT_OWNER
 *   proxy limits     read: staff · write: DEVELOPER, ARCHITECT (ceilings: ARCHITECT only) · approve: ARCHITECT
 *   consumer limits  read: staff, consumers (own apps) · write: PRODUCT_OWNER, ARCHITECT, DEVELOPER
 *                    approve: the API's PRODUCT_OWNER (+ ARCHITECT above the ceiling) · emergency suspension: SECURITY
 *   deployments      read: staff · deploy: DEVELOPER, ARCHITECT, SECURITY · production: Jenkins release-prod job
 * ADMIN passes every role check (middleware/auth).
 */
import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { DEPLOYERS, LIMIT_AUTHORS, PROXY_AUTHORS, STAFF, trafficService as svc } from './traffic.service';
import { trafficDeploymentsService as deploy } from './trafficDeployments.service';
import {
  ConsumerLimitInput, ConsumerLimitUpdate, EmergencySuspendInput, EndInput, ProxyLimitsUpdate, RejectInput, ReviewInput, TierInput, TierUpdate,
  TrafficDeploymentInput, TrafficSelectionSchema,
} from './traffic.schema';

const csv = (v: unknown) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export const trafficRouter = Router();

// ---------------------------------------------------------------- tiers
trafficRouter.get('/tiers', asyncHandler(async (req, res) => res.json(await svc.listTiers(req.query.all === 'true'))));
trafficRouter.post('/tiers', requireRole('PRODUCT_OWNER'), validateBody(TierInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createTier(req.body, req.user!))));
trafficRouter.put('/tiers/:id', requireRole('PRODUCT_OWNER'), validateBody(TierUpdate), asyncHandler(async (req, res) => res.json(await svc.updateTier(param(req, 'id'), req.body, req.user!))));

// ---------------------------------------------------------------- consumer view (consumers and staff)
trafficRouter.get('/apps', asyncHandler(async (req, res) => res.json(await svc.apps(req.user!))));
trafficRouter.get('/my-limits', asyncHandler(async (req, res) => res.json(await svc.myLimits(req.user!))));
trafficRouter.get('/apps/:app/effective', asyncHandler(async (req, res) => res.json(await svc.effectiveForApp(param(req, 'app'), req.user!))));
trafficRouter.get('/limits', asyncHandler(async (req, res) => {
  const q = req.query;
  res.json(await svc.searchLimits({
    status: csv(q.status).map((s) => s.toUpperCase()), app: str(q.app), proxy: str(q.proxy), product: str(q.product), task: str(q.task),
    level: str(q.level)?.toUpperCase(), awaitingMe: q.awaitingMe === 'true', expiring: q.expiring === 'true',
  }, req.user!));
}));
trafficRouter.get('/limits/:id', asyncHandler(async (req, res) => res.json(await svc.getLimit(param(req, 'id'), req.user!))));

// ---------------------------------------------------------------- consumer limits (API team / product owner)
trafficRouter.post('/limits/preview', requireRole(...LIMIT_AUTHORS, 'SECURITY'), asyncHandler(async (req, res) => {
  const parsed = ConsumerLimitInput.safeParse(req.body);
  if (!parsed.success) return res.json({ invalid: parsed.error.flatten() });
  res.json(await svc.previewLimit(parsed.data, typeof req.query.excludeId === 'string' ? req.query.excludeId : undefined));
}));
trafficRouter.post('/limits', requireRole(...LIMIT_AUTHORS), validateBody(ConsumerLimitInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createLimit(req.body, req.user!).then((r) => svc.getLimit(r.id, req.user!)))));
trafficRouter.put('/limits/:id', requireRole(...LIMIT_AUTHORS), validateBody(ConsumerLimitUpdate), asyncHandler(async (req, res) => res.json(await svc.updateLimit(param(req, 'id'), req.body, req.user!))));
trafficRouter.post('/limits/:id/submit', requireRole(...LIMIT_AUTHORS), asyncHandler(async (req, res) => res.json(await svc.submitLimit(param(req, 'id'), req.user!))));
trafficRouter.post('/limits/:id/approve', requireRole('PRODUCT_OWNER', 'ARCHITECT'), validateBody(ReviewInput), asyncHandler(async (req, res) => res.json(await svc.approveLimit(param(req, 'id'), req.body.comment, req.user!))));
trafficRouter.post('/limits/:id/reject', requireRole('PRODUCT_OWNER', 'ARCHITECT'), validateBody(RejectInput), asyncHandler(async (req, res) => res.json(await svc.rejectLimit(param(req, 'id'), req.body.comment, req.user!))));
trafficRouter.post('/limits/:id/end', requireRole(...LIMIT_AUTHORS, 'SECURITY'), validateBody(EndInput), asyncHandler(async (req, res) => res.json(await svc.endLimit(param(req, 'id'), req.body, req.user!))));
trafficRouter.post('/suspensions', requireRole('SECURITY'), validateBody(EmergencySuspendInput), asyncHandler(async (req, res) => res.status(201).json(await svc.emergencySuspend(req.body, req.user!))));

// ---------------------------------------------------------------- proxy limits (defaults + ceilings)
trafficRouter.get('/proxies', requireRole(...STAFF), asyncHandler(async (_req, res) => res.json(await svc.proxies())));
trafficRouter.get('/proxies/:proxy', requireRole(...STAFF), asyncHandler(async (req, res) => res.json(await svc.getProxyLimits(param(req, 'proxy')))));
trafficRouter.put('/proxies/:proxy', requireRole(...PROXY_AUTHORS), validateBody(ProxyLimitsUpdate), asyncHandler(async (req, res) => res.json(await svc.saveProxyLimits(param(req, 'proxy'), req.body, req.user!))));
trafficRouter.post('/proxies/:proxy/submit', requireRole(...PROXY_AUTHORS), asyncHandler(async (req, res) => res.json(await svc.submitProxyLimits(param(req, 'proxy'), req.user!))));
trafficRouter.post('/proxies/:proxy/approve', requireRole('ARCHITECT'), validateBody(ReviewInput), asyncHandler(async (req, res) => res.json(await svc.reviewProxyLimits(param(req, 'proxy'), 'APPROVED', req.body.comment, req.user!))));
trafficRouter.post('/proxies/:proxy/reject', requireRole('ARCHITECT'), validateBody(RejectInput), asyncHandler(async (req, res) => res.json(await svc.reviewProxyLimits(param(req, 'proxy'), 'REJECTED', req.body.comment, req.user!))));

trafficRouter.get('/tasks/:task', requireRole(...STAFF), asyncHandler(async (req, res) => res.json(await svc.taskDetail(param(req, 'task')))));

// ---------------------------------------------------------------- deployments
trafficRouter.get('/deployments/environments', requireRole(...STAFF), (_req, res) => res.json(deploy.environments()));
trafficRouter.get('/deployments', requireRole(...STAFF), asyncHandler(async (req, res) => {
  const q = req.query;
  res.json(await deploy.list({ environment: str(q.environment), status: str(q.status), setName: str(q.setName) }));
}));
trafficRouter.post('/deployments/preview', requireRole(...STAFF), validateBody(TrafficSelectionSchema), asyncHandler(async (req, res) => res.json(await deploy.preview(req.body))));
trafficRouter.post('/deployments', requireRole(...DEPLOYERS), validateBody(TrafficDeploymentInput), asyncHandler(async (req, res) => res.status(201).json(await deploy.create(req.body, req.user!))));
trafficRouter.post('/deployments/verify/:environment', requireRole(...DEPLOYERS, 'PRODUCT_OWNER'), asyncHandler(async (req, res) => res.json(await deploy.verifyEnvironment(param(req, 'environment'), undefined, req.user!))));
trafficRouter.get('/deployments/:id', requireRole(...STAFF), asyncHandler(async (req, res) => res.json(await deploy.get(param(req, 'id')))));
trafficRouter.post('/deployments/:id/retry', requireRole(...DEPLOYERS), asyncHandler(async (req, res) => res.json(await deploy.retry(param(req, 'id'), req.user!))));
