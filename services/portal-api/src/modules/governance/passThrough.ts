/**
 * Pass-through APIs (x-api-metadata.buildMode PASS_THROUGH, generated from the target's specification) publish the
 * target's resources and success payloads as they are, so the NAMING rules cannot block them: PATH-001…003 for a path that
 * is the target's own path, SCHEMA-001 inside a schema copied from the target. They become warnings, which the design
 * reviewer still sees. Everything else – security, errors, metadata, data governance – stays as strict as for other APIs.
 */
const PATH_RULES = ['PATH-001', 'PATH-002', 'PATH-003'];
const VERBS = ['get', 'put', 'post', 'delete', 'patch', 'head'];
const anonymous = (p: string) => p.replace(/\{[^}]*\}/g, '{}');

export function passThroughRelaxed(doc: any, ruleId: string, loc: string): boolean {
  if (doc?.info?.['x-api-metadata']?.buildMode !== 'PASS_THROUGH') return false;
  if (ruleId === 'SCHEMA-001') {
    const name = /^components\.schemas\.(.+?)\.(properties|items|allOf|oneOf|anyOf)\b/.exec(loc)?.[1];
    return !!name && !!doc.components?.schemas?.[name]?.['x-target-schema'];
  }
  if (PATH_RULES.includes(ruleId) && loc.startsWith('paths.')) {
    const path = loc.slice('paths.'.length);
    const ops = VERBS.map((v) => doc.paths?.[path]?.[v]).filter(Boolean);
    return ops.length > 0 && ops.every((o) => typeof o['x-target-operation']?.path === 'string' && anonymous(o['x-target-operation'].path).endsWith(anonymous(path)));
  }
  return false;
}
