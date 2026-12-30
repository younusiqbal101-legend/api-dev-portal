/** Three-way merge of Confluence pages: what people wrote stays, the portal updates everything they did not touch. */
import { describe, expect, it } from 'vitest';
import { mergePage, normalise, parseStorage, UPDATES_HEADING } from '../src/modules/confluence/confluence.merge';

const table = (rows: string[][], header = ['Rule', 'Value', 'Notes']) =>
  `<table><tbody>\n<tr>${header.map((h) => `<th>${h}</th>`).join('')}</tr>\n${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n')}\n</tbody></table>`;
const page = (o: { intro?: string; rules?: string[][]; extra?: string; end?: string } = {}) =>
  `<p>${o.intro ?? 'Design of the API.'}</p>\n<h2>1. Traffic</h2>\n<p>Limits per consumer.</p>\n${table(o.rules ?? [['Spike arrest', '<em>To complete</em>', ''], ['Quota', '<em>To complete</em>', '']])}\n${o.extra ?? ''}<h2>2. Errors</h2>\n<p>${o.end ?? 'Standard error.'}</p>`;
/** what Confluence Cloud makes of a page when somebody saves it in the editor */
const cloud = (s: string) =>
  s.replace(/<table>/g, '<table data-layout="default" ac:local-id="a1"><colgroup><col style="width: 200.0px;" /><col /><col /></colgroup>')
    .replace(/<(td|th)>([\s\S]*?)<\/\1>/g, (_a, t, c) => `<${t}><p local-id="x">${c}</p></${t}>`).replace(/<h2>/g, '<h2 local-id="h">').replace(/\n/g, '');

describe('storage format', () => {
  it('reads elements, macros and CDATA with their ranges', () => {
    const src = '<h1>A &amp; B</h1><ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[{"a":"<b>"}]]></ac:plain-text-body></ac:structured-macro><p>x<br/>y</p>';
    const n = parseStorage(src)!;
    expect(n.map((x) => src.slice(x.start, x.end)).join('')).toBe(src);
    expect(normalise(src)).toContain('A & B');
    expect(normalise(src)).toContain('{"a":"<b>"}');
    expect(parseStorage('<p><b>x</p></b>')).toBeNull();
    expect(parseStorage('<p>open')).toBeNull();
  });
  it('sees the same content in the markup of the portal and of the Confluence editor', () => {
    expect(normalise(cloud(page()))).toBe(normalise(page()));
    expect(normalise('<p>a&nbsp;<strong>b</strong></p>')).toBe(normalise('<p>a b</p>'));
    expect(normalise('<p><a href="https://x">b</a></p>')).not.toBe(normalise('<p><a href="https://y">b</a></p>'));
  });
});

