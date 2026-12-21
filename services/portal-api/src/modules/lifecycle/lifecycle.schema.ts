import { z } from 'zod';

export const PlanInput = z.object({
  name: z.string().trim().regex(/^[a-z][a-z0-9-]*[a-z0-9]$/, 'kebab-case API name, e.g. customer-accounts').max(80),
  title: z.string().trim().min(3).max(200),
  purpose: z.string().trim().min(10, 'Describe the purpose (at least 10 characters)').max(2000),
  domain: z.string().trim().max(100).optional(),
  consumerType: z.enum(['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP']),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  productOwnerId: z.string().uuid().optional(),
});
export type PlanInput = z.infer<typeof PlanInput>;

export const ReasonInput = z.object({ reason: z.string().trim().min(5, 'Give the reason').max(2000) });
export const TaskDoneInput = z.object({ note: z.string().trim().min(5, 'Describe what was done').max(2000) });
