import { z } from 'zod';
import { STAGES } from './config.standard';

const itemName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/, 'Invalid name');

export const EnvironmentInput = z.object({
  stage: z.enum(STAGES),
  region: z.string().regex(/^[a-z0-9-]{2,40}$/, 'Region: lower-case letters, digits and -').nullable(),
  ownerTeam: z.string().max(120).nullable(),
  description: z.string().max(500).nullable(),
  driftCheckEnabled: z.boolean(),
  /** SECURITY (accountable for secret rotation) changes this; the service checks the role */
  secretMaxAgeDays: z.number().int().min(1).max(3650),
  /** version read (0 = never saved) – optimistic locking */
  version: z.number().int().min(0),
});
export type EnvironmentInput = z.infer<typeof EnvironmentInput>;

export const ConfigValuesInput = z.object({
  targetServers: z
    .array(
      z.object({
        name: itemName,
        host: z.string().min(1).max(253),
        port: z.number().int().min(1).max(65535),
        sslEnabled: z.boolean(),
        isEnabled: z.boolean().optional(),
        mtls: z.object({ keystore: z.string().min(1), keyAlias: z.string().min(1), truststore: z.string().min(1) }).nullable().optional(),
      }),
    )
    .default([]),
  kvms: z
    .array(
      z.object({
        name: itemName,
        encrypted: z.boolean().default(true),
        entries: z.array(z.object({ key: z.string().min(1).max(100), secret: z.boolean().optional(), value: z.string().max(4000).optional(), secretRef: z.string().max(300).optional() })).max(200),
      }),
    )
    .default([]),
  propertySets: z.array(z.object({ name: itemName, entries: z.array(z.object({ key: z.string().min(1).max(100), value: z.string().max(1000) })).max(200) })).default([]),
});

export const ConfigChangeInput = ConfigValuesInput.extend({
  environment: z.string().min(1),
  proxyName: z.string().regex(/^[a-z][a-z0-9-]{2,62}$/),
  comment: z.string().max(500).optional(),
  taskRef: z.string().max(60).optional(),
});
export type ConfigChangeInput = z.infer<typeof ConfigChangeInput>;

export const DriftRunInput = z.object({
  environment: z.string().min(1),
  /** branch or commit to compare with; default: the APIM base branch */
  gitRef: z.string().regex(/^[A-Za-z0-9._/-]{1,200}$/).optional(),
});

export const ResolveInput = z.object({
  action: z.enum(['REVERT', 'TO_GIT', 'ACCEPT']),
  note: z.string().max(500).optional(),
  taskRef: z.string().max(60).optional(),
});
export type ResolveInput = z.infer<typeof ResolveInput>;
