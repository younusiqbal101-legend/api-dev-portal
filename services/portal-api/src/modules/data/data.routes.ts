import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { dataService as svc } from './data.service';
import { DeploymentInput, PolicyUpdateInput, TermCreateInput, TermUpdateInput } from './data.schema';
import { DATA_DEPLOYERS, DATA_OWNERS, DATA_STAFF } from './data.standard';

/**
 * F3 Data Governance & Privacy (RACI F3: DATA accountable, DES + DEV responsible, SEC consulted, OPS deploys, PO informed).
 * Every staff role reads the standard, the field catalogue, the class policies and the coverage. DATA edits the catalogue and
 * the policies (and reviews designs: POST /designs/:id/data-review); DATA / OPS / ARCHITECT deploy mask sets.
 */
export const dataRouter = Router();
dataRouter.use(requireRole(...DATA_STAFF));

const q = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

dataRouter.get('/standard', (_req, res) => res.json(svc.standard()));
dataRouter.get('/policies', asyncHandler(async (_req, res) => res.json(await svc.listPolicies())));
dataRouter.put('/policies/:class', requireRole(...DATA_OWNERS), validateBody(PolicyUpdateInput), asyncHandler(async (req, res) => res.json(await svc.updatePolicy(param(req, 'class'), req.body, req.user!))));

dataRouter.get('/terms', asyncHandler(async (req, res) => res.json(await svc.listTerms(q(req.query.q)))));
dataRouter.get('/terms/:name', asyncHandler(async (req, res) => res.json(await svc.getTerm(param(req, 'name')))));
dataRouter.post('/terms', requireRole(...DATA_OWNERS), validateBody(TermCreateInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createTerm(req.body, req.user!))));
dataRouter.put('/terms/:name', requireRole(...DATA_OWNERS), validateBody(TermUpdateInput), asyncHandler(async (req, res) => res.json(await svc.updateTerm(param(req, 'name'), req.body, req.user!))));

dataRouter.get('/coverage', asyncHandler(async (_req, res) => res.json(await svc.coverage())));
dataRouter.get('/exposures', asyncHandler(async (req, res) => res.json(await svc.exposures({ term: q(req.query.term), cls: q(req.query.class) }))));
dataRouter.get('/designs/:id', asyncHandler(async (req, res) => res.json(await svc.designData(param(req, 'id')))));
dataRouter.get('/status/:env', asyncHandler(async (req, res) => res.json(await svc.status(param(req, 'env')))));

dataRouter.get('/deployments', asyncHandler(async (req, res) => res.json(await svc.list(q(req.query.environment)))));
dataRouter.get('/deployments/preview/:env', asyncHandler(async (req, res) => res.json(await svc.preview(param(req, 'env')))));
dataRouter.get('/deployments/:id', asyncHandler(async (req, res) => res.json(await svc.getDeployment(param(req, 'id')))));
dataRouter.post('/deployments', requireRole(...DATA_DEPLOYERS), validateBody(DeploymentInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createDeployment(req.body, req.user!))));
dataRouter.post('/deployments/:id/retry', requireRole(...DATA_DEPLOYERS), asyncHandler(async (req, res) => res.json(await svc.retry(param(req, 'id'), req.user!))));
