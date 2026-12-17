import { resolveRef, type OpenApiDoc } from '../governance/rules';

/**
 * AI-ready documentation: a published API as plain Markdown (one file an AI coding assistant or a human can read
 * end to end), and an llms.txt index of the catalog (https://llmstxt.org). Generated from the published spec, so it
 * never drifts from what the API page shows. No secrets are involved: the spec is already visible to the reader.
 */
export interface MarkdownApi {
  id: string;
  title: string;
  version: string;
  description?: string;
  domain?: string;
  consumer_type?: string;
  spec_json: OpenApiDoc;
  deployments?: { environment: string; gateway_url: string }[];
  authentication?: { description: string; scopes: string[] }[];
}

const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];
const oneLine = (s?: string) => (s ?? '').replace(/\s+/g, ' ').trim();

function exampleOf(doc: OpenApiDoc, media: any): unknown {
  if (!media) return undefined;
  if (media.example !== undefined) return media.example;
  const first = media.examples && Object.values<any>(media.examples)[0];
  if (first) return resolveRef(doc, first)?.value;
  const schema = resolveRef(doc, media.schema);
  return schema?.example;
}

const codeBlock = (v: unknown) => '```json\n' + JSON.stringify(v, null, 2) + '\n```';

export function apiToMarkdown(api: MarkdownApi, portalUrl: string): string {
  const doc = api.spec_json ?? {};
  const out: string[] = [];
  out.push(`# ${api.title} (v${api.version})`, '');
  if (api.description) out.push(`> ${oneLine(api.description)}`, '');
  out.push(`- Portal page: ${portalUrl}/catalog/${api.id}`);
  if (api.domain) out.push(`- Domain: ${api.domain}`);
  if (api.consumer_type) out.push(`- Consumer type: ${api.consumer_type}`);
  out.push('');

  out.push('## Base URLs', '');
  if (api.deployments?.length) for (const d of api.deployments) out.push(`- ${d.environment}: ${d.gateway_url}`);
  else out.push('- Not deployed yet (specification only).');
  out.push('');

  out.push('## Authentication', '');
  if (api.authentication?.length) {
    for (const a of api.authentication) out.push(`- ${a.description}${a.scopes.length ? ` (scopes: ${a.scopes.join(', ')})` : ''}`);
  } else out.push('- See the security schemes in the specification.');
  out.push('');

  out.push('## Operations', '');
  for (const [path, item] of Object.entries<any>(doc.paths ?? {})) {
    for (const verb of VERBS) {
      const op = item?.[verb];
      if (!op) continue;
      out.push(`### ${verb.toUpperCase()} ${path}${op.deprecated ? ' (deprecated)' : ''}`, '');
      if (op.summary) out.push(oneLine(op.summary), '');
      if (op.description && op.description !== op.summary) out.push(oneLine(op.description), '');
      const ps = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p: any) => resolveRef(doc, p)).filter((p: any) => p?.name);
      if (ps.length) {
        out.push('| Parameter | In | Required | Description |', '|---|---|---|---|');
        for (const p of ps) out.push(`| \`${p.name}\` | ${p.in} | ${p.required || p.in === 'path' ? 'yes' : 'no'} | ${oneLine(p.description)} |`);
        out.push('');
      }
      const body = resolveRef(doc, op.requestBody);
      const bodyExample = exampleOf(doc, body?.content?.['application/json']);
      if (body) out.push(`Request body${body.required ? ' (required)' : ''}:`, '', bodyExample !== undefined ? codeBlock(bodyExample) : '_JSON, see the schema in the specification._', '');
      const responses = Object.entries<any>(op.responses ?? {});
      if (responses.length) {
        out.push('Responses:', '');
        for (const [code, r] of responses) out.push(`- **${code}** ${oneLine(resolveRef(doc, r)?.description)}`);
        out.push('');
        const ok = responses.find(([c]) => c.startsWith('2'));
        const okExample = ok && exampleOf(doc, resolveRef(doc, ok[1])?.content?.['application/json']);
        if (okExample !== undefined) out.push(`Example ${ok![0]} response:`, '', codeBlock(okExample), '');
      }
    }
  }
  return out.join('\n');
}

export function catalogToLlmsTxt(apis: { id: string; title: string; version: string; description?: string }[], portalUrl: string): string {
  const out = [
    '# Tech Marvaly API Developer Portal',
    '',
    '> Governed APIs published on Apigee X. Each API below links to a Markdown description generated from its OpenAPI',
    '> specification (base URLs, authentication, operations, examples). Requests need a portal sign-in.',
    '',
    '## APIs',
    '',
  ];
  for (const a of apis) out.push(`- [${a.title} v${a.version}](${portalUrl}/api/v1/catalog/${a.id}/markdown): ${oneLine(a.description) || 'No description'}`);
  return out.join('\n') + '\n';
}
