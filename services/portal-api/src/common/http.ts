import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodSchema } from 'zod';
import { BadRequest } from './errors';

/** Wraps an async route handler so rejected promises reach the error middleware. */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

/** Validates req.body against a zod schema and replaces it with the parsed value. */
export const validateBody =
  (schema: ZodSchema): RequestHandler =>
  (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) return next(BadRequest('Request validation failed', result.error.flatten()));
    req.body = result.data;
    next();
  };

export const param = (req: Request, name: string): string => {
  const v = req.params[name];
  if (!v) throw BadRequest(`Missing path parameter ${name}`);
  return v;
};
