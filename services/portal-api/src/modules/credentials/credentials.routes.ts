import { Router } from 'express';
import axios from 'axios';
import { z } from 'zod';
import { asyncHandler, param, validateBody } from '../../common/http';
import { query, queryOne } from '../../db/pool';
import { BadRequest, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { secretService } from '../../integrations/secrets/secret.service';
import { config, isMock } from '../../config';
import { audit } from '../audit/audit.service';
import { hasRole } from '../../middleware/auth';
import { credentialsService } from './credentials.service';

export const credentialsRouter = Router();

credentialsRouter.get('/mine', asyncHandler(async (req, res) => res.json(await credentialsService.mine(req.user!))));

/** Self-service (RG10): rotate the secret, revoke a key, delete the app. Security may revoke / delete any (RG07). */
credentialsRouter.post('/:id/rotate', asyncHandler(async (req, res) => res.status(201).json(await credentialsService.rotate(param(req, 'id'), req.user!))));
credentialsRouter.post('/:id/revoke', asyncHandler(async (req, res) => res.json(await credentialsService.revoke(param(req, 'id'), req.user!))));
credentialsRouter.delete('/:id/app', asyncHandler(async (req, res) => res.json(await credentialsService.deleteApp(param(req, 'id'), req.user!))));

async function ownedCredential(id: string, userId: string, admin: boolean) {
  const c = await queryOne('SELECT * FROM consumer_credentials WHERE id=$1', [id]);
  if (!c) throw NotFound('Credential');
  if (c.owner_user_id !== userId && !admin) throw Forbidden();
  return c;
}

/** Reveals the client secret to its owner. Every reveal is audited. */
credentialsRouter.post(
  '/:id/reveal',
  asyncHandler(async (req, res) => {
    const c = await ownedCredential(param(req, 'id'), req.user!.id, false);
    if (c.status !== 'ACTIVE') throw InvalidState('This credential is no longer active');
    if (!c.secret_ref) throw BadRequest('No secret stored for this credential');
    await audit(req.user!.id, 'SECRET_REVEALED', 'credential', c.id);
    res.json({ clientId: c.client_id, clientSecret: await secretService.get(c.secret_ref) });
  }),
);

/**
 * Sandbox "try it": the portal calls the SANDBOX gateway on behalf of the consumer with their own credentials.
 * Only the sandbox host is reachable (no SSRF) and only for APIs the credential is entitled to.
 */
credentialsRouter.post(
  '/:id/sandbox-invoke',
  validateBody(
    z.object({
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
      path: z.string().regex(/^\/[A-Za-z0-9\-._~/%{}?=&]*$/, 'Relative path only'),
      headers: z.record(z.string()).default({}),
      body: z.any().optional(),
      authType: z.enum(['OAUTH2_CC', 'API_KEY']).default('OAUTH2_CC'),
    }),
  ),
  asyncHandler(async (req, res) => {
    const c = await ownedCredential(param(req, 'id'), req.user!.id, hasRole(req.user, 'ADMIN'));
    if (c.status !== 'ACTIVE') throw InvalidState('This credential is no longer active');
    if (c.environment !== 'sandbox' && c.environment !== config.apigee.sandboxEnv) throw BadRequest('Sandbox testing is only available for sandbox credentials');
    const allowedBasePaths = (
      await query('SELECT DISTINCT base_path FROM api_deployments WHERE product_name = ANY($1)', [c.api_products])
    ).map((r: any) => r.base_path);
    if (!allowedBasePaths.some((b: string) => req.body.path.startsWith(b))) throw Forbidden('Path is not part of an API this credential can access');

    const host = `https://${config.apigee.hostnames.sandbox}`;
    const started = Date.now();
    if (isMock('sandbox')) {
      return res.json({ status: 200, durationMs: 12, headers: { 'x-correlation-id': 'mock' }, body: { mock: true, echo: { method: req.body.method, path: req.body.path } } });
    }
    const secret = await secretService.get(c.secret_ref);
    const headers: Record<string, string> = { ...req.body.headers };
    // portal policy reads x-api-key, the SF-AUTH framework reads apikey; the proxy strips both before the backend
    if (req.body.authType === 'API_KEY') headers['x-api-key'] = headers.apikey = c.client_id;
    else {
      const tok = await axios.post(`${host}/oauth/v1/token`, 'grant_type=client_credentials', {
        auth: { username: c.client_id, password: secret },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      headers.Authorization = `Bearer ${tok.data.access_token}`;
    }
    const r = await axios.request({ url: host + req.body.path, method: req.body.method, data: req.body.body, headers, validateStatus: () => true, timeout: 30000 });
    await audit(req.user!.id, 'SANDBOX_INVOKE', 'credential', c.id, { method: req.body.method, path: req.body.path, status: r.status });
    res.json({ status: r.status, durationMs: Date.now() - started, headers: r.headers, body: r.data });
  }),
);
