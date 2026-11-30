import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { parseSpec } from './ruleEngine';
import * as svc from './governance.service';
import { audit } from '../audit/audit.service';

export const governanceRouter = Router();

/** Lint any spec text (used by the YAML editor for live feedback). Does not persist anything. */
governanceRouter.post(
  '/lint',
  validateBody(z.object({ spec: z.string().min(1) })),
  asyncHandler(async (req, res) => {
    try {
      const { doc } = parseSpec(req.body.spec);
      res.json(await svc.lintWithActiveRuleset(doc));
    } catch (e: any) {
      if (e.report) return res.json(e.report);
      throw e;
    }
  }),
);

governanceRouter.get('/rules', asyncHandler(async (req, res) => res.json(await svc.getRulesetWithRules(req.query.rulesetId as string | undefined))));

governanceRouter.get('/rulesets', requireRole('APPROVER', 'SECURITY'), asyncHandler(async (_req, res) => res.json(await svc.listRulesets())));

governanceRouter.post(
  '/rulesets',
  requireRole('APPROVER', 'SECURITY'),
  validateBody(
    z.object({
      name: z.string().min(1).default('enterprise-default'),
      rules: z.record(z.object({ enabled: z.boolean().optional(), severity: z.enum(['error', 'warn', 'info']).optional() })),
    }),
  ),
  asyncHandler(async (req, res) => {
    const rs = await svc.publishRuleset(req.body.name, req.body.rules, req.user!.id);
    await audit(req.user!.id, 'RULESET_PUBLISHED', 'ruleset', rs!.id, { version: rs!.version });
    res.status(201).json(rs);
  }),
);
