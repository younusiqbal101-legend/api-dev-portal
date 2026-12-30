import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { BadRequest } from '../../common/errors';
import { requireRole } from '../../middleware/auth';
import { specgenService as svc } from './specgen.service';
import { PayloadChange } from './payloadFields';
import { ResourcePlan } from './specgen.schema';
import { MAX_FILE_BYTES, MAX_FILES } from './documentExtractor';

/** YAML generator – DESIGNER role only (ADMIN passes every role check by design). */
export const specgenRouter = Router();
specgenRouter.use(requireRole('DESIGNER'));

const upload = multer({ limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES } });

const jsonField = (raw: unknown, name: string) => {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    throw BadRequest(`Field "${name}" must be JSON`);
  }
};

specgenRouter.get('/settings', (_req, res) => res.json(svc.settings()));
specgenRouter.get('/', asyncHandler(async (req, res) => res.json(await svc.list(req.user!))));

/** multipart/form-data: input (JSON), docTypes (JSON array, same order as files), files[] */
specgenRouter.post(
  '/',
  upload.array('files', MAX_FILES),
  asyncHandler(async (req, res) => {
    const input = jsonField(req.body.input, 'input');
    const docTypes = (jsonField(req.body.docTypes ?? '[]', 'docTypes') as string[]) ?? [];
    const files = ((req as any).files ?? []) as any[];
    res.status(201).json(await svc.create(input, files, docTypes, req.user!));
  }),
);

/** multipart/form-data: file – resources, host and authentication found in a target specification (nothing is stored) */
specgenRouter.post('/inspect-target', upload.single('file'), asyncHandler(async (req, res) => res.json(await svc.inspectTarget((req as any).file))));

specgenRouter.get('/:id', asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id'), req.user!))));

/** Resources to build when no target specification was shared: preview the addresses, then confirm */
specgenRouter.post('/:id/plan', validateBody(ResourcePlan), asyncHandler(async (req, res) => res.json(await svc.previewPlan(param(req, 'id'), req.body, req.user!))));
specgenRouter.post('/:id/confirm', validateBody(ResourcePlan), asyncHandler(async (req, res) => res.json(await svc.confirm(param(req, 'id'), req.body, req.user!))));

specgenRouter.put(
  '/:id/results/:index',
  validateBody(z.object({ yaml: z.string().min(10) })),
  asyncHandler(async (req, res) => res.json(await svc.saveResult(param(req, 'id'), Number(param(req, 'index')), req.body.yaml, req.user!))),
);

/** Request / response fields of a standard API, entered or changed by the designer */
specgenRouter.get('/:id/results/:index/payloads', asyncHandler(async (req, res) => res.json(await svc.payloads(param(req, 'id'), Number(param(req, 'index')), req.user!))));
specgenRouter.put(
  '/:id/results/:index/payloads',
  validateBody(PayloadChange),
  asyncHandler(async (req, res) => res.json(await svc.savePayloads(param(req, 'id'), Number(param(req, 'index')), req.body, req.user!))),
);

specgenRouter.post(
  '/:id/results/:index/design',
  asyncHandler(async (req, res) => res.status(201).json(await svc.createDesign(param(req, 'id'), Number(param(req, 'index')), req.user!))),
);

specgenRouter.post('/:id/retry', asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id'), req.user!))));
