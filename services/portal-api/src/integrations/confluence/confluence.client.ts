import axios, { AxiosInstance } from 'axios';
import { config, isMock } from '../../config';
import { logger } from '../../common/logger';

export interface PageRef {
  id: string;
  title: string;
  url: string;
}

/**
 * Confluence REST client.
 *   Cloud (*.atlassian.net)  -> REST v2 (/api/v2/spaces, /api/v2/pages). Atlassian has retired the v1 content and space
 *                               endpoints on Cloud: they answer 410 Gone.
 *   Data Center / Server     -> REST v1 (/rest/api/content), which Data Center still provides (it has no v2).
 * CONFLUENCE_API=v1|v2 overrides the choice.
 */
export class ConfluenceClient {
  private http: AxiosInstance;
  private spaceId?: string;

  constructor() {
    this.http = axios.create({
      baseURL: config.confluence.baseUrl,
      ...(config.confluence.auth === 'basic' ? { auth: { username: config.confluence.user, password: config.confluence.token } } : {}),
      headers: {
        'Content-Type': 'application/json',
        ...(config.confluence.auth === 'bearer' ? { Authorization: `Bearer ${config.confluence.token}` } : {}),
      },
      timeout: 20000,
    });
  }

  /** v2 on Cloud, v1 on Data Center (override with CONFLUENCE_API). */
  get apiVersion(): 'v1' | 'v2' {
    const forced = process.env.CONFLUENCE_API;
    if (forced === 'v1' || forced === 'v2') return forced;
    return /\.atlassian\.net/i.test(config.confluence.baseUrl) ? 'v2' : 'v1';
  }

  private toRef(d: any): PageRef {
    return { id: String(d.id), title: d.title, url: `${config.confluence.baseUrl}${d._links?.webui ?? `/pages/viewpage.action?pageId=${d.id}`}` };
  }

  /** v2: the numeric space id of the configured space key (cached). */
  private async getSpaceId(): Promise<string> {
    if (this.spaceId) return this.spaceId;
    const { data } = await this.http.get('/api/v2/spaces', { params: { keys: config.confluence.spaceKey } });
    const s = data.results?.[0];
    if (!s) throw new Error(`Confluence space ${config.confluence.spaceKey} not found or not visible to the portal user`);
    this.spaceId = String(s.id);
    return this.spaceId;
  }

  async health() {
    let parent: string | null = null;
    if (this.apiVersion === 'v2') {
      const { data } = await this.http.get('/api/v2/spaces', { params: { keys: config.confluence.spaceKey } });
      const space = data.results?.[0];
      if (!space) throw new Error(`Confluence space ${config.confluence.spaceKey} not found or not visible to the portal user`);
      this.spaceId = String(space.id);
      if (config.confluence.parentPageId) parent = (await this.http.get(`/api/v2/pages/${config.confluence.parentPageId}`)).data.title;
      return { space: `${space.key} – ${space.name}`, parent, api: 'v2' };
    }
    const { data: space } = await this.http.get(`/rest/api/space/${config.confluence.spaceKey}`);
    if (config.confluence.parentPageId) parent = (await this.http.get(`/rest/api/content/${config.confluence.parentPageId}`)).data.title;
    return { space: `${space.key} – ${space.name}`, parent, api: 'v1' };
  }

  async findByTitle(title: string): Promise<(PageRef & { version: number }) | null> {
    if (this.apiVersion === 'v2') {
      const { data } = await this.http.get('/api/v2/pages', { params: { 'space-id': await this.getSpaceId(), title, status: 'current' } });
      const p = data.results?.[0];
      return p ? { ...this.toRef(p), version: p.version?.number ?? 1 } : null;
    }
    const { data } = await this.http.get('/rest/api/content', { params: { spaceKey: config.confluence.spaceKey, title, expand: 'version' } });
    const p = data.results?.[0];
    return p ? { ...this.toRef(p), version: p.version.number } : null;
  }

  /** Creates the page or updates it (new version) when a page with that title already exists. */
  async upsertPage(title: string, storageBody: string, parentId?: string): Promise<PageRef> {
    if (isMock('confluence')) {
      const id = `mock-${Buffer.from(title).toString('base64url').slice(0, 12)}`;
      logger.info({ title, parentId }, '[confluence:mock] upsert page');
      return { id, title, url: `https://confluence.mock/pages/${id}` };
    }
    const existing = await this.findByTitle(title);
    if (this.apiVersion === 'v2') {
      const body = { representation: 'storage', value: storageBody };
      if (existing) {
        const { data } = await this.http.put(`/api/v2/pages/${existing.id}`, {
          id: existing.id,
          status: 'current',
          title,
          body,
          version: { number: existing.version + 1, message: 'Updated by API Developer Portal' },
        });
        return this.toRef(data);
      }
      const { data } = await this.http.post('/api/v2/pages', {
        spaceId: await this.getSpaceId(),
        status: 'current',
        title,
        ...(parentId ? { parentId } : {}),
        body,
      });
      return this.toRef(data);
    }
    const body = { storage: { value: storageBody, representation: 'storage' } };
    if (existing) {
      const { data } = await this.http.put(`/rest/api/content/${existing.id}`, {
        id: existing.id,
        type: 'page',
        title,
        space: { key: config.confluence.spaceKey },
        version: { number: existing.version + 1, message: 'Updated by API Developer Portal' },
        body,
      });
      return this.toRef(data);
    }
    const { data } = await this.http.post('/rest/api/content', {
      type: 'page',
      title,
      space: { key: config.confluence.spaceKey },
      ancestors: parentId ? [{ id: parentId }] : undefined,
      body,
    });
    return this.toRef(data);
  }
}

export const confluenceClient = new ConfluenceClient();
