/**
 * Builds request samples and mock responses from a published OpenAPI spec (API page → "Code samples & try it").
 * Examples come from the spec (example / examples / schema.example); missing ones are generated from the schema.
 */
export type Spec = Record<string, any>;
export interface Operation { method: string; path: string; summary?: string; op: any; pathParams: any[] }

const VERBS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

export function resolve(spec: Spec, obj: any, depth = 0): any {
  if (!obj || typeof obj !== 'object' || typeof obj.$ref !== 'string' || !obj.$ref.startsWith('#/') || depth > 10) return obj;
  const target = obj.$ref.slice(2).split('/').reduce((o: any, k: string) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], spec);
  return resolve(spec, target, depth + 1);
}

export function listOperations(spec: Spec): Operation[] {
  const out: Operation[] = [];
  for (const [path, item] of Object.entries<any>(spec?.paths ?? {})) {
    for (const v of VERBS) if (item?.[v]) out.push({ method: v.toUpperCase(), path, summary: item[v].summary, op: item[v], pathParams: item.parameters ?? [] });
  }
  return out;
}

/** A plausible value for a schema (used when the spec has no example). */
export function sampleFromSchema(spec: Spec, raw: any, depth = 0): unknown {
  const s = resolve(spec, raw);
  if (!s || depth > 6) return null;
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (s.enum?.length) return s.enum[0];
  if (s.allOf) return Object.assign({}, ...s.allOf.map((x: any) => sampleFromSchema(spec, x, depth + 1)));
  if (s.oneOf || s.anyOf) return sampleFromSchema(spec, (s.oneOf ?? s.anyOf)[0], depth + 1);
  const type = Array.isArray(s.type) ? s.type[0] : s.type ?? (s.properties ? 'object' : undefined);
  switch (type) {
    case 'object':
      return Object.fromEntries(Object.entries<any>(s.properties ?? {}).map(([k, v]) => [k, sampleFromSchema(spec, v, depth + 1)]));
    case 'array':
      return [sampleFromSchema(spec, s.items, depth + 1)];
    case 'integer':
    case 'number':
      return s.minimum ?? 0;
    case 'boolean':
      return true;
    case 'string':
      if (s.format === 'date-time') return '2026-01-31T09:30:00Z';
      if (s.format === 'date') return '2026-01-31';
      if (s.format === 'email') return 'jane.doe@example.com';
      if (s.format === 'uuid') return '3f2b6c1e-8a4d-4c1b-9b7a-1e2d3c4b5a69';
      if (s.format === 'uri') return 'https://example.com';
      return 'string';
    default:
      return null;
  }
}

/** Example of a media type object: example, first of examples, schema example, or generated. */
export function exampleOfMedia(spec: Spec, media: any): unknown {
  if (!media) return undefined;
  if (media.example !== undefined) return media.example;
  const first = media.examples && Object.values<any>(media.examples)[0];
  if (first) return resolve(spec, first)?.value;
  return media.schema ? sampleFromSchema(spec, media.schema) : undefined;
}

export function responseCodes(o: Operation): string[] {
  return Object.keys(o.op.responses ?? {});
}

export function mockResponse(spec: Spec, o: Operation, code: string): unknown {
  const r = resolve(spec, o.op.responses?.[code]);
  const media = r?.content?.['application/json'] ?? (r?.content ? Object.values<any>(r.content)[0] : undefined);
  return exampleOfMedia(spec, media);
}

function paramValue(spec: Spec, p: any): string {
  const v = p.example ?? (p.examples && Object.values<any>(p.examples)[0]?.value) ?? resolve(spec, p.schema)?.example;
  return v !== undefined ? String(v) : `{${p.name}}`;
}

export interface RequestSample { method: string; url: string; headers: Record<string, string>; body?: unknown; mtls: boolean }

