import crypto from 'node:crypto';
import YAML from 'yaml';
import { BadRequest, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { config } from '../../config';
import { specgenRepo } from './specgen.repository';
import { DOC_TYPES, GenerationInput } from './specgen.schema';
import { ALLOWED_EXTENSIONS, extensionOf, MAX_FILES } from './documentExtractor';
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

export const specgenService = {
  settings: () => ({ analyzer: config.specgen.provider, model: config.specgen.provider === 'anthropic' ? config.specgen.model : null, allowedExtensions: ALLOWED_EXTENSIONS, maxFiles: MAX_FILES, docTypes: DOC_TYPES }),

  async create(rawInput: unknown, files: UploadedFile[], docTypes: string[], user: AuthUser) {
    const parsed = GenerationInput.safeParse(rawInput);
    if (!parsed.success) throw BadRequest('Invalid generation input', parsed.error.flatten());
    if (!files.length) throw BadRequest('Upload at least one requirement document');
    if (files.length > MAX_FILES) throw BadRequest(`At most ${MAX_FILES} documents`);
    for (const f of files)
      if (!ALLOWED_EXTENSIONS.includes(extensionOf(f.originalname))) throw BadRequest(`${f.originalname}: unsupported type (allowed ${ALLOWED_EXTENSIONS.join(', ')})`);

    const job = await specgenRepo.createJob(user.id, parsed.data.title, parsed.data);
    for (const [i, f] of files.entries()) {
      const docType = DOC_TYPES.includes(docTypes[i] as any) ? docTypes[i] : 'OTHER';
      await specgenRepo.addDocument(job!.id, {
        fileName: f.originalname,
        docType,
        mimeType: f.mimetype,
        size: f.size,
        sha256: crypto.createHash('sha256').update(f.buffer).digest('hex'),
        content: f.buffer,
      });
    }
    const runId = await createRun('SPEC_GENERATION', job!.id);
    startRun(runId);
    await audit(user.id, 'SPEC_GENERATION_STARTED', 'spec_generation', job!.id, { files: files.map((f) => f.originalname), analyzer: config.specgen.provider });
    return { ...job, runId };
  },

  list: (user: AuthUser) => specgenRepo.list(hasRole(user, 'ADMIN') ? null : user.id),

  async get(id: string, user: AuthUser) {
    const job = await ownedJob(id, user);
    return { ...job, documents: await specgenRepo.documents(id), run: await latestRunFor(id) };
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
    job.results[index] = { ...r, yaml: yamlText, lint, edited: true };
    await specgenRepo.update(id, { results: job.results });
    return job.results[index];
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
