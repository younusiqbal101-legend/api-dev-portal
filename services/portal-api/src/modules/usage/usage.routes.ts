/**
 * /api/v1/usage – consumer usage dashboard (read only).
 *   GET /apps               apps the user may look at (consumers: their own; staff: every app with active keys)
 *   GET /apps/:app?env&days  calls, errors, response times and quota use of one app (days: 1, 7, 30 or 90)
 */
import { Router } from 'express';
import { asyncHandler, param } from '../../common/http';
import { usageService } from './usage.service';

export const usageRouter = Router();

usageRouter.get('/apps', asyncHandler(async (req, res) => res.json(await usageService.apps(req.user!))));
usageRouter.get('/apps/:app', asyncHandler(async (req, res) => {
  const env = typeof req.query.env === 'string' && req.query.env ? req.query.env : undefined;
  const days = Number(req.query.days) || undefined;
  res.json(await usageService.appUsage(param(req, 'app'), { env, days }, req.user!));
}));
