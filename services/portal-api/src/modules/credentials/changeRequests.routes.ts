import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { changeRequestsService as svc, QuotaInput, RenewalInput } from './changeRequests.service';

/** Quota increase and certificate renewal requests (RG10 step 8). Who may act is checked in the service. */
export const changeRequestsRouter = Router();

changeRequestsRouter.get('/', asyncHandler(async (req, res) => res.json(await svc.list(req.user!))));
changeRequestsRouter.post('/quota', validateBody(QuotaInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createQuota(req.body, req.user!))));
changeRequestsRouter.post('/certificate', validateBody(RenewalInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createRenewal(req.body, req.user!))));
changeRequestsRouter.get('/:id', asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id'), req.user!))));
changeRequestsRouter.post(
  '/:id/review',
  validateBody(z.object({ decision: z.enum(['APPROVED', 'REJECTED']), comments: z.string().max(2000).optional() })),
  asyncHandler(async (req, res) => res.json(await svc.review(param(req, 'id'), req.body.decision, req.body.comments, req.user!))),
);
changeRequestsRouter.post('/:id/finish', asyncHandler(async (req, res) => res.json(await svc.finish(param(req, 'id'), req.user!))));
changeRequestsRouter.post('/:id/retry', asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id'), req.user!))));
