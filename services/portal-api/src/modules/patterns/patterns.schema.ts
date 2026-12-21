import { z } from 'zod';

export const PatternRequestInput = z.object({
  name: z.string().trim().regex(/^sf-[a-z0-9-]+-v[0-9]+$/, 'Shared flow name like sf-<purpose>-v1'),
  title: z.string().trim().min(3).max(120),
  problem: z.string().trim().min(30, 'Describe the integration need (at least 30 characters)').max(4000),
  attachPoint: z.enum(['TARGET_PREFLOW', 'OPERATION_AND_POSTFLOW', 'OPERATION', 'PROXY_PREFLOW', 'RESPONSE', 'FAULT_RULES']),
  inputs: z.string().trim().max(2000).optional().nullable(),
  exampleApis: z.string().trim().max(1000).optional().nullable(),
  touchesCredentials: z.boolean().default(false),
  touchesData: z.boolean().default(false),
});
export type PatternRequestInput = z.infer<typeof PatternRequestInput>;

export const PatternDecisionInput = z.object({ decision: z.enum(['ACCEPTED', 'REJECTED']), comment: z.string().trim().min(3).max(2000) });
export const PatternSignoffInput = z.object({ kind: z.enum(['SECURITY', 'DATA']), comment: z.string().trim().max(2000).optional() });
