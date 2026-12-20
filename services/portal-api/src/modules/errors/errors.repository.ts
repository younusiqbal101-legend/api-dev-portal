import type { PoolClient } from 'pg';
import { query, queryOne } from '../../db/pool';
import type { ErrorSnapshot, Messages } from './errors.kvm';

export interface ErrorSystemRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  owner_team: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
  error_count?: number;
}

export interface ErrorRow {
  id: string;
  system_id: string;
  system_code: string;
  error_code: string;
  error_key: string;
  http_status: number;
  default_language: string;
  messages: Messages;
  return_actual_code: boolean;
  return_actual_message: boolean;
  /** F5: runbook link (operational metadata, not versioned) */
  runbook_url?: string | null;
  proxies: string[];
  tags: string[];
  apim_task: string;
  notes: string | null;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'DEPRECATED';
  version: number;
  approved_version: number | null;
  approved_snapshot: ErrorSnapshot | null;
  review_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  created_by_name?: string;
  updated_by_name?: string;
  reviewed_by_name?: string;
}

export interface ErrorFilter {
  q?: string[];          // search terms (all must match)
  systems?: string[];
  keys?: string[];
  codes?: string[];
  proxies?: string[];
  tasks?: string[];      // current task OR any task in the history
  tags?: string[];
  statuses?: string[];
  httpStatus?: number[];
  language?: string;
  limit?: number;
  offset?: number;
}

