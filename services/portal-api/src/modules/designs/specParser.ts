import type { ApiResource, ConsumerType } from '../../types/domain';
import { buildContext, OpenApiDoc, resolveRef } from '../governance/rules';

export interface SpecSummary {
  name: string;
  version: string;
  majorVersion: string;
  title: string;
  description?: string;
  domain?: string;
  ownerTeam?: string;
  consumerType: ConsumerType;
  dataClassification?: string;
  mtlsRequired: boolean;
  basePath: string; // e.g. /customer-accounts/v1  (suggested proxy base path)
  backend?: { name?: string; host?: string; port?: number; basePath?: string; protocol?: string };
  securitySchemes: { name: string; type: string; detail: string }[];
  resources: ApiResource[];
}

const refName = (s: any) => (s?.$ref ? String(s.$ref).split('/').pop() : s?.type);

/** Extracts the information the portal needs from an (already linted) OpenAPI document. */
export function summarizeSpec(doc: OpenApiDoc): SpecSummary {
  const meta = doc.info?.['x-api-metadata'] ?? {};
  const version = String(doc.info?.version ?? '1.0.0');
  const majorVersion = `v${version.split('.')[0]}`;
  const name = meta.apiName ?? String(doc.info?.title ?? 'api').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  const serverPath = (() => {
    try {
      return new URL(doc.servers?.[0]?.url).pathname.replace(/\/$/, '');
    } catch {
      return '';
    }
  })();

  const { operations } = buildContext(doc);
  const resources: ApiResource[] = operations.map(({ path, verb, op }) => {
    const sec = Array.isArray(op.security) ? op.security : doc.security ?? [];
    const rb = resolveRef(doc, op.requestBody);
    const rbType = rb?.content ? Object.keys(rb.content)[0] : undefined;
    return {
      path,
      verb: verb.toUpperCase(),
      operationId: op.operationId,
      summary: op.summary,
      description: op.description,
      secured: op['x-public'] !== true && sec.length > 0,
      scopes: sec.flatMap((s: Record<string, string[]>) => Object.values(s).flat()),
      requestBody: rbType ? { contentType: rbType, schemaRef: refName(rb.content[rbType].schema), required: !!rb.required } : undefined,
      parameters: [...(doc.paths[path].parameters ?? []), ...(op.parameters ?? [])]
        .map((p: any) => resolveRef(doc, p))
        .map((p: any) => ({ name: p.name, in: p.in, required: !!p.required, type: p.schema?.type })),
      responses: Object.entries<any>(op.responses ?? {}).map(([code, r]) => {
        const res = resolveRef(doc, r);
        const ct = res?.content ? Object.keys(res.content)[0] : undefined;
        return { code, description: res?.description, schemaRef: ct ? refName(res.content[ct].schema) : undefined };
      }),
    };
  });

  const securitySchemes = Object.entries<any>(doc.components?.securitySchemes ?? {}).map(([n, s]) => ({
    name: n,
    type: s.type,
    detail:
      s.type === 'oauth2'
        ? Object.keys(s.flows ?? {}).join(', ')
        : s.type === 'apiKey'
          ? `${s.in}: ${s.name}`
          : s.type === 'http'
            ? s.scheme
            : s.openIdConnectUrl ?? '',
  }));

  return {
    name,
    version,
    majorVersion,
    title: doc.info?.title,
    description: doc.info?.description,
    domain: meta.domain,
    ownerTeam: meta.ownerTeam,
    consumerType: meta.consumerType ?? 'INTERNAL',
    dataClassification: meta.dataClassification,
    mtlsRequired: doc['x-mtls-required'] === true,
    basePath: serverPath || `/${name}/${majorVersion}`,
    backend: doc['x-backend'],
    securitySchemes,
    resources,
  };
}
