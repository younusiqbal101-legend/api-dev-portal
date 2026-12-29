/**
 * YAML generation workflows (designer only), on the durable provisioning engine (progress + retry):
 *   SPEC_GENERATION  extract text -> read target specifications -> analyse requirements -> build -> governance check
 *   SPEC_BUILD       build -> governance check, started when the designer confirmed the resources
 * Resources come from the target specification when there is one. APIs without one are built from the documents, and the
 * designer confirms their resources first: the run then ends after the analysis (status AWAITING_CONFIRMATION).
 */
import YAML from 'yaml';
import { config } from '../../config';
import { registerWorkflow, StepContext, StepDef } from './engine';
import { GenerationResult, specgenRepo, StoredTarget } from '../specgen/specgen.repository';
import { extractText } from '../specgen/documentExtractor';
import { analyzeHeuristically } from '../specgen/analyzers/heuristicAnalyzer';
import { analyzeWithClaude, readTargetWithClaude } from '../specgen/analyzers/llmAnalyzer';
import { BuildMeta, buildOpenApi } from '../specgen/specBuilder';
import { termAliases } from '../specgen/dataGovernance';
import { Blueprint, GenerationInput, SourceDocument, StoredAnalysis } from '../specgen/specgen.schema';
import { parseStructured, readDocument, readOpenApi, TargetApi } from '../specgen/targetSpec';
import { buildFromTarget, coverageOf, EMPTY_CONTEXT } from '../specgen/targetBuilder';
import { matchDocuments } from '../specgen/planner';
import { activeTerms } from '../data/data.service';
import { DEFAULT_TERMS } from '../data/data.standard';
import { lintWithActiveRuleset } from '../governance/governance.service';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';

async function load(ctx: StepContext) {
  const job = await specgenRepo.get(ctx.subjectId);
  if (!job) throw new Error('Generation job not found');
  return { job, input: GenerationInput.parse(job.input) };
}

async function sources(jobId: string): Promise<SourceDocument[]> {
  return (await specgenRepo.documentsWithContent(jobId)).map((d) => ({ fileName: d.file_name, docType: d.doc_type as SourceDocument['docType'], text: d.extracted_text ?? '' }));
}

const buildSteps = (skip?: StepDef['skip']): StepDef[] => [
  {
    key: 'BUILD_SPECIFICATIONS',
    title: 'Generate OpenAPI 3 YAML per API applying design, security and data guidelines',
    skip,
    run: async (ctx) => {
      const { job, input } = await load(ctx);
      const analysis = StoredAnalysis.parse(job.blueprint);
      const docs = await specgenRepo.documents(ctx.subjectId);
      const terms = await activeTerms();
      const meta: BuildMeta = { jobId: job.id, analyzer: job.analyzer ?? 'unknown', sources: docs.map((d: any) => d.file_name), terms: termAliases(terms.length ? terms : DEFAULT_TERMS), usedNames: new Set() };
      const results: GenerationResult[] = [
        ...job.targets.map(({ api, context }) => {
          const b = buildFromTarget(api, context, input, meta);
          const coverage = coverageOf(b.doc, api);
          // the promise of this path: same resources as the target
          if (coverage.missing.length || coverage.added.length) throw new Error(`${api.fileName}: ${coverage.targetCount} resources in the target, but ${coverage.mapping.length} generated (missing: ${coverage.missing.join(', ')})`);
          return { ...summary(b), integrationPoint: context.integrationPoint ?? api.title, buildMode: input.buildMode, coverage };
        }),
        ...analysis.apis.map((api) => ({ ...summary(buildOpenApi(api, input, meta)), integrationPoint: api.integrationPoint, buildMode: 'STANDARD' as const })),
      ];
      if (!results.length) throw new Error('Nothing to generate: no target specification and no confirmed resource');
      await specgenRepo.update(ctx.subjectId, { results });
      return { generated: results.map((r) => r.apiName) };
    },
  },
  {
    key: 'GOVERNANCE_CHECK',
    title: 'Validate each YAML against the active governance ruleset',
    skip,
    run: async (ctx) => {
      const { job } = await load(ctx);
      const results: GenerationResult[] = [];
      for (const r of job.results) results.push({ ...r, lint: await lintWithActiveRuleset(YAML.parse(r.yaml)) });
      await specgenRepo.update(ctx.subjectId, { results });
      return { compliant: results.filter((r) => r.lint.valid).length, total: results.length };
    },
  },
];
const summary = (b: ReturnType<typeof buildOpenApi>) => ({ apiName: b.apiName, title: b.title, yaml: b.yaml, lint: null, traceability: b.traceability, assumptions: b.assumptions, openQuestions: b.openQuestions });

async function completed(ctx: StepContext) {
  const job = await specgenRepo.update(ctx.subjectId, { status: 'COMPLETED', error: null });
  await audit(job!.owner_id, 'SPEC_GENERATION_COMPLETED', 'spec_generation', ctx.subjectId, { apis: ctx.vars.generated });
  await notify(job!.owner_id, `YAML generated: ${job!.title}`, `${job!.results.length} API specification(s) are ready for review.`, `/yaml-generator/${ctx.subjectId}`);
}
async function failed(ctx: StepContext, err: Error) {
  const job = await specgenRepo.update(ctx.subjectId, { status: 'FAILED', error: err.message });
  await notify(job!.owner_id, `YAML generation failed: ${job!.title}`, err.message, `/yaml-generator/${ctx.subjectId}`);
}

