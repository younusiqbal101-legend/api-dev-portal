import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { query, queryOne } from '../../db/pool';
import { requireRole } from '../../middleware/auth';
import { ROLES } from '../../types/domain';
import { Conflict, NotFound } from '../../common/errors';
import { audit } from '../audit/audit.service';

export const usersRouter = Router();
const COLS = 'id, email, name, roles, team, active, created_at';

/** Lookup used by approvers to assign developers / pick reviewers. */
usersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const role = req.query.role as string | undefined;
    res.json(await query(`SELECT ${COLS} FROM users WHERE ($1::text IS NULL OR $1 = ANY(roles)) ORDER BY name`, [role ?? null]));
  }),
);

const UserInput = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  roles: z.array(z.enum(ROLES)).min(1),
  team: z.string().optional(),
  password: z.string().min(12).optional(),
  active: z.boolean().default(true),
});

usersRouter.post(
  '/',
  requireRole('ADMIN'),
  validateBody(UserInput),
  asyncHandler(async (req, res) => {
    const b = req.body;
    if (await queryOne('SELECT 1 FROM users WHERE lower(email)=lower($1)', [b.email])) throw Conflict('User already exists');
    const hash = b.password ? await bcrypt.hash(b.password, 12) : null;
    const u = await queryOne(`INSERT INTO users(email, name, roles, team, password_hash, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLS}`, [
      b.email, b.name, b.roles, b.team ?? null, hash, b.active,
    ]);
    await audit(req.user!.id, 'USER_CREATED', 'user', u.id, { roles: b.roles });
    res.status(201).json(u);
  }),
);

usersRouter.put(
  '/:id',
  requireRole('ADMIN'),
  validateBody(UserInput.partial()),
  asyncHandler(async (req, res) => {
    const id = param(req, 'id');
    const b = req.body;
    const hash = b.password ? await bcrypt.hash(b.password, 12) : null;
    const u = await queryOne(
      `UPDATE users SET name=COALESCE($2,name), roles=COALESCE($3,roles), team=COALESCE($4,team), active=COALESCE($5,active),
         password_hash=COALESCE($6,password_hash), updated_at=now() WHERE id=$1 RETURNING ${COLS}`,
      [id, b.name ?? null, b.roles ?? null, b.team ?? null, b.active ?? null, hash],
    );
    if (!u) throw NotFound('User');
    await audit(req.user!.id, 'USER_UPDATED', 'user', id, { roles: b.roles, active: b.active });
    res.json(u);
  }),
);
