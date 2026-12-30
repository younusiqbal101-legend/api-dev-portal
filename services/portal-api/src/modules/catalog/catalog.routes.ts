import { Router } from 'express';
import { asyncHandler, param } from '../../common/http';
import { query, queryOne } from '../../db/pool';
import { NotFound } from '../../common/errors';
import { config } from '../../config';
import { visibleAudiences } from '../publications/publication.rules';
import { describeAuthentication, describeContact, describeQuotas } from './catalog.summary';
import { getActiveRuleset } from '../governance/governance.service';
import { scoreSpec, type Scorecard } from '../governance/scorecard';
import { compareVersionsDesc, diffSpecs } from './changelog';
import { oasDiff } from '../lifecycle/lifecycle.standard';
import { apiToMarkdown, catalogToLlmsTxt } from './markdown';
import type { Role } from '../../types/domain';

/** Scorecards per published version and ruleset version: specs and rulesets never change in place, so this never goes stale. */
const scoreCache = new Map<string, Scorecard>();
async function scorer() {
  const rs = await getActiveRuleset();
  return (pubId: string, publishedAt: string | Date, spec: any): Scorecard => {
    const key = `${pubId}:${new Date(publishedAt).getTime()}:${rs?.id ?? 'default'}`;
    let card = scoreCache.get(key);
    if (!card) {
      card = scoreSpec(spec ?? {}, rs?.rules ?? {});
      if (scoreCache.size > 2000) scoreCache.clear();
      scoreCache.set(key, card);
    }
    return card;
  };
}

/**
 * API discovery (the developer portal): API specs a PUBLISHER approved for publishing, filtered by audience –
 * internal developers (staff) see INTERNAL, PUBLIC and BOTH; public developers (consumers) see PUBLIC and BOTH.
 * Enriched with where the API is deployed (through its design, if it has one).
 */
export const catalogRouter = Router();

catalogRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = (req.query.q as string) || null;
    const domain = (req.query.domain as string) || null;
    const env = (req.query.env as string) || null;
    const rows = await query(
      `SELECT pb.id, pb.api_name AS name, pb.version, pb.title, pb.description, pb.domain, pb.consumer_type, pb.data_classification,
              pb.published_at AS approved_at, pb.audience, pb.source, pb.design_id, pb.spec_json,
              ds.status AS lifecycle_status, ds.sunset_date, ds.replacement_design_id, rd.title AS replacement_title, rd.version AS replacement_version,
              COALESCE(json_agg(json_build_object('environment', p.environment, 'proxyName', p.proxy_name, 'basePath', p.base_path,
                       'product', p.product_name, 'revision', p.revision, 'deployedAt', p.deployed_at)) FILTER (WHERE p.id IS NOT NULL), '[]') AS deployments
       FROM api_publications pb LEFT JOIN api_deployments p ON p.design_id = pb.design_id
         LEFT JOIN api_designs ds ON ds.id = pb.design_id LEFT JOIN api_designs rd ON rd.id = ds.replacement_design_id
       WHERE pb.status = 'APPROVED' AND pb.audience = ANY($3) AND (ds.id IS NULL OR ds.status <> 'RETIRED')
         -- search by name, domain or capability: title, description, API name, domain and the resources (paths, operations, summaries)
         AND ($1::text IS NULL OR pb.title ILIKE '%'||$1||'%' OR pb.description ILIKE '%'||$1||'%' OR pb.api_name ILIKE '%'||$1||'%'
              OR pb.domain ILIKE '%'||$1||'%' OR pb.resources::text ILIKE '%'||$1||'%')
         AND ($2::text IS NULL OR pb.domain = $2)
         AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM api_deployments e WHERE e.design_id = pb.design_id AND e.environment = $4))
       GROUP BY pb.id, ds.id, rd.id ORDER BY pb.title, pb.version DESC`,
      [q, domain, visibleAudiences(req.user!.roles), env],
    );
    const score = await scorer();
    res.json(
      rows.map(({ spec_json, ...r }) => {
        const card = score(r.id, r.approved_at, spec_json);
        return { ...r, scorecard: { overall: card.overall, grade: card.grade } };
      }),
    );
  }),
);

