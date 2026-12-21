import { Router } from 'express';
import { asyncHandler, param, validateBody } from '../../common/http';
import { requireRole } from '../../middleware/auth';
import { kvmConfigService as svc } from './kvmconfig.service';
import { KVC_AUTHORS, KVC_DEPLOYERS, KVC_REVIEWERS, KVC_STAFF } from './kvmconfig.standard';
import { CopyInput, DeploymentInput, EntryInput, EntryUpdate, PreviewInput, RejectInput, RemoveInput, ReviewInput } from './kvmconfig.schema';

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** Configuration management framework – environment KVM entries, review and deployments (`/api/v1/kvm-config`). */
export const kvmConfigRouter = Router();
kvmConfigRouter.use(requireRole(...KVC_STAFF));

kvmConfigRouter.get('/standard', asyncHandler(async (_req, res) => res.json(svc.standard())));
kvmConfigRouter.get('/facets', asyncHandler(async (_req, res) => res.json(await svc.facets())));
kvmConfigRouter.get('/review-queue', asyncHandler(async (req, res) => res.json(await svc.reviewQueue(req.user!))));
kvmConfigRouter.get('/live', asyncHandler(async (req, res) => res.json(await svc.live(String(req.query.environment ?? ''), String(req.query.kvm ?? '')))));

// ---------------------------------------------------------------- entries
kvmConfigRouter.get('/entries', asyncHandler(async (req, res) => {
  const q = req.query;
  res.json(await svc.list({ environment: str(q.environment), kvm: str(q.kvm), task: str(q.task), status: str(q.status)?.toUpperCase(), q: str(q.q) }));
}));
kvmConfigRouter.get('/entries/:id', asyncHandler(async (req, res) => res.json(await svc.get(param(req, 'id')))));
kvmConfigRouter.post('/entries', requireRole(...KVC_AUTHORS), validateBody(EntryInput), asyncHandler(async (req, res) => res.status(201).json(await svc.create(req.body, req.user!))));
kvmConfigRouter.put('/entries/:id', requireRole(...KVC_AUTHORS), validateBody(EntryUpdate), asyncHandler(async (req, res) => res.json(await svc.update(param(req, 'id'), req.body, req.user!))));
kvmConfigRouter.post('/entries/:id/submit', requireRole(...KVC_AUTHORS), asyncHandler(async (req, res) => res.json(await svc.submit(param(req, 'id'), req.user!))));
kvmConfigRouter.post('/entries/:id/approve', requireRole(...KVC_REVIEWERS), validateBody(ReviewInput), asyncHandler(async (req, res) => res.json(await svc.approve(param(req, 'id'), req.body.comment, req.user!))));
kvmConfigRouter.post('/entries/:id/reject', requireRole(...KVC_REVIEWERS), validateBody(RejectInput), asyncHandler(async (req, res) => res.json(await svc.reject(param(req, 'id'), req.body.comment, req.user!))));
kvmConfigRouter.post('/entries/:id/remove', requireRole(...KVC_AUTHORS), validateBody(RemoveInput), asyncHandler(async (req, res) => res.json(await svc.remove(param(req, 'id'), req.body, req.user!))));
kvmConfigRouter.post('/copy', requireRole(...KVC_AUTHORS), validateBody(CopyInput), asyncHandler(async (req, res) => res.json(await svc.copy(req.body, req.user!))));

// ---------------------------------------------------------------- deployments
kvmConfigRouter.post('/deployments/preview', requireRole(...KVC_DEPLOYERS), validateBody(PreviewInput), asyncHandler(async (req, res) => res.json(await svc.preview(req.body.environment, req.body.selection))));
kvmConfigRouter.get('/deployments', asyncHandler(async (req, res) => res.json(await svc.listDeployments({ environment: str(req.query.environment) }))));
kvmConfigRouter.get('/deployments/:id', asyncHandler(async (req, res) => res.json(await svc.getDeployment(param(req, 'id')))));
kvmConfigRouter.post('/deployments', requireRole(...KVC_DEPLOYERS), validateBody(DeploymentInput), asyncHandler(async (req, res) => res.status(201).json(await svc.deploy(req.body, req.user!))));
kvmConfigRouter.post('/deployments/:id/retry', requireRole(...KVC_DEPLOYERS), asyncHandler(async (req, res) => res.json(await svc.retryDeployment(param(req, 'id'), req.user!))));
