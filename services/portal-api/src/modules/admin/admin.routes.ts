import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { query } from '../../db/pool';
import { requireRole } from '../../middleware/auth';
import { BadRequest } from '../../common/errors';
import { loadTemplate, TEMPLATE_KEYS, TemplateKey } from '../confluence/confluence.service';
import { listAudit, audit } from '../audit/audit.service';
import { notificationsRepo } from '../notifications/notification.service';
import { integrationHealth } from './health.service';
import { notificationStream } from '../notifications/notification.stream';

/** Templates (governance), audit log (admin/security), notifications (everyone). */
export const adminRouter = Router();

adminRouter.get(
  '/templates',
  asyncHandler(async (_req, res) => res.json(await Promise.all(TEMPLATE_KEYS.map(async (key) => ({ key, content: await loadTemplate(key) }))))),
);

adminRouter.put(
  '/templates/:key',
  requireRole('APPROVER', 'ADMIN'),
  validateBody(z.object({ content: z.string().min(10) })),
  asyncHandler(async (req, res) => {
    const key = param(req, 'key') as TemplateKey;
    if (!TEMPLATE_KEYS.includes(key)) throw BadRequest('Unknown template');
    await query(
      `INSERT INTO doc_templates(key, content, updated_by) VALUES ($1,$2,$3)
       ON CONFLICT (key) DO UPDATE SET content=EXCLUDED.content, updated_by=EXCLUDED.updated_by, updated_at=now()`,
      [key, req.body.content, req.user!.id],
    );
    await audit(req.user!.id, 'TEMPLATE_UPDATED', 'template', key);
    res.json({ key });
  }),
);

adminRouter.get(
  '/audit',
  requireRole('ADMIN', 'SECURITY'),
  asyncHandler(async (req, res) => res.json(await listAudit({ entityType: req.query.entityType as string, entityId: req.query.entityId as string }))),
);

/** Live integration preflight – ADMIN only (results can reveal infrastructure details). */
adminRouter.get('/integrations/health', requireRole('ADMIN'), asyncHandler(async (_req, res) => res.json(await integrationHealth())));

export const notificationsRouter = Router();
notificationsRouter.get('/stream', notificationStream);
notificationsRouter.get('/', asyncHandler(async (req, res) => res.json({ items: await notificationsRepo.list(req.user!.id), unread: await notificationsRepo.unreadCount(req.user!.id) })));
notificationsRouter.post('/read', asyncHandler(async (req, res) => {
  await notificationsRepo.markRead(req.user!.id, req.body?.id);
  res.status(204).end();
}));