/** AI-ready index of the catalog the user can see (https://llmstxt.org). */
catalogRouter.get(
  '/llms.txt',
  asyncHandler(async (req, res) => {
    const rows = await query(
      `SELECT pb.id, pb.title, pb.version, pb.description FROM api_publications pb LEFT JOIN api_designs ds ON ds.id = pb.design_id
       WHERE pb.status = 'APPROVED' AND pb.audience = ANY($1) AND (ds.id IS NULL OR ds.status <> 'RETIRED') ORDER BY pb.title, pb.version DESC`,
      [visibleAudiences(req.user!.roles)],
    );
    res.type('text/plain; charset=utf-8').send(catalogToLlmsTxt(rows, config.portalBaseUrl));
  }),
);

catalogRouter.get(
  '/domains',
  asyncHandler(async (req, res) =>
    res.json(
      (
        await query(`SELECT DISTINCT domain FROM api_publications WHERE domain IS NOT NULL AND status = 'APPROVED' AND audience = ANY($1) ORDER BY 1`, [
          visibleAudiences(req.user!.roles),
        ])
      ).map((r) => r.domain),
    ),
  ),
);

/** Environments the visible APIs are deployed to (catalog filter). */
catalogRouter.get(
  '/environments',
  asyncHandler(async (req, res) =>
    res.json(
      (
        await query(
          `SELECT DISTINCT p.environment FROM api_deployments p JOIN api_publications pb ON pb.design_id = p.design_id
           JOIN api_designs ds ON ds.id = pb.design_id
           WHERE pb.status = 'APPROVED' AND pb.audience = ANY($1) AND ds.status <> 'RETIRED' ORDER BY 1`,
          [visibleAudiences(req.user!.roles)],
        )
      ).map((r) => r.environment),
    ),
  ),
);

/** A published API with its deployments (gateway URLs), authentication, quotas and contact; null when not visible. */
async function loadApi(id: string, roles: Role[]) {
  const d = await queryOne(
    `SELECT pb.id, pb.api_name AS name, pb.version, pb.title, pb.description, pb.domain, pb.consumer_type, pb.data_classification,
            pb.spec_json, pb.resources, pb.published_at AS approved_at, pb.published_at, pb.audience, pb.source, pb.design_id,
            CASE WHEN 'CONFLUENCE' = ANY(ds.published_targets) THEN jsonb_build_object('url', ds.confluence->>'url') END AS confluence,
            ds.status AS lifecycle_status, ds.sunset_date, ds.deprecation_reason, ds.replacement_design_id,
            rd.title AS replacement_title, rd.version AS replacement_version, po.name AS product_owner_name
     FROM api_publications pb LEFT JOIN api_designs ds ON ds.id = pb.design_id LEFT JOIN api_designs rd ON rd.id = ds.replacement_design_id
       LEFT JOIN users po ON po.id = ds.product_owner_id
     WHERE (pb.id::text = $1 OR pb.design_id::text = $1) AND pb.status = 'APPROVED' AND pb.audience = ANY($2)
       AND (ds.id IS NULL OR ds.status <> 'RETIRED')
     ORDER BY pb.published_at DESC LIMIT 1`,
    [id, visibleAudiences(roles)],
  );
  if (!d) return null;
  const deployments = d.design_id
    ? await query('SELECT environment, proxy_name, base_path, product_name, revision, deployed_at FROM api_deployments WHERE design_id=$1', [d.design_id])
    : [];
  // Point "Try it" servers at the gateway rather than the backend.
  const gatewayUrl = (p: any) => `https://${config.apigee.hostnames[p.environment] ?? config.apigee.hostnames.dev}${p.base_path}`;
  const servers = deployments.map((p: any) => ({ url: gatewayUrl(p), description: p.environment }));
  // traffic limits of the deployed API (only these values are taken from the development configuration)
  const [dev] = d.design_id
    ? await query(
        `SELECT r.config FROM api_deployments p JOIN dev_requests r ON r.id = p.dev_request_id WHERE p.design_id=$1 ORDER BY p.deployed_at DESC LIMIT 1`,
        [d.design_id],
      )
    : [];
  const { product_owner_name, ...api } = d;
  return {
    ...api,
    spec_json: { ...d.spec_json, servers: servers.length ? servers : d.spec_json.servers },
    deployments: deployments.map((p: any) => ({ ...p, gateway_url: gatewayUrl(p) })),
    authentication: describeAuthentication(d.spec_json),
    quotas: describeQuotas(dev?.config),
    contact: describeContact(d.spec_json, product_owner_name ?? null),
  };
}

