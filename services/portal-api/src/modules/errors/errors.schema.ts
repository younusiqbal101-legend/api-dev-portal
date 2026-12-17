import { z } from 'zod';

const upper = (re: RegExp, msg: string) =>
  z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(re, msg));

export const SystemCode = upper(/^[A-Z][A-Z0-9_-]{1,29}$/, 'Upper case letters, digits, _ or -, starting with a letter (2–30 chars)');
export const ErrorCode = upper(/^[A-Z0-9][A-Z0-9_-]{0,39}$/, 'Letters, digits, _ or - (1–40 chars); DEFAULT is the system default');
const Lang = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/, 'Language code such as en, hi or en-gb');
const kebab = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Letters, digits, . _ - only');
const ApimTask = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Task id such as APIM-1234');

export const ErrorSystemInput = z.object({
  code: SystemCode,
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional(),
  ownerTeam: z.string().trim().max(80).optional(),
});
export const ErrorSystemUpdate = ErrorSystemInput.omit({ code: true }).partial().extend({ active: z.boolean().optional() });

const Message = z.object({
  reason: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[A-Z0-9_]+$/, 'Reason must be UPPER_SNAKE_CASE, e.g. PAYMENT_NOT_FOUND'),
  message: z.string().trim().min(3).max(500),
});

export const ErrorDefinitionInput = z
  .object({
    systemCode: SystemCode,
    errorCode: ErrorCode,
    httpStatus: z.coerce.number().int().min(400).max(599),
    defaultLanguage: Lang.default('en'),
    messages: z.record(Lang, Message).refine((m) => Object.keys(m).length > 0, 'At least one language is required'),
    returnActualCode: z.boolean().default(false),
    returnActualMessage: z.boolean().default(false),
    proxies: z.array(kebab).max(50).default([]),
    tags: z.array(kebab).max(20).default([]),
    apimTask: ApimTask,
    notes: z.string().trim().max(1000).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.messages[v.defaultLanguage]) ctx.addIssue({ code: 'custom', path: ['defaultLanguage'], message: `No message for the default language "${v.defaultLanguage}"` });
  });
export type ErrorDefinitionInput = z.infer<typeof ErrorDefinitionInput>;

/** Update: system and code are the KVM key and cannot change (deprecate and create a new one instead). */
export const ErrorDefinitionUpdate = z
  .object({
    httpStatus: z.coerce.number().int().min(400).max(599),
    defaultLanguage: Lang,
    messages: z.record(Lang, Message).refine((m) => Object.keys(m).length > 0, 'At least one language is required'),
    /** omitted = keep the current value */
    returnActualCode: z.boolean().optional(),
    returnActualMessage: z.boolean().optional(),
    proxies: z.array(kebab).max(50),
    tags: z.array(kebab).max(20),
    apimTask: ApimTask,
    notes: z.string().trim().max(1000).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.messages[v.defaultLanguage]) ctx.addIssue({ code: 'custom', path: ['defaultLanguage'], message: `No message for the default language "${v.defaultLanguage}"` });
  });
export type ErrorDefinitionUpdate = z.infer<typeof ErrorDefinitionUpdate>;

export const ReviewInput = z.object({ comment: z.string().trim().max(1000).optional() });
export const RejectInput = z.object({ comment: z.string().trim().min(3).max(1000) });
export const DeprecateInput = z.object({ apimTask: ApimTask, comment: z.string().trim().min(3).max(1000) });

const list = (inner: z.ZodTypeAny) => z.array(inner).max(100).optional();
export const Selection = z.object({
  proxies: list(z.string().trim().min(1)),
  tasks: list(z.string().trim().min(1)),
  tags: list(z.string().trim().min(1)),
  systems: list(SystemCode),
  keys: list(z.string().trim().toUpperCase()),
  q: z.string().trim().max(200).optional(),
  includeDefaults: z.boolean().default(true),
});
export type Selection = z.infer<typeof Selection>;

export const DeploymentInput = z.object({
  selection: Selection,
  environment: z.string().trim().min(2).max(40),
  setName: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{1,60}$/, 'Lower-case letters, digits and -')
    .optional(),
  comment: z.string().trim().max(500).optional(),
});
