/**
 * AI analyzer: sends the requirement documents to Claude (Anthropic Messages API) and forces a single
 * tool call ("submit_api_blueprint") whose input is the structured blueprint. The model only proposes the
 * business model; naming, security and all guideline rules are enforced afterwards by specBuilder.ts.
 */
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../../../config';
import { logger } from '../../../common/logger';
import { Blueprint, FIELD_TYPES, OPERATION_KINDS } from '../specgen.schema';
import type { GenerationInput, SourceDocument } from '../specgen.schema';

const SYSTEM_PROMPT = `You are a senior API architect working API-first for an enterprise that exposes APIs on Apigee X.
You read business requirement documents, user stories, solution design and target design documents and produce an
API blueprint that a deterministic generator converts into OpenAPI 3.0.3.

Rules for the blueprint:
1. One API per integration point: group resources by the backend system / bounded context that owns the data.
   Create a separate API whenever the documents describe a separate system of record, a separate backend team or a
   separate consumer-facing capability. Never split one backend's resources across APIs without a reason.
2. Resource-oriented design: resources are plural nouns (e.g. "orders"), entities singular nouns (e.g. "Order").
   Never use verbs as resources. Business actions that are not CRUD (cancel, approve, refund…) are ACTION operations
   on the item with an actionName verb (the generator turns it into a noun sub-resource).
3. Use nesting (parent) only for true containment (order lines inside an order), max one level.
4. Name APIs after the business capability (e.g. "order-management"), not after vendor products (SAP, Salesforce).
5. Fields: camelCase names, precise types (string, integer, number, boolean, date, date-time, email, uuid, object, array),
   required flags, enums for closed value sets, maxLength for free text, readOnly for server-generated values,
   pii=true for personal data. Do not include the entity id, createdAt or updatedAt – they are added automatically.
   Never model passwords, tokens or card numbers as filters.
6. Operations: only those justified by the documents; reference the requirement / user-story ids in sourceRefs.
   LIST operations may declare filters (field names). Do not invent operations without a requirement unless needed
   for consistency (e.g. GET by id when CREATE exists) – record such decisions in assumptions.
7. Put anything you had to assume into "assumptions" and anything ambiguous into "openQuestions".
8. Security, error handling, pagination, versioning and naming conventions are applied by the generator – do not model them.
Always answer by calling the submit_api_blueprint tool exactly once.`;

const fieldSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    type: { type: 'string', enum: [...FIELD_TYPES] },
    description: { type: 'string' },
    required: { type: 'boolean' },
    maxLength: { type: 'integer' },
    enum: { type: 'array', items: { type: 'string' } },
    example: {},
    readOnly: { type: 'boolean' },
    pii: { type: 'boolean' },
  },
  required: ['name', 'type'],
};

export const BLUEPRINT_TOOL = {
  name: 'submit_api_blueprint',
  description: 'Submit the API blueprint derived from the requirement documents.',
  input_schema: {
    type: 'object' as const,
    properties: {
      summary: { type: 'string', description: 'Short explanation of the APIs identified and why' },
      assumptions: { type: 'array', items: { type: 'string' } },
      openQuestions: { type: 'array', items: { type: 'string' } },
      apis: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            apiName: { type: 'string', description: 'kebab-case business capability name' },
            title: { type: 'string' },
            description: { type: 'string' },
            integrationPoint: { type: 'string', description: 'backend system / integration point this API fronts' },
            backend: { type: 'object', properties: { name: { type: 'string' }, host: { type: 'string' }, basePath: { type: 'string' }, protocol: { type: 'string' } } },
            sourceRefs: { type: 'array', items: { type: 'string' } },
            resources: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'plural noun' },
                  description: { type: 'string' },
                  parent: { type: 'string', description: 'name of the parent resource for nested resources' },
                  entity: {
                    type: 'object',
                    properties: { name: { type: 'string' }, description: { type: 'string' }, fields: { type: 'array', items: fieldSchema } },
                    required: ['name', 'fields'],
                  },
                  operations: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        kind: { type: 'string', enum: [...OPERATION_KINDS] },
                        actionName: { type: 'string' },
                        summary: { type: 'string' },
                        description: { type: 'string' },
                        filters: { type: 'array', items: { type: 'string' } },
                        sourceRefs: { type: 'array', items: { type: 'string' } },
                      },
                      required: ['kind'],
                    },
                  },
                },
                required: ['name', 'entity', 'operations'],
              },
            },
          },
          required: ['apiName', 'title', 'resources'],
        },
      },
    },
    required: ['summary', 'apis'],
  },
};

function buildUserMessage(docs: SourceDocument[], input: GenerationInput): string {
  const budget = config.specgen.maxInputChars;
  const perDoc = Math.floor(budget / Math.max(docs.length, 1));
  const parts = docs.map((d, i) => {
    const text = d.text.length > perDoc ? `${d.text.slice(0, perDoc)}\n[... truncated ...]` : d.text;
    return `<document index="${i + 1}" type="${d.docType}" name="${d.fileName}">\n${text}\n</document>`;
  });
  return `Project: ${input.title}
Business domain: ${input.domain}
Consumer type (decided by the designer): ${input.consumerType}
Data classification: ${input.dataClassification}
${input.additionalInstructions ? `Additional instructions from the designer:\n${input.additionalInstructions}\n` : ''}
Analyse the following documents and submit the API blueprint.

${parts.join('\n\n')}`;
}

export async function analyzeWithClaude(docs: SourceDocument[], input: GenerationInput): Promise<Blueprint> {
  const client = new Anthropic({ apiKey: config.specgen.anthropicApiKey });
  const response = await client.messages.create({
    model: config.specgen.model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    tools: [BLUEPRINT_TOOL as any],
    tool_choice: { type: 'tool', name: BLUEPRINT_TOOL.name },
    messages: [{ role: 'user', content: buildUserMessage(docs, input) }],
  });
  const toolUse = response.content.find((b: any) => b.type === 'tool_use') as any;
  if (!toolUse) throw new Error(`The AI analyzer did not return a blueprint (stop reason: ${response.stop_reason})`);
  const parsed = Blueprint.safeParse(toolUse.input);
  if (!parsed.success) {
    logger.warn({ issues: parsed.error.issues.slice(0, 10) }, 'AI blueprint failed validation');
    throw new Error(`AI blueprint is incomplete: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}
