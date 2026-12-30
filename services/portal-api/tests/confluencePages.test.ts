/** Designer and developer pages: content, folders, and what happens when people changed a page before the next publish. */
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { confluenceClient, mockPages, PageChangedError } from '../src/integrations/confluence/confluence.client';
import { normalise, parseStorage, UPDATES_HEADING } from '../src/modules/confluence/confluence.merge';
import { designContext, fieldRows } from '../src/modules/confluence/confluence.context';
import { publishTree, type RenderedPage } from '../src/modules/confluence/confluence.publish';
import type { PageStore, StoredPage } from '../src/modules/confluence/confluence.repository';
import { confluenceService, renderDesignPages, renderDeveloperPages, templateProblem } from '../src/modules/confluence/confluence.service';
import { defaultTemplate, TEMPLATE_KEYS } from '../src/modules/confluence/confluence.templates';
import { DevRequestConfig } from '../src/modules/devrequests/devRequest.schema';
import { partnerConfig } from './generator.test';

const SAMPLES = path.join(__dirname, '../../../templates/samples');
const spec = (f: string) => YAML.parse(fs.readFileSync(path.join(SAMPLES, f), 'utf8'));
const load = async (k: any) => defaultTemplate(k);
const input = (doc: any, id = 'd1') => ({ id, title: doc.info.title, version: doc.info.version, spec_json: doc, designUrl: 'https://portal/designs/d1' });
const flat = (p: RenderedPage): RenderedPage[] => [p, ...(p.children ?? []).flatMap(flat)];
const by = (root: RenderedPage, key: string) => flat(root).find((p) => p.key === key)!.body;
const meta = { environment: 'dev', revision: '3', branch: 'portal/customer-accounts-v1', designUrl: 'https://portal/designs/d1', requestUrl: 'https://portal/dev-requests/r1', designPagesUrl: null };
const customers = () => spec('customer-accounts-v1.yaml');
const orders = () => spec('spec-generation/expected-output/standard-from-target/order-management-v1.yaml');