registerWorkflow({
  kind: 'SPEC_GENERATION',
  steps: [
    {
      key: 'EXTRACT_TEXT',
      title: 'Extract text from the uploaded documents',
      run: async (ctx) => {
        const docs = await specgenRepo.documentsWithContent(ctx.subjectId);
        const read: { fileName: string; docType: string; chars: number }[] = [];
        for (const d of docs) {
          const text = d.extracted_text ?? (await extractText(d.file_name, d.content));
          if (!d.extracted_text) await specgenRepo.setExtractedText(d.id, text);
          if (text.length < 20) throw new Error(`No readable text found in ${d.file_name} (scanned image PDF?)`);
          read.push({ fileName: d.file_name, docType: d.doc_type, chars: text.length });
        }
        return { documents: read };
      },
    },
    {
      key: 'READ_TARGETS',
      title: 'Read the target specifications (resources, payloads, errors)',
      skip: async (ctx) => !(await specgenRepo.documents(ctx.subjectId)).some((d: any) => d.doc_type === 'TARGET_SPEC'),
      run: async (ctx) => {
        const targets: StoredTarget[] = [];
        for (const d of (await sources(ctx.subjectId)).filter((x) => x.docType === 'TARGET_SPEC')) {
          const doc = parseStructured(d.fileName, d.text);
          const api: TargetApi = doc ? readOpenApi(d.fileName, doc) : config.specgen.provider === 'anthropic' ? await readTargetWithClaude(d) : readDocument(d.fileName, d.text);
          targets.push({ api, context: EMPTY_CONTEXT });
        }
        await specgenRepo.update(ctx.subjectId, { targets });
        return { targets: targets.map(({ api }) => ({ fileName: api.fileName, format: api.format, resources: api.operations.length })) };
      },
    },
    {
      key: 'ANALYZE_REQUIREMENTS',
      title: 'Analyse requirements and identify APIs (integration points, resources, operations)',
      run: async (ctx) => {
        const { job, input } = await load(ctx);
        const docs = (await sources(ctx.subjectId)).filter((d) => d.docType !== 'TARGET_SPEC');
        const apis = job.targets.map((t) => t.api);
        const analyzer = config.specgen.provider;
        let blueprint: Blueprint | null = null;
        const notes: string[] = [];
        if (docs.length)
          try {
            blueprint = analyzer === 'anthropic' ? await analyzeWithClaude(docs, input, apis) : analyzeHeuristically(docs, input);
          } catch (e: any) {
            // the target specification is enough to build the API; without one the analysis is required
            if (!apis.length || analyzer === 'anthropic') throw e;
            notes.push('No user stories or entities were recognised in the requirement documents: the API was built from the target specification alone.');
          }
        const m = matchDocuments(blueprint, apis);
        let own = apis.length ? m.uncovered : blueprint?.apis ?? [];
        const openQuestions = [...(blueprint?.openQuestions ?? []), ...m.openQuestions];
        if (input.buildMode === 'PASS_THROUGH' && own.length) {
          openQuestions.push(`No target specification was shared for ${own.map((a) => `"${a.integrationPoint ?? a.title}"`).join(', ')}, so no pass-through API was generated for it. Start another generation with its specification, or choose Standard API.`);
          own = [];
        }
        const stored: StoredAnalysis = {
          summary: [apis.length ? `${apis.length} target specification(s): ${apis.map((a) => `${a.title} (${a.operations.length} resources)`).join(', ')}.` : '', blueprint?.summary ?? ''].filter(Boolean).join(' '),
          // placeholder-field remarks concern only the APIs built from documents
          assumptions: [...notes, ...(own.length ? blueprint!.assumptions : [])],
          openQuestions: own.length ? openQuestions : openQuestions.filter((q) => !/placeholder fields|backend host not found|operations were assumed/.test(q)),
          apis: own,
        };
        await specgenRepo.update(ctx.subjectId, { blueprint: stored, analyzer, targets: job.targets.map((t, i) => ({ ...t, context: m.contexts[i] })) });
        return { analyzer, apiCount: apis.length + own.length, apis: [...apis.map((a) => a.title), ...own.map((a) => a.apiName)], needsConfirmation: own.length > 0 };
      },
    },
    ...buildSteps((ctx) => ctx.vars.needsConfirmation === true),
  ],
  onSuccess: async (ctx) => {
    if (ctx.vars.needsConfirmation !== true) return completed(ctx);
    const job = await specgenRepo.update(ctx.subjectId, { status: 'AWAITING_CONFIRMATION', error: null });
    await notify(job!.owner_id, `Confirm the resources: ${job!.title}`, 'The documents were analysed. Confirm, remove or add the resources to build; the YAML is generated after that.', `/yaml-generator/${ctx.subjectId}`);
  },
  onFailure: failed,
});

registerWorkflow({ kind: 'SPEC_BUILD', steps: buildSteps(), onSuccess: completed, onFailure: failed });
