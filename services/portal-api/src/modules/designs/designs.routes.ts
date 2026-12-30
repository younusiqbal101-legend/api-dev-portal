import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { BadRequest } from '../../common/errors';
import { requireRole } from '../../middleware/auth';
import { designsService, PUBLISH_TARGETS } from './designs.service';
import { AREAS } from '../confluence/confluence.templates';
import { AUDIENCES } from '../publications/publication.rules';

export const designsRouter = Router();
const upload = multer({ limits: { fileSize: 2 * 1024 * 1024 } });

/** Accepts either multipart (field "file") or JSON { spec: "<yaml>" }. */
const specFromRequest = (req: any): string => {
  const text = req.file ? req.file.buffer.toString('utf8') : req.body?.spec;
  if (!text || typeof text !== 'string') throw BadRequest('Provide the OpenAPI YAML as multipart "file" or JSON "spec"');
  return text;
};

designsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const mine = req.query.mine === 'true';
    res.json(await designsService.list({ status: req.query.status as string, q: req.query.q as string, ownerId: mine ? req.user!.id : undefined }));
  }),
);

designsRouter.get('/:id', asyncHandler(async (req, res) => res.json(await designsService.get(param(req, 'id')))));

const area = z.enum(AREAS);
designsRouter.get('/:id/confluence-preview', asyncHandler(async (req, res) => res.json(await designsService.confluencePreview(param(req, 'id'), 'DESIGN'))));
// what was built (hosts, policies, KVMs): not for API consumers
designsRouter.get(
  '/:id/confluence-preview/developer',
  requireRole('DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DATA', 'ARCHITECT', 'OPS', 'TESTER', 'PRODUCT_OWNER'),
  asyncHandler(async (req, res) => res.json(await designsService.confluencePreview(param(req, 'id'), 'DEVELOPER'))),
);
designsRouter.post(
  '/:id/confluence',
  requireRole('DESIGNER', 'DEVELOPER', 'ADMIN'),
  validateBody(z.object({ area })),
  asyncHandler(async (req, res) => res.json(await designsService.publishConfluence(param(req, 'id'), req.body.area, req.user!))),
);

designsRouter.post(
  '/',
  requireRole('DESIGNER'),
  upload.single('file'),
  asyncHandler(async (req, res) => res.status(201).json(await designsService.create(specFromRequest(req), req.user!))),
);

designsRouter.put(
  '/:id/spec',
  requireRole('DESIGNER'),
  upload.single('file'),
  asyncHandler(async (req, res) => res.json(await designsService.updateSpec(param(req, 'id'), specFromRequest(req), req.user!))),
);

designsRouter.post('/:id/submit', requireRole('DESIGNER'), asyncHandler(async (req, res) => res.json(await designsService.submit(param(req, 'id'), req.user!))));

designsRouter.post(
  '/:id/review',
  requireRole('APPROVER'),
  validateBody(z.object({
    decision: z.enum(['APPROVED', 'CHANGES_REQUESTED', 'REJECTED']),
    comments: z.string().max(4000).optional(),
    checklist: z.array(z.string().max(40)).max(30).optional(),
  })),
  asyncHandler(async (req, res) => res.json(await designsService.review(param(req, 'id'), req.body.decision, req.body.comments, req.user!, req.body.checklist))),
);

designsRouter.post(
  '/:id/data-review',
  requireRole('DATA'),
  validateBody(z.object({ decision: z.enum(['DATA_OK', 'DATA_CONCERNS']), comments: z.string().max(4000).optional() })),
  asyncHandler(async (req, res) => res.json(await designsService.dataReview(param(req, 'id'), req.body.decision, req.body.comments, req.user!))),
);

designsRouter.post(
  '/:id/security-review',
  requireRole('SECURITY'),
  validateBody(z.object({ decision: z.enum(['SECURITY_OK', 'SECURITY_CONCERNS']), comments: z.string().max(4000).optional(), dpoReference: z.string().max(200).optional() })),
  asyncHandler(async (req, res) =>
    res.json(await designsService.securityReview(param(req, 'id'), req.body.decision, req.body.comments, req.body.dpoReference, req.user!)),
  ),
);

designsRouter.post(
  '/:id/deprecate',
  requireRole('PRODUCT_OWNER', 'APPROVER'),
  validateBody(z.object({ sunsetDate: z.string(), replacementDesignId: z.string().uuid().optional(), reason: z.string().trim().min(10, 'Give the reason (at least 10 characters)').max(2000) })),
  asyncHandler(async (req, res) => res.json(await designsService.deprecate(param(req, 'id'), req.body, req.user!))),
);
designsRouter.post(
  '/:id/deprecation-reminder',
  requireRole('PRODUCT_OWNER', 'APPROVER'),
  asyncHandler(async (req, res) => res.json(await designsService.remindConsumers(param(req, 'id'), req.user!))),
);
designsRouter.post('/:id/retire', requireRole('PRODUCT_OWNER', 'APPROVER'), asyncHandler(async (req, res) => res.json(await designsService.retire(param(req, 'id'), req.user!))));

designsRouter.put(
  '/:id/product-owner',
  requireRole('DESIGNER', 'APPROVER'),
  validateBody(z.object({ productOwnerId: z.string().uuid() })),
  asyncHandler(async (req, res) => res.json(await designsService.setProductOwner(param(req, 'id'), req.body.productOwnerId, req.user!))),
);

designsRouter.post(
  '/:id/publish',
  requireRole('DESIGNER', 'ADMIN'),
  validateBody(z.object({ targets: z.array(z.enum(PUBLISH_TARGETS)).min(1, 'Choose at least one target'), audience: z.enum(AUDIENCES).optional() })),
  asyncHandler(async (req, res) => res.json(await designsService.publish(param(req, 'id'), req.body.targets, req.user!, req.body.audience))),
);

designsRouter.post(
  '/:id/assign',
  requireRole('APPROVER'),
  validateBody(z.object({ assigneeId: z.string().uuid(), dueDate: z.string().optional(), notes: z.string().max(2000).optional() })),
  asyncHandler(async (req, res) => res.status(201).json(await designsService.assign(param(req, 'id'), req.body, req.user!))),
);
