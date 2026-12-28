/**
 * Apigee X Management API client (https://apigee.googleapis.com/v1).
 * Auth: Google service account / Workload Identity via google-auth-library (scope cloud-platform).
 * Required roles: roles/apigee.developerAdmin (developers, apps, appgroups) + roles/apigee.apiAdminV2 (products).
 * Note: Apigee X replaces Edge "Companies" with **AppGroups** – "Company App" == AppGroup App.
 */
import axios, { AxiosError, AxiosInstance } from 'axios';
import { GoogleAuth } from 'google-auth-library';
import crypto from 'node:crypto';
import { config, isMock } from '../../config';
import { logger } from '../../common/logger';

export interface AppCredential {
  appName: string;
  consumerKey: string;
  consumerSecret: string;
}

const isStatus = (e: unknown, s: number) => (e as AxiosError)?.response?.status === s;

/** One row of an Apigee stats response: the dimension value(s) ("proxy,status" when grouped by two) and its metrics. */
export interface ApigeeStatsRow {
  name: string;
  metrics?: { name: string; values?: (string | number | { timestamp?: number; value?: string | number })[] }[];
}

class ApigeeClient {
  private auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  private http: AxiosInstance = axios.create({ baseURL: `${config.apigee.baseUrl}/organizations/${config.apigee.org}`, timeout: 30000 });

  constructor() {
    this.http.interceptors.request.use(async (req) => {
      const token = await this.auth.getAccessToken();
      req.headers.set('Authorization', `Bearer ${token}`);
      return req;
    });
  }

  private mock<T>(op: string, data: T): T {
    logger.info({ op, data }, '[apigee:mock]');
    return data;
  }

  // ---------------- Health ----------------
  /** Verifies credentials, org access, environments and the platform artifacts every generated proxy depends on. */
  async health(platform: { proxies: string[]; sharedFlows: string[] }, envs: string[]) {
    const client = await this.auth.getClient();
    const identity = (client as any).email ?? (await this.auth.getCredentials().catch(() => ({} as any))).client_email ?? 'application default credentials';
    const { data: org } = await this.http.get('');
    const { data: environments } = await this.http.get('/environments');
    const missingEnvs = envs.filter((e) => !(environments as string[]).includes(e));
    const missing: string[] = [];
    for (const env of envs.filter((e) => !missingEnvs.includes(e))) {
      for (const p of platform.proxies) {
        const dep = await this.http.get(`/environments/${env}/apis/${p}/deployments`).catch((e) => (isStatus(e, 404) ? { data: {} } : Promise.reject(e)));
        if (!dep.data.deployments?.length) missing.push(`proxy ${p} @ ${env}`);
      }
      for (const sf of platform.sharedFlows) {
        const dep = await this.http.get(`/environments/${env}/sharedflows/${sf}/deployments`).catch((e) => (isStatus(e, 404) ? { data: {} } : Promise.reject(e)));
        if (!dep.data.deployments?.length) missing.push(`shared flow ${sf} @ ${env}`);
      }
    }
    return { identity, org: org.name as string, runtimeType: org.runtimeType as string, environments: environments as string[], missingEnvs, missingPlatform: missing };
  }

