import { responseText } from '../targetresponse/targetresponse.standard';
import fs from 'node:fs';
import path from 'node:path';
import Handlebars from 'handlebars';
import { config } from '../../config';
import { queryOne } from '../../db/pool';
import { confluenceClient, PageRef } from '../../integrations/confluence/confluence.client';
import type { SpecSummary } from '../designs/specParser';
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { buildFlowPlan, defaultConfigForDesign } from '../generator/flowPlan';
import { backendUrl, resourceTargets, usedTargetServers } from '../generator/targets';
import { proxyLimitsFromRequest } from '../traffic/traffic.request';
import { fmtQuota, type LimitSpec } from '../traffic/traffic.limits';

export const TEMPLATE_KEYS = ['confluence.northbound', 'confluence.mediation', 'confluence.southbound', 'confluence.root'] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

const hb = Handlebars.create();
hb.registerHelper('eq', (a: unknown, b: unknown) => a === b);
hb.registerHelper('join', (arr: unknown, sep: unknown) => (Array.isArray(arr) ? arr.join(typeof sep === 'string' ? sep : ', ') : ''));
hb.registerHelper('inc', (n: number) => n + 1);
hb.registerHelper('or', (a: unknown, b: unknown) => a || b);

/** Template precedence: DB (edited by governance in Admin > Templates) -> file in /templates/confluence. */
export async function loadTemplate(key: TemplateKey): Promise<string> {
  const row = await queryOne<{ content: string }>('SELECT content FROM doc_templates WHERE key=$1', [key]);
  if (row) return row.content;
  return fs.readFileSync(path.join(config.templatesDir, 'confluence', `${key.split('.')[1]}.hbs`), 'utf8');
}

export interface RenderedPage {
  key: string;
  title: string;
  body: string;
  children?: RenderedPage[];
}

/** F4: "1,000 / minute · 20ps" */
const limitText = (l?: LimitSpec) => (l ? [l.quota ? fmtQuota(l.quota) : '', l.spike ?? ''].filter(Boolean).join(' · ') : '');

/** Southbound routing and F4 limits of a development request, ready for the templates. */
function routingContext(dev?: DevRequestConfig) {
  if (!dev) return { routes: null, targetServers: null, trafficLimits: null, defaultResponse: null };
  const doc = proxyLimitsFromRequest(dev);
  return {
    routes: resourceTargets(dev).map((t) => ({ ...t, url: backendUrl(t), responseRules: responseText(t.response) })),
    defaultResponse: responseText(dev.target.response),
    targetServers: usedTargetServers(dev),
    trafficLimits: dev.frameworks.traffic
      ? {
          tier: dev.traffic.tier,
          productQuota: fmtQuota({ limit: dev.traffic.quota.limit, interval: dev.traffic.quota.interval, unit: dev.traffic.quota.timeUnit }),
          productSpike: dev.traffic.productSpike,
          backendSpike: doc.backend?.spike,
          proxyDefault: limitText(doc.proxy?.default),
          proxyCeiling: limitText(doc.proxy?.ceiling),
          resources: Object.fromEntries(Object.entries(doc.resources ?? {}).map(([op, r]) => [op, { default: limitText(r.default), ceiling: limitText(r.ceiling), heavy: !!r.heavy }])),
        }
      : null,
  };
}

function buildContext(spec: SpecSummary, dev?: DevRequestConfig) {
  const cfg = dev ?? { ...defaultConfigForDesign(spec.consumerType), proxyName: undefined, product: undefined, consumers: [], kvms: [] };
  const plan = buildFlowPlan(cfg as DevRequestConfig);
  const host = config.apigee.hostnames.dev;
  return {
    spec,
    dev,
    isDraft: !dev,
    gatewayUrl: `https://${host}${dev?.basePath ?? spec.basePath}`,
    security: cfg.security,
    traffic: cfg.traffic,
    cors: cfg.cors,
    ipAllowlist: cfg.ipAllowlist,
    target: dev?.target,
    backend: spec.backend,
    ...routingContext(dev),
    plan,
    generatedAt: new Date().toISOString(),
    standardErrors: [
      { code: '400', meaning: 'Request validation failed (OASValidation / threat protection)' },
      { code: '401', meaning: 'Missing / invalid credentials or token' },
      { code: '403', meaning: 'Valid credentials but not allowed (scope, IP allowlist, certificate mismatch)' },
      { code: '404', meaning: 'Resource not found / no matching flow' },
      { code: '429', meaning: 'Spike arrest or quota exceeded' },
      { code: '500', meaning: 'Unexpected gateway error' },
      { code: '502/503/504', meaning: 'Backend unavailable or timed out' },
    ],
  };
}

const pageTitle = (spec: SpecSummary, section: string) => `${spec.title} ${spec.majorVersion} (${spec.version}) - ${section}`;

export const confluenceService = {
  /** Renders all pages: root, Northbound, Mediation (+ one child page per resource) and Southbound. */
  async renderDesignPages(spec: SpecSummary, dev?: DevRequestConfig): Promise<RenderedPage[]> {
    const ctx = buildContext(spec, dev);
    const [root, nb, med, sb] = await Promise.all([
      loadTemplate('confluence.root'),
      loadTemplate('confluence.northbound'),
      loadTemplate('confluence.mediation'),
      loadTemplate('confluence.southbound'),
    ]);
    const medT = hb.compile(med);
    return [
      { key: 'root', title: `${spec.title} ${spec.majorVersion} (${spec.version})`, body: hb.compile(root)(ctx) },
      { key: 'northbound', title: pageTitle(spec, 'Northbound'), body: hb.compile(nb)(ctx) },
      {
        key: 'mediation',
        title: pageTitle(spec, 'Mediation'),
        body: `<p>Mediation design for each resource. Common flow (PreFlow/PostFlow) applies to every resource; resource-specific behaviour is described on the child pages.</p>
<ac:structured-macro ac:name="children"><ac:parameter ac:name="all">true</ac:parameter></ac:structured-macro>`,
        children: spec.resources.map((r) => ({
          key: `mediation:${r.operationId}`,
          title: pageTitle(spec, `Mediation - ${r.verb} ${r.path}`),
          body: medT({
            ...ctx,
            resource: r,
            resourceCfg: dev?.resources.find((x) => x.operationId === r.operationId),
            resourceTarget: ctx.routes?.find((x) => x.operationId === r.operationId),
            resourceLimits: ctx.trafficLimits?.resources[r.operationId],
          }),
        })),
      },
      { key: 'southbound', title: pageTitle(spec, 'Southbound'), body: hb.compile(sb)(ctx) },
    ];
  },

  /** Publishes (create or new version) the page tree under the configured parent page. */
  async publishDesignPages(spec: SpecSummary, dev?: DevRequestConfig, _existing?: unknown) {
    const pages = await this.renderDesignPages(spec, dev);
    const [root, ...sections] = pages;
    const rootRef = await confluenceClient.upsertPage(root.title, root.body, config.confluence.parentPageId);
    const published: (PageRef & { key: string })[] = [{ key: 'root', ...rootRef }];
    for (const s of sections) {
      const ref = await confluenceClient.upsertPage(s.title, s.body, rootRef.id);
      published.push({ key: s.key, ...ref });
      for (const child of s.children ?? []) published.push({ key: child.key, ...(await confluenceClient.upsertPage(child.title, child.body, ref.id)) });
    }
    return { rootPageId: rootRef.id, url: rootRef.url, pages: published, publishedAt: new Date().toISOString() };
  },
};
