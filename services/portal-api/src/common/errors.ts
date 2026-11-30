export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const BadRequest = (msg: string, details?: unknown) => new AppError(400, 'BAD_REQUEST', msg, details);
export const Unauthorized = (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg);
export const Forbidden = (msg = 'You do not have permission for this action') => new AppError(403, 'FORBIDDEN', msg);
export const NotFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const Conflict = (msg: string) => new AppError(409, 'CONFLICT', msg);
export const GovernanceViolation = (details: unknown) =>
  new AppError(422, 'GOVERNANCE_VIOLATION', 'The specification violates API design / security guidelines', details);
export const InvalidState = (msg: string) => new AppError(409, 'INVALID_STATE', msg);
