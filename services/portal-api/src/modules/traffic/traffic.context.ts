/**
 * What the traffic framework needs to know about the APIs and consumer apps the portal manages:
 *   proxies → product, product quota (the product-level default / tier), operations (+ heavy ones from the OAS),
 *             product owner, design owner and developer
 *   apps    → owner, consumer name, products and client IDs (active and revoked credentials)
 */
import { query } from '../../db/pool';
import type { Quota } from './traffic.limits';

export interface ApiOperation {
  operationId: string;
  verb: string;
  path: string;
  heavy: boolean;
}
export interface ProxyInfo {
  proxy: string;
  product: string | null;
  productQuota: Quota | null;
  productSpike: string | null;
  tier: string | null;
  operations: ApiOperation[];
  title: string;
  designId: string;
  productOwnerId: string | null;
  designOwnerId: string | null;
  developerId: string | null;
  trafficFramework: boolean;
}

const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];

/** operationIds marked x-traffic-class: heavy in the approved OAS. */
export function heavyOperations(spec: any): Set<string> {
  const out = new Set<string>();
  for (const item of Object.values<any>(spec?.paths ?? {}))
    for (const v of VERBS) {
      const op = item?.[v];
      if (op?.operationId && String(op['x-traffic-class'] ?? '').toLowerCase() === 'heavy') out.add(op.operationId);
    }
  return out;
}

/** Latest development request per proxy (the source of product, quota and operations). */
export async function proxyIndex(): Promise<Map<string, ProxyInfo>> {
  const rows = await query<any>(
    `SELECT DISTINCT ON (r.config->>'proxyName') r.config, r.design_id, r.assignee_id, d.title, d.product_owner_id, d.owner_id, d.spec_json
     FROM dev_requests r JOIN api_designs d ON d.id = r.design_id
     WHERE r.config IS NOT NULL AND r.config->>'proxyName' IS NOT NULL
     ORDER BY r.config->>'proxyName', r.updated_at DESC`,
  );
  const out = new Map<string, ProxyInfo>();
  for (const r of rows) {
    const c = r.config;
    const heavy = heavyOperations(r.spec_json);
    const q = c.traffic?.quota;
    out.set(c.proxyName, {
      proxy: c.proxyName,
      product: c.product?.name ?? null,
      productQuota: q?.limit ? { limit: Number(q.limit), interval: Number(q.interval ?? 1), unit: q.timeUnit } : null,
      productSpike: c.traffic?.productSpike ?? null,
      tier: c.traffic?.tier ?? null,
      operations: (c.resources ?? [])
        .filter((x: any) => x.enabled !== false)
        .map((x: any) => ({ operationId: x.operationId, verb: String(x.verb).toUpperCase(), path: x.path, heavy: heavy.has(x.operationId) })),
      title: r.title,
      designId: r.design_id,
      productOwnerId: r.product_owner_id,
      designOwnerId: r.owner_id,
      developerId: r.assignee_id,
      trafficFramework: !!c.frameworks?.traffic,
    });
  }
  return out;
}

export const proxiesOfProduct = (idx: Map<string, ProxyInfo>, product: string) => [...idx.values()].filter((p) => p.product === product);

export interface AppInfo {
  app: string;
  consumerName: string;
  developerEmail: string | null;
  appGroup: string | null;
  ownerUserId: string | null;
  products: string[];
  activeClientIds: string[];
  inactiveClientIds: string[];
  /** credential used for the Apigee environment of automatic redeployments */
  credentials: { id: string; source: string; environment: string; status: string }[];
}

/** Consumer apps known to the portal (from credentials), keyed by app name. */
export async function appIndex(names?: string[]): Promise<Map<string, AppInfo>> {
  const rows = await query<any>(
    `SELECT id, source, app_name, consumer_name, developer_email, app_group, owner_user_id, environment, client_id, api_products, status, created_at
     FROM consumer_credentials WHERE ($1::text[] IS NULL OR app_name = ANY($1::text[])) ORDER BY app_name, created_at`,
    [names?.length ? names : null],
  );
  const out = new Map<string, AppInfo>();
  for (const r of rows) {
    const a =
      out.get(r.app_name) ??
      ({ app: r.app_name, consumerName: r.consumer_name, developerEmail: r.developer_email, appGroup: r.app_group, ownerUserId: r.owner_user_id, products: [], activeClientIds: [], inactiveClientIds: [], credentials: [] } as AppInfo);
    if (r.status === 'ACTIVE') {
      a.activeClientIds.push(r.client_id);
      for (const p of r.api_products ?? []) if (!a.products.includes(p)) a.products.push(p);
      // the latest active credential describes the app
      a.consumerName = r.consumer_name;
      a.developerEmail = r.developer_email;
      a.appGroup = r.app_group;
      a.ownerUserId = r.owner_user_id ?? a.ownerUserId;
    } else a.inactiveClientIds.push(r.client_id);
    a.credentials.push({ id: r.id, source: r.source, environment: r.environment, status: r.status });
    out.set(r.app_name, a);
  }
  for (const a of out.values()) a.inactiveClientIds = a.inactiveClientIds.filter((id) => !a.activeClientIds.includes(id));
  return out;
}

export const appOwner = (a: Pick<AppInfo, 'appGroup' | 'developerEmail'>): { kind: 'DEVELOPER' | 'APP_GROUP'; id: string } | null =>
  a.appGroup ? { kind: 'APP_GROUP', id: a.appGroup } : a.developerEmail ? { kind: 'DEVELOPER', id: a.developerEmail } : null;
