import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { errorsService as svc } from './errors.service';
import { errorDeploymentsService as deploy } from './errorDeployments.service';
import {
  DeploymentInput, DeprecateInput, ErrorDefinitionInput, ErrorDefinitionUpdate, ErrorSystemInput, ErrorSystemUpdate, RejectInput, ReviewInput, Selection,
} from './errors.schema';
import { RunbookInput } from '../observability/observability.schema';

const AUTHORS = ['DESIGNER', 'DEVELOPER'] as const;
const REVIEWERS = ['REVIEWER', 'APPROVER'] as const;
/** OPS and ARCHITECT read the catalogue for runbooks and alert triage (F5). */
const VIEWERS = [...AUTHORS, ...REVIEWERS, 'SECURITY', 'OPS', 'ARCHITECT'] as const;
/** F5: who may set the runbook link of an error code */
const RUNBOOK_EDITORS = ['OPS', 'ARCHITECT', 'DEVELOPER', 'DESIGNER'] as const;

const csv = (v: unknown) =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
    .map((s) => String(s).trim())
    .filter(Boolean);

// ---------------------------------------------------------------- error systems
export const errorSystemsRouter = Router();
errorSystemsRouter.use(requireRole(...VIEWERS));
errorSystemsRouter.get('/', asyncHandler(async (_req, res) => res.json(await svc.listSystems())));
errorSystemsRouter.post('/', requireRole(...AUTHORS), validateBody(ErrorSystemInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createSystem(req.body, req.user!))));
errorSystemsRouter.put('/:id', requireRole(...AUTHORS), validateBody(ErrorSystemUpdate), asyncHandler(async (req, res) => res.json(await svc.updateSystem(param(req, 'id'), req.body, req.user!))));
errorSystemsRouter.delete('/:id', requireRole(...AUTHORS), asyncHandler(async (req, res) => {
  await svc.deleteSystem(param(req, 'id'), req.user!);
  res.status(204).end();
}));

// ---------------------------------------------------------------- error catalogue
export const errorsRouter = Router();
errorsRouter.use(requireRole(...VIEWERS));

/** GET /errors?text=&systems=&proxies=&tasks=&tags=&statuses=&httpStatus=&codes=&keys=&language=&limit=&offset= */
errorsRouter.get('/', asyncHandler(async (req, res) => {
  const q = req.query;
  res.json(await svc.search({
    text: typeof q.text === 'string' ? q.text : undefined,
    systems: csv(q.systems).map((s) => s.toUpperCase()),
    keys: csv(q.keys).map((s) => s.toUpperCase()),
    codes: csv(q.codes).map((s) => s.toUpperCase()),
    proxies: csv(q.proxies),
    tasks: csv(q.tasks),
    tags: csv(q.tags),
    statuses: csv(q.statuses).map((s) => s.toUpperCase()),
    httpStatus: csv(q.httpStatus).map(Number).filter((n) => n >= 400 && n <= 599),
    language: typeof q.language === 'string' && q.language ? q.language.toLowerCase() : undefined,
    limit: q.limit ? Number(q.limit) : undefined,
    offset: q.offset ? Number(q.offset) : undefined,
  }));
}));
errorsRouter.get('/facets', asyncHandler(async (_req, res) => res.json(await svc.facets())));
/** Live duplicate checks for the editor: GET /errors/check?systemCode=&errorCode=&text=&reasons=&excludeId= */
errorsRouter.get('/check', asyncHandler(async (req, res) => {
  const q = req.query as Record<string, string>;
  res.json(await svc.check({ systemCode: q.systemCode, errorCode: q.errorCode, text: q.text, reasons: csv(q.reasons), excludeId: q.excludeId || undefined }));
}));
errorsRouter.get('/tasks', asyncHandler(async (req, res) => res.json(await svc.tasks(typeof req.query.q === 'string' ? req.query.q : undefined))));
errorsRouter.get('/tasks/:task', asyncHandler(async (req, res) => res.json(await svc.taskDetail(param(req, 'task')))));
errorsRouter.get('/:id', asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id')))));

errorsRouter.post('/', requireRole(...AUTHORS), validateBody(ErrorDefinitionInput), asyncHandler(async (req, res) => res.status(201).json(await svc.create(req.body, req.user!))));
errorsRouter.put('/:id', requireRole(...AUTHORS), validateBody(ErrorDefinitionUpdate), asyncHandler(async (req, res) => res.json(await svc.update(param(req, 'id'), req.body, req.user!))));
errorsRouter.put('/:id/runbook', requireRole(...RUNBOOK_EDITORS), validateBody(RunbookInput), asyncHandler(async (req, res) => res.json(await svc.setRunbook(param(req, 'id'), req.body.runbookUrl, req.user!))));
errorsRouter.post('/:id/submit', requireRole(...AUTHORS), asyncHandler(async (req, res) => res.json(await svc.submit(param(req, 'id'), req.user!))));
errorsRouter.post('/:id/approve', requireRole(...REVIEWERS), validateBody(ReviewInput), asyncHandler(async (req, res) => res.json(await svc.approve(param(req, 'id'), req.body.comment, req.user!))));
errorsRouter.post('/:id/reject', requireRole(...REVIEWERS), validateBody(RejectInput), asyncHandler(async (req, res) => res.json(await svc.reject(param(req, 'id'), req.body.comment, req.user!))));
errorsRouter.post('/:id/deprecate', requireRole(...REVIEWERS), validateBody(DeprecateInput), asyncHandler(async (req, res) => res.json(await svc.deprecate(param(req, 'id'), req.body, req.user!))));

// ---------------------------------------------------------------- deployments
export const errorDeploymentsRouter = Router();
errorDeploymentsRouter.use(requireRole(...VIEWERS));
errorDeploymentsRouter.get('/environments', (_req, res) => res.json(deploy.environments()));
errorDeploymentsRouter.get('/', asyncHandler(async (req, res) => {
  const q = req.query as Record<string, string>;
  res.json(await deploy.list({ environment: q.environment || undefined, status: q.status || undefined, setName: q.setName || undefined }));
}));
errorDeploymentsRouter.post('/preview', validateBody(Selection), asyncHandler(async (req, res) => res.json(await deploy.preview(req.body))));
errorDeploymentsRouter.post('/', requireRole(...AUTHORS), validateBody(DeploymentInput), asyncHandler(async (req, res) => res.status(201).json(await deploy.create(req.body, req.user!))));
errorDeploymentsRouter.post('/verify/:environment', requireRole(...AUTHORS, ...REVIEWERS), asyncHandler(async (req, res) => res.json(await deploy.verifyEnvironment(param(req, 'environment'), undefined, req.user!))));
errorDeploymentsRouter.get('/:id', asyncHandler(async (req, res) => res.json(await deploy.get(param(req, 'id')))));
errorDeploymentsRouter.post('/:id/retry', requireRole(...AUTHORS), asyncHandler(async (req, res) => res.json(await deploy.retry(param(req, 'id'), req.user!))));
