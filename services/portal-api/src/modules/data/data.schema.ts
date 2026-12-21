import { z } from 'zod';
import { ALIAS_RE, DATA_CLASSES, TERM_CATEGORIES, TERM_RE } from './data.standard';

const comment = z.string().trim().min(3, 'Say why (kept in the history)').max(500);

export const PolicyUpdateInput = z.object({
  description: z.string().trim().min(3).max(500),
  logRetentionDays: z.number().int().min(1).max(3650),
  dataReview: z.boolean(),
  cache: z.enum(['ALLOWED', 'PRIVATE', 'NEVER']),
  comment,
  /** optimistic locking: the version the editor started from */
  version: z.number().int().min(1),
});
export type PolicyUpdateInput = z.infer<typeof PolicyUpdateInput>;

const termBody = {
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().min(3).max(1000),
  class: z.enum(DATA_CLASSES),
  pii: z.boolean(),
  category: z.enum(TERM_CATEGORIES),
  purposes: z.array(z.string().trim().regex(/^[a-z][a-z0-9-]{1,40}$/, 'purpose: lower-case words joined by -')).min(1).max(20),
  retentionDays: z.number().int().min(0).max(36500).nullable(),
  ownerTeam: z.string().trim().min(2).max(120),
  aliases: z.array(z.string().trim().regex(ALIAS_RE, 'alias: a property name')).max(30),
  status: z.enum(['ACTIVE', 'DEPRECATED']),
  comment,
};
export const TermCreateInput = z.object({ name: z.string().trim().regex(TERM_RE, 'lower-case dotted name, e.g. customer.email'), ...termBody });
export type TermCreateInput = z.infer<typeof TermCreateInput>;
export const TermUpdateInput = z.object({ ...termBody, version: z.number().int().min(1) });
export type TermUpdateInput = z.infer<typeof TermUpdateInput>;

export const DataReviewInput = z.object({
  decision: z.enum(['DATA_OK', 'DATA_CONCERNS']),
  comments: z.string().trim().max(2000).optional(),
});

export const DeploymentInput = z.object({
  environment: z.string().trim().min(1).max(63),
  comment: z.string().trim().max(500).optional(),
});
