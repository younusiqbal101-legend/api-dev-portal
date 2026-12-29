import { z } from 'zod';
import { ACTIONS, LOCATIONS, MAX_PATTERN_LENGTH, MAX_SCAN_KB, MODES, PATTERN_KEY_RE, settingsProblems } from './sqli.standard';

const Names = z.array(z.string().trim().min(1).max(200)).max(100).default([]);
const ScopeInput = z.object({ scan: z.boolean().default(false), names: Names }).default({});
const scanFields = {
  action: z.enum(ACTIONS).default('BLOCK'),
  query: ScopeInput,
  path: z.object({ scan: z.boolean().default(false) }).default({}),
  headers: ScopeInput,
  payload: ScopeInput,
};

/** What the development request asks: off, the general settings, or this proxy's own ones. */
export const SqlInjectionConfig = z
  .object({ mode: z.enum(MODES).default('OFF'), ...scanFields, excludePatterns: z.array(z.string().regex(PATTERN_KEY_RE)).max(200).default([]) })
  .default({});

export const PatternBody = z.object({
  re: z.string().min(1).max(MAX_PATTERN_LENGTH),
  locations: z.array(z.enum(LOCATIONS)).max(4).default([]),
  enabled: z.boolean().default(true),
});
const nameIssues = (s: any, ctx: z.RefinementCtx) => {
  for (const p of settingsProblems(s)) ctx.addIssue({ code: 'custom', path: p.path.split('.'), message: p.message });
};
export const GeneralBody = z.object(scanFields).superRefine(nameIssues);
export const ProxyBody = z
  .object({ mode: z.enum(MODES), ...scanFields, excludePatterns: z.array(z.string().regex(PATTERN_KEY_RE)).max(200).default([]), maxScanKb: z.number().int().min(1).max(MAX_SCAN_KB).optional() })
  .superRefine(nameIssues);

export const PatternCreate = z.object({
  key: z.string().trim().regex(PATTERN_KEY_RE, 'Pattern id: lower-case letters, digits and "-", 3–63 characters, starting with a letter'),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(1000).optional(),
  body: PatternBody,
  comment: z.string().trim().max(1000).optional(),
});
export type PatternCreate = z.infer<typeof PatternCreate>;
/** body is checked by the service with the schema of the item's kind */
export const ItemUpdate = z.object({
  version: z.number().int().min(1),
  title: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  body: z.record(z.unknown()),
  comment: z.string().trim().max(1000).optional(),
});
export type ItemUpdate = z.infer<typeof ItemUpdate>;
/** version: what the reviewer looked at – a newer one is not approved by accident */
export const ReviewInput = z.object({ version: z.number().int().min(1).optional(), comment: z.string().trim().max(1000).optional() });
export const RejectInput = z.object({ comment: z.string().trim().min(3, 'Say what has to change').max(1000) });
export const PatternCheckInput = z.object({ re: z.string().max(MAX_PATTERN_LENGTH + 1) });

export const TryInput = z.object({
  /** an API of the page (its approved or draft settings); without it the general settings */
  proxy: z.string().max(63).optional(),
  /** include changes that are not approved yet */
  drafts: z.boolean().default(false),
  /** test only this expression (pattern editor) */
  re: z.string().max(MAX_PATTERN_LENGTH).optional(),
  request: z.object({
    path: z.string().max(4000).optional(),
    query: z.string().max(20000).optional(),
    headers: z.array(z.object({ name: z.string().regex(/^[A-Za-z0-9-]{1,100}$/, 'Header name'), value: z.string().max(8000) })).max(50).default([]),
    contentType: z.string().max(200).optional(),
    body: z.string().max(200000).optional(),
  }),
});
export type TryInput = z.infer<typeof TryInput>;

export const PreviewInput = z.object({ environment: z.string().trim().min(1).max(60) });
export const DeploymentInput = z.object({ environment: z.string().trim().min(1).max(60), comment: z.string().trim().max(1000).optional() });
