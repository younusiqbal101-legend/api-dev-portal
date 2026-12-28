import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { Forbidden, Unauthorized } from '../common/errors';
import { queryOne } from '../db/pool';
import type { AuthUser, Role } from '../types/domain';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ sub: user.id, email: user.email, name: user.name, roles: user.roles }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn as jwt.SignOptions['expiresIn'],
    issuer: 'api-dev-portal',
  });
}

/**
 * Verifies the portal JWT, then loads the user: a token of a user who was disabled (or removed) since sign-in is refused at
 * once, and the roles and name come from the users table – a role change applies on the next request, not at token expiry.
 * In production replace / extend with OIDC (Azure AD, Okta, Google) token validation and map IdP groups -> portal roles
 * (see docs/02-architecture.md §6).
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(Unauthorized());
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(header.slice(7), config.jwt.secret, { issuer: 'api-dev-portal' }) as jwt.JwtPayload;
  } catch {
    return next(Unauthorized('Invalid or expired token'));
  }
  try {
    const u = await queryOne<{ id: string; email: string; name: string; roles: Role[] }>(
      'SELECT id, email, name, roles FROM users WHERE id = $1 AND active',
      [payload.sub],
    );
    if (!u) return next(Unauthorized('Your account is disabled or no longer exists'));
    req.user = { id: u.id, email: u.email, name: u.name, roles: u.roles ?? [] };
    next();
  } catch (e) {
    next(e);
  }
}

/** Allows the request when the user holds ANY of the given roles. ADMIN is always allowed. */
export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const userRoles = req.user?.roles ?? [];
    if (userRoles.includes('ADMIN') || roles.some((r) => userRoles.includes(r))) return next();
    next(Forbidden(`Requires one of roles: ${roles.join(', ')}`));
  };

export const hasRole = (user: AuthUser | undefined, ...roles: Role[]) =>
  !!user && (user.roles.includes('ADMIN') || roles.some((r) => user.roles.includes(r)));
