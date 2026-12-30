/**
 * Merges a newly generated Confluence page with the page people edited since the last publish (three-way merge).
 *
 *   base   = what the portal generated at the last publish
 *   portal = what the portal generates now
 *   page   = the page as it is in Confluence now
 *
 * What people wrote always stays. A part (section → block → table row → cell) is
 *   - left as it is        when the portal's content did not change, or the page already says the same
 *   - replaced             when only the portal's content changed
 *   - left and reported    when both changed: the portal's value is listed in the section UPDATES_HEADING at the end of the page;
 *                          people compare the two and delete the entry when it is settled
 * The page is changed by replacing exact ranges of its source, so layouts, colours and comments elsewhere are not touched.
 * Comparison ignores formatting (bold, paragraphs, colours, ids) and white space – Confluence rewrites those when it saves a page.
 */
export const UPDATES_HEADING = 'Portal updates to check';

export interface MergeConflict {
  /** where on the page, e.g. "Traffic rules › Quota › Value" */
  where: string;
  portal: string;
  page: string;
}
export interface MergeResult {
  body: string;
  conflicts: MergeConflict[];
  /** the page body has to be written */
  changed: boolean;
  /** the page contains anything that is not from the portal */
  edited: boolean;
}

interface Node {
  /** element name, '#text' or '#cdata' */
  name: string;
  attrs: string;
  text: string;
  children: Node[];
  start: number;
  end: number;
  /** range between the opening and the closing tag */
  innerStart: number;
  innerEnd: number;
}

const TOKEN = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
const VOID = new Set(['br', 'hr', 'col', 'img']);

