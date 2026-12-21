import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { DefectFixInput, DefectInput, DefectVerifyInput, ScenarioDecisionInput, ScenarioInput } from './testing.schema';
import { testingService as svc } from './testing.service';
import { DEFECT_REPORTERS, SCENARIO_AUTHORS, TEST_STAFF } from './testing.standard';

/**
 * F9 API testing & quality (RACI F9: TEST owns strategy, scenarios and evidence; DEV keeps the generated tests green and
 * fixes; SEC defines the security test set and reviews findings; DES writes the examples; OPS runs the test stages;
 * PO accepts business scenarios).
 */
export const testingRouter = Router();
const q = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

testingRouter.use(requireRole(...TEST_STAFF));
testingRouter.get('/standard', (_req, res) => res.json(svc.standard()));
testingRouter.get('/kpis', asyncHandler(async (req, res) => res.json(await svc.kpis(Math.min(Math.max(Number(q(req.query.days) ?? 90) || 90, 7), 365)))));
testingRouter.get('/apis', asyncHandler(async (_req, res) => res.json(await svc.apis())));
testingRouter.get('/apis/:proxy/suite', asyncHandler(async (req, res) => res.json(await svc.suite(param(req, 'proxy')))));
testingRouter.post('/apis/:proxy/sync', asyncHandler(async (req, res) => res.json(await svc.syncProxy(param(req, 'proxy'), req.user!))));

testingRouter.get('/runs', asyncHandler(async (req, res) =>
  res.json(await svc.runs({ proxy: q(req.query.proxy), environment: q(req.query.environment), result: q(req.query.result), limit: Number(q(req.query.limit) ?? 100) || 100 }))));

testingRouter.get('/scenarios', asyncHandler(async (req, res) => res.json(await svc.scenarios({ proxy: q(req.query.proxy), status: q(req.query.status) }))));
testingRouter.get('/scenarios/:id', asyncHandler(async (req, res) => res.json(await svc.scenario(param(req, 'id')))));
testingRouter.post('/scenarios', requireRole(...SCENARIO_AUTHORS), validateBody(ScenarioInput), asyncHandler(async (req, res) => res.status(201).json(await svc.createScenario(req.body, req.user!))));
testingRouter.put('/scenarios/:id', requireRole(...SCENARIO_AUTHORS), validateBody(ScenarioInput), asyncHandler(async (req, res) => res.json(await svc.updateScenario(param(req, 'id'), req.body, req.user!))));
testingRouter.post('/scenarios/:id/submit', requireRole(...SCENARIO_AUTHORS), asyncHandler(async (req, res) => res.json(await svc.submitScenario(param(req, 'id'), req.user!))));
testingRouter.post('/scenarios/:id/decision', requireRole('PRODUCT_OWNER'), validateBody(ScenarioDecisionInput), asyncHandler(async (req, res) =>
  res.json(await svc.decideScenario(param(req, 'id'), req.body.decision, req.body.comment, req.user!))));

testingRouter.get('/defects', asyncHandler(async (req, res) =>
  res.json(await svc.defects({ proxy: q(req.query.proxy), status: q(req.query.status), category: q(req.query.category), escaped: q(req.query.escaped) === undefined ? undefined : q(req.query.escaped) === 'true' }))));
testingRouter.get('/defects/:id', asyncHandler(async (req, res) => res.json(await svc.defect(param(req, 'id')))));
testingRouter.post('/defects', requireRole(...DEFECT_REPORTERS), validateBody(DefectInput), asyncHandler(async (req, res) => res.status(201).json(await svc.reportDefect(req.body, req.user!))));
testingRouter.post('/defects/:id/fix', validateBody(DefectFixInput), asyncHandler(async (req, res) => res.json(await svc.fixDefect(param(req, 'id'), req.body.fixedRevision, req.body.resolution, req.user!))));
testingRouter.post('/defects/:id/verify', validateBody(DefectVerifyInput), asyncHandler(async (req, res) => res.json(await svc.verifyDefect(param(req, 'id'), req.body.decision, req.body.comment, req.user!))));
