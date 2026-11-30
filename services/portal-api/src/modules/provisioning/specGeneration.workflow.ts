/**
 * YAML generation workflow (designer only):
 *   extract text -> analyze requirements (Claude or rule-based) -> build one OpenAPI per integration point
 *   -> governance check with the active ruleset. Runs on the durable provisioning engine (progress + retry).
 */
import YAML from 'yaml';
import { config } from '../../config';
import { registerWorkflow, StepContext } from './engine';
import { GenerationResult, specgenRepo } from '../specgen/specgen.repository';
import { extractText } from '../specgen/documentExtractor';
import { analyzeHeuristically } from '../specgen/analyzers/heuristicAnalyzer';
import { analyzeWithClaude } from '../specgen/analyzers/llmAnalyzer';
import { buildOpenApi } from '../specgen/specBuilder';
import { Blueprint, GenerationInput, SourceDocument } from '../specgen/specgen.schema';
import { lintWithActiveRuleset } from '../governance/governance.service';
import { notify } from '../notifications/notification.service';
import { audit } from '../audit/audit.service';

async function load(ctx: StepContext) {
  const job = await specgenRepo.get(ctx.subjectId);
  if (!job) throw new Error('Generation job not found');
  return { job, input: GenerationInput.parse(job.input) };
}

registerWorkflow({
  kind: 'SPEC_GENERATION',
  steps: [
    {
      key: 'EXTRACT_TEXT',
      title: 'Extract text from the uploaded documents',
      run: async (ctx) => {
        const docs = await specgenRepo.documentsWithContent(ctx.subjectId);
        const summary: { fileName: string; docType: string; chars: number }[] = [];
        for (const d of docs) {
          const text = d.extracted_text ?? (await extractText(d.file_name, d.content));
          if (!d.extracted_text) await specgenRepo.setExtractedText(d.id, text);
          if (text.length < 20) throw new Error(`No readable text found in ${d.file_name} (scanned image PDF?)`);
          summary.push({ fileName: d.file_name, docType: d.doc_type, chars: text.length });
        }
        return { documents: summary };
      },
    },
    {
      key: 'ANALYZE_REQUIREMENTS',
      title: 'Analyse requirements and identify APIs (integration points, resources, operations)',
      run: async (ctx) => {
        const { input } = await load(ctx);
        const docs: SourceDocument[] = (await specgenRepo.documentsWithContent(ctx.subjectId)).map((d) => ({
          fileName: d.file_name,
          docType: d.doc_type as SourceDocument['docType'],
          text: d.extracted_text ?? '',
        }));
        const analyzer = config.specgen.provider;
        const blueprint = analyzer === 'anthropic' ? await analyzeWithClaude(docs, input) : analyzeHeuristically(docs, input);
        await specgenRepo.update(ctx.subjectId, { blueprint, analyzer });
        return { analyzer, apiCount: blueprint.apis.length, apis: blueprint.apis.map((a) => a.apiName) };
      },
    },
    {
      key: 'BUILD_SPECIFICATIONS',
      title: 'Generate OpenAPI 3 YAML per API applying design & security guidelines',
      run: async (ctx) => {
        const { job, input } = await load(ctx);
        const blueprint = Blueprint.parse(job.blueprint);
        const docs = await specgenRepo.documents(ctx.subjectId);
        const results = blueprint.apis.map((api) => {
          const built = buildOpenApi(api, input, { jobId: job.id, analyzer: job.analyzer ?? 'unknown', sources: docs.map((d: any) => d.file_name) });
          return { apiName: built.apiName, title: built.title, integrationPoint: api.integrationPoint, yaml: built.yaml, lint: null, traceability: built.traceability };
        });
        await specgenRepo.update(ctx.subjectId, { results });
        return { generated: results.map((r) => r.apiName) };
      },
    },
    {
      key: 'GOVERNANCE_CHECK',
      title: 'Validate each YAML against the active governance ruleset',
      run: async (ctx) => {
        const { job } = await load(ctx);
        const results: GenerationResult[] = [];
        for (const r of job.results) results.push({ ...r, lint: await lintWithActiveRuleset(YAML.parse(r.yaml)) });
        await specgenRepo.update(ctx.subjectId, { results });
        return { compliant: results.filter((r) => r.lint.valid).length, total: results.length };
      },
    },
  ],
  onSuccess: async (ctx) => {
    const job = await specgenRepo.update(ctx.subjectId, { status: 'COMPLETED', error: null });
    await audit(job!.owner_id, 'SPEC_GENERATION_COMPLETED', 'spec_generation', ctx.subjectId, { apis: ctx.vars.generated });
    await notify(job!.owner_id, `YAML generated: ${job!.title}`, `${job!.results.length} API specification(s) are ready for review.`, `/yaml-generator/${ctx.subjectId}`);
  },
  onFailure: async (ctx, err) => {
    const job = await specgenRepo.update(ctx.subjectId, { status: 'FAILED', error: err.message });
    await notify(job!.owner_id, `YAML generation failed: ${job!.title}`, err.message, `/yaml-generator/${ctx.subjectId}`);
  },
});
