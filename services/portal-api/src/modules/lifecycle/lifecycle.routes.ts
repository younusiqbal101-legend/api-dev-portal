import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { PlanInput, ReasonInput, TaskDoneInput } from './lifecycle.schema';
import { lifecycleService as svc } from './lifecycle.service';
import { LIFECYCLE_STAFF, PLANNERS } from './lifecycle.standard';

/** F10 API lifecycle, versioning & deprecation: inventory, compatibility, consumer impact, planned APIs, retirement tasks, KPIs. */
export const lifecycleRouter = Router();
const q = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

lifecycleRouter.use(requireRole(...LIFECYCLE_STAFF));
lifecycleRouter.get('/standard', (_req, res) => res.json(svc.standard()));
lifecycleRouter.get('/inventory', asyncHandler(async (_req, res) => res.json(await svc.inventory())));
lifecycleRouter.get('/kpis', asyncHandler(async (req, res) => res.json(await svc.kpis(Math.min(Math.max(Number(q(req.query.days) ?? 365) || 365, 30), 1095)))));
lifecycleRouter.get('/apis/:designId', asyncHandler(async (req, res) => res.json(await svc.api(param(req, 'designId')))));
lifecycleRouter.get('/apis/:designId/impact', asyncHandler(async (req, res) => res.json(await svc.impact(param(req, 'designId')))));
lifecycleRouter.get('/compare', asyncHandler(async (req, res) => res.json(await svc.compare(String(q(req.query.from) ?? ''), String(q(req.query.to) ?? '')))));

lifecycleRouter.get('/plans', asyncHandler(async (req, res) => res.json(await svc.plans(q(req.query.status)))));
lifecycleRouter.post('/plans', requireRole(...PLANNERS), validateBody(PlanInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createPlan(req.body, req.user!))));
lifecycleRouter.post('/plans/:id/cancel', requireRole(...PLANNERS), validateBody(ReasonInput), asyncHandler(async (req, res) => res.json(await svc.cancelPlan(param(req, 'id'), req.body.reason, req.user!))));

lifecycleRouter.get('/tasks', asyncHandler(async (req, res) => res.json(await svc.tasks(q(req.query.status)))));
lifecycleRouter.post('/tasks/:id/done', validateBody(TaskDoneInput), asyncHandler(async (req, res) => res.json(await svc.completeTask(param(req, 'id'), req.body.note, req.user!))));
