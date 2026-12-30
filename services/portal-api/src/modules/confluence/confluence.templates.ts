/**
 * Handlebars templates of the Confluence pages (storage format). Two sets: the designer's pages (what was agreed) and the
 * developer's pages (what was built). Governance edits them under Administration → Doc Templates; the edited text is in the
 * database, the delivered one in /templates/confluence/<set>/<page>.hbs.
 */
import fs from 'node:fs';
import path from 'node:path';
import Handlebars from 'handlebars';
import { config } from '../../config';
import { queryOne } from '../../db/pool';
import { escapeXml, parseStorage } from './confluence.merge';

export const AREAS = ['DESIGN', 'DEVELOPER'] as const;
export type Area = (typeof AREAS)[number];

export const TEMPLATE_KEYS = [
  'confluence.design.root', 'confluence.design.northbound', 'confluence.design.mediation', 'confluence.design.resource', 'confluence.design.southbound',
  'confluence.developer.root', 'confluence.developer.northbound', 'confluence.developer.mediation', 'confluence.developer.resource', 'confluence.developer.southbound', 'confluence.developer.configuration',
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

const hb = Handlebars.create();
const safe = (s: string) => new hb.SafeString(s);
hb.registerHelper('eq', (a: unknown, b: unknown) => a === b);
hb.registerHelper('or', (a: unknown, b: unknown) => a || b);
hb.registerHelper('inc', (n: number) => n + 1);
hb.registerHelper('join', (arr: unknown, sep: unknown) => (Array.isArray(arr) ? arr.join(typeof sep === 'string' ? sep : ', ') : ''));
export const FILL = 'To complete:';
const fill = (hint: unknown) => `<em>${FILL} ${escapeXml(String(hint))}</em>`;
/** a place people complete in Confluence */
hb.registerHelper('fill', (hint: unknown) => safe(fill(hint)));
/** the value, or the place to complete when the portal does not know it */
hb.registerHelper('valueOr', (v: unknown, hint: unknown) => (v === undefined || v === null || v === '' ? safe(fill(hint)) : v));
hb.registerHelper('yesNo', (v: unknown) => (v ? 'yes' : 'no'));
/** a code block; objects are written as JSON */
hb.registerHelper('code', (v: unknown, language: unknown) => {
  const text = typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? '';
  return safe(
    `<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">${escapeXml(typeof language === 'string' ? language : 'json')}</ac:parameter>` +
      `<ac:plain-text-body><![CDATA[${text.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]></ac:plain-text-body></ac:structured-macro>`,
  );
});

const fileOf = (key: TemplateKey) => {
  const [, set, page] = key.split('.');
  return path.join(config.templatesDir, 'confluence', set, `${page}.hbs`);
};
export const defaultTemplate = (key: TemplateKey) => fs.readFileSync(fileOf(key), 'utf8');

/** Template precedence: database (edited by governance) → file. */
export async function loadTemplate(key: TemplateKey): Promise<string> {
  const row = await queryOne<{ content: string }>('SELECT content FROM doc_templates WHERE key=$1', [key]);
  return row ? row.content : defaultTemplate(key);
}

/** Renders one page; characters XML does not allow are removed. */
export function renderTemplate(content: string, context: unknown): string {
  // eslint-disable-next-line no-control-regex
  return hb.compile(content)(context).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').trim();
}

/** Why a page body cannot be published; undefined when it can. */
export const bodyProblem = (body: string): string | undefined =>
  parseStorage(body) ? undefined : 'The page is not well-formed: every element must be closed in the right order, and "&" and "<" in texts are written &amp; and &lt;';

/** The page as plain HTML for the preview in the portal: a browser does not know Confluence's macros and hides CDATA. */
export function previewHtml(body: string, children: string[] = []): string {
  return body
    .replace(/<ac:structured-macro ac:name="code">[\s\S]*?<ac:plain-text-body>((?:<!\[CDATA\[[\s\S]*?\]\]>)+)<\/ac:plain-text-body><\/ac:structured-macro>/g, (_a, cdata: string) => `<pre>${escapeXml([...cdata.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((m) => m[1]).join(''))}</pre>`)
    .replace(/<ac:structured-macro ac:name="children">[\s\S]*?<\/ac:structured-macro>|<ac:structured-macro ac:name="children"\s*\/>/g, () => (children.length ? `<ul>${children.map((c) => `<li>${escapeXml(c)}</li>`).join('')}</ul>` : ''))
    .replace(/<ac:structured-macro[^>]*>|<\/ac:structured-macro>/g, (m) => (m.startsWith('</') ? '</blockquote>' : '<blockquote>'))
    .replace(/<ac:parameter[^>]*>[\s\S]*?<\/ac:parameter>/g, '')
    .replace(/<\/?(?:ac|ri):[^>]*>/g, '');
}
