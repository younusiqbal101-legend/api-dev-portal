import { query, queryOne } from '../../db/pool';
import type { DevRequestStatus } from '../../types/domain';

export interface DevRequestRow {
  id: string;
  design_id: string;
  assignee_id: string;
  assigned_by: string;
  status: DevRequestStatus;
  config: any;
  due_date: string | null;
  notes: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
}

export const devRequestsRepo = {
  insert: (d: { design_id: string; assignee_id: string; assigned_by: string; due_date?: string; notes?: string }) =>
    queryOne<DevRequestRow>(
      `INSERT INTO dev_requests(design_id, assignee_id, assigned_by, due_date, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [d.design_id, d.assignee_id, d.assigned_by, d.due_date ?? null, d.notes ?? null],
    ),
  get: (id: string) =>
    queryOne<DevRequestRow & { design_title: string; design_name: string; design_version: string; assignee_name: string; assignee_email: string }>(
      `SELECT r.*, d.title AS design_title, d.name AS design_name, d.version AS design_version,
              u.name AS assignee_name, u.email AS assignee_email
       FROM dev_requests r JOIN api_designs d ON d.id=r.design_id JOIN users u ON u.id=r.assignee_id WHERE r.id=$1`,
      [id],
    ),
  list: (filter: { assigneeId?: string; status?: string }) =>
    query(
      `SELECT r.id, r.status, r.due_date, r.created_at, r.updated_at, r.submitted_at, r.config->>'proxyName' AS proxy_name,
              d.id AS design_id, d.title AS design_title, d.version AS design_version, u.name AS assignee_name
       FROM dev_requests r JOIN api_designs d ON d.id=r.design_id JOIN users u ON u.id=r.assignee_id
       WHERE ($1::uuid IS NULL OR r.assignee_id=$1) AND ($2::text IS NULL OR r.status=$2)
       ORDER BY r.updated_at DESC`,
      [filter.assigneeId ?? null, filter.status ?? null],
    ),
  listByDesign: (designId: string) =>
    query(
      `SELECT r.id, r.status, r.created_at, u.name AS assignee_name FROM dev_requests r JOIN users u ON u.id=r.assignee_id
       WHERE r.design_id=$1 ORDER BY r.created_at DESC`,
      [designId],
    ),
  saveConfig: (id: string, config: unknown, status: DevRequestStatus) =>
    queryOne<DevRequestRow>(`UPDATE dev_requests SET config=$2, status=$3, updated_at=now() WHERE id=$1 RETURNING *`, [id, config, status]),
  setStatus: (id: string, status: DevRequestStatus) =>
    queryOne<DevRequestRow>(
      `UPDATE dev_requests SET status=$2, updated_at=now(), submitted_at = CASE WHEN $2='SUBMITTED' THEN now() ELSE submitted_at END
       WHERE id=$1 RETURNING *`,
      [id, status],
    ),
  addReview: (id: string, reviewerId: string, decision: string, comments?: string, checklist?: unknown) =>
    query(`INSERT INTO dev_reviews(dev_request_id, reviewer_id, decision, comments, checklist) VALUES ($1,$2,$3,$4,$5)`, [
      id,
      reviewerId,
      decision,
      comments ?? null,
      checklist ?? null,
    ]),
  reviews: (id: string) =>
    query(
      `SELECT r.*, u.name AS reviewer_name FROM dev_reviews r JOIN users u ON u.id=r.reviewer_id WHERE dev_request_id=$1 ORDER BY created_at DESC`,
      [id],
    ),
};
