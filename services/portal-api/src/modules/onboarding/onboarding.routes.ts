import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { OnboardingInput, onboardingService as svc } from './onboarding.service';
import { inspectClientCert } from './certificate';

export const onboardingRouter = Router();

onboardingRouter.get('/products', asyncHandler(async (req, res) => res.json(await svc.availableProducts(req.user!))));
onboardingRouter.post(
  '/inspect-certificate',
  validateBody(z.object({ pem: z.string().min(1) })),
  asyncHandler(async (req, res) => res.json(inspectClientCert(req.body.pem))),
);
onboardingRouter.get('/', asyncHandler(async (req, res) => res.json(await svc.list(req.user!))));
onboardingRouter.post('/', validateBody(OnboardingInput), asyncHandler(async (req, res) => res.status(201).json(await svc.create(req.body, req.user!))));
onboardingRouter.get('/:id', asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id'), req.user!))));
onboardingRouter.post(
  '/:id/review',
  requireRole('SECURITY', 'APPROVER', 'PRODUCT_OWNER'),
  validateBody(
    z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      comments: z.string().max(2000).optional(),
      dpoConfirmed: z.boolean().optional(),
      dpoReference: z.string().max(200).optional(),
    }),
  ),
  asyncHandler(async (req, res) =>
    res.json(await svc.review(param(req, 'id'), req.body.decision, req.body.comments, req.user!, { confirmed: req.body.dpoConfirmed, reference: req.body.dpoReference })),
  ),
);
onboardingRouter.post('/:id/retry', requireRole('SECURITY', 'APPROVER'), asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id')))));
