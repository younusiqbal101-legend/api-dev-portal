import { z } from 'zod';

export const WaiverRequestInput = z.object({
  apiName: z.string().trim().regex(/^[a-z][a-z0-9-]{1,62}$/, 'the x-api-metadata.apiName of the API'),
  ruleId: z.string().trim().regex(/^[A-Z]+-[0-9A-Z]+$/),
  pathPrefix: z.string().trim().max(300).optional().nullable(),
  justification: z.string().trim().min(20, 'Explain why the rule cannot be met (at least 20 characters)').max(2000),
  compensatingControls: z.string().trim().max(2000).optional().nullable(),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type WaiverRequestInput = z.infer<typeof WaiverRequestInput>;

export const WaiverDecisionInput = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  comment: z.string().trim().min(3, 'Say why').max(2000),
  /** approvers may shorten the end date, never extend it */
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type WaiverDecisionInput = z.infer<typeof WaiverDecisionInput>;

export const WaiverRevokeInput = z.object({ comment: z.string().trim().min(3).max(2000) });
