/**
 * Data of the Confluence pages, ready for the templates.
 *   designContext      the approved specification: what the designer completes with target, consumers and business
 *   developerContext   the approved development request and the files generated from it: what is really in the proxy
 * Nothing here is a secret: KVM keys and secret names only, never values.
 */
import { config } from '../../config';
import { jobName } from '../../integrations/jenkins/jenkins.client';
import type { ApiResource } from '../../types/domain';
import { fieldSourceMarkers as M } from '../specgen/standardPayload';
import { resolveRef } from '../governance/rules';
import { sampleOf } from '../specgen/targetBuilder';
import { summarizeSpec, type SpecSummary } from '../designs/specParser';
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { buildFlowPlan, type PlannedStep } from '../generator/flowPlan';
import { frameworkKvms } from '../generator/frameworks';
import { generateAll } from '../generator';
import type { GeneratedFile } from '../generator/xml';
import { backendUrl, DEFAULT_TARGET_ENDPOINT, resourceTargets, usedTargetServers } from '../generator/targets';
import { responseText } from '../targetresponse/targetresponse.standard';
import { proxyLimitsFromRequest } from '../traffic/traffic.request';
import { fmtQuota, type LimitSpec } from '../traffic/traffic.limits';

const deref = (doc: any, s: any): any => (s?.$ref ? resolveRef(doc, s) : s);

export interface FieldRow {
  name: string;
  type: string;
  required: boolean;
  readOnly: boolean;
  description?: string;
  /** field of the target, when the specification was generated from the target's */
  target?: string;
  /** what the proxy has to do */
  logic?: string;
}
const MAX_FIELDS = 400;
const MAX_DEPTH = 6;

const typeText = (s: any): string => {
  if (!s) return '';
  const t = s.type ?? (s.properties ? 'object' : '');
  return [t, s.format && `(${s.format})`, s.maxLength && `max ${s.maxLength}`, Array.isArray(s.enum) && `one of ${s.enum.join(', ')}`].filter(Boolean).join(' ');
};
const join = (a: string, b: string) => (a && b ? `${a}.${b}` : a || b);