/** Storage format → tree with source ranges; null when it is not well-formed. */
export function parseStorage(src: string): Node[] | null {
  const root: Node = { name: '#root', attrs: '', text: '', children: [], start: 0, end: src.length, innerStart: 0, innerEnd: src.length };
  const stack = [root];
  const leaf = (name: string, text: string, start: number, end: number) => stack[stack.length - 1].children.push({ name, attrs: '', text, children: [], start, end, innerStart: start, innerEnd: end });
  let last = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(src); m; m = TOKEN.exec(src)) {
    if (m.index > last) leaf('#text', src.slice(last, m.index), last, m.index);
    last = TOKEN.lastIndex;
    const name = m[3]?.toLowerCase();
    if (m[1] !== undefined) leaf('#cdata', m[1], m.index, last);
    else if (!name) continue; // comment
    else if (m[2]) {
      const open = stack.pop()!;
      if (open.name !== name) return null;
      open.innerEnd = m.index;
      open.end = last;
    } else {
      const node: Node = { name, attrs: m[4], text: '', children: [], start: m.index, end: last, innerStart: last, innerEnd: last };
      stack[stack.length - 1].children.push(node);
      if (!m[5] && !VOID.has(name)) stack.push(node);
    }
  }
  if (last < src.length) leaf('#text', src.slice(last), last, src.length);
  return stack.length === 1 && !root.children.some((n) => n.name === '#text' && n.text.includes('<')) ? root.children : null;
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·', rarr: '→', larr: '←', bull: '•', times: '×' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITY[e] ?? all;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
const attr = (n: Node, key: string) => decode(new RegExp(`(?:^|\\s)${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(n.attrs)?.slice(1).find((v) => v !== undefined) ?? '');

/** elements that carry meaning besides their text; everything else is formatting */
const KEPT = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'tr', 'ul', 'ol', 'li', 'hr', 'ac:image', 'ac:task', 'ac:adf-extension']);

/** Comparable form of a piece of the page: the same for "the same content", whatever Confluence made of the markup. */
function norm(nodes: Node[]): string {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.name === '#text') return void out.push(decode(n.text));
    if (n.name === '#cdata') return void out.push(' ', n.text, ' ');
    if (n.name === 'ac:parameter') return void (attr(n, 'ac:name') === 'title' ? n.children.forEach(walk) : undefined);
    const mark =
      n.name === 'td' || n.name === 'th' ? 'cell'
        : n.name === 'a' ? `a ${attr(n, 'href')}`
          : n.name === 'ac:structured-macro' ? `macro ${attr(n, 'ac:name')}`
            : n.name.startsWith('ri:') ? `${n.name} ${n.attrs.replace(/ri:version-at-save="[^"]*"/, '').trim()}`
              : KEPT.has(n.name) ? n.name : '';
    if (mark) out.push(` ⟨${mark}⟩ `);
    else if (['p', 'br', 'div', 'pre', 'blockquote'].includes(n.name)) out.push(' ');
    n.children.forEach(walk);
    if (mark) out.push(' ⟨/⟩ ');
    else if (['p', 'div', 'pre', 'blockquote'].includes(n.name)) out.push(' ');
  };
  nodes.forEach(walk);
  return out.join('').replace(/\s+/g, ' ').trim();
}
const plain = (nodes: Node[]) => norm(nodes).replace(/⟨[^⟩]*⟩/g, ' ').replace(/\s+/g, ' ').trim();
const short = (s: string, n = 600) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Comparable form of a whole body. */
export const normalise = (body: string): string => {
  const nodes = parseStorage(body);
  return nodes ? norm(nodes) : body.replace(/\s+/g, ' ').trim();
};

interface Unit {
  key: string;
  nodes: Node[];
  norm: string;
}
interface Section extends Unit {
  title: string;
  /** without the heading */
  content: Node[];
  start: number;
  end: number;
}
const isHeading = (n: Node) => n.name === 'h1' || n.name === 'h2';
const isBlank = (n: Node) => n.name === '#text' && !decode(n.text).trim();

/** Occurrence number behind a repeated key, so that every unit has its own key. */
const unique = () => {
  const seen = new Map<string, number>();
  return (k: string) => {
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? `${k} #${n}` : k;
  };
};

/** Containers whose children are page content: the page itself or the cells of its layout. */
function containers(nodes: Node[]): Node[][] {
  if (!nodes.some((n) => n.name === 'ac:layout')) return [nodes];
  return nodes.flatMap((n) => (n.name === 'ac:layout' ? n.children.flatMap((s) => s.children.filter((c) => c.name === 'ac:layout-cell').map((c) => c.children)) : isBlank(n) ? [] : [[n]]));
}

function sectionsOf(nodes: Node[]): Section[] {
  const out: Section[] = [];
  const key = unique();
  const push = (list: Node[], title: string) => {
    while (list.length && isBlank(list[list.length - 1])) list.pop();
    while (list.length && isBlank(list[0])) list.shift();
    if (!list.length) return;
    const content = title ? list.slice(1) : list;
    out.push({ key: key(title.toLowerCase()), title, nodes: list, content, norm: norm(content), start: list[0].start, end: list[list.length - 1].end });
  };
  for (const c of containers(nodes)) {
    let current: Node[] = [];
    let title = '';
    for (const n of c) {
      if (isHeading(n) && plain([n])) {
        push(current, title);
        current = [n];
        title = plain([n]);
      } else current.push(n);
    }
    push(current, title);
  }
  return out;
}

const rowsOf = (table: Node): Node[] => table.children.flatMap((n) => (n.name === 'tr' ? [n] : ['tbody', 'thead', 'tfoot'].includes(n.name) ? n.children.filter((r) => r.name === 'tr') : []));
const cellsOf = (tr: Node) => tr.children.filter((n) => n.name === 'td' || n.name === 'th');
/** first row when all its cells are headings: the names of the columns */
const headerOf = (rows: Node[]): string[] | null => {
  const cells = rows.length ? cellsOf(rows[0]) : [];
  return cells.length > 1 && cells.every((c) => c.name === 'th') ? cells.map((c) => plain([c]).toLowerCase()) : null;
};
/** Cloud wraps a table in nothing or in a macro (excerpt, expand); only a table that is a block of its own is merged by rows. */
const kindOf = (n: Node) => (n.name === 'table' ? `table ${headerOf(rowsOf(n))?.join('|') ?? ''}` : n.name === 'ac:structured-macro' ? `macro ${attr(n, 'ac:name')}` : n.name === '#text' ? 'p' : n.name);

type Edit = { start: number; end: number; text: string };

class Merger {
  edits: Edit[] = [];
  conflicts: MergeConflict[] = [];
  constructor(private portalSrc: string) {}

  private portalText = (nodes: Node[]) => (nodes.length ? this.portalSrc.slice(nodes[0].start, nodes[nodes.length - 1].end) : '');
  private replace(target: Node[], source: Node[]) {
    this.edits.push({ start: target[0].start, end: target[target.length - 1].end, text: this.portalText(source) });
  }
  private insert(at: number, text: string) {
    this.edits.push({ start: at, end: at, text });
  }
  private conflict(where: string[], portal: Node[], page: Node[] | null) {
    this.conflicts.push({ where: where.filter(Boolean).join(' › '), portal: short(plain(portal)) || '(empty)', page: page ? short(plain(page)) || '(empty)' : '(removed)' });
  }

  sections(base: Section[], portal: Section[], page: Section[], end: number) {
    const inBase = new Map(base.map((s) => [s.key, s]));
    const inPage = new Map(page.map((s) => [s.key, s]));
    const inPortal = new Set(portal.map((s) => s.key));
    let at: number | undefined; // end of the page's section before the one looked at
    for (const s of portal) {
      const b = inBase.get(s.key);
      const p = inPage.get(s.key);
      if (p) {
        if (p.norm !== s.norm && b?.norm !== s.norm) {
          if (p.norm === b?.norm) this.replace(p.nodes, s.nodes);
          else this.blocks(b?.content ?? [], s.content, p, s.title);
        }
        at = p.end;
      } else if (!b) {
        // new from the portal: behind its predecessor, in front of the first section when it has none
        const text = this.portalText(s.nodes);
        if (at !== undefined) this.insert(at, `\n${text}`);
        else this.insert(page[0]?.start ?? end, `${text}\n`);
      } else if (b.norm !== s.norm) this.conflict([s.title || 'Introduction'], s.content, null);
    }
    for (const b of base) {
      const p = inPage.get(b.key);
      if (!inPortal.has(b.key) && p && p.norm === b.norm) this.edits.push({ start: p.start, end: p.end, text: '' });
    }
  }

  /** Pairs the units of two versions: the same content first, then the same kind in order of appearance. */
  private pair(a: Unit[], b: Unit[]): Map<Unit, Unit> {
    const out = new Map<Unit, Unit>();
    const free = new Set(b);
    const take = (x: Unit, test: (y: Unit) => boolean) => {
      for (const y of free)
        if (test(y)) {
          out.set(x, y);
          free.delete(y);
          return;
        }
    };
    for (const x of a) take(x, (y) => y.norm === x.norm);
    for (const x of a) if (!out.has(x)) take(x, (y) => y.key === x.key);
    // a table whose columns changed, a paragraph that became a list …: the only one left on both sides
    const restA = a.filter((x) => !out.has(x));
    if (restA.length === 1 && free.size === 1 && restA[0].key.split(' ')[0] === [...free][0].key.split(' ')[0]) out.set(restA[0], [...free][0]);
    return out;
  }

  private blocks(base: Node[], portal: Node[], page: Section, title: string) {
    const units = (nodes: Node[]): Unit[] => nodes.filter((n) => !isBlank(n)).map((n) => ({ key: kindOf(n), nodes: [n], norm: norm([n]) })).filter((u) => u.norm);
    const [b, p, m] = [units(base), units(portal), units(page.content)];
    const baseOf = new Map([...this.pair(b, p)].map(([x, y]) => [y, x]));
    const pageOf = this.pair(b, m);
    const used = new Set(pageOf.values());
    let at = page.title ? page.nodes[0].end : page.start;
    for (const u of p) {
      const from = baseOf.get(u);
      const mine = from ? pageOf.get(from) : m.find((x) => !used.has(x) && (x.norm === u.norm || (x.key === u.key && x.key !== 'p')));
      if (mine) used.add(mine);
      if (mine && mine.norm !== u.norm && from?.norm !== u.norm) {
        if (from && mine.norm === from.norm) this.replace(mine.nodes, u.nodes);
        else if (mine.nodes[0].name === 'table' && u.nodes[0].name === 'table') this.table(from?.nodes[0], u.nodes[0], mine.nodes[0], title);
        else this.conflict([title || 'Introduction'], u.nodes, mine.nodes);
      } else if (!mine && !from) this.insert(at, `\n${this.portalText(u.nodes)}`);
      else if (!mine && from!.norm !== u.norm) this.conflict([title || 'Introduction'], u.nodes, null);
      if (mine) at = mine.nodes[0].end;
    }
    const kept = new Set(baseOf.values());
    for (const u of b) {
      const mine = pageOf.get(u);
      if (!kept.has(u) && mine && mine.norm === u.norm) this.edits.push({ start: mine.nodes[0].start, end: mine.nodes[0].end, text: '' });
    }
  }

  private table(base: Node | undefined, portal: Node, page: Node, title: string) {
    const read = (t?: Node) => {
      const rows = t ? rowsOf(t) : [];
      const header = headerOf(rows);
      const key = unique();
      return { header, rows: (header ? rows.slice(1) : rows).map((r) => ({ node: r, key: key(plain(cellsOf(r).slice(0, 1)).toLowerCase()), norm: norm([r]) })), all: rows };
    };
    const [b, p, m] = [read(base), read(portal), read(page)];
    const same = (x: string[] | null, y: string[] | null) => (x?.join('|') ?? '') === (y?.join('|') ?? '');
    if (base && !same(b.header, p.header)) return this.conflict([title, 'the table has other columns now'], [portal], [page]);
    /** cell of the page for column i of the portal: by column name, so moved and added columns do not matter */
    const column = (i: number) => (p.header && m.header ? m.header.indexOf(p.header[i]) : i);
    const bRows = new Map(b.rows.map((r) => [r.key, r]));
    const mRows = new Map(m.rows.map((r) => [r.key, r]));
    let at = m.all[0] && m.header ? m.all[0].end : undefined;
    for (const r of p.rows) {
      const from = bRows.get(r.key);
      const mine = mRows.get(r.key);
      const cells = cellsOf(r.node);
      const name = plain(cells.slice(0, 1));
      if (mine) {
        const mc = cellsOf(mine.node);
        const bc = from ? cellsOf(from.node) : [];
        cells.forEach((c, i) => {
          const mineCell = mc[column(i)];
          const now = norm(c.children);
          const was = bc[i] ? norm(bc[i].children) : undefined;
          if (!mineCell || i === 0 || now === was) return;
          const theirs = norm(mineCell.children);
          if (theirs === now) return;
          if (theirs === was || (!was && !theirs)) this.edits.push({ start: mineCell.innerStart, end: mineCell.innerEnd, text: this.portalSrc.slice(c.innerStart, c.innerEnd) });
          else this.conflict([title, name, p.header?.[i] ? plain([cellsOf(p.all[0])[i]]) : ''], c.children, mineCell.children);
        });
        at = mine.node.end;
      } else if (!from) {
        const text =
          p.header && m.header && !same(p.header, m.header)
            ? `<tr>${m.header.map((h) => { const c = cells[p.header!.indexOf(h)]; return c ? this.portalText([c]) : '<td></td>'; }).join('')}</tr>`
            : this.portalText([r.node]);
        const first = m.all[0];
        if (at !== undefined) this.insert(at, `\n${text}`);
        else if (first) this.insert(first.start, `${text}\n`);
      } else if (from.norm !== r.norm) this.conflict([title, name], [r.node], null);
    }
    const keys = new Set(p.rows.map((r) => r.key));
    for (const r of b.rows) {
      const mine = mRows.get(r.key);
      if (!keys.has(r.key) && mine && mine.norm === r.norm) this.edits.push({ start: mine.node.start, end: mine.node.end, text: '' });
    }
  }
}

const apply = (src: string, edits: Edit[]) => {
  let out = src;
  // from the end; at the same position a later insertion stays behind an earlier one
  const ordered = edits.map((e, i) => ({ ...e, i })).sort((a, b) => b.start - a.start || b.end - a.end || b.i - a.i);
  for (const e of ordered) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
};

export const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const updateRow = (c: MergeConflict) => `<tr><td>${escapeXml(c.where)}</td><td>${escapeXml(c.portal)}</td><td>${escapeXml(c.page)}</td></tr>`;
const updatesSection = (rows: string) => `<h2>${UPDATES_HEADING}</h2>
<p>The API developer portal has new content for these places, but they were also changed on this page. The page was kept. Take over what is right, then delete the entry.</p>
<table><tbody>
<tr><th>Place</th><th>Content of the portal</th><th>Content of the page at that time</th></tr>
${rows}
</tbody></table>`;

/** Lists the conflicts at the end of the page; an entry for the same place is replaced. */
function listConflicts(body: string, conflicts: MergeConflict[]): string {
  if (!conflicts.length) return body;
  const nodes = parseStorage(body)!;
  const section = sectionsOf(nodes).find((s) => s.key === UPDATES_HEADING.toLowerCase());
  const table = section?.content.find((n) => n.name === 'table');
  const rows = conflicts.map(updateRow).join('\n');
  if (!section) {
    const last = nodes.filter((n) => !isBlank(n)).pop();
    // a page with a layout takes content only inside its cells: the last cell
    const cell = last?.name === 'ac:layout' ? last.children.flatMap((s) => s.children.filter((c) => c.name === 'ac:layout-cell')).pop() : undefined;
    const at = cell ? cell.innerEnd : body.length;
    return `${body.slice(0, at)}\n${updatesSection(rows)}${body.slice(at)}`;
  }
  if (!table) return apply(body, [{ start: section.start, end: section.end, text: updatesSection(rows) }]);
  const places = new Set(conflicts.map((c) => c.where.toLowerCase()));
  const old = rowsOf(table);
  const edits: Edit[] = old.slice(1).filter((r) => places.has(plain(cellsOf(r).slice(0, 1)).toLowerCase())).map((r) => ({ start: r.start, end: r.end, text: '' }));
  const lastRow = old[old.length - 1];
  return apply(body, lastRow ? [...edits, { start: lastRow.end, end: lastRow.end, text: `\n${rows}` }] : [{ start: section.start, end: section.end, text: updatesSection(rows) }]);
}

/** base = null: the portal does not know what it generated before – nothing on the page is replaced, missing sections are added. */
export function mergePage(base: string | null, portal: string, page: string): MergeResult {
  const [p, m] = [parseStorage(portal), parseStorage(page)];
  const b = base === null ? [] : parseStorage(base);
  if (!p) throw new Error('The generated page is not well-formed');
  if (!m || !b) {
    const same = base !== null && normalise(base) === normalise(portal);
    return { body: page, conflicts: same ? [] : [{ where: 'Whole page', portal: 'The portal generated new content', page: 'The page could not be read, so it was not changed' }], changed: false, edited: true };
  }
  const own = (s: Section) => s.key !== UPDATES_HEADING.toLowerCase();
  const mine = sectionsOf(m);
  const theirs = sectionsOf(p);
  const merger = new Merger(portal);
  // unknown origin: sections the page has are people's, also when they differ from the portal's
  if (base === null) merger.sections(theirs.filter((s) => mine.some((x) => x.key === s.key)), theirs, mine.filter(own), page.length);
  else merger.sections(sectionsOf(b), theirs, mine.filter(own), page.length);
  const merged = apply(page, merger.edits);
  // replacing ranges of a well-formed page by well-formed parts keeps it well-formed; never write a page that is not
  if (!parseStorage(merged)) return { body: page, conflicts: [{ where: 'Whole page', portal: 'The portal generated new content', page: 'It could not be merged, so the page was not changed' }], changed: false, edited: true };
  const body = listConflicts(merged, merger.conflicts);
  return { body, conflicts: merger.conflicts, changed: body !== page, edited: normalise(body) !== normalise(portal) };
}
