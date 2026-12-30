/**
 * Confluence pages of an API, in two folders:
 *   DESIGN      northbound, mediation (one page per resource) and southbound as agreed. Published by the designer after the
 *               approval; the designer completes them in Confluence, the developers build the proxy from them.
 *   DEVELOPER   what was built: steps, policies, shared flows, configuration. Published with every deployment to development.
 */
import { createHash } from 'node:crypto';
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { bodyProblem, defaultTemplate, loadTemplate, previewHtml, renderTemplate, TEMPLATE_KEYS, type Area, type TemplateKey } from './confluence.templates';
import { designContext, developerContext, type DeveloperMeta } from './confluence.context';
import { publishTree, type RenderedPage } from './confluence.publish';
import { confluenceRepo } from './confluence.repository';

export interface DesignInput {
  id: string;
  title: string;
  version: string;
  spec_json: any;
  designUrl: string;
}
type Loader = (key: TemplateKey) => Promise<string>;

const TITLE_MAX = 255;
/** Confluence titles are unique in a space and at most 255 characters long. */
const titled = (spec: { title: string; majorVersion: string; version: string }, set: string) => (section?: string) => {
  const end = ` ${spec.majorVersion} (${spec.version}) - ${set}`;
  const text = `${spec.title}${end}${section ? ` - ${section}` : ''}`;
  // shortened titles stay different from each other
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 11)}… ${createHash('sha256').update(text).digest('hex').slice(0, 8)}` : text;
};

export async function renderDesignPages(d: DesignInput, load: Loader = loadTemplate): Promise<RenderedPage> {
  const ctx = { ...designContext(d.spec_json), designUrl: d.designUrl };
  const [root, nb, med, res, sb] = await Promise.all((['root', 'northbound', 'mediation', 'resource', 'southbound'] as const).map((k) => load(`confluence.design.${k}`)));
  const title = titled(ctx.spec, 'Design');
  const page = (key: string, label: string, body: string, children?: RenderedPage[]): RenderedPage => ({ key, label, title: title(key === 'root' ? undefined : label), body, ...(children ? { children } : {}) });
  return page('root', 'Overview', renderTemplate(root, ctx), [
    page('northbound', 'Northbound', renderTemplate(nb, ctx)),
    page('mediation', 'Mediation', renderTemplate(med, ctx), ctx.resources.map((r) => ({ ...page(`mediation:${r.operationId}`, `Mediation - ${r.verb} ${r.path}`, renderTemplate(res, { ...ctx, r })) }))),
    page('southbound', 'Southbound', renderTemplate(sb, ctx)),
  ]);
}

export async function renderDeveloperPages(d: DesignInput, dev: DevRequestConfig, meta: DeveloperMeta, load: Loader = loadTemplate): Promise<RenderedPage> {
  const ctx = developerContext(d.spec_json, dev, meta, d);
  const [root, nb, med, res, sb, conf] = await Promise.all((['root', 'northbound', 'mediation', 'resource', 'southbound', 'configuration'] as const).map((k) => load(`confluence.developer.${k}`)));
  const title = titled(ctx.spec, 'Development');
  const page = (key: string, label: string, body: string, children?: RenderedPage[]): RenderedPage => ({ key, label, title: title(key === 'root' ? undefined : label), body, ...(children ? { children } : {}) });
  return page('root', 'Overview', renderTemplate(root, ctx), [
    page('northbound', 'Northbound', renderTemplate(nb, ctx)),
    page('mediation', 'Mediation', renderTemplate(med, ctx), ctx.resources.map((r) => page(`mediation:${r.operationId}`, `Mediation - ${r.verb} ${r.path}`, renderTemplate(res, { ...ctx, r })))),
    page('southbound', 'Southbound', renderTemplate(sb, ctx)),
    page('configuration', 'Shared flows and configuration', renderTemplate(conf, ctx)),
  ]);
}

const flat = (p: RenderedPage): RenderedPage[] => [p, ...(p.children ?? []).flatMap(flat)];

export const confluenceService = {
  /** The pages as the portal generates them now, as HTML for the portal (without what people changed in Confluence). */
  preview: (root: RenderedPage) => flat(root).map((p) => ({ key: p.key, label: p.label, title: p.title, html: previewHtml(p.body, (p.children ?? []).map((c) => c.label)) })),

  publishDesign: async (d: DesignInput) => publishTree(await renderDesignPages(d), d.id, 'DESIGN', confluenceRepo),
  publishDeveloper: async (d: DesignInput, dev: DevRequestConfig, meta: DeveloperMeta) => publishTree(await renderDeveloperPages(d, dev, meta), d.id, 'DEVELOPER', confluenceRepo),
};

/** Why a template cannot be saved: it is rendered with a small sample API, and the result has to be a valid page. */
export async function templateProblem(key: TemplateKey, content: string): Promise<string | undefined> {
  const { SAMPLE_SPEC, sampleDevRequest } = await import('./confluence.sample');
  const load: Loader = async (k) => (k === key ? content : defaultTemplate(k));
  const d: DesignInput = { id: 'sample', title: 'Sample', version: '1.0.0', spec_json: SAMPLE_SPEC, designUrl: 'https://portal.example.com' };
  try {
    const root = key.startsWith('confluence.design.')
      ? await renderDesignPages(d, load)
      : await renderDeveloperPages(d, sampleDevRequest(), { environment: 'dev', branch: 'portal/sample-v1', designUrl: d.designUrl, requestUrl: d.designUrl }, load);
    return flat(root).map((p) => bodyProblem(p.body)).find(Boolean);
  } catch (e: any) {
    return `The template cannot be read: ${String(e?.message ?? e).split('\n').slice(0, 4).join(' ')}`;
  }
}
export { TEMPLATE_KEYS, loadTemplate, type Area, type TemplateKey };