/** Every field of a payload with its place in the target's payload; targetBase undefined = no target specification. */
export function fieldRows(doc: any, schema: any, targetBase?: string, passThrough = false, totalAt?: string): FieldRow[] {
  const rows: FieldRow[] = [];
  const walk = (s0: any, name: string, target: string | undefined, depth: number, seen: string[]) => {
    if (rows.length >= MAX_FIELDS || depth > MAX_DEPTH) return;
    const s = merge(s0, seen);
    if (!s) return;
    for (const [key, raw] of Object.entries<any>(s.properties ?? {})) {
      if (rows.length >= MAX_FIELDS) return;
      const refs = [...s.seen];
      const p = merge(raw, refs);
      if (!p) continue;
      const path = join(name, key);
      const parts = raw?.[M.fields] as Record<string, string> | undefined;
      const own = target === undefined ? undefined : depth === 0 && key === 'total' && totalAt ? totalAt : join(target, String(raw?.[M.name] ?? key));
      const items = p.type === 'array' ? merge(p.items, p.seen) : undefined;
      const values = raw?.[M.values] as Record<string, string> | undefined;
      const row: FieldRow = {
        name: items ? `${path}[]` : path,
        type: items ? `list of ${typeText(items) || 'object'}` : typeText(p),
        required: (s.required ?? []).includes(key),
        readOnly: raw?.readOnly === true || p.readOnly === true,
        ...(raw?.description || p.description ? { description: String(raw?.description ?? p.description).split('\n')[0].slice(0, 300) } : {}),
        ...(target !== undefined ? { target: parts ? Object.values(parts).map((x) => join(target, x)).join(', ') : `${own}${items ? '[]' : ''}` } : {}),
      };
      if (parts) row.logic = Object.entries(parts).map(([to, from]) => `${to} = ${from}`).join(', ');
      else if (values) row.logic = `Values: ${Object.entries(values).map(([to, from]) => `${to} = ${from}`).join(', ')}`;
      else if (raw?.[M.type]) row.logic = `Convert ${raw[M.type]} to ${p.format ?? p.type}`;
      else if (target !== undefined) row.logic = passThrough ? 'Passed through unchanged' : 'Copied unchanged';
      rows.push(row);
      if (!parts) walk({ ...(items ?? p), [SEEN]: (items ?? p).seen }, row.name, own === undefined ? undefined : `${own}${items ? '[]' : ''}`, depth + 1, (items ?? p).seen);
    }
  };
  const SEEN = Symbol('seen');
  /** the schema with its references and allOf parts resolved; null when it contains itself */
  const merge = (s0: any, seen: string[]): any => {
    if (!s0 || typeof s0 !== 'object') return null;
    if (s0.$ref) {
      if (seen.includes(s0.$ref)) return null;
      return merge(deref(doc, s0), [...seen, s0.$ref]);
    }
    if (!Array.isArray(s0.allOf)) return { ...s0, seen: s0[SEEN] ?? seen };
    const parts = s0.allOf.map((x: any) => merge(x, seen)).filter(Boolean);
    const { allOf: _a, ...own } = s0;
    return { ...Object.assign({}, ...parts), ...own, properties: Object.assign({}, ...parts.map((x: any) => x.properties), s0.properties), required: [...parts.flatMap((x: any) => x.required ?? []), ...(s0.required ?? [])], seen: parts.flatMap((x: any) => x.seen) };
  };
  const root = merge(schema, []);
  if (!root) return rows;
  if (root.type === 'array') {
    const item = merge(root.items, root.seen);
    if (item?.properties) walk({ ...item, [SEEN]: item.seen }, '[]', targetBase === undefined ? undefined : targetBase || '[]', 0, item.seen);
    else rows.push({ name: '[]', type: `list of ${typeText(item)}`, required: true, readOnly: false, ...(targetBase !== undefined ? { target: targetBase || '[]', logic: 'Copied unchanged' } : {}) });
    return rows;
  }
  // the standard list: "items" are the target's elements, wherever its envelope keeps them
  const list = root.properties?.items;
  if (targetBase?.endsWith('[]') && list) {
    const item = merge(list.items, root.seen);
    rows.push({ name: 'items[]', type: `list of ${typeText(item) || 'object'}`, required: true, readOnly: false, target: targetBase, logic: 'One entry per element of the target' });
    if (item) walk({ ...item, [SEEN]: item.seen }, 'items[]', targetBase, 1, item.seen);
    if (root.properties.total) rows.push({ name: 'total', type: 'integer', required: (root.required ?? []).includes('total'), readOnly: false, ...(totalAt ? { target: totalAt, logic: 'Copied unchanged' } : { target: 'none', logic: 'Number of elements returned' }) });
    return rows;
  }
  walk({ ...root, [SEEN]: root.seen }, '', targetBase, 0, root.seen);
  return rows;
}

const mediaOf = (content: any): [string, any] | null => {
  const e = Object.entries<any>(content ?? {});
  return e.find(([t]) => /json/i.test(t)) ?? e[0] ?? null;
};
const exampleOf = (doc: any, media: any): unknown => {
  if (!media) return undefined;
  if (media.example !== undefined) return media.example;
  const first = Object.values<any>(media.examples ?? {})[0];
  if (first?.value !== undefined) return first.value;
  return media.schema ? sampleOf(media.schema, doc.components?.schemas ?? {}) : undefined;
};

/** who raises an error answer of the contract, as the starting point of the target error mapping */
const ERROR_SOURCE: Record<string, { source: string; target?: string }> = {
  '400': { source: 'Gateway (request validation) and target' },
  '401': { source: 'Gateway (authentication)', target: 'None: a 401 or 407 of the target becomes the status for backend failures' },
  '403': { source: 'Gateway (scope, permission, certificate) and target' },
  '429': { source: 'Gateway (spike arrest, quota) and target' },
  '500': { source: 'Gateway (unexpected error) and target' },
};

