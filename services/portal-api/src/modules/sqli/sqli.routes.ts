import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { sqliService as svc } from './sqli.service';
import { SQLI_AUTHORS, SQLI_DEPLOYERS, SQLI_REVIEWERS, SQLI_STAFF } from './sqli.standard';
import { DeploymentInput, ItemUpdate, PatternCheckInput, PatternCreate, PreviewInput, RejectInput, ReviewInput, TryInput } from './sqli.schema';

/** SQL injection protection – patterns, general settings, settings per API and deployments (`/api/v1/sqli`). */
export const sqliRouter = Router();
sqliRouter.use(requireRole(...SQLI_STAFF));

sqliRouter.get('/standard', asyncHandler(async (_req, res) => res.json(svc.standard())));
sqliRouter.get('/overview', asyncHandler(async (_req, res) => res.json(await svc.overview())));
sqliRouter.post('/try', validateBody(TryInput), asyncHandler(async (req, res) => res.json(await svc.tryRequest(req.body))));

// ---------------------------------------------------------------- patterns and settings
sqliRouter.post('/patterns/check', requireRole(...SQLI_AUTHORS), validateBody(PatternCheckInput), asyncHandler(async (req, res) => res.json(svc.checkPattern(req.body.re))));
sqliRouter.post('/patterns', requireRole(...SQLI_AUTHORS), validateBody(PatternCreate), asyncHandler(async (req, res) => res.status(201).json(await svc.createPattern(req.body, req.user!))));
sqliRouter.get('/items/:id', asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id')))));
sqliRouter.put('/items/:id', requireRole(...SQLI_AUTHORS), validateBody(ItemUpdate), asyncHandler(async (req, res) => res.json(await svc.update(param(req, 'id'), req.body, req.user!))));
sqliRouter.post('/items/:id/submit', requireRole(...SQLI_AUTHORS), asyncHandler(async (req, res) => res.json(await svc.submit(param(req, 'id'), req.user!))));
sqliRouter.post('/items/:id/approve', requireRole(...SQLI_REVIEWERS), validateBody(ReviewInput), asyncHandler(async (req, res) => res.json(await svc.approve(param(req, 'id'), req.body, req.user!))));
sqliRouter.post('/items/:id/reject', requireRole(...SQLI_REVIEWERS), validateBody(RejectInput), asyncHandler(async (req, res) => res.json(await svc.reject(param(req, 'id'), req.body.comment, req.user!))));
sqliRouter.post('/items/:id/discard', requireRole(...SQLI_AUTHORS), asyncHandler(async (req, res) => res.json(await svc.discard(param(req, 'id'), req.user!))));

// ---------------------------------------------------------------- deployments
sqliRouter.post('/deployments/preview', requireRole(...SQLI_DEPLOYERS), validateBody(PreviewInput), asyncHandler(async (req, res) => res.json(await svc.preview(req.body.environment))));
sqliRouter.get('/deployments', asyncHandler(async (_req, res) => res.json(await svc.listDeployments())));
sqliRouter.get('/deployments/:id', asyncHandler(async (req, res) => res.json(await svc.getDeployment(param(req, 'id')))));
sqliRouter.post('/deployments', requireRole(...SQLI_DEPLOYERS), validateBody(DeploymentInput), asyncHandler(async (req, res) => res.status(201).json(await svc.deploy(req.body, req.user!))));
sqliRouter.post('/deployments/:id/retry', requireRole(...SQLI_DEPLOYERS), asyncHandler(async (req, res) => res.json(await svc.retryDeployment(param(req, 'id'), req.user!))));
