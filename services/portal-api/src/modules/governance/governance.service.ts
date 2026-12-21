import { query, queryOne } from '../../db/pool';
import { NotFound } from '../../common/errors';
import { describeRules, lintSpec, RuleOverrides } from './ruleEngine';
import type { OpenApiDoc } from './rules';
import { activeWaivers, registryViolations } from '../designgov/designgov.service';

export interface RulesetRow {
  id: string;
  name: string;
  version: number;
  rules: RuleOverrides;
  active: boolean;
  created_at: string;
}

export async function getActiveRuleset(): Promise<RulesetRow | null> {
  return queryOne<RulesetRow>('SELECT * FROM rulesets WHERE active LIMIT 1');
}

/**
 * Lints with the active ruleset, the approved rule waivers of the API (F1) and the naming registry's duplicate check
 * (NAME-001 / NAME-002, F1). `registry: false` skips the registry (e.g. when re-checking stored designs in bulk).
 */
export async function lintWithActiveRuleset(doc: OpenApiDoc, opts: { registry?: boolean } = {}) {
  const rs = await getActiveRuleset();
  const apiName = String(doc?.info?.['x-api-metadata']?.apiName ?? '');
  const [waivers, extra] = await Promise.all([
    apiName ? activeWaivers(apiName) : Promise.resolve([]),
    opts.registry === false ? Promise.resolve([]) : registryViolations(doc),
  ]);
  return lintSpec(doc, rs?.rules ?? {}, rs?.id, { waivers, extra, rulesetVersion: rs?.version });
}

export async function listRulesets() {
  return query<RulesetRow>('SELECT * FROM rulesets ORDER BY name, version DESC');
}

export async function getRulesetWithRules(id?: string) {
  const rs = id ? await queryOne<RulesetRow>('SELECT * FROM rulesets WHERE id=$1', [id]) : await getActiveRuleset();
  if (id && !rs) throw NotFound('Ruleset');
  return { ruleset: rs, rules: describeRules(rs?.rules ?? {}) };
}

/** Publishes a new version of the ruleset and makes it active (previous versions retained for audit). */
export async function publishRuleset(name: string, rules: RuleOverrides, userId: string) {
  const last = await queryOne<{ version: number }>('SELECT max(version) AS version FROM rulesets WHERE name=$1', [name]);
  const version = (last?.version ?? 0) + 1;
  await query('UPDATE rulesets SET active=false WHERE active');
  return queryOne<RulesetRow>(
    'INSERT INTO rulesets(name, version, rules, active, created_by) VALUES ($1,$2,$3,true,$4) RETURNING *',
    [name, version, rules, userId],
  );
}
