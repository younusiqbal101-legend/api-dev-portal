import { query, queryOne } from '../../db/pool';
import type { DesignStatus, LintReport } from '../../types/domain';

export interface DesignRow {
  id: string;
  name: string;
  version: string;
  title: string;
  description: string | null;
  domain: string | null;
  consumer_type: string;
  data_classification: string | null;
  status: DesignStatus;
  spec_yaml: string;
  spec_json: any;
  resources: any[];
  lint_report: LintReport | null;
  ruleset_id: string | null;
  confluence: any;
  published_targets: string[];
  published_at: string | null;
  published_by: string | null;
  owner_id: string;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

const LIST_COLS = `d.id, d.name, d.version, d.title, d.domain, d.consumer_type, d.data_classification, d.status,
  d.owner_id, u.name AS owner_name, d.created_at, d.updated_at,
  (d.lint_report->>'warnCount')::int AS warn_count`;

export const designsRepo = {
  async list(filter: { status?: string; ownerId?: string; q?: string }) {
    return query(
      `SELECT ${LIST_COLS} FROM api_designs d JOIN users u ON u.id = d.owner_id
       WHERE ($1::text IS NULL OR d.status = $1)
         AND ($2::uuid IS NULL OR d.owner_id = $2)
         AND ($3::text IS NULL OR d.name ILIKE '%'||$3||'%' OR d.title ILIKE '%'||$3||'%')
       ORDER BY d.updated_at DESC`,
      [filter.status ?? null, filter.ownerId ?? null, filter.q ?? null],
    );
  },
  get: (id: string) =>
    queryOne<DesignRow & { owner_name: string; owner_email: string }>(
      `SELECT d.*, u.name AS owner_name, u.email AS owner_email FROM api_designs d JOIN users u ON u.id=d.owner_id WHERE d.id=$1`,
      [id],
    ),
  findByNameVersion: (name: string, version: string) =>
    queryOne<DesignRow>('SELECT * FROM api_designs WHERE name=$1 AND version=$2', [name, version]),
  async insert(d: Partial<DesignRow>) {
    return queryOne<DesignRow>(
      `INSERT INTO api_designs(name, version, title, description, domain, consumer_type, data_classification,
         spec_yaml, spec_json, resources, lint_report, ruleset_id, owner_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [d.name, d.version, d.title, d.description, d.domain, d.consumer_type, d.data_classification, d.spec_yaml,
       d.spec_json, JSON.stringify(d.resources ?? []), d.lint_report, d.ruleset_id, d.owner_id],
    );
  },
  async updateSpec(id: string, d: Partial<DesignRow>) {
    return queryOne<DesignRow>(
      `UPDATE api_designs SET title=$2, description=$3, domain=$4, consumer_type=$5, data_classification=$6,
         spec_yaml=$7, spec_json=$8, resources=$9, lint_report=$10, ruleset_id=$11, status='DRAFT', updated_at=now()
       WHERE id=$1 RETURNING *`,
      [id, d.title, d.description, d.domain, d.consumer_type, d.data_classification, d.spec_yaml, d.spec_json,
       JSON.stringify(d.resources ?? []), d.lint_report, d.ruleset_id],
    );
  },
  setStatus: (id: string, status: DesignStatus, approvedBy?: string) =>
    queryOne<DesignRow>(
      `UPDATE api_designs SET status=$2, updated_at=now(),
         approved_by = CASE WHEN $2='APPROVED' THEN $3::uuid ELSE approved_by END,
         approved_at = CASE WHEN $2='APPROVED' THEN now() ELSE approved_at END
       WHERE id=$1 RETURNING *`,
      [id, status, approvedBy ?? null],
    ),
  /** Adds publishing targets (never removes one) and records who published. */
  addPublishedTargets: (id: string, targets: string[], userId: string) =>
    queryOne<DesignRow>(
      `UPDATE api_designs SET published_targets = array(SELECT DISTINCT unnest(published_targets || $2::text[]) ORDER BY 1),
         published_at = now(), published_by = $3, updated_at = now()
       WHERE id=$1 RETURNING *`,
      [id, targets, userId],
    ),
  setConfluence: (id: string, confluence: unknown) =>
    query('UPDATE api_designs SET confluence=$2, updated_at=now() WHERE id=$1', [id, confluence]),
  addReview: (designId: string, reviewerId: string, decision: string, comments?: string) =>
    query('INSERT INTO design_reviews(design_id, reviewer_id, decision, comments) VALUES ($1,$2,$3,$4)', [designId, reviewerId, decision, comments ?? null]),
  reviews: (designId: string) =>
    query(
      `SELECT r.*, u.name AS reviewer_name FROM design_reviews r JOIN users u ON u.id=r.reviewer_id WHERE design_id=$1 ORDER BY created_at DESC`,
      [designId],
    ),
};
