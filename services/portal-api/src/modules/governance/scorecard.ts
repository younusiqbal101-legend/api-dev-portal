import { RULES, buildContext, type OpenApiDoc, type Rule } from './rules';
import type { RuleOverrides } from './ruleEngine';
import type { Severity } from '../../types/domain';

/**
 * Governance scorecard of a published API (catalog cards and API page).
 * Scores the spec against the active ruleset per rule category, so consumers see quality at a glance and owners are
 * nudged to fix warnings that do not block publishing. Same rules as the lint, no OpenAPI meta-schema validation
 * (published specs already passed it), so it is cheap enough to compute for the whole catalog.
 */
export type ScoreCategory = Rule['category'];

export interface CategoryScore {
  score: number;
  errors: number;
  warnings: number;
  infos: number;
}

export interface Scorecard {
  overall: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'E';
  categories: Record<ScoreCategory, CategoryScore>;
  /** Rules with findings, most severe first (max 5). */
  findings: { ruleId: string; category: ScoreCategory; severity: Severity; description: string; count: number }[];
}

/** Points lost per finding; a rule counts at most MAX_COUNTED times so one noisy rule cannot zero a category. */
export const PENALTY: Record<Severity, number> = { error: 15, warn: 5, info: 1 };
export const MAX_COUNTED = 3;
/** Security weighs most: a well-documented but weakly secured API must not score high. */
export const WEIGHTS: Record<ScoreCategory, number> = { security: 0.4, design: 0.35, documentation: 0.25 };

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

export function gradeOf(score: number): Scorecard['grade'] {
  if (score >= 90) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  if (score >= 40) return 'D';
  return 'E';
}

export function scoreSpec(doc: OpenApiDoc, overrides: RuleOverrides = {}): Scorecard {
  const ctx = buildContext(doc);
  const categories: Record<ScoreCategory, CategoryScore> = {
    design: { score: 100, errors: 0, warnings: 0, infos: 0 },
    security: { score: 100, errors: 0, warnings: 0, infos: 0 },
    documentation: { score: 100, errors: 0, warnings: 0, infos: 0 },
  };
  const findings: Scorecard['findings'] = [];

  for (const rule of RULES) {
    const o = overrides[rule.id] ?? {};
    if (o.enabled === false) continue;
    const severity = o.severity ?? rule.defaultSeverity;
    let count: number;
    try {
      count = rule.check(ctx).length;
    } catch {
      count = 1; // a rule that cannot evaluate the spec counts as one finding, as in the lint
    }
    if (!count) continue;
    const c = categories[rule.category];
    if (severity === 'error') c.errors += count;
    else if (severity === 'warn') c.warnings += count;
    else c.infos += count;
    c.score = Math.max(0, c.score - PENALTY[severity] * Math.min(count, MAX_COUNTED));
    findings.push({ ruleId: rule.id, category: rule.category, severity, description: rule.description, count });
  }

  const overall = Math.round(
    (Object.keys(WEIGHTS) as ScoreCategory[]).reduce((sum, k) => sum + categories[k].score * WEIGHTS[k], 0),
  );
  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.count - a.count);
  return { overall, grade: gradeOf(overall), categories, findings: findings.slice(0, 5) };
}