function resourceDesign(doc: any, r: ApiResource, passThrough: boolean) {
  const item = doc.paths[r.path] ?? {};
  const op = item[r.verb.toLowerCase()] ?? {};
  const source = op['x-target-operation'] as { method: string; path: string; operationId?: string } | undefined;
  const at = (op[M.payload] ?? {}) as { request?: string; response?: string; total?: string };
  const base = (v?: string) => (source ? v ?? '' : undefined);
  const request = mediaOf(resolveRef(doc, op.requestBody)?.content);
  const answers = Object.entries<any>(op.responses ?? {}).map(([code, x]) => ({ code, res: resolveRef(doc, x) }));
  const success = answers.find((a) => /^2/.test(a.code));
  const response = mediaOf(success?.res?.content);
  const backend = doc['x-backend'] ?? {};
  const parameters = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p: any) => resolveRef(doc, p)).filter(Boolean);
  return {
    ...r,
    summary: r.summary, description: r.description,
    target: { method: source?.method ?? null, path: source?.path ?? null, operationId: source?.operationId, url: source && backend.host ? `https://${backend.host}${source.path}` : null, name: backend.name },
    parameters: parameters.map((p: any) => ({
      name: p.name, in: p.in, required: !!p.required, type: typeText(deref(doc, p.schema)), description: p.description ? String(p.description).split('\n')[0] : '',
      // the standard headers belong to the gateway, not to the target
      target: /^x-(client|correlation)/i.test(p.name) ? 'Gateway header, passed on' : source ? String(p[M.name] ?? p.name) : undefined,
    })),
    request: request ? { contentType: request[0], fields: fieldRows(doc, request[1].schema, base(at.request), passThrough), sample: exampleOf(doc, request[1]) } : null,
    response: response ? { status: success!.code, contentType: response[0], fields: fieldRows(doc, response[1].schema, base(at.response), passThrough, at.total), sample: exampleOf(doc, response[1]) } : success ? { status: success.code, contentType: null, fields: [], sample: undefined } : null,
    errors: answers.filter((a) => /^[45]/.test(a.code)).map((a) => ({ code: a.code, description: a.res?.description ?? '', source: ERROR_SOURCE[a.code]?.source ?? 'Target', target: ERROR_SOURCE[a.code]?.target })),
  };
}

const SCHEME_TEXT: Record<string, string> = { oauth2: 'OAuth 2.0', apiKey: 'API key', http: 'HTTP', openIdConnect: 'OpenID Connect', mutualTLS: 'Mutual TLS' };

export function designContext(doc: any) {
  const spec: SpecSummary = summarizeSpec(doc);
  const passThrough = doc.info?.['x-api-metadata']?.buildMode === 'PASS_THROUGH';
  return {
    spec,
    passThrough,
    gatewayUrl: `https://${config.apigee.hostnames.dev}${spec.basePath}`,
    backend: spec.backend ?? {},
    authentication: spec.securitySchemes.map((s) => `${SCHEME_TEXT[s.type] ?? s.type}${s.detail ? ` (${s.detail})` : ''}`).join(', '),
    scopes: [...new Set(spec.resources.flatMap((r) => r.scopes))],
    resources: spec.resources.map((r) => resourceDesign(doc, r, passThrough)),
  };
}
export type DesignContext = ReturnType<typeof designContext>;

// ---------------- developer pages ----------------
export interface DeveloperMeta {
  environment: string;
  revision?: string | null;
  branch: string;
  designUrl: string;
  requestUrl: string;
  /** the designer's page tree of this API, when it was published */
  designPagesUrl?: string | null;
}

/** Where the settings of a shared flow are kept and maintained. */
const MANAGED: Record<string, { kvm?: string; where: string }> = {
  'sf-traffic-policy-v1': { kvm: 'traffic-limits', where: 'Traffic & consumption → Proxy Limits, Consumer Limits, Tiers' },
  'sf-security-baseline-v1': { kvm: 'security-profiles', where: 'Security → Security Profiles' },
  'sf-authz-claim-match-v1': { where: 'Development request (scopes from the specification, claim match per resource)' },
  'sf-mtls-cert-binding-v1': { where: 'Certificate fingerprint on the consumer app (Consumers → Quota & Certificate Requests)' },
  'sf-sqli-protection-v1': { kvm: 'sqli-protection', where: 'Security → SQL Injection' },
  'sf-target-response-v1': { kvm: 'target-responses', where: 'Development request → Targets → Backend response' },
  'sf-target-auth-v1': { kvm: 'target-auth', where: 'Development request → Patterns (credentials in Secret Manager)' },
  'sf-cache-v1': { where: 'Development request → Patterns' },
  'sf-idempotency-v1': { where: 'Development request → Patterns' },
  'sf-error-handler-v1': { kvm: 'error-catalog', where: 'Error framework → Error Catalogue' },
  'sf-config-lookup-v1': { where: 'Configuration & environments → KVM Configuration' },
  'sf-trace-context-v1': { where: 'Platform (no settings)' },
  'sf-analytics-dimensions-v1': { where: 'Platform (no settings)' },
  'sf-logging-v1': { kvm: 'observability-config', where: 'Observability → Log standard' },
  'sf-target-logging-v1': { kvm: 'observability-config', where: 'Observability → Log standard' },
  'sf-callout-log-v1': { kvm: 'observability-config', where: 'Observability → Log standard' },
  'SF-AUTH': { where: 'Development request → Security (platform framework)' },
};

