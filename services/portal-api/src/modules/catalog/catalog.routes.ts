import { Router } from 'express';
import { asyncHandler, param } from '../../common/http';
import { query, queryOne } from '../../db/pool';
import { NotFound } from '../../common/errors';
import { config } from '../../config';

/** API discovery: every approved design, enriched with where it is deployed and which product grants access. */
export const catalogRouter = Router();

catalogRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = (req.query.q as string) || null;
    const domain = (req.query.domain as string) || null;
    const rows = await query(
      `SELECT d.id, d.name, d.version, d.title, d.description, d.domain, d.consumer_type, d.data_classification, d.approved_at,
              COALESCE(json_agg(json_build_object('environment', p.environment, 'proxyName', p.proxy_name, 'basePath', p.base_path,
                       'product', p.product_name, 'revision', p.revision, 'deployedAt', p.deployed_at)) FILTER (WHERE p.id IS NOT NULL), '[]') AS deployments
       FROM api_designs d LEFT JOIN api_deployments p ON p.design_id=d.id
       WHERE d.status IN ('APPROVED','DEPRECATED')
         AND ($1::text IS NULL OR d.title ILIKE '%'||$1||'%' OR d.description ILIKE '%'||$1||'%' OR d.name ILIKE '%'||$1||'%')
         AND ($2::text IS NULL OR d.domain = $2)
       GROUP BY d.id ORDER BY d.title, d.version DESC`,
      [q, domain],
    );
    res.json(rows);
  }),
);

catalogRouter.get('/domains', asyncHandler(async (_req, res) => res.json((await query(`SELECT DISTINCT domain FROM api_designs WHERE domain IS NOT NULL AND status='APPROVED' ORDER BY 1`)).map((r) => r.domain))));

catalogRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const d = await queryOne(
      `SELECT id, name, version, title, description, domain, consumer_type, data_classification, spec_json, resources, confluence, approved_at
       FROM api_designs WHERE id=$1 AND status IN ('APPROVED','DEPRECATED')`,
      [param(req, 'id')],
    );
    if (!d) throw NotFound('API');
    const deployments = await query('SELECT environment, proxy_name, base_path, product_name, revision, deployed_at FROM api_deployments WHERE design_id=$1', [d.id]);
    // Point "Try it" servers at the gateway rather than the backend.
    const servers = deployments.map((p: any) => ({ url: `https://${config.apigee.hostnames[p.environment] ?? config.apigee.hostnames.dev}${p.base_path}`, description: p.environment }));
    res.json({ ...d, spec_json: { ...d.spec_json, servers: servers.length ? servers : d.spec_json.servers }, deployments });
  }),
);
