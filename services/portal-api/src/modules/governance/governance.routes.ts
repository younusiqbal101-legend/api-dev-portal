import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, validateBody } from '../../common/http';
import { BadRequest } from '../../common/errors';
import { requireRole } from '../../middleware/auth';
import { addStandardHeadersToText } from './standardHeaders';
import { parseSpec } from './ruleEngine';
import * as svc from './governance.service';
import { audit } from '../audit/audit.service';
import { toSpectralYaml } from './spectralExport';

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

/** Adds the standard request / response headers (HDR-001, HDR-002) and the current error object (RESP-003) to a spec text. Nothing is stored. */
governanceRouter.post(
  '/standard-headers',
  validateBody(z.object({ spec: z.string().min(1).max(5_000_000) })),
  asyncHandler(async (req, res) => {
    try {
      res.json(addStandardHeadersToText(req.body.spec));
    } catch (e: any) {
      throw BadRequest(`The specification cannot be updated: ${e.message}`);
    }
  }),
);

/** US-209: the active ruleset as a Spectral ruleset for IDEs, CI and Apigee API hub. Anyone signed in may download it. */
governanceRouter.get(
  '/spectral',
  asyncHandler(async (_req, res) => {
    const rs = await svc.getActiveRuleset();
    const label = rs ? `${rs.name} v${rs.version}` : 'default rules';
    res.type('text/yaml; charset=utf-8').set('Content-Disposition', 'attachment; filename=".spectral.yaml"').send(toSpectralYaml(rs?.rules ?? {}, label));
  }),
);

governanceRouter.get('/rules', asyncHandler(async (req, res) => res.json(await svc.getRulesetWithRules(req.query.rulesetId as string | undefined))));

governanceRouter.get('/rulesets', requireRole('ARCHITECT', 'APPROVER', 'SECURITY'), asyncHandler(async (_req, res) => res.json(await svc.listRulesets())));

governanceRouter.post(
  '/rulesets',
  // F1: the architects own the style guide and the ruleset; APPROVER / SECURITY keep publishing rights
  requireRole('ARCHITECT', 'APPROVER', 'SECURITY'),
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
