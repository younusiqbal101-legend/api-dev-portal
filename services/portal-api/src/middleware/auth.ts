import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { Forbidden, Unauthorized } from '../common/errors';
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
 * Verifies the portal JWT. In production replace / extend with OIDC (Azure AD, Okta, Google)
 * token validation and map IdP groups -> portal roles (see docs/02-architecture.md §6).
 */
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(Unauthorized());
  try {
    const payload = jwt.verify(header.slice(7), config.jwt.secret, { issuer: 'api-dev-portal' }) as jwt.JwtPayload;
    req.user = { id: payload.sub as string, email: payload.email, name: payload.name, roles: payload.roles ?? [] };
    next();
  } catch {
    next(Unauthorized('Invalid or expired token'));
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
