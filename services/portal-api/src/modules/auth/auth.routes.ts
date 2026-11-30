import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler, validateBody } from '../../common/http';
import { Unauthorized } from '../../common/errors';
import { queryOne } from '../../db/pool';
import { authenticate, signToken } from '../../middleware/auth';
import { audit } from '../audit/audit.service';

export const authRouter = Router();

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

/**
 * Local login (development / break-glass). Production: front the portal with OIDC SSO
 * (Azure AD / Okta / Google) and exchange the IdP token here – see docs/02-architecture.md §6.
 */
authRouter.post(
  '/login',
  loginLimiter,
  validateBody(z.object({ email: z.string().email(), password: z.string().min(1) })),
  asyncHandler(async (req, res) => {
    const u = await queryOne('SELECT * FROM users WHERE lower(email)=lower($1) AND active', [req.body.email]);
    if (!u?.password_hash || !(await bcrypt.compare(req.body.password, u.password_hash))) {
      await audit(null, 'LOGIN_FAILED', 'user', null, { email: req.body.email });
      throw Unauthorized('Invalid email or password');
    }
    const user = { id: u.id, email: u.email, name: u.name, roles: u.roles };
    await audit(u.id, 'LOGIN', 'user', u.id);
    res.json({ token: signToken(user), user });
  }),
);

authRouter.get('/me', authenticate, (req, res) => res.json(req.user));