describe('designer pages', () => {
  it('has a page for every part and every resource, valid for Confluence', async () => {
    for (const f of ['customer-accounts-v1.yaml', 'api-design-template.yaml', 'spec-generation/expected-output/standard-from-target/order-management-v1.yaml', 'spec-generation/expected-output/pass-through/shipment-tracking-v1.yaml']) {
      const doc = spec(f);
      const root = await renderDesignPages(input(doc), load);
      const pages = flat(root);
      const operations = Object.values<any>(doc.paths).flatMap((i) => Object.keys(i).filter((k) => ['get', 'put', 'post', 'patch', 'delete'].includes(k)));
      expect(pages.map((p) => p.key).filter((k) => !k.includes(':'))).toEqual(['root', 'northbound', 'mediation', 'southbound']);
      expect(pages.filter((p) => p.key.startsWith('mediation:'))).toHaveLength(operations.length);
      expect(new Set(pages.map((p) => p.title)).size).toBe(pages.length);
      for (const p of pages) {
        expect(p.title).toContain(' - Design');
        expect(p.title.length).toBeLessThanOrEqual(255);
        expect(parseStorage(p.body), `${f} ${p.key}`).not.toBeNull();
        expect(p.body).not.toMatch(/undefined|\[object Object\]/);
      }
      // the same input gives the same pages: publishing twice changes nothing
      expect(await renderDesignPages(input(doc), load)).toEqual(root);
    }
  });

  it('prefills the mapping to the target and leaves the agreements to the designer', async () => {
    const root = await renderDesignPages(input(orders()), load);
    const page = by(root, 'mediation:getOrder') ?? '';
    for (const h of ['1. Target endpoint', '2. Security', '3. Traffic rules', '4. Parameters', '5. Request transformation', '6. Response transformation', '7. Consumer samples', '8. Target samples', '9. Target error mapping', '10. Business rules and notes'])
      expect(page).toContain(`<h2>${h}</h2>`);
    expect(page).toMatch(/<td>Target operation<\/td><td><code>GET \//);
    expect(normalise(page)).toMatch(/To complete: OAuth 2\.0, basic, API key/);
    expect(normalise(page)).toMatch(/To complete: calls per second/);
    expect(page).toContain('<ac:plain-text-body><![CDATA[{');
    expect(page).toContain('Copied unchanged');
  });

  it('describes nested fields, lists, envelopes, renamed values and recursion', () => {
    const S = '#/components/schemas/';
    const doc = { components: { schemas: {
      Node: { type: 'object', required: ['nodeId'], properties: { nodeId: { type: 'string', maxLength: 5, 'x-target-name': 'id', 'x-target-type': 'integer' }, parent: { $ref: `${S}Node` }, state: { type: 'string', enum: ['ON'], 'x-target-values': { ON: '1' } }, price: { allOf: [{ $ref: `${S}Money` }], 'x-target-fields': { amount: 'amt', currency: 'cur' } }, tags: { type: 'array', items: { type: 'string' } }, address: { type: 'object', 'x-target-name': 'addr', properties: { city: { type: 'string' } } } } },
      Money: { type: 'object', properties: { amount: { type: 'number' }, currency: { type: 'string' } } },
      NodeList: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: `${S}Node` } }, total: { type: 'integer' } } },
    } } };
    const rows = fieldRows(doc, { $ref: `${S}NodeList` }, 'data.nodes[]', false, 'data.count');
    expect(rows.map((r) => [r.name, r.target, r.logic])).toEqual([
      ['items[]', 'data.nodes[]', 'One entry per element of the target'],
      ['items[].nodeId', 'data.nodes[].id', 'Convert integer to string'],
      ['items[].state', 'data.nodes[].state', 'Values: ON = 1'],
      ['items[].price', 'data.nodes[].amt, data.nodes[].cur', 'amount = amt, currency = cur'],
      ['items[].tags[]', 'data.nodes[].tags[]', 'Copied unchanged'],
      ['items[].address', 'data.nodes[].addr', 'Copied unchanged'],
      ['items[].address.city', 'data.nodes[].addr.city', 'Copied unchanged'],
      ['total', 'data.count', 'Copied unchanged'],
    ]);
    expect(fieldRows(doc, { $ref: `${S}Node` }).filter((r) => r.target !== undefined || (r.name === 'tags[]' && r.logic))).toEqual([]);
    expect(fieldRows(doc, { $ref: `${S}Node` }, '', true)[0]).toMatchObject({ target: 'id' });
    expect(fieldRows(doc, { type: 'array', items: { $ref: `${S}Node` } }, '[]')[0]).toMatchObject({ name: '[].nodeId', target: '[].id' });
  });

  it('writes texts of the specification as text, never as markup', async () => {
    const doc = customers();
    doc.info.description = '<script>alert(1)</script> & "more" ]]>\u0007';
    const r = Object.values<any>(doc.paths)[0].get;
    r.responses['200'].content['application/json'].example = { note: ']]><p>x</p>' };
    const root = await renderDesignPages(input(doc), load);
    expect(root.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp;');
    expect(root.body).not.toContain('\u0007');
    for (const p of flat(root)) expect(parseStorage(p.body)).not.toBeNull();
    for (const p of confluenceService.preview(root)) {
      expect(p.html).not.toMatch(/<script|<ac:|CDATA|<p>x<\/p>/);
    }
  });
});

