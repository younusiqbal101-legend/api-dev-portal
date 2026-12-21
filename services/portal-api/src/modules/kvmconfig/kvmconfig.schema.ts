import { z } from 'zod';
import { MAX_VALUE_LENGTH, NAME_RE } from './kvmconfig.standard';

const Name = (what: string) => z.string().trim().regex(NAME_RE, `${what}: letters, digits, . _ - (max 100), starting with a letter or digit`);
export const ApimTask = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Task id such as APIM-1234');
const Env = z.string().trim().min(1).max(60);
/** values are taken as typed (no trim): leading / trailing spaces may matter to the proxy */
const Value = z.string().max(MAX_VALUE_LENGTH, `At most ${MAX_VALUE_LENGTH} characters`);

export const EntryInput = z.object({
  environment: Env,
  kvmName: Name('KVM name'),
  keyName: Name('Key name'),
  value: Value.optional(),
  secret: z.boolean().default(false),
  apimTask: ApimTask,
  description: z.string().trim().max(500).optional(),
});
export type EntryInput = z.infer<typeof EntryInput>;

/** value omitted on a secret = keep the stored secret */
export const EntryUpdate = z.object({
  value: Value.optional(),
  secret: z.boolean(),
  apimTask: ApimTask,
  description: z.string().trim().max(500).optional(),
});
export type EntryUpdate = z.infer<typeof EntryUpdate>;

export const ReviewInput = z.object({ comment: z.string().trim().max(1000).optional() });
export const RejectInput = z.object({ comment: z.string().trim().min(3, 'Say what has to change').max(1000) });
export const RemoveInput = z.object({ apimTask: ApimTask, comment: z.string().trim().min(3, 'Give the reason').max(1000) });

export const CopyInput = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  toEnvironment: Env,
  apimTask: ApimTask,
});

export const Selection = z
  .object({
    kvms: z.array(Name('KVM name')).max(50).default([]),
    tasks: z.array(ApimTask).max(50).default([]),
    ids: z.array(z.string().uuid()).max(500).default([]),
  })
  .refine((s) => s.kvms.length + s.tasks.length + s.ids.length > 0, 'Choose at least one KVM, APIM task or entry');
export type Selection = z.infer<typeof Selection>;

export const PreviewInput = z.object({ environment: Env, selection: Selection });
export const DeploymentInput = z.object({ environment: Env, selection: Selection, comment: z.string().trim().max(1000).optional() });
