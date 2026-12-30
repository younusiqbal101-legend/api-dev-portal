import axios, { AxiosInstance } from 'axios';
import { config, isMock } from '../../config';
import { logger } from '../../common/logger';

export interface PageRef {
  id: string;
  title: string;
  url: string;
}

export interface ConfluencePage extends PageRef {
  version: number;
  /** storage format */
  body: string;
  parentId?: string;
}

/** Somebody saved the page after the portal read it. */
export class PageChangedError extends Error {
  constructor(title: string) {
    super(`The Confluence page "${title}" was changed at the same moment`);
  }
}

/** Mock mode: pages live in memory until the API restarts. */
export const mockPages = new Map<string, ConfluencePage>();
let mockSeq = 0;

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

  private toPage(d: any): ConfluencePage {
    return {
      ...this.toRef(d),
      version: Number(d.version?.number ?? 1),
      body: d.body?.storage?.value ?? '',
      parentId: d.parentId ? String(d.parentId) : d.ancestors?.length ? String(d.ancestors[d.ancestors.length - 1].id) : undefined,
    };
  }

  /** The page with its content; null when it does not exist any more (deleted or in the trash). */
  async getPage(id: string): Promise<ConfluencePage | null> {
    if (isMock('confluence')) return mockPages.get(id) ?? null;
    try {
      const { data } =
        this.apiVersion === 'v2'
          ? await this.http.get(`/api/v2/pages/${encodeURIComponent(id)}`, { params: { 'body-format': 'storage' } })
          : await this.http.get(`/rest/api/content/${encodeURIComponent(id)}`, { params: { expand: 'body.storage,version,ancestors' } });
      return data.status && data.status !== 'current' ? null : this.toPage(data);
    } catch (e: any) {
      if (e?.response?.status === 404) return null;
      throw e;
    }
  }

  async findByTitle(title: string): Promise<ConfluencePage | null> {
    if (isMock('confluence')) return [...mockPages.values()].find((p) => p.title === title) ?? null;
    if (this.apiVersion === 'v2') {
      const { data } = await this.http.get('/api/v2/pages', { params: { 'space-id': await this.getSpaceId(), title, status: 'current', 'body-format': 'storage' } });
      const p = data.results?.[0];
      return p ? this.toPage(p) : null;
    }
    const { data } = await this.http.get('/rest/api/content', { params: { spaceKey: config.confluence.spaceKey, title, expand: 'body.storage,version,ancestors' } });
    const p = data.results?.[0];
    return p ? this.toPage(p) : null;
  }

  async createPage(title: string, storageBody: string, parentId?: string): Promise<PageRef & { version: number }> {
    if (isMock('confluence')) {
      const id = `mock-${++mockSeq}-${Date.now()}`;
      const page = { id, title, url: `https://confluence.mock/pages/${id}`, version: 1, body: storageBody, parentId };
      mockPages.set(id, page);
      logger.info({ title, parentId }, '[confluence:mock] create page');
      return page;
    }
    const { data } =
      this.apiVersion === 'v2'
        ? await this.http.post('/api/v2/pages', {
            spaceId: await this.getSpaceId(), status: 'current', title, ...(parentId ? { parentId } : {}), body: { representation: 'storage', value: storageBody },
          })
        : await this.http.post('/rest/api/content', {
            type: 'page', title, space: { key: config.confluence.spaceKey }, ancestors: parentId ? [{ id: parentId }] : undefined, body: { storage: { value: storageBody, representation: 'storage' } },
          });
    return { ...this.toRef(data), version: Number(data.version?.number ?? 1) };
  }

  /**
   * Writes a new version of a page read before (page.version). Answers 409 (PageChangedError) when somebody saved the page
   * in between. The parent is not sent, so a page people moved stays where it is.
   */
  async updatePage(page: { id: string; title: string; version: number }, storageBody: string, message: string): Promise<PageRef & { version: number }> {
    const version = page.version + 1;
    if (isMock('confluence')) {
      const p = mockPages.get(page.id);
      if (!p || p.version !== page.version) throw new PageChangedError(page.title);
      Object.assign(p, { title: page.title, body: storageBody, version });
      logger.info({ title: page.title, version }, '[confluence:mock] update page');
      return p;
    }
    try {
      const { data } =
        this.apiVersion === 'v2'
          ? await this.http.put(`/api/v2/pages/${page.id}`, { id: page.id, status: 'current', title: page.title, body: { representation: 'storage', value: storageBody }, version: { number: version, message } })
          : await this.http.put(`/rest/api/content/${page.id}`, { id: page.id, type: 'page', title: page.title, space: { key: config.confluence.spaceKey }, version: { number: version, message }, body: { storage: { value: storageBody, representation: 'storage' } } });
      return { ...this.toRef(data), version: Number(data.version?.number ?? version) };
    } catch (e: any) {
      if (e?.response?.status === 409) throw new PageChangedError(page.title);
      throw e;
    }
  }
}

export const confluenceClient = new ConfluenceClient();
