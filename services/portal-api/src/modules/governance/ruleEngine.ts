import YAML from 'yaml';
import SwaggerParser from '@apidevtools/swagger-parser';
import { RULES, buildContext, OpenApiDoc } from './rules';
import { bundleStandards } from './standards';
import { externalRefs } from './externalRefs';
import { passThroughRelaxed } from './passThrough';
import type { LintReport, LintViolation, Severity } from '../../types/domain';

export type RuleOverrides = Record<string, { enabled?: boolean; severity?: Severity }>;

export interface ParsedSpec {
  doc: OpenApiDoc;
  yaml: string;
}

/** Parses YAML/JSON text. Throws a lint-style report on syntax errors. */
export function parseSpec(text: string): ParsedSpec {
  try {
    const doc = YAML.parse(text);
    if (!doc || typeof doc !== 'object') throw new Error('Document is empty or not an object');
    return { doc, yaml: text };
  } catch (e: any) {
    const report: LintReport = {
      valid: false,
      errorCount: 1,
      warnCount: 0,
      infoCount: 0,
      violations: [{ ruleId: 'PARSE', severity: 'error', message: `Invalid YAML/JSON: ${e.message}`, path: '' }],
      checkedAt: new Date().toISOString(),
    };
    throw Object.assign(new Error('parse error'), { report });
  }
}

/**
 * Runs (1) OpenAPI schema validation and (2) the governance ruleset.
 * Any error-severity violation makes the report invalid => upload/submit is blocked.
 */
/** F1: an approved rule waiver as the lint needs it. */
export interface WaiverMatch {
  id: string;
  ruleId: string;
  pathPrefix: string | null;
  validTo: string;
}
/** Rules that can never be waived: a broken document, an unresolvable library reference. */
export const NOT_WAIVABLE = ['PARSE', 'OAS-SCHEMA', 'LIB-003'];

export async function lintSpec(
  input: OpenApiDoc,
  overrides: RuleOverrides = {},
  rulesetId?: string,
  opts: { waivers?: WaiverMatch[]; rulesetVersion?: number; extra?: LintViolation[] } = {},
): Promise<LintReport> {
  const violations: LintViolation[] = [];
  // F1: library $refs (api-standards/v1/…) are bundled first – the rules and the OpenAPI validation see the self-contained document
  const bundle = bundleStandards(input);
  const doc = bundle.doc as OpenApiDoc;
  for (const p of bundle.problems) violations.push(p);

  // 1) Structural validation against the OpenAPI meta-schema (clone: the parser mutates input)
  for (const r of externalRefs(doc))
    violations.push({ ruleId: 'OAS-SCHEMA', severity: 'error', message: `External reference "${r.ref.slice(0, 200)}" is not allowed – bundle the specification into one file and use local references (#/components/…)`, path: r.path });
  try {
    // never open web addresses or files named in a user's document
    await SwaggerParser.validate(JSON.parse(JSON.stringify(doc)), { resolve: { external: false } });
  } catch (e: any) {
    violations.push({ ruleId: 'OAS-SCHEMA', severity: 'error', message: e.message?.split('\n').slice(0, 5).join(' ') ?? 'Invalid OpenAPI', path: '' });
  }

  // 2) Governance rules
  const ctx = buildContext(doc);
  for (const rule of RULES) {
    const o = overrides[rule.id] ?? {};
    if (o.enabled === false) continue;
    const severity = o.severity ?? rule.defaultSeverity;
    let found: { message: string; path: string }[] = [];
    try {
      found = rule.check(ctx);
    } catch (e: any) {
      found = [{ message: `Rule execution failed: ${e.message}`, path: '' }];
    }
    for (const f of found)
      violations.push(
        severity === 'error' && passThroughRelaxed(doc, rule.id, f.path)
          ? { ruleId: rule.id, severity: 'warn', ...f, message: `${f.message} (pass-through API: name of the target, reported as a warning)` }
          : { ruleId: rule.id, severity, ...f },
      );
  }

  for (const v of opts.extra ?? []) violations.push({ ...v });
  // F1: approved waivers (rule + optional path prefix) cover a violation; it is shown but neither counted nor blocking
  for (const v of violations) {
    if (NOT_WAIVABLE.includes(v.ruleId)) continue;
    const w = (opts.waivers ?? []).find((x) => x.ruleId === v.ruleId && (!x.pathPrefix || v.path.startsWith(x.pathPrefix)));
    if (w) v.waived = { id: w.id, validTo: w.validTo };
  }
  const open = violations.filter((v) => !v.waived);
  const count = (s: Severity) => open.filter((v) => v.severity === s).length;
  return {
    valid: count('error') === 0,
    errorCount: count('error'),
    warnCount: count('warn'),
    infoCount: count('info'),
    violations,
    rulesetId,
    ...(opts.rulesetVersion ? { rulesetVersion: opts.rulesetVersion } : {}),
    ...(violations.length - open.length ? { waivedCount: violations.length - open.length } : {}),
    standards: bundle.used,
    checkedAt: new Date().toISOString(),
  };
}

export function describeRules(overrides: RuleOverrides = {}) {
  return RULES.map((r) => ({
    id: r.id,
    category: r.category,
    description: r.description,
    guideline: r.guideline,
    defaultSeverity: r.defaultSeverity,
    enabled: overrides[r.id]?.enabled ?? true,
    severity: overrides[r.id]?.severity ?? r.defaultSeverity,
  }));
}
