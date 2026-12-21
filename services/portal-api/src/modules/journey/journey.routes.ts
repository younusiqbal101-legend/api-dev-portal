import { Router } from 'express';
import { asyncHandler, param } from '../../common/http';
import { NotFound } from '../../common/errors';
import { requireRole } from '../../middleware/auth';
import { loadJourneys } from './journey.service';

/**
 * API journey (lifecycle tracker): where every API stands from design to consumers and who acts next.
 * Staff roles only – it shows internal reviews, comments and consumer requests (ADMIN is always allowed).
 */
export const journeyRouter = Router();
journeyRouter.use(requireRole('DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER', 'DATA'));

/** One summary per API design (no graph nodes), newest activity first. */
journeyRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const list = await loadJourneys();
    res.json(list.map(({ nodes: _nodes, ...summary }) => summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }),
);

/** The full journey graph of one API design. */
journeyRouter.get(
  '/:designId',
  asyncHandler(async (req, res) => {
    const id = param(req, 'designId');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw NotFound('API design');
    const [journey] = await loadJourneys(id);
    if (!journey) throw NotFound('API design');
    res.json(journey);
  }),
);
