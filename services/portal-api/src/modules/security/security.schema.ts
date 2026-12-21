import { z } from 'zod';
import { JWT_ALGORITHMS } from './security.standard';

const httpsUrl = z.string().trim().max(500).regex(/^https:\/\/[^\s/$.?#][^\s]*$/i, 'Must be an https URL');
const envMap = z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/), httpsUrl);

export const ProfileUpdateInput = z.object({
  status: z.enum(['ACTIVE', 'DEPRECATED', 'RETIRED']),
  params: z.object({
    jwt: z.object({
      algorithms: z.array(z.enum(JWT_ALGORITHMS)).min(1),
      issuer: envMap,
      jwksUri: envMap,
    }),
    threat: z.object({
      maxPayloadKb: z.number().int().min(1).max(10240),
      json: z.boolean(),
      xml: z.boolean(),
      regex: z.boolean(),
    }),
  }),
  notes: z.string().trim().max(1000).nullable().optional(),
  comment: z.string().trim().min(3, 'Say why (kept in the history)').max(500),
  /** optimistic locking: the version the editor started from */
  version: z.number().int().min(1),
});
export type ProfileUpdateInput = z.infer<typeof ProfileUpdateInput>;

export const SettingsInput = z.object({
  requireProfile: z.boolean(),
  unregisteredThreat: z.boolean(),
  unregisteredMaxPayloadKb: z.number().int().min(1).max(10240),
  version: z.number().int().min(0),
});
export type SettingsInput = z.infer<typeof SettingsInput>;

export const ExceptionInput = z.object({
  proxyName: z.string().trim().regex(/^[a-z][a-z0-9-]{2,62}$/, 'Proxy name'),
  rule: z.enum(['NO_PROFILE', 'OWN_AUTH', 'OTHER']),
  environments: z.array(z.string().trim().min(1).max(63)).min(1),
  justification: z.string().trim().min(20, 'Explain why the standard cannot be met (at least 20 characters)').max(2000),
  compensatingControls: z.string().trim().min(10, 'Describe what reduces the risk meanwhile').max(2000),
  apimTask: z.string().trim().min(2).max(60),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD'),
});
export type ExceptionInput = z.infer<typeof ExceptionInput>;

export const ExceptionDecisionInput = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  comment: z.string().trim().min(3).max(1000),
  /** Security may shorten the requested end date when approving */
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const RevokeInput = z.object({ comment: z.string().trim().min(3).max(1000) });

export const DeploymentInput = z.object({
  environment: z.string().trim().min(1).max(63),
  comment: z.string().trim().max(500).optional(),
});
