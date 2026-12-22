import { z } from 'zod';
import { ROLES } from '../../types/domain';
import { CHANGE_TICKET_RE } from './release.standard';

const role = z.enum(ROLES);
const proxyName = z.string().regex(/^[a-z][a-z0-9-]{1,62}$/, 'Invalid proxy name');
const envName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/, 'Invalid environment');
const changeTicket = z.string().trim().regex(CHANGE_TICKET_RE, 'Change ticket: 3–41 characters (letters, digits, _ . / -)');
const httpUrl = z.string().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'Only http(s) links');

export const EvidenceInput = z.object({
  label: z.string().trim().min(2).max(120),
  url: httpUrl,
});
export type EvidenceInput = z.infer<typeof EvidenceInput>;

const StageRuleInput = z.object({
  approvals: z.array(role).max(5),
  changeTicket: z.boolean(),
  evidence: z.boolean(),
  securityForSensitive: z.boolean(),
  tests: z.boolean().default(false),
});

export const PolicyInput = z.object({
  policy: z.object({
    path: z.array(envName).min(2).max(10),
    stages: z.record(envName, StageRuleInput),
    rollbackApprovals: z.array(role).max(5),
    requireSameBundle: z.boolean(),
    gates: z.object({
      schema: z.string().optional(),
      unitTests: z.enum(['off', 'when-present', 'required']),
      secretScan: z.enum(['block', 'warn']),
      spectral: z.enum(['off', 'warn', 'block']),
      apigeelintExcluded: z.string().max(200),
      securityBaseline: z.enum(['off', 'warn', 'block']).default('warn'),
      apiTests: z.enum(['off', 'warn', 'block']).default('warn'),
      breakingChanges: z.enum(['off', 'warn', 'block']).default('warn'),
      calloutLogging: z.enum(['off', 'warn', 'block']).default('block'),
    }),
  }),
  /** version read – optimistic locking (0 = defaults, never saved) */
  version: z.number().int().min(0),
});
export type PolicyInput = z.infer<typeof PolicyInput>;

export const PromotionInput = z.object({
  proxyName,
  targetEnv: envName,
  changeTicket: changeTicket.optional(),
  notes: z.string().max(2000).optional(),
  evidence: z.array(EvidenceInput).max(20).default([]),
});
export type PromotionInput = z.infer<typeof PromotionInput>;

export const RollbackInput = z.object({
  proxyName,
  environment: envName,
  revision: z.string().regex(/^[0-9]{1,6}$/, 'Revision number'),
  changeTicket: changeTicket.optional(),
  notes: z.string().max(2000).optional(),
});
export type RollbackInput = z.infer<typeof RollbackInput>;

export const DecisionInput = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  /** the role to decide as, when the user holds several required roles */
  role: role.optional(),
  comment: z.string().max(1000).optional(),
});
export type DecisionInput = z.infer<typeof DecisionInput>;
