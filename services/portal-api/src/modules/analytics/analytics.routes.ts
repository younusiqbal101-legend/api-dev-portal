import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, validateBody } from '../../common/http';
import { query, queryOne } from '../../db/pool';
import { requireRole } from '../../middleware/auth';

/**
 * Portal usage analytics: which pages and APIs are used, which searches find nothing, where onboarding stalls.
 * Events are sent by the web app in small batches; ids in paths are replaced by ":id" so paths group well.
 */
export const analyticsRouter = Router();

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export const normalisePath = (p?: string) => (p ? p.split('?')[0]!.replace(UUID, ':id').slice(0, 200) : null);

const eventSchema = z.object({
  kind: z.enum(['PAGE_VIEW', 'API_VIEW', 'SEARCH']),
  path: z.string().max(300).optional(),
  ref: z.string().max(300).optional(),
  meta: z.object({ results: z.number().int().min(0).max(100000).optional() }).strict().optional(),
});

analyticsRouter.post(
  '/events',
  validateBody(z.object({ events: z.array(eventSchema).min(1).max(20) })),
  asyncHandler(async (req, res) => {
    const events: z.infer<typeof eventSchema>[] = req.body.events;
    const values: unknown[] = [];
    const rows = events.map((e, i) => {
      values.push(req.user!.id, e.kind, normalisePath(e.path), e.ref?.trim().slice(0, 100) || null, e.meta ?? {});
      const b = i * 5;
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`;
    });
    await query(`INSERT INTO portal_events(user_id, kind, path, ref, meta) VALUES ${rows.join(',')}`, values);
    res.status(204).end();
  }),
);

/** Summary for the admin "Portal analytics" page. */
analyticsRouter.get(
  '/summary',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 180);
    const since = `now() - make_interval(days => $1::int)`;
    const [totals, daily, topPages, topApis, topSearches, emptySearches, funnel] = await Promise.all([
      queryOne(
        `SELECT count(DISTINCT user_id)::int AS "activeUsers",
                count(*) FILTER (WHERE kind='PAGE_VIEW')::int AS "pageViews",
                count(*) FILTER (WHERE kind='API_VIEW')::int AS "apiViews",
                count(*) FILTER (WHERE kind='SEARCH')::int AS searches
         FROM portal_events WHERE created_at >= ${since}`,
        [days],
      ),
      query(
        `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(DISTINCT user_id)::int AS users,
                count(*) FILTER (WHERE kind='PAGE_VIEW')::int AS views
         FROM portal_events WHERE created_at >= ${since} GROUP BY 1 ORDER BY 1`,
        [days],
      ),
      query(
        `SELECT path, count(*)::int AS views, count(DISTINCT user_id)::int AS users FROM portal_events
         WHERE kind='PAGE_VIEW' AND created_at >= ${since} GROUP BY path ORDER BY views DESC LIMIT 10`,
        [days],
      ),
      query(
        `SELECT e.ref AS id, max(pb.title) AS title, max(pb.version) AS version, count(*)::int AS views, count(DISTINCT e.user_id)::int AS users
         FROM portal_events e LEFT JOIN api_publications pb ON pb.id::text = e.ref
         WHERE e.kind='API_VIEW' AND e.created_at >= ${since} GROUP BY e.ref ORDER BY views DESC LIMIT 10`,
        [days],
      ),
      query(
        `SELECT lower(ref) AS term, count(*)::int AS searches FROM portal_events
         WHERE kind='SEARCH' AND ref IS NOT NULL AND created_at >= ${since} GROUP BY 1 ORDER BY searches DESC LIMIT 10`,
        [days],
      ),
      query(
        `SELECT lower(ref) AS term, count(*)::int AS searches FROM portal_events
         WHERE kind='SEARCH' AND ref IS NOT NULL AND (meta->>'results')::int = 0 AND created_at >= ${since}
         GROUP BY 1 ORDER BY searches DESC LIMIT 10`,
        [days],
      ),
      queryOne(
        `SELECT
           (SELECT count(DISTINCT user_id) FROM portal_events WHERE kind='PAGE_VIEW' AND path='/catalog/:id' AND created_at >= ${since})::int AS "viewedApi",
           (SELECT count(DISTINCT user_id) FROM portal_events WHERE kind='PAGE_VIEW' AND path='/onboarding/new' AND created_at >= ${since})::int AS "openedWizard",
           (SELECT count(*) FROM onboarding_requests WHERE created_at >= ${since})::int AS submitted,
           (SELECT count(*) FROM onboarding_requests WHERE created_at >= ${since} AND status IN ('APPROVED','PROVISIONING','ACTIVE'))::int AS approved,
           (SELECT count(*) FROM onboarding_requests WHERE created_at >= ${since} AND status = 'ACTIVE')::int AS active`,
        [days],
      ),
    ]);
    res.json({ days, totals, daily, topPages, topApis, topSearches, emptySearches, funnel });
  }),
);
