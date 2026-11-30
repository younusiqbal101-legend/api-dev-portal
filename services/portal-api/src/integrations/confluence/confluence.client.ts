import axios, { AxiosInstance } from 'axios';
import { config, isMock } from '../../config';
import { logger } from '../../common/logger';

export interface PageRef {
  id: string;
  title: string;
  url: string;
}

/** Thin Confluence REST (v1 content API) client – works with Cloud and Data Center. */
export class ConfluenceClient {
  private http: AxiosInstance;

  constructor() {
    this.http = axios.create({
      baseURL: `${config.confluence.baseUrl}/rest/api`,
      ...(config.confluence.auth === 'basic' ? { auth: { username: config.confluence.user, password: config.confluence.token } } : {}),
      headers: {
        'Content-Type': 'application/json',
        ...(config.confluence.auth === 'bearer' ? { Authorization: `Bearer ${config.confluence.token}` } : {}),
      },
      timeout: 20000,
    });
  }

  private toRef(d: any): PageRef {
    return { id: d.id, title: d.title, url: `${config.confluence.baseUrl}${d._links?.webui ?? `/pages/viewpage.action?pageId=${d.id}`}` };
  }

  async health() {
    const { data: space } = await this.http.get(`/space/${config.confluence.spaceKey}`);
    let parent: string | null = null;
    if (config.confluence.parentPageId) {
      const { data } = await this.http.get(`/content/${config.confluence.parentPageId}`);
      parent = data.title;
    }
    return { space: `${space.key} – ${space.name}`, parent };
  }

  async findByTitle(title: string): Promise<(PageRef & { version: number }) | null> {
    const { data } = await this.http.get('/content', { params: { spaceKey: config.confluence.spaceKey, title, expand: 'version' } });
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
    const body = { storage: { value: storageBody, representation: 'storage' } };
    if (existing) {
      const { data } = await this.http.put(`/content/${existing.id}`, {
        id: existing.id,
        type: 'page',
        title,
        space: { key: config.confluence.spaceKey },
        version: { number: existing.version + 1, message: 'Updated by API Developer Portal' },
        body,
      });
      return this.toRef(data);
    }
    const { data } = await this.http.post('/content', {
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
