import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { devRequestsService as svc } from './devRequests.service';
import { getRun } from '../provisioning/engine';
import { NotFound } from '../../common/errors';

export const devRequestsRouter = Router();
const cfgBody = z.object({ config: z.any() });

devRequestsRouter.get('/', asyncHandler(async (req, res) => res.json(await svc.list(req.user!, req.query.status as string | undefined))));
devRequestsRouter.get('/:id', asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id'), req.user!))));
devRequestsRouter.get('/:id/prefill', requireRole('DEVELOPER'), asyncHandler(async (req, res) => res.json(await svc.prefill(param(req, 'id')))));

devRequestsRouter.put('/:id/config', requireRole('DEVELOPER'), validateBody(cfgBody), asyncHandler(async (req, res) => res.json(await svc.saveDraft(param(req, 'id'), req.body.config, req.user!))));
devRequestsRouter.post('/:id/validate', requireRole('DEVELOPER', 'REVIEWER'), validateBody(cfgBody), asyncHandler(async (req, res) => res.json(await svc.validate(param(req, 'id'), req.body.config))));
devRequestsRouter.post('/:id/submit', requireRole('DEVELOPER'), validateBody(cfgBody), asyncHandler(async (req, res) => res.json(await svc.submit(param(req, 'id'), req.body.config, req.user!))));

devRequestsRouter.post(
  '/:id/review',
  requireRole('REVIEWER'),
  validateBody(z.object({ decision: z.enum(['APPROVED', 'CHANGES_REQUESTED']), comments: z.string().max(4000).optional(), checklist: z.record(z.boolean()).optional() })),
  asyncHandler(async (req, res) => res.json(await svc.review(param(req, 'id'), req.body, req.user!))),
);

devRequestsRouter.post('/:id/retry', requireRole('DEVELOPER', 'REVIEWER'), asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id'), req.user!))));

devRequestsRouter.get(
  '/:id/provisioning/:runId',
  asyncHandler(async (req, res) => {
    const run = await getRun(param(req, 'runId'));
    if (!run) throw NotFound('Provisioning run');
    res.json(run);
  }),
);
