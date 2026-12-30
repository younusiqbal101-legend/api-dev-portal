import crypto from 'node:crypto';
import YAML from 'yaml';
import { BadRequest, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { config } from '../../config';
import { specgenRepo } from './specgen.repository';
import { DOC_TYPES, GenerationInput, ResourcePlan, StoredAnalysis } from './specgen.schema';
import { ALLOWED_EXTENSIONS, extensionOf, extractText, MAX_FILES, SPEC_EXTENSIONS } from './documentExtractor';
import { findOperations, parseStructured, readDocument, readOpenApi, summarizeTarget } from './targetSpec';
import { coverageOf } from './targetBuilder';
import { LIBRARY_SCHEMAS } from './standardPayload';
import { applyPayloads, payloadsOf, type PayloadChange } from './payloadFields';
import { termAliases } from './dataGovernance';
import { activeTerms } from '../data/data.service';
import { DEFAULT_TERMS } from '../data/data.standard';
import { applyPlan, planOf } from './planner';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { lintWithActiveRuleset } from '../governance/governance.service';
import { designsService } from '../designs/designs.service';
import { audit } from '../audit/audit.service';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

async function ownedJob(id: string, user: AuthUser) {
  const job = await specgenRepo.get(id);
  if (!job) throw NotFound('Generation job');
  if (job.owner_id !== user.id && !hasRole(user, 'ADMIN')) throw Forbidden('Only the designer who created this generation can access it');
  return job;
}

const checkType = (f: UploadedFile) => {
  if (!ALLOWED_EXTENSIONS.includes(extensionOf(f.originalname))) throw BadRequest(`${f.originalname}: unsupported type (allowed ${ALLOWED_EXTENSIONS.join(', ')})`);
};
const isSpecFile = (name: string) => SPEC_EXTENSIONS.includes(extensionOf(name));

/** Reads a target specification; a problem in the file is the designer's to fix (400), not a failed job later. */
async function readTarget(f: UploadedFile) {
  let text: string;
  try {
    text = await extractText(f.originalname, f.buffer);
  } catch (e: any) {
    throw BadRequest(`${f.originalname}: the file cannot be read (${e.message})`);
  }
  try {
    const doc = parseStructured(f.originalname, text);
    if (doc) return summarizeTarget(readOpenApi(f.originalname, doc));
    // the AI analyzer reads documents during the generation; the text search already shows what it will find
    if (config.specgen.provider === 'anthropic' && !findOperations(text).length)
      return { fileName: f.originalname, format: 'Document', title: f.originalname, version: null, host: null, basePath: '/', authentication: [], operations: [], notes: ['The AI analyzer reads the operations of this document during the generation.'], openQuestions: [] };
    return summarizeTarget(readDocument(f.originalname, text));
  } catch (e: any) {
    throw BadRequest(e.message);
  }
}

/** A result whose payloads the designer may define: standard APIs only, before the design exists. */
async function standardResult(id: string, index: number, user: AuthUser) {
  const job = await ownedJob(id, user);
  const r = job.results[index];
  if (!r) throw NotFound('Generated specification');
  if (r.buildMode === 'PASS_THROUGH') throw InvalidState("A pass-through API publishes the target's payloads as they are. Choose Standard API to define them.");
  let doc: any;
  try {
    doc = YAML.parse(r.yaml);
  } catch (e: any) {
    throw BadRequest(`Invalid YAML: ${e.message}`);
  }
  if (!doc || typeof doc !== 'object') throw BadRequest('The YAML is empty');
  return { r, doc };
}

export const specgenService = {
  settings: () => ({ analyzer: config.specgen.provider, model: config.specgen.provider === 'anthropic' ? config.specgen.model : null, allowedExtensions: ALLOWED_EXTENSIONS, maxFiles: MAX_FILES, docTypes: DOC_TYPES }),

  async create(rawInput: unknown, files: UploadedFile[], docTypes: string[], user: AuthUser) {
    const parsed = GenerationInput.safeParse(rawInput);
    if (!parsed.success) throw BadRequest('Invalid generation input', parsed.error.flatten());
    if (!files.length) throw BadRequest('Upload at least one requirement document or target specification');
    if (files.length > MAX_FILES) throw BadRequest(`At most ${MAX_FILES} documents`);
    files.forEach(checkType);
    // an OpenAPI / Swagger file is always the specification of the target
    const types = files.map((f, i) => (isSpecFile(f.originalname) ? 'TARGET_SPEC' : (DOC_TYPES as readonly string[]).includes(docTypes[i]) ? docTypes[i] : 'OTHER'));
    if (parsed.data.buildMode === 'PASS_THROUGH' && !types.includes('TARGET_SPEC'))
      throw BadRequest('A pass-through API publishes the payload of the target: upload the target specification (OpenAPI, Swagger or API document), or choose Standard API');
    for (const [i, f] of files.entries()) if (types[i] === 'TARGET_SPEC') await readTarget(f);

    const job = await specgenRepo.createJob(user.id, parsed.data.title, parsed.data);
    for (const [i, f] of files.entries()) {
      await specgenRepo.addDocument(job!.id, {
        fileName: f.originalname,
        docType: types[i],
        mimeType: f.mimetype,
        size: f.size,
        sha256: crypto.createHash('sha256').update(f.buffer).digest('hex'),
        content: f.buffer,
      });
    }
    const runId = await createRun('SPEC_GENERATION', job!.id);
    startRun(runId);
    await audit(user.id, 'SPEC_GENERATION_STARTED', 'spec_generation', job!.id, { files: files.map((f) => f.originalname), buildMode: parsed.data.buildMode, analyzer: config.specgen.provider });
    return { ...job, runId };
  },

  list: (user: AuthUser) => specgenRepo.list(hasRole(user, 'ADMIN') ? null : user.id),

  async get(id: string, user: AuthUser) {
    const job = await ownedJob(id, user);
    const { targets, ...rest } = job;
    return {
      ...rest,
      targets: targets.map((t) => summarizeTarget(t.api)),
      documents: await specgenRepo.documents(id),
      run: await latestRunFor(id),
      ...(job.status === 'AWAITING_CONFIRMATION' ? { plan: planOf(StoredAnalysis.parse(job.blueprint), GenerationInput.parse(job.input)) } : {}),
    };
  },

  /** What a target specification contains, before the job is created (wizard). Nothing is stored. */
  async inspectTarget(file: UploadedFile | undefined) {
    if (!file) throw BadRequest('Upload one target specification');
    checkType(file);
    return readTarget(file);
  },

  /** Addresses and operation names of a changed resource list, without saving it. */
  async previewPlan(id: string, plan: ResourcePlan, user: AuthUser) {
    const job = await ownedJob(id, user);
    if (job.status !== 'AWAITING_CONFIRMATION') throw InvalidState('The resources of this generation are already confirmed');
    const changed = applyPlan(StoredAnalysis.parse(job.blueprint), plan);
    const kept = plan.apis.filter((a) => a.operations.length);
    return planOf(changed, GenerationInput.parse(job.input)).map((p, i) => ({ ...p, index: kept[i].index }));
  },

  /** The designer confirmed the resources: build the YAML. */
  async confirm(id: string, plan: ResourcePlan, user: AuthUser) {
    const job = await ownedJob(id, user);
    if (job.status !== 'AWAITING_CONFIRMATION') throw InvalidState('The resources of this generation are already confirmed');
    const analysis = applyPlan(StoredAnalysis.parse(job.blueprint), plan);
    if (!analysis.apis.length && !job.targets.length) throw BadRequest('Keep at least one resource');
    if (!(await specgenRepo.confirm(id, analysis, user.id))) throw InvalidState('The resources of this generation are already confirmed');
    const runId = await createRun('SPEC_BUILD', id);
    startRun(runId);
    await audit(user.id, 'SPEC_GENERATION_CONFIRMED', 'spec_generation', id, { apis: analysis.apis.map((a) => ({ title: a.title, resources: a.resources.reduce((n, r) => n + r.operations.length, 0) })) });
    return { runId };
  },

  /** Designer edits a generated YAML: re-validate and store. */
  async saveResult(id: string, index: number, yamlText: string, user: AuthUser) {
    const job = await ownedJob(id, user);
    const r = job.results[index];
    if (!r) throw NotFound('Generated specification');
    let doc: any;
    try {
      doc = YAML.parse(yamlText);
    } catch (e: any) {
      throw BadRequest(`Invalid YAML: ${e.message}`);
    }
    const lint = await lintWithActiveRuleset(doc);
    const target = r.coverage && job.targets.find((t) => t.api.fileName === r.coverage!.fileName);
    job.results[index] = { ...r, yaml: yamlText, lint, edited: true, ...(target ? { coverage: coverageOf(doc, target.api) } : {}) };
    await specgenRepo.update(id, { results: job.results });
    return job.results[index];
  },

  /** Request and response objects of a standard API with their fields (from the saved YAML). */
  async payloads(id: string, index: number, user: AuthUser) {
    const { doc } = await standardResult(id, index, user);
    return { objects: payloadsOf(doc), libraryObjects: LIBRARY_SCHEMAS };
  },

  /** The designer enters or changes request / response fields: written into the YAML, examples and markers follow. */
  async savePayloads(id: string, index: number, change: PayloadChange, user: AuthUser) {
    const { r, doc } = await standardResult(id, index, user);
    const terms = await activeTerms();
    const { changed } = applyPayloads(doc, change, termAliases(terms.length ? terms : DEFAULT_TERMS));
    const comments = /^(?:#[^\n]*\n)*/.exec(r.yaml)![0];
    const saved = await this.saveResult(id, index, comments + YAML.stringify(doc, { lineWidth: 0, aliasDuplicateObjects: false }), user);
    await audit(user.id, 'SPEC_GENERATION_PAYLOADS_CHANGED', 'spec_generation', id, { apiName: r.apiName, objects: changed });
    return saved;
  },

  /** Hands a generated YAML over to the normal design workflow (DRAFT design, governed upload). */
  async createDesign(id: string, index: number, user: AuthUser) {
    const job = await ownedJob(id, user);
    const r = job.results[index];
    if (!r) throw NotFound('Generated specification');
    if (r.designId) throw InvalidState('A design was already created from this specification');
    const design = await designsService.create(r.yaml, user); // blocks with 422 if not compliant
    job.results[index] = { ...r, designId: design!.id };
    await specgenRepo.update(id, { results: job.results });
    await audit(user.id, 'SPEC_GENERATION_DESIGN_CREATED', 'spec_generation', id, { apiName: r.apiName, designId: design!.id });
    return design;
  },

  async retry(id: string, user: AuthUser) {
    const job = await ownedJob(id, user);
    if (job.status !== 'FAILED') throw InvalidState('Only failed generations can be retried');
    const run = await latestRunFor(id);
    await specgenRepo.update(id, { status: 'PROCESSING', error: null });
    startRun(run!.id);
    return { runId: run!.id };
  },
};
