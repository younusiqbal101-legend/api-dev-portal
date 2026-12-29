import { query, queryOne } from '../../db/pool';
import type { BuildMode } from './specgen.schema';
import type { Coverage, TargetContext } from './targetBuilder';
import type { TargetApi } from './targetSpec';

/** A target API read from an uploaded specification, with what the requirement documents say about it. */
export interface StoredTarget {
  api: TargetApi;
  context: TargetContext;
}

export interface GenerationResult {
  apiName: string;
  title: string;
  integrationPoint?: string;
  yaml: string;
  lint: any;
  traceability: { ref: string; apiName: string; operationId: string; method: string; path: string }[];
  designId?: string;
  edited?: boolean;
  buildMode?: BuildMode;
  /** comparison with the target's resources (APIs built from a target specification) */
  coverage?: Coverage;
  assumptions?: string[];
  openQuestions?: string[];
}

export interface JobRow {
  id: string;
  owner_id: string;
  title: string;
  status: 'PROCESSING' | 'AWAITING_CONFIRMATION' | 'COMPLETED' | 'FAILED';
  input: any;
  analyzer: string | null;
  blueprint: any;
  results: GenerationResult[];
  targets: StoredTarget[];
  confirmed_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export const specgenRepo = {
  createJob: (ownerId: string, title: string, input: unknown) =>
    queryOne<JobRow>(`INSERT INTO spec_generation_jobs(owner_id, title, input) VALUES ($1,$2,$3) RETURNING *`, [ownerId, title, input]),
  addDocument: (jobId: string, d: { fileName: string; docType: string; mimeType?: string; size: number; sha256: string; content: Buffer }) =>
    query(
      `INSERT INTO spec_generation_documents(job_id, file_name, doc_type, mime_type, size_bytes, sha256, content) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [jobId, d.fileName, d.docType, d.mimeType ?? null, d.size, d.sha256, d.content],
    ),
  get: (id: string) => queryOne<JobRow>('SELECT * FROM spec_generation_jobs WHERE id=$1', [id]),
  list: (ownerId: string | null) =>
    query(
      `SELECT j.id, j.title, j.status, j.analyzer, j.created_at, j.input->>'consumerType' AS consumer_type,
              COALESCE(j.input->>'buildMode', 'STANDARD') AS build_mode,
              jsonb_array_length(j.results) AS api_count, u.name AS owner_name,
              (SELECT count(*) FROM spec_generation_documents d WHERE d.job_id=j.id)::int AS document_count
       FROM spec_generation_jobs j JOIN users u ON u.id=j.owner_id
       WHERE ($1::uuid IS NULL OR j.owner_id=$1) ORDER BY j.created_at DESC`,
      [ownerId],
    ),
  documents: (jobId: string) =>
    query(
      `SELECT id, file_name, doc_type, mime_type, size_bytes, sha256, length(extracted_text) AS text_chars, created_at
       FROM spec_generation_documents WHERE job_id=$1 ORDER BY created_at`,
      [jobId],
    ),
  documentsWithContent: (jobId: string) =>
    query<{ id: string; file_name: string; doc_type: string; content: Buffer; extracted_text: string | null }>(
      'SELECT id, file_name, doc_type, content, extracted_text FROM spec_generation_documents WHERE job_id=$1 ORDER BY created_at',
      [jobId],
    ),
  setExtractedText: (docId: string, text: string) => query('UPDATE spec_generation_documents SET extracted_text=$2 WHERE id=$1', [docId, text]),
  /** Stores the confirmed resources; null when the job is not waiting for them (any more). */
  confirm: (id: string, blueprint: unknown, userId: string) =>
    queryOne<JobRow>(
      `UPDATE spec_generation_jobs SET blueprint=$2, status='PROCESSING', error=NULL, confirmed_by=$3, confirmed_at=now(), updated_at=now()
       WHERE id=$1 AND status='AWAITING_CONFIRMATION' RETURNING *`,
      [id, blueprint, userId],
    ),
  update: (id: string, fields: Partial<Pick<JobRow, 'status' | 'analyzer' | 'blueprint' | 'results' | 'targets' | 'error'>>) => {
    const keys = Object.keys(fields);
    const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(', ');
    const values = keys.map((k) => {
      const v = (fields as any)[k];
      return k === 'results' || k === 'targets' ? JSON.stringify(v) : v;
    });
    return queryOne<JobRow>(`UPDATE spec_generation_jobs SET ${sets}, updated_at=now() WHERE id=$1 RETURNING *`, [id, ...values]);
  },
};