interface Policy {
  name: string;
  type: string;
  sharedFlow?: string;
  parameters: string[];
}
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function policiesOf(files: GeneratedFile[]): Map<string, Policy> {
  const out = new Map<string, Policy>();
  for (const f of files) {
    const name = /^proxies\/[^/]+\/apiproxy\/policies\/([^/]+)\.xml$/.exec(f.path)?.[1];
    if (!name) continue;
    out.set(name, {
      name,
      type: /<([A-Za-z]\w+)[^>]*\bname="/.exec(f.content)?.[1] ?? 'Policy',
      sharedFlow: /<SharedFlowBundle>([^<]+)</.exec(f.content)?.[1],
      parameters: [...f.content.matchAll(/<Parameter name="([^"]+)"[^>]*>([^<]*)</g)].map((m) => `${m[1]} = ${unescape(m[2]).trim()}`),
    });
  }
  return out;
}
const between = (xml: string, open: RegExp, close: string) => {
  const m = open.exec(xml);
  if (!m) return '';
  const from = m.index + m[0].length;
  const to = xml.indexOf(close, from);
  return to < 0 ? '' : xml.slice(from, to);
};
/** Request or response half of a flow. */
const half = (flow: string, side: 'Request' | 'Response') => between(flow, new RegExp(`<${side}>`), `</${side}>`);
const stepNames = (xml: string) => [...xml.matchAll(/<Step><Name>([^<]+)<\/Name>(?:<Condition>([^<]*)<\/Condition>)?<\/Step>/g)].map((m) => ({ policy: m[1], condition: m[2] ? unescape(m[2]) : '' }));

/** What a policy that is not in the flow plan does. */
const OTHER_PURPOSE: Record<string, string> = {
  'AM-Error-Default': 'Standard error object when the error framework did not create one',
  'RF-NotFound': '404 for a path or method that is not in the specification',
  'AM-SecurityHeaders': 'Security response headers',
};

