import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { query, queryOne } from '../../db/pool';
import { hasRole, requireRole } from '../../middleware/auth';
import { ROLES } from '../../types/domain';
import { Conflict, NotFound } from '../../common/errors';
import { audit } from '../audit/audit.service';
import { notify } from '../notifications/notification.service';
import { endUserStreams } from '../notifications/notification.stream';

export const usersRouter = Router();
const COLS = 'id, email, name, roles, team, active, created_at';
/** Admins also see whether a user can sign in with a password (never the hash itself) and a pending deletion. */
const ADMIN_COLS = `${COLS}, (password_hash IS NOT NULL) AS has_password, delete_requested_at,
  delete_requested_at + interval '24 hours' AS delete_after, deleted_at,
  (SELECT d.name FROM users d WHERE d.id = users.delete_requested_by) AS deleted_by_name`;

/** A deleted user is hidden after this grace period; until then the admin can undo. */
export const DELETE_GRACE = '24 hours';

/** Lookup used by approvers to assign developers / pick reviewers. */
usersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const role = req.query.role as string | undefined;
    const admin = hasRole(req.user, 'ADMIN');
    const cols = admin ? ADMIN_COLS : COLS;
    // Only the admin's Users page asks for deleted users (read only, for the record); every lookup leaves them out.
    const withDeleted = admin && req.query.deleted === 'include';
    res.json(
      await query(
        `SELECT ${cols} FROM users WHERE ($2 OR deleted_at IS NULL) AND ($1::text IS NULL OR $1 = ANY(roles))
          ORDER BY deleted_at IS NOT NULL, name`,
        [role ?? null, withDeleted],
      ),
    );
  }),
);

const UserFields = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  roles: z.array(z.enum(ROLES)).min(1),
  team: z.string().optional(),
  password: z.string().min(12),
  active: z.boolean().default(true),
});
/** Sign-in is by password only (SSO, US-1301, is not built), so a new user always gets one. */
export const UserCreate = UserFields;
/** Edits may leave the password unchanged. */
export const UserUpdate = UserFields.partial();

/** An admin may not lock themselves out: no disabling their own account, no dropping their own ADMIN role. */
export function selfEditRefusal(b: { active?: boolean; roles?: string[] }): string | null {
  if (b.active === false) return "You can't disable your own account";
  if (b.roles && !b.roles.includes('ADMIN')) return "You can't remove your own Administrator role";
  return null;
}

usersRouter.post(
  '/',
  requireRole('ADMIN'),
  validateBody(UserCreate),
  asyncHandler(async (req, res) => {
    const b = req.body;
    const existing = await queryOne<{ deleted_at: string | null }>('SELECT deleted_at FROM users WHERE lower(email)=lower($1)', [b.email]);
    if (existing?.deleted_at) throw Conflict('This email belonged to a deleted user; use another email');
    if (existing) throw Conflict('User already exists');
    const hash = await bcrypt.hash(b.password, 12);
    const u = await queryOne(`INSERT INTO users(email, name, roles, team, password_hash, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${ADMIN_COLS}`, [
      b.email, b.name, b.roles, b.team ?? null, hash, b.active,
    ]);
    await audit(req.user!.id, 'USER_CREATED', 'user', u.id, { roles: b.roles });
    res.status(201).json(u);
  }),
);

usersRouter.put(
  '/:id',
  requireRole('ADMIN'),
  validateBody(UserUpdate),
  asyncHandler(async (req, res) => {
    const id = param(req, 'id');
    const b = req.body;
    const refusal = id === req.user!.id ? selfEditRefusal(b) : null;
    if (refusal) throw Conflict(refusal);
    const pending = await queryOne<{ delete_requested_at: string | null }>('SELECT delete_requested_at FROM users WHERE id=$1 AND deleted_at IS NULL', [id]);
    if (!pending) throw NotFound('User');
    if (pending.delete_requested_at) throw Conflict('This user is being deleted; undo the deletion first');
    const hash = b.password ? await bcrypt.hash(b.password, 12) : null;
    const u = await queryOne(
      `UPDATE users SET name=COALESCE($2,name), roles=COALESCE($3,roles), team=COALESCE($4,team), active=COALESCE($5,active),
         password_hash=COALESCE($6,password_hash), updated_at=now() WHERE id=$1 RETURNING ${ADMIN_COLS}`,
      [id, b.name ?? null, b.roles ?? null, b.team ?? null, b.active ?? null, hash],
    );
    if (!u) throw NotFound('User');
    if (b.active === false) endUserStreams(id); // their next request is refused (authenticate checks active)
    await audit(req.user!.id, 'USER_UPDATED', 'user', id, { roles: b.roles, active: b.active });
    res.json(u);
  }),
);

/** Delete: the user is disabled now (sessions end) and hidden after the grace period; the row and history stay. */
usersRouter.delete(
  '/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = param(req, 'id');
    if (id === req.user!.id) throw Conflict('You cannot delete your own account');
    const u = await queryOne(
      `UPDATE users SET active_before_delete=active, active=false, delete_requested_at=now(), delete_requested_by=$2, updated_at=now()
         WHERE id=$1 AND deleted_at IS NULL AND delete_requested_at IS NULL RETURNING ${ADMIN_COLS}`,
      [id, req.user!.id],
    );
    if (!u) {
      if (await queryOne('SELECT 1 FROM users WHERE id=$1 AND deleted_at IS NULL', [id])) throw Conflict('This user is already being deleted');
      throw NotFound('User');
    }
    endUserStreams(id);
    await audit(req.user!.id, 'USER_DELETE_REQUESTED', 'user', id, { email: u.email, after: DELETE_GRACE });
    res.json(u);
  }),
);

/** Undo a deletion within the grace period: the user gets back the active state they had before. */
usersRouter.post(
  '/:id/restore',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = param(req, 'id');
    const u = await queryOne(
      `UPDATE users SET active=COALESCE(active_before_delete, false), active_before_delete=NULL, delete_requested_at=NULL,
         delete_requested_by=NULL, updated_at=now()
         WHERE id=$1 AND deleted_at IS NULL AND delete_requested_at > now() - interval '${DELETE_GRACE}' RETURNING ${ADMIN_COLS}`,
      [id],
    );
    if (!u) throw Conflict('This user is not being deleted, or the 24 hours have passed');
    await audit(req.user!.id, 'USER_DELETE_UNDONE', 'user', id, { email: u.email, active: u.active });
    res.json(u);
  }),
);

/** Scheduler: hides users whose grace period has passed and notifies the admin who deleted them. */
export async function completeUserDeletions() {
  const done = await query<{ id: string; email: string; name: string; delete_requested_by: string | null }>(
    `UPDATE users SET deleted_at=now(), updated_at=now()
       WHERE deleted_at IS NULL AND delete_requested_at <= now() - interval '${DELETE_GRACE}'
       RETURNING id, email, name, delete_requested_by`,
  );
  for (const u of done) {
    await audit(u.delete_requested_by, 'USER_DELETED', 'user', u.id, { email: u.email });
    if (u.delete_requested_by) {
      await notify(u.delete_requested_by, `User deleted: ${u.name}`,
        `${u.name} (${u.email}) has been removed from the portal. Their history (audit log, approvals, designs) is kept.`, '/admin/users');
    }
  }
  return done.length;
}
