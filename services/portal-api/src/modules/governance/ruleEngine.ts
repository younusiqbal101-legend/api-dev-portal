import YAML from 'yaml';
import SwaggerParser from '@apidevtools/swagger-parser';
import { RULES, buildContext, OpenApiDoc } from './rules';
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
export async function lintSpec(doc: OpenApiDoc, overrides: RuleOverrides = {}, rulesetId?: string): Promise<LintReport> {
  const violations: LintViolation[] = [];

  // 1) Structural validation against the OpenAPI meta-schema (clone: the parser mutates input)
  try {
    await SwaggerParser.validate(JSON.parse(JSON.stringify(doc)));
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
    for (const f of found) violations.push({ ruleId: rule.id, severity, ...f });
  }

  const count = (s: Severity) => violations.filter((v) => v.severity === s).length;
  return {
    valid: count('error') === 0,
    errorCount: count('error'),
    warnCount: count('warn'),
    infoCount: count('info'),
    violations,
    rulesetId,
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
