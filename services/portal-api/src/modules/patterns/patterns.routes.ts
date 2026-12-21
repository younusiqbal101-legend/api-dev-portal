import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { PatternDecisionInput, PatternRequestInput, PatternSignoffInput } from './patterns.schema';
import { patternsService as svc } from './patterns.service';
import { PATTERN_OWNERS, PATTERN_REQUESTERS, PATTERN_STAFF } from './patterns.standard';

/**
 * F6 Reusable mediation & integration patterns (RACI F6: ARCH owns the library and approves new patterns; DEV uses and
 * proposes; the development reviewer blocks duplicated logic; SEC / DATA sign off patterns touching credentials / data).
 */
export const patternsRouter = Router();
const q = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

patternsRouter.use(requireRole(...PATTERN_STAFF));
patternsRouter.get('/standard', (_req, res) => res.json(svc.standard()));
patternsRouter.get('/catalogue', asyncHandler(async (_req, res) => res.json(await svc.catalogue())));
patternsRouter.get('/catalogue/:name', asyncHandler(async (req, res) => res.json(await svc.pattern(param(req, 'name')))));
patternsRouter.get('/kpis', asyncHandler(async (_req, res) => res.json(await svc.kpis())));

patternsRouter.get('/requests', asyncHandler(async (req, res) => res.json(await svc.listRequests(q(req.query.status)))));
patternsRouter.get('/requests/:id', asyncHandler(async (req, res) => res.json(await svc.getRequest(param(req, 'id')))));
patternsRouter.post('/requests', requireRole(...PATTERN_REQUESTERS), validateBody(PatternRequestInput), asyncHandler(async (req, res) => res.status(201).json(await svc.request(req.body, req.user!))));
patternsRouter.post('/requests/:id/decision', requireRole(...PATTERN_OWNERS), validateBody(PatternDecisionInput), asyncHandler(async (req, res) => res.json(await svc.decide(param(req, 'id'), req.body.decision, req.body.comment, req.user!))));
patternsRouter.post('/requests/:id/signoff', requireRole('SECURITY', 'DATA'), validateBody(PatternSignoffInput), asyncHandler(async (req, res) => res.json(await svc.signoff(param(req, 'id'), req.body.kind, req.body.comment, req.user!))));
patternsRouter.post('/requests/:id/publish', requireRole(...PATTERN_OWNERS), asyncHandler(async (req, res) => res.json(await svc.publish(param(req, 'id'), req.user!))));