  // ---------------- Developers & AppGroups ----------------
  async ensureDeveloper(d: { email: string; firstName: string; lastName: string; userName?: string; attributes?: Record<string, string> }) {
    if (isMock('apigee')) return this.mock('ensureDeveloper', { email: d.email, created: true });
    try {
      await this.http.get(`/developers/${encodeURIComponent(d.email)}`);
      return { email: d.email, created: false };
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
    await this.http.post('/developers', {
      email: d.email,
      firstName: d.firstName,
      lastName: d.lastName,
      userName: d.userName ?? d.email.split('@')[0],
      attributes: Object.entries(d.attributes ?? {}).map(([name, value]) => ({ name, value })),
    });
    return { email: d.email, created: true };
  }

  async ensureAppGroup(name: string, displayName: string, attributes: Record<string, string> = {}) {
    if (isMock('apigee')) return this.mock('ensureAppGroup', { name, created: true });
    try {
      await this.http.get(`/appgroups/${name}`);
      return { name, created: false };
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
    await this.http.post('/appgroups', { name, displayName, attributes: Object.entries(attributes).map(([n, value]) => ({ name: n, value })) });
    return { name, created: true };
  }

  // ---------------- Apps ----------------
  /** Creates (or returns existing) Developer App / AppGroup App. Initially without products – products are attached after deployment. */
  async ensureApp(owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string }, app: { name: string; callbackUrl?: string; attributes?: Record<string, string> }): Promise<AppCredential> {
    if (isMock('apigee'))
      return this.mock('ensureApp', { appName: app.name, consumerKey: `mock-${crypto.randomBytes(12).toString('hex')}`, consumerSecret: crypto.randomBytes(24).toString('hex') });
    const base = owner.kind === 'DEVELOPER' ? `/developers/${encodeURIComponent(owner.id)}/apps` : `/appgroups/${owner.id}/apps`;
    try {
      const { data } = await this.http.get(`${base}/${app.name}`);
      const cred = data.credentials?.[0];
      return { appName: app.name, consumerKey: cred.consumerKey, consumerSecret: cred.consumerSecret };
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
    const { data } = await this.http.post(base, {
      name: app.name,
      callbackUrl: app.callbackUrl,
      apiProducts: [],
      attributes: Object.entries(app.attributes ?? {}).map(([name, value]) => ({ name, value })),
    });
    const cred = data.credentials?.[0];
    return { appName: app.name, consumerKey: cred.consumerKey, consumerSecret: cred.consumerSecret };
  }

  /**
   * Grants an app credential access to API products and approves them on that key. Portal products are created with
   * approvalType "manual", so Apigee adds them as "pending" (calls rejected) until approved. The portal only grants a
   * product after its own approval (onboarding approval, development request, rotation of an approved key), so it approves
   * the key-product right away. Idempotent: approving an approved product is a no-op.
   */
  async addProductsToAppKey(owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string }, appName: string, consumerKey: string, products: string[]) {
    if (isMock('apigee')) return this.mock('addProductsToAppKey', { appName, products });
    const base = this.appBase(owner);
    const { data } = await this.http.post(`${base}/${appName}/keys/${consumerKey}`, { apiProducts: products });
    await this.approveKeyProducts(base, appName, consumerKey, products);
    return data;
  }

  /** Sets each product of an app key to "approved" (POST …/keys/{key}/apiproducts/{product}?action=approve). */
  private async approveKeyProducts(base: string, appName: string, consumerKey: string, products: string[]) {
    for (const product of products) {
      await this.http.post(`${base}/${appName}/keys/${consumerKey}/apiproducts/${encodeURIComponent(product)}`, null, { params: { action: 'approve' } });
    }
  }

  private appBase = (owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string }) =>
    owner.kind === 'DEVELOPER' ? `/developers/${encodeURIComponent(owner.id)}/apps` : `/appgroups/${owner.id}/apps`;

