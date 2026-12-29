import { z } from 'zod';

/** TARGET_SPEC = the specification of the target API (OpenAPI / Swagger file or an API specification document). */
export const DOC_TYPES = ['BRD', 'USER_STORIES', 'SOLUTION_DESIGN', 'TARGET_DESIGN', 'TARGET_SPEC', 'OTHER'] as const;
export type DocType = (typeof DOC_TYPES)[number];

/**
 * PASS_THROUGH: the target's resources and success payloads are published as they are; failures use the APIM standard error.
 * STANDARD:     the API follows the design guidelines; the target specification (when shared) decides which resources exist.
 */
export const BUILD_MODES = ['PASS_THROUGH', 'STANDARD'] as const;
export type BuildMode = (typeof BUILD_MODES)[number];

/** Context the designer enters in the wizard (step 1). Security is derived from consumerType. */
export const GenerationInput = z
  .object({
    title: z.string().min(3).max(120),
    /** jobs created before the choice existed were all generated to the guidelines */
    buildMode: z.enum(BUILD_MODES).default('STANDARD'),
    consumerType: z.enum(['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP']),
    internalAuth: z.enum(['OAUTH2_CC', 'JWT', 'API_KEY']).default('OAUTH2_CC'),
    dataClassification: z.enum(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED']),
    domain: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/, 'lowercase kebab-case'),
    ownerTeam: z.string().min(2).max(80),
    contactName: z.string().min(2).max(120),
    contactEmail: z.string().email(),
    gatewayHost: z.string().regex(/^[a-z0-9.-]+$/i, 'host name only, no https://').default('api.company.com'),
    version: z.string().regex(/^\d+\.\d+\.\d+$/, 'MAJOR.MINOR.PATCH').default('1.0.0'),
    idp: z
      .object({ authorizationUrl: z.string().url(), tokenUrl: z.string().url() })
      .default({ authorizationUrl: 'https://idp.company.com/oauth2/authorize', tokenUrl: 'https://idp.company.com/oauth2/token' }),
    additionalInstructions: z.string().max(4000).optional(),
  });
export type GenerationInput = z.infer<typeof GenerationInput>;

// ---------------------------------------------------------------------------------
// Blueprint = the structured analysis of the documents. Produced by an analyzer
// (Claude or heuristic), then turned into OpenAPI by the deterministic spec builder.
// ---------------------------------------------------------------------------------
export const FIELD_TYPES = ['string', 'integer', 'number', 'boolean', 'date', 'date-time', 'email', 'uuid', 'object', 'array'] as const;

export const BlueprintField = z.object({
  name: z.string().min(1),
  type: z.enum(FIELD_TYPES).catch('string'),
  description: z.string().optional(),
  required: z.boolean().default(false),
  maxLength: z.number().int().positive().optional(),
  enum: z.array(z.string()).optional(),
  example: z.any().optional(),
  readOnly: z.boolean().default(false),
  pii: z.boolean().default(false),
});

export const OPERATION_KINDS = ['LIST', 'CREATE', 'GET', 'UPDATE', 'REPLACE', 'DELETE', 'ACTION'] as const;

export const BlueprintOperation = z.object({
  kind: z.enum(OPERATION_KINDS),
  actionName: z.string().optional(), // ACTION only, e.g. "cancel"
  summary: z.string().optional(),
  description: z.string().optional(),
  filters: z.array(z.string()).default([]), // LIST only
  sourceRefs: z.array(z.string()).default([]), // user story / requirement ids
});

export const BlueprintResource = z.object({
  name: z.string().min(1), // plural noun, e.g. "orders"
  description: z.string().optional(),
  parent: z.string().optional(), // name of parent resource in the same API -> nested path
  entity: z.object({
    name: z.string().min(1), // singular, e.g. "Order"
    description: z.string().optional(),
    fields: z.array(BlueprintField).default([]),
  }),
  operations: z.array(BlueprintOperation).min(1),
});

export const BlueprintApi = z.object({
  apiName: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  integrationPoint: z.string().optional(),
  backend: z.object({ name: z.string().optional(), host: z.string().optional(), basePath: z.string().optional(), protocol: z.string().optional() }).default({}),
  sourceRefs: z.array(z.string()).default([]),
  resources: z.array(BlueprintResource).min(1),
});

export const Blueprint = z.object({
  summary: z.string().default(''),
  assumptions: z.array(z.string()).default([]),
  openQuestions: z.array(z.string()).default([]),
  apis: z.array(BlueprintApi).min(1, 'No API could be identified from the documents'),
});

export type Blueprint = z.infer<typeof Blueprint>;

/** What the analysis step stores: `apis` holds only the APIs built from the documents (empty when target specifications cover everything). */
export const StoredAnalysis = Blueprint.extend({ apis: z.array(BlueprintApi) });
export type StoredAnalysis = z.infer<typeof StoredAnalysis>;

/** The resources the designer confirmed (or added) when no target specification was shared. */
export const ResourcePlan = z.object({
  apis: z
    .array(
      z.object({
        /** position in the analysis */
        index: z.number().int().min(0),
        operations: z
          .array(
            z
              .object({
                resource: z.string().trim().min(2).max(60).regex(/^[A-Za-z][A-Za-z0-9 _-]*$/, 'letters, digits, spaces and hyphens'),
                parent: z.string().trim().max(60).optional(),
                kind: z.enum(OPERATION_KINDS),
                actionName: z.string().trim().max(40).regex(/^[A-Za-z][A-Za-z0-9 _-]*$/, 'letters, digits, spaces and hyphens').optional(),
              })
              .refine((o) => o.kind !== 'ACTION' || !!o.actionName, { message: 'an action needs a name, e.g. cancel', path: ['actionName'] }),
          )
          .max(200),
      }),
    )
    .min(1),
});
export type ResourcePlan = z.infer<typeof ResourcePlan>;
export type BlueprintApi = z.infer<typeof BlueprintApi>;
export type BlueprintResource = z.infer<typeof BlueprintResource>;
export type BlueprintField = z.infer<typeof BlueprintField>;
export type BlueprintOperation = z.infer<typeof BlueprintOperation>;

export interface SourceDocument {
  fileName: string;
  docType: DocType;
  text: string;
}
