import { query, queryOne } from '../../db/pool';
import type { Area } from './confluence.templates';

export interface StoredPage {
  page_key: string;
  page_id: string;
  title: string;
  base_body: string;
  version: number;
  edited: boolean;
}

export const confluenceRepo = {
  folder: async (area: Area) => (await queryOne<{ page_id: string }>('SELECT page_id FROM confluence_folders WHERE area=$1', [area]))?.page_id ?? null,
  saveFolder: (area: Area, pageId: string) =>
    query('INSERT INTO confluence_folders(area, page_id) VALUES ($1,$2) ON CONFLICT (area) DO UPDATE SET page_id=EXCLUDED.page_id, updated_at=now()', [area, pageId]),
  pages: (designId: string, area: Area) => query<StoredPage>('SELECT page_key, page_id, title, base_body, version, edited FROM confluence_pages WHERE design_id=$1 AND area=$2', [designId, area]),
  /** true when the page belongs to another API (or another page of this one) */
  ownedElsewhere: async (pageId: string, designId: string, area: Area, key: string) =>
    !!(await queryOne('SELECT 1 FROM confluence_pages WHERE page_id=$1 AND NOT (design_id=$2 AND area=$3 AND page_key=$4)', [pageId, designId, area, key])),
  savePage: (designId: string, area: Area, p: StoredPage) =>
    query(
      `INSERT INTO confluence_pages(design_id, area, page_key, page_id, title, base_body, version, edited) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (design_id, area, page_key) DO UPDATE SET page_id=EXCLUDED.page_id, title=EXCLUDED.title, base_body=EXCLUDED.base_body,
         version=EXCLUDED.version, edited=EXCLUDED.edited, updated_at=now()`,
      [designId, area, p.page_key, p.page_id, p.title, p.base_body, p.version, p.edited],
    ),
};
export type PageStore = typeof confluenceRepo;
