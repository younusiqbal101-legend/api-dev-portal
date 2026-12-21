import { z } from 'zod';
import { DEFECT_CATEGORIES, SEVERITIES } from './testing.standard';

const PROXY = z.string().regex(/^[a-z][a-z0-9-]{2,62}$/, 'proxy name');
const REVISION = z.string().regex(/^[0-9]{1,6}$/, 'revision number');
const LINK = z.string().url().max(500).refine((u) => /^https:\/\//.test(u), 'https link');

export const ScenarioInput = z.object({
  proxyName: PROXY,
  title: z.string().trim().min(3).max(200),
  /** Given / When / Then – business language, no production data */
  steps: z.string().trim().min(20).max(5000),
  operations: z.array(z.string().max(128)).max(50).default([]),
  featurePath: z.string().max(300).regex(/^tests\/functional\/[A-Za-z0-9._/-]+$/, 'a path under tests/functional/').optional(),
});
export type ScenarioInput = z.infer<typeof ScenarioInput>;

export const ScenarioDecisionInput = z.object({ decision: z.enum(['ACCEPTED', 'REJECTED']), comment: z.string().trim().min(3).max(2000) });

export const DefectInput = z.object({
  proxyName: PROXY,
  title: z.string().trim().min(5).max(200),
  /** what happened – never paste payloads with personal data or credentials */
  description: z.string().trim().max(5000).optional(),
  category: z.enum(DEFECT_CATEGORIES),
  severity: z.enum(SEVERITIES),
  foundIn: z.string().min(1).max(60),
  revision: REVISION.optional(),
  testId: z.string().max(200).optional(),
  link: LINK.optional(),
});
export type DefectInput = z.infer<typeof DefectInput>;

export const DefectFixInput = z.object({ fixedRevision: REVISION.optional(), resolution: z.string().trim().min(3).max(2000) });
export const DefectVerifyInput = z.object({ decision: z.enum(['CLOSED', 'REOPENED', 'REJECTED']), comment: z.string().trim().min(3).max(2000) });
