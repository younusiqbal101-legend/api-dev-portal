import { z } from 'zod';
import { SPIKE_RE, TIME_UNITS } from './traffic.limits';

const ApimTask = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Task or ticket id such as APIM-1234');
const kebab = z.string().trim().regex(/^[a-z][a-z0-9-]{2,62}$/, 'Lower-case kebab-case name');
const OperationId = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/, 'operationId');

export const QuotaSchema = z.object({
  limit: z.coerce.number().int().min(0).max(1_000_000_000),
  interval: z.coerce.number().int().min(1).max(1000).default(1),
  unit: z.enum(TIME_UNITS),
});
export const Spike = z.string().trim().regex(SPIKE_RE, 'Rate such as 30ps (per second) or 600pm (per minute)');
const LimitSpec = z.object({ quota: QuotaSchema.optional(), spike: Spike.optional() });
/** defaults and ceilings must be > 0: a 0 quota only exists as a consumer suspension */
const PositiveLimitSpec = z.object({ quota: QuotaSchema.extend({ limit: z.coerce.number().int().min(1).max(1_000_000_000) }).optional(), spike: Spike.optional() });

// ---------------------------------------------------------------- tiers (product owner)
export const TierInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,29}$/, 'Upper case letters, digits and _ (2–30 chars)'),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).optional(),
  quotaLimit: z.coerce.number().int().min(1).max(1_000_000_000),
  quotaInterval: z.coerce.number().int().min(1).max(1000).default(1),
  quotaUnit: z.enum(TIME_UNITS),
  spike: Spike.optional(),
  maxPayloadKb: z.coerce.number().int().min(1).max(10240).optional(),
  supportLevel: z.string().trim().max(120).optional(),
  price: z.string().trim().max(120).optional(),
  sortOrder: z.coerce.number().int().min(0).max(1000).default(100),
});
export const TierUpdate = TierInput.omit({ code: true }).partial().extend({ active: z.boolean().optional() });

// ---------------------------------------------------------------- proxy limits (developer + architect)
export const ProxyLimitsDocSchema = z.object({
  backend: z.object({ spike: Spike.optional() }).optional(),
  proxy: z.object({ default: PositiveLimitSpec.optional(), ceiling: PositiveLimitSpec.optional() }).optional(),
  resources: z.record(OperationId, z.object({ default: PositiveLimitSpec.optional(), ceiling: PositiveLimitSpec.optional(), heavy: z.boolean().optional() })).optional(),
});
export const ProxyLimitsInput = z.object({
  proxyName: kebab,
  limits: ProxyLimitsDocSchema,
  apimTask: ApimTask,
  notes: z.string().trim().max(1000).optional(),
});
export const ProxyLimitsUpdate = ProxyLimitsInput.omit({ proxyName: true });

// ---------------------------------------------------------------- consumer limits (product owner, consumer, security)
const isoDate = z
  .string()
  .trim()
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Date such as 2027-03-31 or 2027-03-31T23:59:59Z');

export const ConsumerLimitInput = z
  .object({
    appName: z.string().trim().min(2).max(80),
    level: z.enum(['PRODUCT', 'PROXY', 'RESOURCE']),
    productName: z.string().trim().min(2).max(80).optional(),
    proxyName: kebab.optional(),
    operationId: OperationId.optional(),
    quota: QuotaSchema.optional(),
    spike: Spike.optional(),
    /** shortcut for quota limit 0 (403 TRAFFIC.SUSPENDED) */
    suspend: z.boolean().default(false),
    temporary: z.boolean().default(false),
    validFrom: isoDate.optional(),
    validTo: isoDate.optional(),
    reason: z.string().trim().min(10).max(1000),
    apimTask: ApimTask,
  })
  .superRefine((v, ctx) => {
    if (v.level === 'PRODUCT' && !v.productName) ctx.addIssue({ code: 'custom', path: ['productName'], message: 'Choose the API product' });
    if (v.level !== 'PRODUCT' && !v.proxyName) ctx.addIssue({ code: 'custom', path: ['proxyName'], message: 'Choose the proxy' });
    if (v.level === 'RESOURCE' && !v.operationId) ctx.addIssue({ code: 'custom', path: ['operationId'], message: 'Choose the operation' });
    if (!v.suspend && !v.quota && !v.spike) ctx.addIssue({ code: 'custom', path: ['quota'], message: 'Give a quota and/or a spike arrest rate, or suspend' });
  });
export type ConsumerLimitInput = z.infer<typeof ConsumerLimitInput>;
export const ConsumerLimitUpdate = z.object({
  quota: QuotaSchema.optional().nullable(),
  spike: Spike.optional().nullable(),
  suspend: z.boolean().default(false),
  temporary: z.boolean().default(false),
  validFrom: isoDate.optional().nullable(),
  validTo: isoDate.optional().nullable(),
  reason: z.string().trim().min(10).max(1000),
  apimTask: ApimTask,
});
export type ConsumerLimitUpdate = z.infer<typeof ConsumerLimitUpdate>;

/** Security: immediate suspension during an incident (RG07); the product owner is informed. */
export const EmergencySuspendInput = z.object({
  appName: z.string().trim().min(2).max(80),
  level: z.enum(['PRODUCT', 'PROXY', 'RESOURCE']),
  productName: z.string().trim().optional(),
  proxyName: kebab.optional(),
  operationId: OperationId.optional(),
  reason: z.string().trim().min(10).max(1000),
  apimTask: ApimTask,
});

export const ReviewInput = z.object({ comment: z.string().trim().max(1000).optional() });
export const RejectInput = z.object({ comment: z.string().trim().min(3).max(1000) });
export const EndInput = z.object({ apimTask: ApimTask, comment: z.string().trim().min(3).max(1000) });

// ---------------------------------------------------------------- deployments
const list = z.array(z.string().trim().min(1)).max(100).optional();
export const TrafficSelectionSchema = z.object({ apps: list, proxies: list, products: list, tasks: list });
export const TrafficDeploymentInput = z.object({
  selection: TrafficSelectionSchema,
  environment: z.string().trim().min(2).max(40),
  setName: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,60}$/, 'Lower-case letters, digits and -').optional(),
  comment: z.string().trim().max(500).optional(),
});

export { LimitSpec };