describe('developer pages', () => {
  const rendered = (patch: object = {}) => renderDeveloperPages(input(customers()), DevRequestConfig.parse({ ...partnerConfig(), ...patch }), meta, load);

  it('shows the policies, shared flows and settings that are really in the proxy', async () => {
    const root = await rendered();
    const pages = flat(root);
    expect(pages.map((p) => p.key).filter((k) => !k.includes(':'))).toEqual(['root', 'northbound', 'mediation', 'southbound', 'configuration']);
    for (const p of pages) {
      expect(parseStorage(p.body), p.key).not.toBeNull();
      expect(p.body).not.toMatch(/undefined|\[object Object\]/);
      expect(p.title).toContain(' - Development');
    }
    const mediation = by(root, 'mediation');
    const steps = ['sf-hook-preproxy-v1', 'AM-CorrelationId', 'AC-IP-Allowlist', 'OA-VerifyAccessToken', 'OAS-ValidateRequest', 'AM-RemoveAuthHeaders', 'AM-SecurityHeaders', 'sf-hook-postproxy-v1'].map((s) => mediation.indexOf(`<code>${s}</code>`));
    expect(steps.every((i) => i > 0)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    const resource = by(root, 'mediation:getAccount');
    for (const t of ['Q-getAccount', 'KVM-GetBackendCreds', 'BA-SetBackendAuth', 'FC-TargetResponse-getAccount', 'https://customer-core.internal.example.com', '100 / minute']) expect(resource).toContain(t);
    expect(resource).not.toContain('AM-Op-listAccounts');
    const conf = by(root, 'configuration');
    expect(conf).toMatch(/<code>sf-target-response-v1<\/code><\/td><td>FC-TargetResponse-&lt;resource&gt;<\/td><td>KVM <code>target-responses<\/code>/);
    expect(conf).toContain('sf-mtls-cert-binding-v1');
    expect(conf).toContain('password (secret, in Secret Manager)');
    expect(by(root, 'root')).toContain('dev, revision 3');
  });

  it('contains every policy of the generated bundle and no value or secret reference', async () => {
    const root = await rendered();
    const all = flat(root).map((p) => p.body).join('\n');
    expect(all).not.toMatch(/projects\/p\/secrets|versions\/1|>svc</);
    expect(all).not.toContain('AB:AB:AB');
    const { generateAll } = await import('../src/modules/generator');
    const names = generateAll({ config: partnerConfig(), specJson: customers(), env: 'dev', meta: { title: 'x', version: '1', designUrl: 'x', devHost: 'x', branch: 'x' } }).flatMap((f) => /\/policies\/(.+)\.xml$/.exec(f.path)?.[1] ?? []).filter((n) => !n.startsWith('AM-sf-'));
    for (const n of names) expect(by(root, 'configuration')).toContain(`<code>${n}</code>`);
  });
});

describe('publishing', () => {
  let rows: Map<string, StoredPage & { design: string }>;
  let folders: Record<string, string>;
  let store: PageStore;
  beforeEach(() => {
    mockPages.clear();
    rows = new Map();
    folders = {};
    store = {
      folder: async (a) => folders[a] ?? null,
      saveFolder: async (a, id) => ((folders[a] = id), []),
      pages: async (d, a) => [...rows].filter(([k]) => k.startsWith(`${d}|${a}|`)).map(([, v]) => v),
      ownedElsewhere: async (id, d, a, key) => [...rows].some(([k, v]) => v.page_id === id && k !== `${d}|${a}|${key}`),
      savePage: async (d, a, p) => (rows.set(`${d}|${a}|${p.page_key}`, { ...p, design: d }), []),
    } as PageStore;
  });
  const design = async (doc = customers(), id = 'd1') => publishTree(await renderDesignPages(input(doc, id), load), id, 'DESIGN', store);
  const pageOf = (t: Awaited<ReturnType<typeof design>>, key: string) => mockPages.get(t.pages.find((p) => p.key === key)!.id)!;
  /** a person saves the page */
  const edit = (id: string, change: (body: string) => string) => {
    const p = mockPages.get(id)!;
    const body = change(p.body);
    expect(body).not.toBe(p.body);
    Object.assign(p, { body, version: p.version + 1 });
  };

  it('keeps designer and developer pages in two folders', async () => {
    const d = await design();
    const v = await publishTree(await renderDeveloperPages(input(customers()), partnerConfig(), meta, load), 'd1', 'DEVELOPER', store);
    const titles = [folders.DESIGN, folders.DEVELOPER].map((id) => mockPages.get(id)!.title);
    expect(titles).toEqual(['API Design Pages', 'API Developer Pages']);
    expect(mockPages.get(d.rootPageId)!.parentId).toBe(folders.DESIGN);
    expect(mockPages.get(v.rootPageId)!.parentId).toBe(folders.DEVELOPER);
    expect(pageOf(d, 'mediation:getAccount').parentId).toBe(pageOf(d, 'mediation').id);
    expect([...d.pages, ...v.pages].every((p) => p.result === 'created')).toBe(true);
    // a second API uses the same folders
    const other = customers();
    other.info.title = 'Other API';
    await design(other, 'd2');
    expect([...mockPages.values()].filter((p) => p.title === 'API Design Pages')).toHaveLength(1);
  });

  it('writes nothing when nothing changed, also after people edited pages', async () => {
    const first = await design();
    edit(pageOf(first, 'southbound').id, (b) => b.replace(/<em>To complete: team, mailbox or channel<\/em>/, 'CRM team, #crm'));
    const versions = () => [...mockPages.values()].map((p) => p.version).join();
    const before = versions();
    const second = await design();
    expect(second.pages.every((p) => p.result === 'unchanged')).toBe(true);
    expect(versions()).toBe(before);
  });

  it('merges new content of the portal into an edited page and reports what both changed', async () => {
    const first = await design();
    const id = pageOf(first, 'northbound').id;
    edit(id, (b) => b.replace('<em>To complete: calls per second</em>', '20').replace(/(<code>GET \/accounts<\/code><\/td><td>[^<]*<\/td><td>)[^<]*/, '$1Our own summary'));
    const doc = customers();
    doc.paths['/accounts'].get.summary = 'List all accounts';
    doc.paths['/accounts'].post.summary = 'Open an account';
    const next = await design(doc);
    const p = next.pages.find((x) => x.key === 'northbound')!;
    expect(p.result).toBe('merged');
    expect(p.conflicts).toEqual([{ where: 'Resources › GET /accounts › Summary', portal: 'List all accounts', page: 'Our own summary' }]);
    const body = mockPages.get(id)!.body;
    expect(body).toContain('Spike arrest per consumer</td><td>20</td>');
    expect(body).toContain('Open an account');
    expect(body).toContain('Our own summary');
    expect(body).toContain(UPDATES_HEADING);
    // pages nobody edited are simply updated
    expect(next.pages.find((x) => x.key === 'mediation:listAccounts')!.result).toBe('updated');
    expect(mockPages.get(pageOf(next, 'mediation:listAccounts').id)!.body).not.toContain(UPDATES_HEADING);
    // the entry is there once, and the next publish has nothing to do
    expect((await design(doc)).pages.every((x) => x.result === 'unchanged')).toBe(true);
  });

  it('keeps a changed title and a moved page, and creates a deleted page again', async () => {
    const first = await design();
    const north = pageOf(first, 'northbound');
    Object.assign(north, { title: 'Consumers view', parentId: 'elsewhere', version: 2 });
    mockPages.delete(pageOf(first, 'southbound').id);
    const doc = customers();
    doc.paths['/accounts'].get.summary = 'New summary';
    const next = await design(doc);
    expect(mockPages.get(north.id)).toMatchObject({ title: 'Consumers view', parentId: 'elsewhere' });
    expect(mockPages.get(north.id)!.body).toContain('New summary');
    expect(next.pages.find((p) => p.key === 'southbound')!.result).toBe('created');
  });

  it('never touches a page it did not create', async () => {
    const root = await renderDesignPages(input(customers()), load);
    const foreign = await confluenceClient.createPage(root.title, '<p>Somebody else</p>', 'other-parent');
    await expect(design()).rejects.toThrow(/does not belong to this API/);
    expect(mockPages.get(foreign.id)!.body).toBe('<p>Somebody else</p>');
    mockPages.clear();
    folders = {};
    await design();
    // another API with the same title and version
    await expect(design(customers(), 'd2')).rejects.toThrow(/does not belong to this API/);
  });

  it('continues an interrupted first publish without losing text', async () => {
    const first = await design();
    edit(first.rootPageId, (b) => b.replace(/<em>To complete: the business process[^<]*<\/em>/, 'Selling'));
    rows.clear();
    const next = await design();
    expect(next.rootPageId).toBe(first.rootPageId);
    expect(mockPages.get(next.rootPageId)!.body).toContain('Selling');
    expect(mockPages.size).toBe(first.pages.length + 1);
  });

  it('merges again when somebody saves the page while the portal writes it', async () => {
    const first = await design();
    const id = pageOf(first, 'northbound').id;
    const doc = customers();
    doc.paths['/accounts'].get.summary = 'New summary';
    let raced = false;
    const client = {
      getPage: (i: string) => confluenceClient.getPage(i).then((p) => p && { ...p }), findByTitle: (t: string) => confluenceClient.findByTitle(t), createPage: (t: string, b: string, p?: string) => confluenceClient.createPage(t, b, p),
      updatePage: async (p: any, b: string, m: string) => {
        if (p.id === id && !raced) {
          raced = true;
          edit(id, (x) => x.replace('<em>To complete: calls per second</em>', '7'));
        }
        return confluenceClient.updatePage(p, b, m);
      },
    };
    const root = await renderDesignPages(input(doc), load);
    const next = await publishTree(root, 'd1', 'DESIGN', store, client);
    expect(next.pages.find((p) => p.key === 'northbound')!.result).toBe('merged');
    expect(mockPages.get(id)!.body).toMatch(/New summary/);
    expect(mockPages.get(id)!.body).toContain('Spike arrest per consumer</td><td>7</td>');
    const never = { ...client, updatePage: async () => { throw new PageChangedError('x'); } };
    doc.paths['/accounts'].get.summary = 'Newer summary';
    await expect(publishTree(await renderDesignPages(input(doc), load), 'd1', 'DESIGN', store, never)).rejects.toThrow(/changed at the same moment/);
  });
});

describe('templates', () => {
  it('accepts the delivered templates and names what is wrong with an edited one', async () => {
    for (const k of TEMPLATE_KEYS) expect(await templateProblem(k, defaultTemplate(k)), k).toBeUndefined();
    expect(await templateProblem('confluence.design.root', '<h2>Not closed')).toMatch(/not well-formed/);
    expect(await templateProblem('confluence.design.root', '{{#if spec}}open')).toMatch(/cannot be read/);
    expect(await templateProblem('confluence.developer.resource', '<p>{{unknownHelper 1}}</p>')).toMatch(/cannot be read/);
  });
  it('uses the target operation of the specification', () => {
    const c = designContext(orders());
    expect(c.resources.every((r) => r.target.path)).toBe(true);
    expect(designContext(customers()).resources.every((r) => r.target.path === null)).toBe(true);
  });
});