describe('merge', () => {
  it('changes nothing when neither side has something new', () => {
    for (const p of [page(), cloud(page()), cloud(page({ end: 'Edited by Dana.' }))]) {
      const r = mergePage(page(), page(), p);
      expect(r).toMatchObject({ body: p, conflicts: [], changed: false });
    }
    expect(mergePage(page(), page(), cloud(page())).edited).toBe(false);
    expect(mergePage(page(), page(), cloud(page({ end: 'Edited by Dana.' }))).edited).toBe(true);
  });

  it("updates the portal's parts and keeps what people filled in – in the same table", () => {
    const mine = cloud(page({ rules: [['Spike arrest', '20 per second', 'agreed with Sales'], ['Quota', '<em>To complete</em>', '']] }));
    const next = page({ intro: 'Design of the Orders API.', rules: [['Spike arrest', '<em>To complete</em>', ''], ['Quota', '1,000 per minute', ''], ['Backend protection', '50 per second', '']] });
    const r = mergePage(page(), next, mine);
    expect(r.conflicts).toEqual([]);
    expect(normalise(r.body)).toBe(normalise(page({ intro: 'Design of the Orders API.', rules: [['Spike arrest', '20 per second', 'agreed with Sales'], ['Quota', '1,000 per minute', ''], ['Backend protection', '50 per second', '']] })));
    expect(r.body).toContain('ac:local-id="a1"');
  });

  it('keeps the value of the page when both changed and lists the one of the portal once', () => {
    const mine = page({ rules: [['Spike arrest', '20 per second', ''], ['Quota', '<em>To complete</em>', '']], end: 'Our own text.' });
    const next = page({ rules: [['Spike arrest', '30ps &amp; more', ''], ['Quota', '<em>To complete</em>', '']], end: 'Standard error with details.' });
    const r = mergePage(page(), next, mine);
    expect(r.conflicts).toEqual([
      { where: '1. Traffic › Spike arrest › Value', portal: '30ps & more', page: '20 per second' },
      { where: '2. Errors', portal: 'Standard error with details.', page: 'Our own text.' },
    ]);
    expect(r.body.startsWith(mine)).toBe(true);
    expect(r.body).toContain(`<h2>${UPDATES_HEADING}</h2>`);
    expect(r.body).toContain('30ps &amp; more');
    // publishing the same again adds nothing
    expect(mergePage(next, next, r.body)).toMatchObject({ body: r.body, changed: false, conflicts: [] });
    // the portal changes again: the entry is replaced, not repeated
    const later = page({ rules: [['Spike arrest', '40ps', ''], ['Quota', '<em>To complete</em>', '']], end: 'Standard error with details.' });
    const r2 = mergePage(next, later, r.body);
    expect(r2.body.match(/<td>1\. Traffic › Spike arrest › Value<\/td>/g)).toHaveLength(1);
    expect(r2.body).toContain('<td>40ps</td>');
    expect(r2.body).toContain('Our own text.</td>');
    expect(r2.body.match(new RegExp(UPDATES_HEADING, 'g'))).toHaveLength(1);
  });

  it('adds new sections in their place and removes only the ones nobody touched', () => {
    const mine = page().replace('<h2>2. Errors</h2>', '<h2>Meeting notes</h2><p>Decided on Monday.</p><h2>2. Errors</h2>');
    const next = page({ extra: '<h2>1b. Security</h2>\n<p>OAuth.</p>\n' });
    const r = mergePage(page(), next, mine);
    const order = ['1. Traffic', '1b. Security', 'Meeting notes', '2. Errors'].map((h) => r.body.indexOf(`<h2>${h}</h2>`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const back = mergePage(next, page(), r.body);
    expect(back.body).not.toContain('1b. Security');
    expect(back.body).toContain('Meeting notes');
    const touched = mergePage(next, page(), r.body.replace('OAuth.', 'OAuth and mTLS.'));
    expect(touched.body).toContain('OAuth and mTLS.');
  });

  it('respects what people removed and tells them when the portal changes it', () => {
    const without = page().replace(/<h2>2\. Errors[\s\S]*$/, '');
    expect(mergePage(page(), page(), without)).toMatchObject({ body: without, changed: false });
    const r = mergePage(page(), page({ end: 'New.' }), without);
    expect(r.conflicts).toEqual([{ where: '2. Errors', portal: 'New.', page: '(removed)' }]);
    const row = mergePage(page(), page(), page({ rules: [['Quota', 'x', '']] }));
    expect(row.body).not.toContain('Spike arrest');
  });

  it('copes with added, moved and removed columns', () => {
    const mine = page().replace(/<table>[\s\S]*<\/table>/, table([['Spike arrest', 'Ann', '', '<em>To complete</em>'], ['Quota', 'Ben', 'busy at noon', '<em>To complete</em>']], ['Rule', 'Owner', 'Notes', 'Value']));
    const r = mergePage(page(), page({ rules: [['Spike arrest', '30ps', ''], ['Quota', '<em>To complete</em>', ''], ['Backend', '50ps', 'n']] }), mine);
    expect(r.conflicts).toEqual([]);
    expect(normalise(r.body)).toContain(normalise(table([['Spike arrest', 'Ann', '', '30ps'], ['Quota', 'Ben', 'busy at noon', '<em>To complete</em>'], ['Backend', '', 'n', '50ps']], ['Rule', 'Owner', 'Notes', 'Value'])));
  });

  it('works inside page layouts and keeps them', () => {
    const [a, b] = page().split('<h2>2. Errors</h2>');
    const mine = `<ac:layout><ac:layout-section ac:type="two_equal"><ac:layout-cell>${a}</ac:layout-cell><ac:layout-cell><h2>2. Errors</h2>${b}</ac:layout-cell></ac:layout-section></ac:layout>`;
    const r = mergePage(page(), page({ end: 'New text.' }), mine);
    expect(r.body).toBe(mine.replace('Standard error.', 'New text.'));
    const c = mergePage(page(), page({ end: 'New text.' }), mine.replace('Standard error.', 'Mine.'));
    expect(c.body.endsWith('</ac:layout-cell></ac:layout-section></ac:layout>')).toBe(true);
    expect(c.body).toContain(UPDATES_HEADING);
  });

  it('replaces samples and lists only when nobody changed them', () => {
    const code = (t: string) => `<h2>Sample</h2><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">json</ac:parameter><ac:plain-text-body><![CDATA[${t}]]></ac:plain-text-body></ac:structured-macro>`;
    const saved = code('{"a":1}').replace('ac:name="code"', 'ac:name="code" ac:schema-version="1" ac:macro-id="9"').replace('<ac:plain', '<ac:parameter ac:name="breakoutMode">wide</ac:parameter><ac:plain');
    expect(mergePage(code('{"a":1}'), code('{"a":2}'), saved).body).toContain('{"a":2}');
    const r = mergePage(code('{"a":1}'), code('{"a":2}'), code('{"mine":true}'));
    expect(r.body).toContain('{"mine":true}');
    expect(r.conflicts).toEqual([{ where: 'Sample', portal: '{"a":2}', page: '{"mine":true}' }]);
  });

  it('never replaces content of unknown origin and never writes a broken page', () => {
    const r = mergePage(null, page({ extra: '<h2>1b. Security</h2>\n<p>OAuth.</p>\n' }), '<h2>1. Traffic</h2><p>Ours.</p>');
    expect(r.body).toMatch(/^<p>Design of the API\.<\/p>\n<h2>1\. Traffic<\/h2><p>Ours\.<\/p>\n<h2>1b\. Security/);
    const broken = '<p>half <b>open</p>';
    expect(mergePage(page(), page({ end: 'New.' }), broken)).toMatchObject({ body: broken, changed: false, conflicts: [{ where: 'Whole page' }] });
    expect(mergePage(page(), page(), broken).conflicts).toEqual([]);
    expect(() => mergePage(page(), '<p>x', page())).toThrow(/not well-formed/);
  });

  it('answers quickly for a large page', () => {
    const rows = Array.from({ length: 1500 }, (_, i) => [`field${i}`, 'string', '']);
    const next = rows.map((r, i) => (i % 2 ? r : [r[0], 'integer', '']));
    const mine = rows.map((r, i) => (i % 3 ? r : [r[0], r[1], `mapped ${i}`]));
    const t = Date.now();
    const r = mergePage(page({ rules: rows }), page({ rules: next }), cloud(page({ rules: mine })));
    expect(Date.now() - t).toBeLessThan(3000);
    expect(r.conflicts).toEqual([]);
    expect(normalise(r.body)).toBe(normalise(page({ rules: rows.map((x, i) => [x[0], i % 2 ? 'string' : 'integer', i % 3 ? '' : `mapped ${i}`]) })));
  });
});
