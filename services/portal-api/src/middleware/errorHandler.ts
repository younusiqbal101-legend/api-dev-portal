import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/errors';
import { logger } from '../common/logger';
import { isEncodingError, UTF8_FIX_HINT } from '../db/encoding';

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ code: err.code, message: err.message, details: err.details });
  }
  if (isEncodingError(err)) {
    logger.error({ err, path: req.path }, `database encoding error – ${UTF8_FIX_HINT}`);
    return res.status(500).json({ code: 'DATABASE_ENCODING', message: 'The portal database is not UTF8 and cannot store this text. Ask the administrator to re-create it with UTF8 encoding.' });
  }
  logger.error({ err, path: req.path }, 'unhandled error');
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Unexpected error. Reference the server logs.' });
}
