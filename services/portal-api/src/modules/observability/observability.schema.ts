import { z } from 'zod';

const channel = z.string().trim().regex(/^projects\/[a-z0-9-]+\/notificationChannels\/[0-9]+$/, 'Use projects/<project>/notificationChannels/<id>');

export const SettingsInput = z.object({
  flowHookMode: z.enum(['ATTACH', 'DETACH', 'LEAVE']),
  traceSamplingRate: z.number().min(0).max(1).nullable(),
  ipSaltSecret: z
    .string()
    .trim()
    .regex(/^projects\/[a-z0-9-]+\/secrets\/[A-Za-z0-9_-]+\/versions\/([0-9]+|latest)$/, 'Use projects/<project>/secrets/<name>/versions/<n|latest> – a reference, never the salt itself')
    .nullable(),
  monitoringProject: z.string().trim().regex(/^[a-z][a-z0-9-]{4,29}$/, 'GCP project id').nullable(),
  notificationChannels: z.array(channel).max(10),
  errorRatePct: z.number().gt(0).max(100),
  latencyP95Ms: z.number().int().min(50).max(120000),
  authFailuresPerMin: z.number().int().min(1).max(1000000),
  traffic429PerMin: z.number().int().min(1).max(1000000),
  /** optimistic locking: the version the editor started from */
  version: z.number().int().min(0),
});
export type SettingsInput = z.infer<typeof SettingsInput>;

/** Payload logging of target / callout entries – SECURITY or DATA only. A reason is required to switch it on in production. */
export const PayloadLoggingInput = z.object({
  enabled: z.boolean(),
  maxBytes: z.number().int().min(256).max(32768),
  reason: z.string().trim().max(500).nullable().optional(),
  version: z.number().int().min(0),
});
export type PayloadLoggingInput = z.infer<typeof PayloadLoggingInput>;

export const DeploymentInput = z.object({
  environment: z.string().trim().min(1).max(63),
  comment: z.string().trim().max(500).optional(),
});

export const FindInput = z.object({
  id: z.string().trim().min(1).max(128), // APIMsgRefId: at most 128
  environment: z.string().trim().max(63).optional(),
});

export const RunbookInput = z.object({
  runbookUrl: z.string().trim().max(500).regex(/^https?:\/\/\S+$/, 'Must be an http(s) URL').nullable(),
});