  /**
   * Adds a second key to an app (secret rotation with overlap) and grants it the products. Key and secret are generated by
   * the portal so the secret can be stored in Secret Manager before the key exists. Idempotent: an existing key is reused.
   */
  async createAppKey(owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string }, appName: string, key: { consumerKey: string; consumerSecret: string }, products: string[]) {
    if (isMock('apigee')) return this.mock('createAppKey', { appName, consumerKey: key.consumerKey, products });
    const base = `${this.appBase(owner)}/${appName}/keys`;
    try {
      await this.http.get(`${base}/${key.consumerKey}`);
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
      await this.http.post(base, { consumerKey: key.consumerKey, consumerSecret: key.consumerSecret });
    }
    if (products.length) {
      await this.http.post(`${base}/${key.consumerKey}`, { apiProducts: products });
      await this.approveKeyProducts(this.appBase(owner), appName, key.consumerKey, products);
    }
    return { appName, consumerKey: key.consumerKey, products };
  }

  /** Deletes one key of an app (revocation). A key that no longer exists counts as deleted. */
  async deleteAppKey(owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string }, appName: string, consumerKey: string) {
    if (isMock('apigee')) return this.mock('deleteAppKey', { appName, consumerKey });
    try {
      await this.http.delete(`${this.appBase(owner)}/${appName}/keys/${consumerKey}`);
      return { deleted: true };
    } catch (e) {
      if (isStatus(e, 404)) return { deleted: false };
      throw e;
    }
  }

  /** Deletes an app with all its keys (offboarding). An app that no longer exists counts as deleted. */
  async deleteApp(owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string }, appName: string) {
    if (isMock('apigee')) return this.mock('deleteApp', { appName });
    try {
      await this.http.delete(`${this.appBase(owner)}/${appName}`);
      return { deleted: true };
    } catch (e) {
      if (isStatus(e, 404)) return { deleted: false };
      throw e;
    }
  }

  /**
   * Sets one custom attribute on an app and keeps the others (the update API replaces the whole attribute list).
   * apiProducts is left out on purpose: sending products to the app update would generate an extra key.
   */
  async setAppAttribute(owner: { kind: 'DEVELOPER' | 'APP_GROUP'; id: string }, appName: string, name: string, value: string) {
    if (isMock('apigee')) return this.mock('setAppAttribute', { appName, name, value });
    const url = `${this.appBase(owner)}/${appName}`;
    const { data: app } = await this.http.get(url);
    const attributes = [...(app.attributes ?? []).filter((a: any) => a.name !== name), { name, value }];
    await this.http.put(url, { name: app.name, callbackUrl: app.callbackUrl, scopes: app.scopes, attributes });
    return { appName, name, value };
  }

  // ---------------- Products ----------------
  async upsertProduct(product: Record<string, any>) {
    if (isMock('apigee')) return this.mock('upsertProduct', { name: product.name });
    try {
      await this.http.get(`/apiproducts/${product.name}`);
      const { data } = await this.http.put(`/apiproducts/${product.name}`, product);
      return data;
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
      const { data } = await this.http.post('/apiproducts', product);
      return data;
    }
  }

  async listProducts(): Promise<{ name: string; displayName: string; description?: string }[]> {
    if (isMock('apigee')) return [];
    const { data } = await this.http.get('/apiproducts', { params: { expand: true } });
    return data.apiProduct ?? [];
  }

  // ---------------- debug mask (F3 data governance verification) ----------------
  /** The environment's debug mask (JSON paths and variables masked in debug sessions), or null in mock mode (unknown). */
  async getDebugMask(env: string): Promise<{ requestJSONPaths?: string[]; responseJSONPaths?: string[]; faultJSONPaths?: string[]; variables?: string[] } | null> {
    if (isMock('apigee')) return null;
    try {
      const { data } = await this.http.get(`/environments/${env}/debugmask`);
      return data ?? {};
    } catch (e) {
      if (isStatus(e, 404)) return {};
      throw e;
    }
  }

  // ---------------- KVM (error catalogue verification) ----------------
  /** All entries of an environment KVM, or null in mock mode (unknown). Missing KVM -> []. */
  async listKvmEntries(env: string, map: string): Promise<{ name: string; value: string }[] | null> {
    if (isMock('apigee')) return null;
    const out: { name: string; value: string }[] = [];
    let pageToken: string | undefined;
    try {
      do {
        const { data } = await this.http.get(`/environments/${env}/keyvaluemaps/${encodeURIComponent(map)}/entries`, { params: { pageSize: 100, pageToken } });
        out.push(...(data.keyValueEntries ?? []));
        pageToken = data.nextPageToken || undefined;
      } while (pageToken);
    } catch (e) {
      if (isStatus(e, 404)) return [];
      throw e;
    }
    return out;
  }

  // ---------------- Deployments ----------------
  /** Shared flows from the list that have no deployment in the environment (the proxy would fail to deploy). */
  async undeployedSharedFlows(sharedFlows: string[], env: string): Promise<string[]> {
    if (isMock('apigee')) return [];
    const missing: string[] = [];
    for (const sf of sharedFlows) {
      const dep = await this.http.get(`/environments/${env}/sharedflows/${sf}/deployments`).catch((e) => (isStatus(e, 404) ? { data: {} } : Promise.reject(e)));
      if (!dep.data.deployments?.length) missing.push(sf);
    }
    return missing;
  }

  /** Deployed revisions of a proxy / shared flow in an environment ([] = not deployed), or null in mock mode. */
  async deployedRevisions(kind: 'proxy' | 'sharedflow', name: string, env: string): Promise<string[] | null> {
    if (isMock('apigee')) return null;
    const collection = kind === 'proxy' ? 'apis' : 'sharedflows';
    try {
      const { data } = await this.http.get(`/environments/${env}/${collection}/${encodeURIComponent(name)}/deployments`);
      return ((data.deployments ?? []) as { revision?: string }[]).map((d) => String(d.revision ?? '?'));
    } catch (e) {
      if (isStatus(e, 404)) return [];
      throw e;
    }
  }

  /** F8: revisions of a proxy / shared flow in the org (numbers, ascending), [] when it does not exist, null in mock mode. */
  async listRevisions(kind: 'proxy' | 'sharedflow', name: string): Promise<string[] | null> {
    if (isMock('apigee')) return null;
    const collection = kind === 'proxy' ? 'apis' : 'sharedflows';
    try {
      const { data } = await this.http.get(`/${collection}/${encodeURIComponent(name)}/revisions`);
      return ((data ?? []) as (string | number)[]).map(String).sort((a, b) => Number(a) - Number(b));
    } catch (e) {
      if (isStatus(e, 404)) return [];
      throw e;
    }
  }

  // ---------------- Observability (F5) read-back ----------------
  /** Shared flow attached to each flow hook of the environment ('' = none), or null in mock mode. */
  async flowHooks(env: string): Promise<Record<string, { sharedFlow: string; continueOnError: boolean }> | null> {
    if (isMock('apigee')) return null;
    const out: Record<string, { sharedFlow: string; continueOnError: boolean }> = {};
    for (const hook of ['PreProxyFlowHook', 'PreTargetFlowHook', 'PostTargetFlowHook', 'PostProxyFlowHook']) {
      const { data } = await this.http.get(`/environments/${env}/flowhooks/${hook}`).catch((e) => (isStatus(e, 404) ? { data: {} } : Promise.reject(e)));
      out[hook] = { sharedFlow: data.sharedFlow ?? '', continueOnError: data.continueOnError === true };
    }
    return out;
  }

  /** Names of the org's analytics data collectors, or null in mock mode. */
  async dataCollectors(): Promise<string[] | null> {
    if (isMock('apigee')) return null;
    const names: string[] = [];
    let pageToken: string | undefined;
    do {
      const { data } = await this.http.get('/datacollectors', { params: { pageSize: 100, pageToken } });
      names.push(...((data.dataCollectors ?? []) as { name: string }[]).map((d) => d.name));
      pageToken = data.nextPageToken || undefined;
    } while (pageToken);
    return names;
  }

  /** Distributed trace configuration of the environment ({} = not configured), or null in mock mode. */
  async traceConfig(env: string): Promise<{ exporter?: string; endpoint?: string; samplingConfig?: { sampler?: string; samplingRate?: number } } | null> {
    if (isMock('apigee')) return null;
    const { data } = await this.http.get(`/environments/${env}/traceConfig`).catch((e) => (isStatus(e, 404) ? { data: {} } : Promise.reject(e)));
    return data ?? {};
  }

  // ---------------- Configuration (F7) read-back ----------------
  /** Environments of the org, or null in mock mode. */
  async listEnvironments(): Promise<string[] | null> {
    if (isMock('apigee')) return null;
    const { data } = await this.http.get('/environments');
    return data as string[];
  }

  /** Environment groups with their hostnames and attached environments, or null in mock mode. */
  async envGroups(): Promise<{ name: string; hostnames: string[]; environments: string[] }[] | null> {
    if (isMock('apigee')) return null;
    const { data } = await this.http.get('/envgroups');
    const groups = (data.environmentGroups ?? []) as { name: string; hostnames?: string[] }[];
    return Promise.all(
      groups.map(async (g) => {
        const { data: a } = await this.http.get(`/envgroups/${encodeURIComponent(g.name)}/attachments`).catch(() => ({ data: {} as any }));
        return { name: g.name, hostnames: g.hostnames ?? [], environments: ((a.environmentGroupAttachments ?? []) as { environment: string }[]).map((x) => x.environment) };
      }),
    );
  }

  /** All target servers of an environment with their definition, or null in mock mode. */
  async listTargetServers(env: string): Promise<Record<string, any> | null> {
    if (isMock('apigee')) return null;
    const { data: names } = await this.http.get(`/environments/${env}/targetservers`);
    const out: Record<string, any> = {};
    for (const n of names as string[]) out[n] = (await this.http.get(`/environments/${env}/targetservers/${encodeURIComponent(n)}`)).data;
    return out;
  }

  async targetServerExists(env: string, name: string): Promise<boolean> {
    if (isMock('apigee')) return true;
    return this.http.get(`/environments/${env}/targetservers/${encodeURIComponent(name)}`).then(() => true, (e) => (isStatus(e, 404) ? false : Promise.reject(e)));
  }

  /** Names of the environment KVMs, or null in mock mode. */
  async listKvms(env: string): Promise<string[] | null> {
    if (isMock('apigee')) return null;
    const { data } = await this.http.get(`/environments/${env}/keyvaluemaps`);
    return data as string[];
  }

  /** Environment property sets (resource files of type "properties") with their raw content, or null in mock mode. */
  async listPropertySets(env: string): Promise<Record<string, string> | null> {
    if (isMock('apigee')) return null;
    const { data } = await this.http.get(`/environments/${env}/resourcefiles`, { params: { type: 'properties' } });
    const out: Record<string, string> = {};
    for (const f of (data.resourceFile ?? []) as { name: string }[]) {
      const { data: text } = await this.http.get(`/environments/${env}/resourcefiles/properties/${encodeURIComponent(f.name)}`, { responseType: 'text', transformResponse: (x) => x });
      out[f.name] = String(text);
    }
    return out;
  }

  // ---------------- Analytics (F10 consumer impact) ----------------
  /**
   * Calls per developer app to one proxy in an environment over the last `days` days (Apigee analytics stats API),
   * or null in mock mode. Needs apigee.environments.getStats (roles/apigee.analyticsViewer) for the portal's account.
   */
  async appTraffic(env: string, proxy: string, days: number, now = new Date()): Promise<Record<string, number> | null> {
    if (isMock('apigee')) return null;
    const fmt = (d: Date) => {
      const p = (n: number) => String(n).padStart(2, '0');
      return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };
    const from = new Date(now.getTime() - days * 86400000);
    const { data } = await this.http.get(`/environments/${encodeURIComponent(env)}/stats/developer_app`, {
      params: { select: 'sum(message_count)', timeRange: `${fmt(from)}~${fmt(now)}`, filter: `(apiproxy eq '${proxy.replace(/'/g, '')}')` },
    });
    const out: Record<string, number> = {};
    for (const e of data?.environments ?? [])
      for (const d of e.dimensions ?? []) {
        const m = (d.metrics ?? []).find((x: any) => x.name === 'sum(message_count)') ?? d.metrics?.[0];
        const values: any[] = m?.values ?? [];
        const n = values.reduce((s: number, v: any) => s + (Number(typeof v === 'object' && v !== null ? v.value : v) || 0), 0);
        if (d.name) out[d.name] = (out[d.name] ?? 0) + Math.round(n);
      }
    return out;
  }

  /**
   * Usage of one developer app in an environment (Apigee analytics stats API), grouped by `dimensions`
   * (e.g. "apiproxy,response_status_code"); with `timeUnit` every metric holds one value per period.
   * Returns the raw dimension rows, or null in mock mode. Read only; needs roles/apigee.analyticsViewer.
   */
  async appUsageStats(env: string, app: string, q: { dimensions: string; select: string; from: Date; to: Date; timeUnit?: 'hour' | 'day' }): Promise<ApigeeStatsRow[] | null> {
    if (isMock('apigee')) return null;
    const fmt = (d: Date) => {
      const p = (n: number) => String(n).padStart(2, '0');
      return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };
    const { data } = await this.http.get(`/environments/${encodeURIComponent(env)}/stats/${q.dimensions}`, {
      params: { select: q.select, timeRange: `${fmt(q.from)}~${fmt(q.to)}`, filter: `(developer_app eq '${app.replace(/'/g, '')}')`, ...(q.timeUnit ? { timeUnit: q.timeUnit } : {}) },
    });
    return (data?.environments ?? []).flatMap((e: { dimensions?: ApigeeStatsRow[] }) => e.dimensions ?? []);
  }

  async getProxyDeployment(proxy: string, env: string): Promise<{ revision?: string; state?: string }> {
    if (isMock('apigee')) return { revision: '1', state: 'READY' };
    try {
      const { data } = await this.http.get(`/environments/${env}/apis/${proxy}/deployments`);
      const d = data.deployments?.[0];
      return { revision: d?.revision, state: d?.state };
    } catch (e) {
      if (isStatus(e, 404)) return {};
      throw e;
    }
  }
}

export const apigeeClient = new ApigeeClient();
