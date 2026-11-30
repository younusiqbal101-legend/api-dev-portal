import { query } from '../../db/pool';
import { logger } from '../../common/logger';

export async function audit(
  actorId: string | null | undefined,
  action: string,
  entityType: string,
  entityId: string | null,
  details?: Record<string, unknown>,
) {
  try {
    await query(
      `INSERT INTO audit_log(actor_id, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)`,
      [actorId ?? null, action, entityType, entityId, details ?? null],
    );
  } catch (e) {
    // Auditing must never break the business flow; surface in logs for alerting.
    logger.error({ e, action, entityType, entityId }, 'audit write failed');
  }
}

export async function listAudit(filter: { entityType?: string; entityId?: string; limit?: number }) {
  return query(
    `SELECT a.*, u.email AS actor_email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
     WHERE ($1::text IS NULL OR a.entity_type = $1) AND ($2::text IS NULL OR a.entity_id = $2)
     ORDER BY a.id DESC LIMIT $3`,
    [filter.entityType ?? null, filter.entityId ?? null, Math.min(filter.limit ?? 200, 1000)],
  );
}
