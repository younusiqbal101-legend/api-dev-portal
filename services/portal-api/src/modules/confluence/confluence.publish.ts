/**
 * Writes a page tree into its folder: new pages are created, existing ones are merged with what people changed (confluence.merge).
 * A page the portal did not create is never touched.
 */
import { config } from '../../config';
import { Conflict } from '../../common/errors';
import { confluenceClient, PageChangedError, type ConfluenceClient, type PageRef } from '../../integrations/confluence/confluence.client';
import { mergePage, type MergeConflict } from './confluence.merge';
import type { PageStore, StoredPage } from './confluence.repository';
import type { Area } from './confluence.templates';

export interface RenderedPage {
  key: string;
  /** short name in the portal */
  label: string;
  title: string;
  body: string;
  children?: RenderedPage[];
}
export type PageResult = 'created' | 'updated' | 'merged' | 'unchanged';
export interface PublishedPage extends PageRef {
  key: string;
  label: string;
  result: PageResult;
  conflicts: MergeConflict[];
}
export interface PublishedTree {
  /** 2 = designer / developer folders; trees without it were published before (one tree, overwritten) */
  layout: 2;
  rootPageId: string;
  url: string;
  pages: PublishedPage[];
  publishedAt: string;
}
type Client = Pick<ConfluenceClient, 'getPage' | 'findByTitle' | 'createPage' | 'updatePage'>;

const FOLDER_TEXT: Record<Area, string> = {
  DESIGN: 'Design pages of every API: what was agreed with target systems, consumers and business. The designers complete them.',
  DEVELOPER: 'Developer pages of every API: what was built and deployed. The API developer portal keeps them up to date.',
};
const ATTEMPTS = 3;

/** The folder page of the area under the configured parent; found by id, then by title, else created. Its text is never changed again. */
export async function ensureFolder(area: Area, store: PageStore, client: Client = confluenceClient): Promise<string> {
  const known = await store.folder(area);
  if (known && (await client.getPage(known))) return known;
  const title = config.confluence.folders[area];
  const page =
    (await client.findByTitle(title)) ??
    (await client.createPage(title, `<p>${FOLDER_TEXT[area]}</p>\n<ac:structured-macro ac:name="children"><ac:parameter ac:name="sort">title</ac:parameter></ac:structured-macro>`, config.confluence.parentPageId));
  await store.saveFolder(area, page.id);
  return page.id;
}

async function syncPage(p: RenderedPage, parentId: string, designId: string, area: Area, stored: StoredPage | undefined, store: PageStore, client: Client): Promise<PublishedPage> {
  const save = (ref: PageRef & { version: number }, edited: boolean) =>
    store.savePage(designId, area, { page_key: p.key, page_id: ref.id, title: p.title, base_body: p.body, version: ref.version, edited });
  const done = (ref: PageRef, result: PageResult, conflicts: MergeConflict[] = []): PublishedPage => ({ key: p.key, label: p.label, id: ref.id, title: ref.title, url: ref.url, result, conflicts });

  for (let attempt = 1; ; attempt++) {
    let page = stored ? await client.getPage(stored.page_id) : null;
    let base = page ? stored!.base_body : null;
    if (!page) {
      // never published, or deleted in Confluence: a page with this title inside our tree is ours (an earlier publish was interrupted)
      page = await client.findByTitle(p.title);
      if (page && (page.parentId !== parentId || (await store.ownedElsewhere(page.id, designId, area, p.key))))
        throw Conflict(`Confluence already has a page "${p.title}" that does not belong to this API. Rename or move it, then publish again.`);
      if (!page) {
        const created = await client.createPage(p.title, p.body, parentId);
        await save(created, false);
        return done(created, 'created');
      }
      base = null;
    }
    // people may have renamed the page: their title stays
    const title = stored && page.title !== stored.title ? page.title : p.title;
    const untouched = !!stored && base !== null && !stored.edited && page.version === stored.version;
    const m = untouched
      ? { body: p.body, conflicts: [], changed: base !== p.body, edited: false }
      : mergePage(base, p.body, page.body);
    if (!m.changed && title === page.title) {
      await save(page, m.edited);
      return done(page, 'unchanged', m.conflicts);
    }
    try {
      const written = await client.updatePage({ id: page.id, title, version: page.version }, m.body, m.edited ? 'API developer portal: merged with the changes on the page' : 'API developer portal: updated');
      await save(written, m.edited);
      return done(written, m.edited ? 'merged' : 'updated', m.conflicts);
    } catch (e) {
      // saved by somebody in between: read it again and merge again
      if (!(e instanceof PageChangedError) || attempt >= ATTEMPTS) throw e;
    }
  }
}

export async function publishTree(root: RenderedPage, designId: string, area: Area, store: PageStore, client: Client = confluenceClient): Promise<PublishedTree> {
  const folder = await ensureFolder(area, store, client);
  const stored = new Map((await store.pages(designId, area)).map((p) => [p.page_key, p]));
  const pages: PublishedPage[] = [];
  const visit = async (p: RenderedPage, parentId: string) => {
    const page = await syncPage(p, parentId, designId, area, stored.get(p.key), store, client);
    pages.push(page);
    for (const c of p.children ?? []) await visit(c, page.id);
  };
  await visit(root, folder);
  return { layout: 2, rootPageId: pages[0].id, url: pages[0].url, pages, publishedAt: new Date().toISOString() };
}