export function developerContext(doc: any, c: DevRequestConfig, meta: DeveloperMeta, title: { title: string; version: string }) {
  const spec = summarizeSpec(doc);
  const files = generateAll({ config: c, specJson: doc, env: meta.environment, meta: { title: title.title, version: title.version, designUrl: meta.designUrl, devHost: config.apigee.hostnames.dev, branch: meta.branch, portalUrl: config.portalBaseUrl } });
  const policies = policiesOf(files);
  const bundle = (p: string) => files.find((f) => f.path === `proxies/${c.proxyName}/apiproxy/${p}`)?.content ?? '';
  const proxyXml = bundle('proxies/default.xml');
  const plan = buildFlowPlan(c);
  const planned = new Map<string, PlannedStep>(Object.values(plan).flat().map((s) => [s.policy, s]));
  const purposeOf = (policy: string, key?: string) => {
    const step = planned.get(policy) ?? (key ? planned.get(policy.replace(key, '<operationId>')) ?? planned.get(policy.replace(key, '<endpoint>')) : undefined) ?? planned.get(policy.replace(/^(FC-TargetResponse-).+$/, '$1<endpoint>'));
    if (step) return step.purpose;
    if (policy.startsWith('Q-')) return 'Quota of this resource';
    return OTHER_PURPOSE[policy] ?? '';
  };
  const steps = (xml: string, key?: string) =>
    stepNames(xml).map((s) => {
      const p = policies.get(s.policy);
      return { ...s, type: p?.type ?? '', sharedFlow: p?.sharedFlow ?? '', parameters: p?.parameters ?? [], purpose: purposeOf(s.policy, key) };
    });
  const hooks = (list: PlannedStep[]) => list.map((s) => ({ policy: s.policy, type: s.type, sharedFlow: s.policy, parameters: [], purpose: s.purpose, condition: '' }));
  const flowOf = (xml: string, name: 'PreFlow' | 'PostFlow') => between(xml, new RegExp(`<${name} name="${name}">`), `</${name}>`);

  const limits = proxyLimitsFromRequest(c);
  const text = (l?: LimitSpec) => (l ? [l.quota ? fmtQuota(l.quota) : '', l.spike ? `spike arrest ${l.spike}` : ''].filter(Boolean).join(', ') : '');
  const quota = (q: { limit: number; interval: number; timeUnit: string }) => fmtQuota({ limit: q.limit, interval: q.interval, unit: q.timeUnit as any });
  const targets = resourceTargets(c);
  const design = designContext(doc);
  const enabled = c.resources.filter((r) => r.enabled);

  const resources = enabled.map((r) => {
    const t = targets.find((x) => x.operationId === r.operationId)!;
    const flow = between(proxyXml, new RegExp(`<Flow name="${r.operationId}">`), '</Flow>');
    const target = bundle(`targets/${t.endpoint}.xml`);
    const l = c.frameworks.traffic ? limits.resources?.[r.operationId] : undefined;
    return {
      operationId: r.operationId, verb: r.verb, path: r.path,
      summary: spec.resources.find((x) => x.operationId === r.operationId)?.summary ?? '',
      condition: unescape(between(flow, /<Condition>/, '</Condition>')),
      endpoint: t.endpoint, server: t.server.serverName, url: backendUrl(t), connectTimeoutMs: t.connectTimeoutMs, ioTimeoutMs: t.ioTimeoutMs,
      responseRules: responseText(t.response),
      scopes: spec.resources.find((x) => x.operationId === r.operationId)?.scopes ?? [],
      claimMatch: r.claimMatch ? `token claim "${r.claimMatch.claim}" = path parameter "${r.claimMatch.param}"` : '',
      limits: l ? [text(l.default) && `default ${text(l.default)}`, text(l.ceiling) && `highest consumer value ${text(l.ceiling)}`].filter(Boolean).join('; ') : r.quotaOverride && !c.frameworks.traffic ? quota(r.quotaOverride) : '',
      request: steps(half(flow, 'Request'), r.operationId),
      response: steps(half(flow, 'Response'), r.operationId),
      targetRequest: steps(half(flowOf(target, 'PreFlow'), 'Request'), t.endpoint),
      targetResponse: [...steps(half(flowOf(target, 'PreFlow'), 'Response'), t.endpoint), ...steps(half(flowOf(target, 'PostFlow'), 'Response'), t.endpoint)],
      notes: r.mediationNotes ?? '',
      design: design.resources.find((x) => x.operationId === r.operationId),
    };
  });

  // every shared flow this proxy runs: called by one of its policies, or by the platform's flow hooks
  const calls = new Map<string, Set<string>>();
  const call = (sf: string, by: string) => calls.set(sf, (calls.get(sf) ?? new Set()).add(by));
  for (const p of policies.values()) if (p.sharedFlow) call(p.sharedFlow, p.name);
  for (const s of [...plan.platformPreProxy, ...plan.platformPostProxy, ...plan.platformPreTarget, ...plan.platformPostTarget]) call(s.policy, s.type);
  const perResource = (names: string[]) => {
    const generic = new Set(names.map((n) => enabled.reduce((x, r) => (x.endsWith(`-${r.operationId}`) ? `${x.slice(0, -r.operationId.length)}<resource>` : x), n)).map((n) => n.replace(/^(FC-TargetResponse-)default$/, '$1<resource>')));
    return [...generic];
  };
  const own = new Set(c.sharedFlows.newSharedFlows.map((s) => s.name));
  const kvmOf = new Map(frameworkKvms(c, meta.environment).map((k) => [k.kvm, k]));
  const sharedFlows = [...calls].map(([name, by]) => ({
    name, calledBy: perResource([...by]),
    kvm: MANAGED[name]?.kvm ?? '',
    managed: MANAGED[name]?.where ?? (own.has(name) ? `This API's own shared flow: sharedflows/${name} in the APIM repository` : name.startsWith('sf-hook-') ? 'Platform flow hook (every proxy of the environment)' : 'APIM repository'),
  }));

  return {
    spec,
    meta: { ...meta, pipeline: `${[config.jenkins.folder, config.jenkins.portalFolder, jobName('proxy', c.proxyName)].filter(Boolean).join(' / ')}`, repo: `${config.github.owner}/${config.github.repo}` },
    dev: { proxyName: c.proxyName, basePath: c.basePath, description: c.description ?? '', consumerType: c.consumerType, product: c.product },
    gatewayUrl: `https://${config.apigee.hostnames.dev}${c.basePath}`,
    security: {
      authType: c.security.authType, profile: c.security.profile ?? '', mtls: c.security.mtlsRequired, certBinding: c.security.mtlsRequired && c.security.certBinding, scopes: c.security.scopes, audience: c.security.audience ?? c.security.jwt?.audience ?? '',
      payloadLimitKb: c.threatProtection.maxPayloadKb, json: c.threatProtection.json, oas: c.threatProtection.oasValidation, sqlInjection: c.sqlInjection.mode === 'OFF' ? 'off' : `${c.sqlInjection.mode === 'GENERAL' ? 'general settings' : 'own settings'}`,
      ipRanges: c.ipAllowlist.enabled ? c.ipAllowlist.cidrs : [], origins: c.cors.enabled ? c.cors.allowOrigins : [],
    },
    traffic: {
      framework: !!c.frameworks.traffic, tier: c.traffic.tier ?? '', quota: quota(c.traffic.quota), productSpike: c.traffic.productSpike ?? '', backendSpike: c.frameworks.traffic ? limits.backend?.spike ?? c.traffic.spikeArrest : c.traffic.spikeArrest,
      proxyDefault: text(limits.proxy?.default), proxyCeiling: text(limits.proxy?.ceiling),
    },
    preFlow: [...hooks(plan.platformPreProxy), ...steps(half(flowOf(proxyXml, 'PreFlow'), 'Request'))],
    postFlow: [...steps(half(flowOf(proxyXml, 'PostFlow'), 'Response')), ...hooks(plan.platformPostProxy)],
    faults: steps(between(proxyXml, /<DefaultFaultRule[^>]*>/, '</DefaultFaultRule>')),
    targetFaults: steps(between(bundle(`targets/${DEFAULT_TARGET_ENDPOINT}.xml`), /<DefaultFaultRule[^>]*>/, '</DefaultFaultRule>')),
    targetHooks: [...hooks(plan.platformPreTarget), ...hooks(plan.platformPostTarget)],
    resources,
    targetServers: usedTargetServers(c).map((t) => ({ name: t.serverName, host: t.host, port: t.port, tls: t.sslEnabled, mtls: t.mtls ? `${t.mtls.keystore} / ${t.mtls.keyAlias}` : '', isNew: t.isNew })),
    backendAuth: c.patterns.targetAuth ? `${c.patterns.targetAuth.mode} through sf-target-auth-v1` : c.target.backendAuth === 'NONE' ? 'none' : `${c.target.backendAuth}${c.target.backendAuthKvm ? ` (KVM ${c.target.backendAuthKvm})` : ''}`,
    defaultResponse: responseText(c.target.response),
    sharedFlows,
    policies: [...policies.values()].map((p) => ({ ...p, purpose: purposeOf(p.name, enabled.find((r) => p.name.endsWith(`-${r.operationId}`))?.operationId) || (p.name.startsWith('AM-Op-') ? 'Marks the operation for log and analytics' : '') })),
    kvms: [
      ...c.kvms.map((k) => ({ name: k.name, keys: k.entries.map((e) => `${e.key}${e.secret ? ' (secret, in Secret Manager)' : ''}`), use: 'Values of this API', managed: 'Configuration & environments → API Configuration' })),
      ...[...kvmOf.values()].map((k) => ({ name: k.kvm, keys: [c.proxyName], use: 'Settings of a shared flow for this proxy', managed: Object.values(MANAGED).find((m) => m.kvm === k.kvm)?.where ?? 'Development request' })),
    ],
    propertySets: c.propertySets.map((p) => ({ name: p.name, keys: p.entries.map((e) => e.key) })),
    apps: c.consumers.map((x) => ({ name: x.appName, consumer: x.consumerName, kind: x.kind === 'APP_GROUP' ? 'AppGroup' : 'Developer app' })),
    files: files.map((f) => f.path).filter((p) => !/\/apiproxy\/(policies|targets)\//.test(p)),
  };
}
export type DeveloperContext = ReturnType<typeof developerContext>;
