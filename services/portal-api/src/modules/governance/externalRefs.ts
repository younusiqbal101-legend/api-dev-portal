/**
 * External $refs (web addresses, files) are not allowed in a specification (guideline 2.1, reported as OAS-SCHEMA) and are
 * never opened: a specification comes from a user, so following its links would let that user make the portal call
 * internal addresses or probe files on the server.
 */
import { LIB_REF_RE } from './standards';

/** Objects whose keys are names chosen by the author, not OpenAPI keywords. */
const NAME_MAPS = new Set([
  'properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'schemas', 'responses', 'parameters', 'examples', 'requestBodies',
  'headers', 'securitySchemes', 'links', 'callbacks', 'pathItems', 'paths', 'webhooks', 'content', 'encoding', 'variables',
]);
/** Keywords that hold sample data: a "$ref" in there is a value, not a reference. */
const DATA = new Set(['example', 'value', 'default', 'enum', 'const']);

/** Every external $ref of a bundled document (`bundleStandards` returns a plain JSON copy, so there are no cycles). */
export function externalRefs(doc: unknown): { ref: string; path: string }[] {
  const out: { ref: string; path: string }[] = [];
  const walk = (node: any, at: string, names: boolean) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${at}[${i}]`, false));
    // a library reference that is left after bundling is already reported as LIB-003
    if (typeof node.$ref === 'string' && !node.$ref.startsWith('#') && !LIB_REF_RE.test(node.$ref)) out.push({ ref: node.$ref, path: at });
    for (const [k, v] of Object.entries(node)) {
      if (!names && (DATA.has(k) || (k === 'examples' && Array.isArray(v)))) continue;
      walk(v, at ? `${at}.${k}` : k, !names && NAME_MAPS.has(k));
    }
  };
  walk(doc, '', false);
  return out;
}
