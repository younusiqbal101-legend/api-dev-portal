import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { designGovService as svc } from './designgov.service';
import { WaiverDecisionInput, WaiverRequestInput, WaiverRevokeInput } from './designgov.schema';
import { DG_STAFF, WAIVER_REQUESTERS } from './designgov.standard';

/**
 * F1 API Design Governance (RACI F1: ARCH owns the style guide, ruleset and design-rule waivers; DES designs; the design
 * reviewer checks; SEC / DATA own their rules and decide their waivers; PO confirms consumer fit). The decision on a waiver
 * is checked per rule in the service (ARCHITECT / SECURITY / DATA, never the requester).
 */
export const designGovRouter = Router();

const q = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

// the library file is plain YAML for IDEs (anyone signed in, like the Spectral export)
designGovRouter.get('/standards/:version/:file.yaml', (req, res) => {
  res.type('text/yaml; charset=utf-8').set('Content-Disposition', `attachment; filename="${param(req, 'file')}.yaml"`).send(svc.libraryFile(param(req, 'version'), param(req, 'file')));
});

designGovRouter.use(requireRole(...DG_STAFF));
designGovRouter.get('/standard', (_req, res) => res.json(svc.standard()));
designGovRouter.get('/kpis', asyncHandler(async (req, res) => res.json(await svc.kpis(Number(req.query.days ?? 90)))));
designGovRouter.get('/library', asyncHandler(async (_req, res) => res.json(await svc.library())));
designGovRouter.get('/registry', asyncHandler(async (req, res) => res.json(await svc.registry(q(req.query.q)))));

designGovRouter.get('/waivers', asyncHandler(async (req, res) => res.json(await svc.listWaivers({ status: q(req.query.status), api: q(req.query.api) }))));
designGovRouter.get('/waivers/:id', asyncHandler(async (req, res) => res.json(await svc.getWaiver(param(req, 'id')))));
designGovRouter.post('/waivers', requireRole(...WAIVER_REQUESTERS), validateBody(WaiverRequestInput), asyncHandler(async (req, res) => res.status(201).json(await svc.requestWaiver(req.body, req.user!))));
designGovRouter.post('/waivers/:id/decision', requireRole('ARCHITECT', 'SECURITY', 'DATA'), validateBody(WaiverDecisionInput), asyncHandler(async (req, res) => res.json(await svc.decideWaiver(param(req, 'id'), req.body, req.user!))));
designGovRouter.post('/waivers/:id/revoke', requireRole('ARCHITECT', 'SECURITY', 'DATA'), validateBody(WaiverRevokeInput), asyncHandler(async (req, res) => res.json(await svc.revokeWaiver(param(req, 'id'), req.body.comment, req.user!))));