/** By publication id (or, for older links, the design id of a published API). */
catalogRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const api = await loadApi(param(req, 'id'), req.user!.roles);
    if (!api) throw NotFound('API');
    const score = await scorer();
    res.json({ ...api, scorecard: score(api.id, api.published_at, api.spec_json) });
  }),
);

/** The API as one Markdown document (AI assistants, offline reading). */
catalogRouter.get(
  '/:id/markdown',
  asyncHandler(async (req, res) => {
    const api = await loadApi(param(req, 'id'), req.user!.roles);
    if (!api) throw NotFound('API');
    res
      .type('text/markdown; charset=utf-8')
      .set('Content-Disposition', `inline; filename="${api.name}-v${api.version}.md"`)
      .send(apiToMarkdown(api, config.portalBaseUrl));
  }),
);

function compatForCatalog(previous: { version: string; spec_json: unknown }, r: { version: string; spec_json: unknown }) {
  const c = oasDiff().compare(previous.spec_json, r.spec_json, previous.version, r.version);
  const rules = oasDiff().RULES;
  return {
    counts: c.counts,
    requiredBump: c.requiredBump,
    actualBump: c.actualBump,
    breaking: c.findings.filter((f) => f.level === 'BREAKING' || f.level === 'WARNING').slice(0, 30)
      .map((f) => ({ level: f.level, rule: f.rule, text: rules[f.rule]?.text ?? f.rule, operation: f.operation, at: f.at })),
  };
}

/**
 * Published versions of the same API the user can see, newest first, each with the changes since the previous one.
 */
catalogRouter.get(
  '/:id/versions',
  asyncHandler(async (req, res) => {
    const current = await loadApi(param(req, 'id'), req.user!.roles);
    if (!current) throw NotFound('API');
    const rows = await query(
      `SELECT DISTINCT ON (pb.version) pb.id, pb.version, pb.published_at, pb.spec_json, ds.status AS lifecycle_status
       FROM api_publications pb LEFT JOIN api_designs ds ON ds.id = pb.design_id
       WHERE pb.api_name = $1 AND pb.status = 'APPROVED' AND pb.audience = ANY($2)
       ORDER BY pb.version, pb.published_at DESC`,
      [current.name, visibleAudiences(req.user!.roles)],
    );
    rows.sort((a, b) => compareVersionsDesc(a.version, b.version));
    res.json(
      rows.map((r, i) => {
        const previous = rows[i + 1];
        return {
          id: r.id,
          version: r.version,
          published_at: r.published_at,
          lifecycle_status: r.lifecycle_status,
          current: r.id === current.id,
          previousVersion: previous?.version ?? null,
          changes: previous ? diffSpecs(previous.spec_json, r.spec_json) : null,
          // F10: field-level classification (ci/scripts/oas-diff.js) – what can break an existing consumer
          compat: previous ? compatForCatalog(previous, r) : null,
        };
      }),
    );
  }),
);