/** WHERE clause shared by search and deployment selection. AND across criteria, OR within one criterion. */
export function buildWhere(f: ErrorFilter, startAt = 1) {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length + startAt - 1}`;
  };
  if (f.q?.length) where.push(`e.search_text LIKE ALL (${p(f.q.map((t) => `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`))}::text[])`);
  if (f.systems?.length) where.push(`e.system_code = ANY(${p(f.systems)}::text[])`);
  if (f.keys?.length) where.push(`e.error_key = ANY(${p(f.keys)}::text[])`);
  if (f.codes?.length) where.push(`e.error_code = ANY(${p(f.codes)}::text[])`);
  if (f.proxies?.length) where.push(`e.proxies && ${p(f.proxies)}::text[]`);
  if (f.tags?.length) where.push(`e.tags && ${p(f.tags)}::text[]`);
  if (f.tasks?.length) {
    const t = p(f.tasks);
    where.push(`(e.apim_task = ANY(${t}::text[]) OR EXISTS (SELECT 1 FROM error_definition_history h WHERE h.error_id = e.id AND h.apim_task = ANY(${t}::text[])))`);
  }
  if (f.statuses?.length) where.push(`e.status = ANY(${p(f.statuses)}::text[])`);
  if (f.httpStatus?.length) where.push(`e.http_status = ANY(${p(f.httpStatus)}::int[])`);
  if (f.language) where.push(`e.messages ? ${p(f.language)}`);
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

const SELECT = `SELECT e.*, cu.name AS created_by_name, uu.name AS updated_by_name, ru.name AS reviewed_by_name
  FROM error_definitions e
  LEFT JOIN users cu ON cu.id = e.created_by
  LEFT JOIN users uu ON uu.id = e.updated_by
  LEFT JOIN users ru ON ru.id = e.reviewed_by`;

type Db = Pick<PoolClient, 'query'>;

export const errorsRepo = {
  // ---------------- systems
  listSystems: () =>
    query<ErrorSystemRow>(
      `SELECT s.*, (SELECT count(*) FROM error_definitions e WHERE e.system_id = s.id)::int AS error_count
       FROM error_systems s ORDER BY s.code`,
    ),
  getSystemByCode: (code: string) => queryOne<ErrorSystemRow>('SELECT * FROM error_systems WHERE code=$1', [code]),
  getSystem: (id: string) => queryOne<ErrorSystemRow>('SELECT * FROM error_systems WHERE id=$1', [id]),
  createSystem: (s: { code: string; name: string; description?: string; ownerTeam?: string }, userId: string) =>
    queryOne<ErrorSystemRow>(
      `INSERT INTO error_systems(code, name, description, owner_team, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [s.code, s.name, s.description ?? null, s.ownerTeam ?? null, userId],
    ),
  updateSystem: (id: string, s: { name?: string; description?: string; ownerTeam?: string; active?: boolean }) =>
    queryOne<ErrorSystemRow>(
      `UPDATE error_systems SET name=COALESCE($2,name), description=COALESCE($3,description), owner_team=COALESCE($4,owner_team),
              active=COALESCE($5,active), updated_at=now() WHERE id=$1 RETURNING *`,
      [id, s.name ?? null, s.description ?? null, s.ownerTeam ?? null, s.active ?? null],
    ),
  deleteSystem: (id: string) => query('DELETE FROM error_systems WHERE id=$1', [id]),

  // ---------------- definitions
  get: (id: string) => queryOne<ErrorRow>(`${SELECT} WHERE e.id=$1`, [id]),
  getByKey: (key: string) => queryOne<ErrorRow>(`${SELECT} WHERE e.error_key=$1`, [key]),
  search: async (f: ErrorFilter) => {
    const { sql, params } = buildWhere(f);
    const limit = Math.min(f.limit ?? 50, 500);
    const offset = f.offset ?? 0;
    const rows = await query<ErrorRow & { total: number }>(
      `${SELECT} ${sql} ORDER BY e.error_key LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    const total = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM error_definitions e ${sql}`, params);
    return { items: rows, total: total?.n ?? 0 };
  },
  /** Ranked by how many of the terms match (duplicate hunting) – at least one term must match. */
  similar: (terms: string[], excludeId?: string, limit = 10) =>
    query<ErrorRow & { score: number }>(
      `SELECT * FROM (
         SELECT e.*, (SELECT count(*) FROM unnest($1::text[]) t WHERE e.search_text LIKE '%' || t || '%')::int AS score
         FROM error_definitions e WHERE ($2::uuid IS NULL OR e.id <> $2)
       ) x WHERE score > 0 ORDER BY score DESC, error_key LIMIT $3`,
      [terms, excludeId ?? null, limit],
    ),
  sameReason: (systemCode: string, reasons: string[], excludeId?: string) =>
    query<{ error_key: string; reason: string }>(
      `SELECT e.error_key, m.value->>'reason' AS reason FROM error_definitions e, jsonb_each(e.messages) m
       WHERE e.system_code=$1 AND m.value->>'reason' = ANY($2::text[]) AND ($3::uuid IS NULL OR e.id <> $3)
       GROUP BY e.error_key, m.value->>'reason'`,
      [systemCode, reasons, excludeId ?? null],
    ),

  insert: (db: Db, r: Omit<ErrorRow, 'id' | 'created_at' | 'updated_at' | 'reviewed_by' | 'reviewed_at' | 'review_comment' | 'approved_version' | 'approved_snapshot' | 'status' | 'version' | 'updated_by'> & { search_text: string }) =>
    db
      .query(
        `INSERT INTO error_definitions(system_id, system_code, error_code, error_key, http_status, default_language, messages, proxies, tags,
                                       return_actual_code, return_actual_message,
                                       apim_task, notes, search_text, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$14,$15,$10,$11,$12,$13,$13) RETURNING *`,
        [r.system_id, r.system_code, r.error_code, r.error_key, r.http_status, r.default_language, r.messages, r.proxies, r.tags, r.apim_task, r.notes, r.search_text, r.created_by, r.return_actual_code, r.return_actual_message],
      )
      .then((x: any) => x.rows[0] as ErrorRow),

  update: (db: Db, id: string, fields: Record<string, unknown>) => {
    const keys = Object.keys(fields);
    const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(', ');
    return db.query(`UPDATE error_definitions SET ${sets}, updated_at=now() WHERE id=$1 RETURNING *`, [id, ...keys.map((k) => fields[k])]).then((x: any) => x.rows[0] as ErrorRow);
  },

  addHistory: (
    db: Db,
    h: { errorId: string; key: string; version: number; action: string; apimTask?: string | null; snapshot: unknown; changes?: unknown; comment?: string | null; actorId?: string | null },
  ) =>
    db.query(
      `INSERT INTO error_definition_history(error_id, error_key, version, action, apim_task, snapshot, changes, comment, actor_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [h.errorId, h.key, h.version, h.action, h.apimTask ?? null, h.snapshot, h.changes ?? null, h.comment ?? null, h.actorId ?? null],
    ),

  history: (errorId: string) =>
    query(
      `SELECT h.*, u.name AS actor_name FROM error_definition_history h LEFT JOIN users u ON u.id = h.actor_id
       WHERE h.error_id=$1 ORDER BY h.created_at DESC`,
      [errorId],
    ),

  environmentState: (errorId: string) =>
    query(`SELECT s.*, d.set_name FROM error_environment_state s LEFT JOIN error_deployments d ON d.id = s.deployment_id WHERE s.error_id=$1 ORDER BY s.environment`, [errorId]),

  // ---------------- tracking per APIM task
  tasks: (q?: string) =>
    query(
      `SELECT h.apim_task,
              count(DISTINCT h.error_id) FILTER (WHERE h.action='CREATED')::int AS introduced,
              count(DISTINCT h.error_id) FILTER (WHERE h.action IN ('UPDATED','DEPRECATED'))::int AS modified,
              count(DISTINCT h.error_id)::int AS errors,
              min(h.created_at) AS first_change, max(h.created_at) AS last_change
       FROM error_definition_history h
       WHERE h.apim_task IS NOT NULL AND ($1::text IS NULL OR h.apim_task ILIKE '%' || $1 || '%')
       GROUP BY h.apim_task ORDER BY max(h.created_at) DESC LIMIT 200`,
      [q ?? null],
    ),
  taskChanges: (task: string) =>
    query(
      `SELECT h.id, h.error_id, h.error_key, h.version, h.action, h.changes, h.comment, h.created_at, u.name AS actor_name,
              e.status, e.http_status, e.proxies, e.tags
       FROM error_definition_history h
       JOIN error_definitions e ON e.id = h.error_id
       LEFT JOIN users u ON u.id = h.actor_id
       WHERE h.apim_task = $1 ORDER BY h.error_key, h.created_at`,
      [task],
    ),

  facets: () =>
    queryOne<{ proxies: string[]; tags: string[]; tasks: string[]; languages: string[] }>(
      `SELECT
         COALESCE((SELECT array_agg(DISTINCT p ORDER BY p) FROM error_definitions, unnest(proxies) p), '{}') AS proxies,
         COALESCE((SELECT array_agg(DISTINCT t ORDER BY t) FROM error_definitions, unnest(tags) t), '{}') AS tags,
         COALESCE((SELECT array_agg(DISTINCT apim_task ORDER BY apim_task) FROM error_definition_history WHERE apim_task IS NOT NULL), '{}') AS tasks,
         COALESCE((SELECT array_agg(DISTINCT l ORDER BY l) FROM error_definitions, jsonb_object_keys(messages) l), '{}') AS languages`,
    ),
};
