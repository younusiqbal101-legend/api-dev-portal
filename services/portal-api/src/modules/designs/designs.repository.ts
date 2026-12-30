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
  /** designer pages in Confluence */
  confluence: any;
  /** developer pages in Confluence */
  confluence_dev: any;
  published_targets: string[];
  published_at: string | null;
  published_by: string | null;
  owner_id: string;
  product_owner_id: string | null;
  submitted_at: string | null;
  /** F3: DATA review needed (snapshot at submission) */
  data_review_required: boolean;
  approved_by: string | null;
  approved_at: string | null;
  sunset_date: string | null;
  replacement_design_id: string | null;
  deprecation_reason: string | null;
  deprecated_at: string | null;
  retired_at: string | null;
  created_at: string;
  updated_at: string;
}

const LIST_COLS = `d.id, d.name, d.version, d.title, d.domain, d.consumer_type, d.data_classification, d.status,
  d.owner_id, u.name AS owner_name, d.product_owner_id, po.name AS product_owner_name, d.created_at, d.updated_at,
  (d.lint_report->>'warnCount')::int AS warn_count,
  -- same rule as securityReviewRequired(): submitted confidential / restricted / partner designs without a security review yet
  (d.status = 'SUBMITTED' AND (d.consumer_type IN ('PARTNER','EXTERNAL') OR upper(coalesce(d.data_classification,'')) IN ('CONFIDENTIAL','RESTRICTED'))
     AND NOT EXISTS (SELECT 1 FROM design_reviews r WHERE r.design_id = d.id AND r.decision IN ('SECURITY_OK','SECURITY_CONCERNS')
                     AND r.created_at >= coalesce(d.submitted_at, '-infinity'))) AS security_review_pending,
  -- F3: submitted designs that need the DATA review (snapshot at submission) and have none yet
  (d.status = 'SUBMITTED' AND d.data_review_required
     AND NOT EXISTS (SELECT 1 FROM design_reviews r WHERE r.design_id = d.id AND r.decision IN ('DATA_OK','DATA_CONCERNS')
                     AND r.created_at >= coalesce(d.submitted_at, '-infinity'))) AS data_review_pending`;

export const designsRepo = {
  async list(filter: { status?: string; ownerId?: string; q?: string }) {
    return query(
      `SELECT ${LIST_COLS} FROM api_designs d JOIN users u ON u.id = d.owner_id LEFT JOIN users po ON po.id = d.product_owner_id
       WHERE ($1::text IS NULL OR d.status = $1)
         AND ($2::uuid IS NULL OR d.owner_id = $2)
         AND ($3::text IS NULL OR d.name ILIKE '%'||$3||'%' OR d.title ILIKE '%'||$3||'%')
       ORDER BY d.updated_at DESC`,
      [filter.status ?? null, filter.ownerId ?? null, filter.q ?? null],
    );
  },
  get: (id: string) =>
    queryOne<DesignRow & { owner_name: string; owner_email: string; product_owner_name: string | null }>(
      `SELECT d.*, u.name AS owner_name, u.email AS owner_email, po.name AS product_owner_name
       FROM api_designs d JOIN users u ON u.id=d.owner_id LEFT JOIN users po ON po.id=d.product_owner_id WHERE d.id=$1`,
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
         submitted_at = CASE WHEN $2='SUBMITTED' THEN now() ELSE submitted_at END,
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
  deprecate: (id: string, v: { sunsetDate: string; replacementDesignId?: string | null; reason: string }, userId: string) =>
    queryOne<DesignRow>(
      `UPDATE api_designs SET status='DEPRECATED', sunset_date=$2, replacement_design_id=$3, deprecation_reason=$4, deprecated_at=now(),
         deprecated_by=$5, updated_at=now() WHERE id=$1 RETURNING *`,
      [id, v.sunsetDate, v.replacementDesignId ?? null, v.reason, userId],
    ),
  retire: (id: string, userId: string) =>
    queryOne<DesignRow>(`UPDATE api_designs SET status='RETIRED', retired_at=now(), retired_by=$2, updated_at=now() WHERE id=$1 RETURNING *`, [id, userId]),
  /** Active consumer apps (credentials) on this API's products. */
  consumers: (designId: string) =>
    query<{ id: string; owner_user_id: string | null; app_name: string; environment: string }>(
      `SELECT DISTINCT c.id, c.owner_user_id, c.app_name, c.environment FROM consumer_credentials c
       JOIN api_deployments p ON p.product_name = ANY(c.api_products)
       WHERE p.design_id = $1 AND c.status = 'ACTIVE'`,
      [designId],
    ),
  setConfluence: (id: string, area: 'DESIGN' | 'DEVELOPER', pages: unknown) =>
    query(`UPDATE api_designs SET ${area === 'DESIGN' ? 'confluence' : 'confluence_dev'}=$2, updated_at=now() WHERE id=$1`, [id, pages]),
  /** The development request that is deployed to development, with what its pages need. */
  deployedRequest: (designId: string) =>
    queryOne<{ id: string; config: any; assignee_id: string; environment: string; revision: string | null; proxy_name: string }>(
      `SELECT r.id, r.config, r.assignee_id, p.environment, p.revision, p.proxy_name FROM api_deployments p JOIN dev_requests r ON r.id = p.dev_request_id
       WHERE p.design_id=$1 ORDER BY p.deployed_at DESC LIMIT 1`,
      [designId],
    ),
  addReview: (designId: string, reviewerId: string, decision: string, comments?: string, dpoReference?: string, checklist?: { version: number; items: string[] }) =>
    query('INSERT INTO design_reviews(design_id, reviewer_id, decision, comments, dpo_reference, checklist) VALUES ($1,$2,$3,$4,$5,$6)', [
      designId, reviewerId, decision, comments ?? null, dpoReference ?? null, checklist ? JSON.stringify(checklist) : null,
    ]),
  setProductOwner: (id: string, productOwnerId: string) =>
    queryOne<DesignRow>('UPDATE api_designs SET product_owner_id=$2, updated_at=now() WHERE id=$1 RETURNING *', [id, productOwnerId]),
  /** Latest security review recorded since the design was last submitted. */
  currentSecurityReview: (designId: string, since: string | null) =>
    queryOne<{ decision: string; comments: string | null; dpo_reference: string | null; reviewer_name: string; created_at: string }>(
      `SELECT r.decision, r.comments, r.dpo_reference, r.created_at, u.name AS reviewer_name FROM design_reviews r JOIN users u ON u.id=r.reviewer_id
       WHERE r.design_id=$1 AND r.decision IN ('SECURITY_OK','SECURITY_CONCERNS') AND r.created_at >= COALESCE($2::timestamptz, '-infinity')
       ORDER BY r.created_at DESC LIMIT 1`,
      [designId, since],
    ),
  reviews: (designId: string) =>
    query(
      `SELECT r.*, u.name AS reviewer_name FROM design_reviews r JOIN users u ON u.id=r.reviewer_id WHERE design_id=$1 ORDER BY created_at DESC`,
      [designId],
    ),
};
