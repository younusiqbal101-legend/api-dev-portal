import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { BadRequest } from '../../common/errors';
import { requireRole } from '../../middleware/auth';
import { publicationsService as svc } from './publications.service';
import { AUDIENCES } from './publication.rules';

/** API publishing page: designers request, publishers approve. (ADMIN passes every role check.) */
export const publicationsRouter = Router();
const upload = multer({ limits: { fileSize: 2 * 1024 * 1024 } });
const staff = requireRole('DESIGNER', 'PUBLISHER');

publicationsRouter.get('/candidates', staff, asyncHandler(async (_req, res) => res.json(await svc.candidates())));
publicationsRouter.get('/', staff, asyncHandler(async (req, res) => res.json(await svc.list((req.query.status as string) || undefined))));
publicationsRouter.get('/:id', staff, asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id')))));

publicationsRouter.post(
  '/from-design',
  requireRole('DESIGNER'),
  validateBody(z.object({ designId: z.string().uuid(), audience: z.enum(AUDIENCES), notes: z.string().max(2000).optional() })),
  asyncHandler(async (req, res) => res.status(201).json(await svc.requestFromDesign(req.body.designId, req.body.audience, req.body.notes, req.user!))),
);

/** multipart (field "file") or JSON { spec: "<yaml>", audience, notes } */
publicationsRouter.post(
  '/upload',
  requireRole('DESIGNER'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const spec = req.file ? req.file.buffer.toString('utf8') : req.body?.spec;
    if (!spec || typeof spec !== 'string') throw BadRequest('Provide the OpenAPI YAML as multipart "file" or JSON "spec"');
    const meta = z.object({ audience: z.enum(AUDIENCES), notes: z.string().max(2000).optional() }).safeParse(req.body);
    if (!meta.success) throw BadRequest('Choose the audience: INTERNAL, PUBLIC or BOTH');
    res.status(201).json(await svc.requestFromUpload(spec, meta.data.audience, meta.data.notes, req.user!));
  }),
);

publicationsRouter.post(
  '/:id/review',
  requireRole('PUBLISHER'),
  validateBody(z.object({ decision: z.enum(['APPROVED', 'REJECTED']), comments: z.string().max(4000).optional() })),
  asyncHandler(async (req, res) => res.json(await svc.review(param(req, 'id'), req.body.decision, req.body.comments, req.user!))),
);