export function buildRequest(spec: Spec, o: Operation, baseUrl: string): RequestSample {
  const params = [...o.pathParams, ...(o.op.parameters ?? [])].map((p) => resolve(spec, p)).filter((p) => p?.name);
  let path = o.path;
  for (const p of params.filter((x) => x.in === 'path')) path = path.replace(`{${p.name}}`, encodeURIComponent(paramValue(spec, p)).replace(/%7B|%7D/g, (m) => (m === '%7B' ? '{' : '}')));
  const query = params.filter((p) => p.in === 'query' && p.required).map((p) => `${encodeURIComponent(p.name)}=${encodeURIComponent(paramValue(spec, p))}`);
  const headers: Record<string, string> = { Accept: 'application/json' };
  for (const p of params.filter((x) => x.in === 'header' && x.required)) headers[p.name] = paramValue(spec, p);

  // authentication from the security schemes the operation (or the API) uses
  const schemes = spec.components?.securitySchemes ?? {};
  const required: string[] = (o.op.security ?? spec.security ?? []).flatMap((req: Record<string, unknown>) => Object.keys(req));
  for (const name of required.length ? required : Object.keys(schemes).slice(0, 1)) {
    const s = schemes[name];
    if (!s) continue;
    if (s.type === 'oauth2' || s.type === 'openIdConnect' || (s.type === 'http' && s.scheme === 'bearer')) headers.Authorization = 'Bearer $ACCESS_TOKEN';
    else if (s.type === 'apiKey' && s.in === 'header') headers[s.name] = '$API_KEY';
  }

  const body = o.op.requestBody ? exampleOfMedia(spec, resolve(spec, o.op.requestBody)?.content?.['application/json']) : undefined;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const url = `${baseUrl.replace(/\/$/, '')}${path}${query.length ? `?${query.join('&')}` : ''}`;
  return { method: o.method, url, headers, body, mtls: !!spec['x-mtls-required'] };
}

const json = (v: unknown, indent = 2) => JSON.stringify(v, null, indent);
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** $ACCESS_TOKEN / $API_KEY stay shell variables in curl; other languages read them from the environment. */
const envRef = (v: string, lang: 'js' | 'py' | 'java') =>
  v.replace(/\$(ACCESS_TOKEN|API_KEY)/g, (_m, n) => ({ js: `\${process.env.${n}}`, py: `{os.environ['${n}']}`, java: `" + System.getenv("${n}") + "` })[lang]);

export const LANGUAGES = ['curl', 'JavaScript', 'Python', 'Java'] as const;
export type Language = (typeof LANGUAGES)[number];

export function codeSample(r: RequestSample, lang: Language): string {
  const hs = Object.entries(r.headers);
  switch (lang) {
    case 'curl':
      return [
        `curl -X ${r.method} ${shq(r.url)}`,
        ...(r.mtls ? ['  --cert client.crt --key client.key'] : []),
        ...hs.map(([k, v]) => `  -H "${k}: ${v}"`),
        ...(r.body !== undefined ? [`  -d ${shq(json(r.body, 0))}`] : []),
      ].join(' \\\n');
    case 'JavaScript':
      return [
        ...(r.mtls ? ['// Partner APIs need mutual TLS: run this server-side (Node.js with an https.Agent holding your client certificate).'] : []),
        `const response = await fetch(${json(r.url)}, {`,
        `  method: '${r.method}',`,
        `  headers: {`,
        ...hs.map(([k, v]) => `    '${k}': \`${envRef(v, 'js')}\`,`),
        `  },`,
        ...(r.body !== undefined ? [`  body: JSON.stringify(${json(r.body).replace(/\n/g, '\n  ')}),`] : []),
        `});`,
        `console.log(response.status, await response.json());`,
      ].join('\n');
    case 'Python':
      return [
        'import os',
        'import requests',
        '',
        `response = requests.request(`,
        `    "${r.method}",`,
        `    ${json(r.url)},`,
        `    headers={`,
        ...hs.map(([k, v]) => `        "${k}": f"${envRef(v, 'py')}",`),
        `    },`,
        ...(r.body !== undefined ? [`    json=${json(r.body).replace(/\n/g, '\n    ').replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None')},`] : []),
        ...(r.mtls ? ['    cert=("client.crt", "client.key"),  # mutual TLS'] : []),
        `    timeout=30,`,
        `)`,
        `print(response.status_code, response.json())`,
      ].join('\n');
    case 'Java':
      return [
        ...(r.mtls ? ['// Partner APIs need mutual TLS: build the HttpClient with an SSLContext holding your client certificate.'] : []),
        'HttpClient client = HttpClient.newHttpClient();',
        'HttpRequest request = HttpRequest.newBuilder()',
        `    .uri(URI.create(${json(r.url)}))`,
        ...hs.map(([k, v]) => `    .header("${k}", "${envRef(v, 'java')}")`),
        r.body !== undefined
          ? `    .method("${r.method}", HttpRequest.BodyPublishers.ofString(${json(json(r.body, 0))}))`
          : `    .method("${r.method}", HttpRequest.BodyPublishers.noBody())`,
        '    .build();',
        'HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());',
        'System.out.println(response.statusCode() + " " + response.body());',
      ].join('\n');
  }
}
