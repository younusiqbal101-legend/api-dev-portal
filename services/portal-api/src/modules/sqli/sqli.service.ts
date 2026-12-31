/**
 * SQL injection protection in the portal:
 *   items        patterns, the general settings and the settings per API; DRAFT → SUBMITTED → APPROVED | REJECTED, a change
 *                is approved by someone who did not work on it. The settings of an API start with its development request.
 *   deployments  everything approved, written to kvms/<env>/sqli-protection.json and applied through the F7 configuration
 *                change (source SQLI); production waits for the job release-prod/apigee-kvm-sqli-protection
 *   try          runs the shared flow's own script on a sample request (nothing is stored or logged)
 */
import type { ZodTypeAny } from 'zod';
import { config } from '../../config';
import { query, queryOne, withTx } from '../../db/pool';
import { BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { latestRunFor } from '../provisioning/engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { CONFIG_JOB, changeBranch, configService, createCatalogueChange } from '../config/config.service';
import { configEnvironments, findEnvironment, repoPath } from '../config/config.standard';
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import {
  ACTIONS, builtInPatterns, DEFAULT_GENERAL, effectiveMode, environmentFile, FLOW_CALLOUT, GENERAL_KEY, generalValue, LOCATIONS, MAX_SCAN_KB, MODES, PatternBody as PatternBodyT, patternProblems,
  patternsValue, ProxySettings, proxyValue, requestSettings, runScan, ScanSettings, scansNothing, SQLI_AUTHORS, SQLI_DEPLOYERS, SQLI_ERRORS, SQLI_FLOW, SQLI_KVM, SQLI_REVIEWERS, SQLI_STAFF,
  TryResult, usesSqli,
} from './sqli.standard';
import { GeneralBody, ItemUpdate, PatternBody, PatternCreate, ProxyBody, TryInput } from './sqli.schema';

type Kind = 'PATTERN' | 'GENERAL' | 'PROXY';
interface ItemRow {
  id: string;
  kind: Kind;
  key: string;
  title: string;
  description: string | null;
  body: any;
  version: number;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  approved_version: number | null;
  approved_body: any;
  built_in: boolean;
  wired: boolean;
  created_by: string | null;
  updated_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_comment: string | null;
  created_at: string;
  updated_at: string;
}
type Db = { query: (sql: string, args: unknown[]) => Promise<any> };
interface DeployedItem { id: string; kind: Kind; key: string; version: number }

const SELECT = `SELECT i.*, uu.name AS updated_by_name, ru.name AS reviewed_by_name,
    coalesce((SELECT jsonb_object_agg(l.environment, l.version) FROM sqli_live l WHERE l.item_id = i.id), '{}'::jsonb) AS live
  FROM sqli_items i LEFT JOIN users uu ON uu.id = i.updated_by LEFT JOIN users ru ON ru.id = i.reviewed_by`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCHEMA: Record<Kind, ZodTypeAny> = { PATTERN: PatternBody, GENERAL: GeneralBody, PROXY: ProxyBody };
const LINK = '/security/sql-injection';
const TAB: Record<Kind, string> = { PATTERN: 'patterns', GENERAL: 'general', PROXY: 'apis' };
const linkTo = (i: Pick<ItemRow, 'id' | 'kind'>) => `${LINK}?tab=${TAB[i.kind]}&item=${i.id}`;
const label = (i: Pick<ItemRow, 'kind' | 'key'>) => (i.kind === 'PATTERN' ? `pattern ${i.key}` : i.kind === 'GENERAL' ? 'general settings' : `settings of ${i.key}`);
const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** jsonb does not keep the key order */
const sorted = (v: any): any =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;

function environmentOf(name: string) {
  const e = findEnvironment(name);
  if (!e) throw BadRequest(`Unknown environment "${name}". Allowed: ${configEnvironments().map((x) => x.name).join(', ')}`);
  return e;
}
async function load(id: string): Promise<ItemRow & Record<string, any>> {
  if (!UUID_RE.test(id)) throw NotFound('SQL injection setting');
  const i = await queryOne<ItemRow & Record<string, any>>(`${SELECT} WHERE i.id=$1`, [id]);
  if (!i) throw NotFound('SQL injection setting');
  return i;
}
const history = (db: Db, i: Pick<ItemRow, 'id' | 'version'>, action: string, userId: string | null, comment: string | null = null, body: unknown = null) =>
  db.query('INSERT INTO sqli_item_history(item_id, version, action, comment, body, user_id) VALUES ($1,$2,$3,$4,$5,$6)', [i.id, i.version, action, comment, body === null ? null : JSON.stringify(body), userId]);

function checkBody(kind: Kind, raw: unknown) {
  const parsed = SCHEMA[kind].safeParse(raw);
  if (!parsed.success) throw BadRequest('The settings are not valid', parsed.error.issues.map((x) => ({ path: ['body', ...x.path].join('.'), message: x.message })));
  const body = parsed.data;
  if (kind === 'PATTERN') {
    const problems = patternProblems(body.re);
    if (problems.length) throw BadRequest(problems.join('; '), problems.map((message) => ({ path: 'body.re', message })));
  }
  if (kind === 'GENERAL' && scansNothing(body)) throw BadRequest('The general settings must check at least one place – they protect every API without settings of its own');
  if (kind === 'PROXY') body.mode = effectiveMode(body);
  return body;
}
async function unknownPatterns(keys: string[]): Promise<string[]> {
  if (!keys.length) return [];
  const rows = await query<{ key: string }>(`SELECT key FROM sqli_items WHERE kind='PATTERN' AND key = ANY($1::text[])`, [keys]);
  return keys.filter((k) => !rows.some((r) => r.key === k));
}

/** Everything approved: what a deployment writes. A proxy that no longer calls the shared flow has no entry. */
async function approvedState() {
  const rows = await query<ItemRow>(`SELECT * FROM sqli_items WHERE approved_body IS NOT NULL AND (kind <> 'PROXY' OR wired) ORDER BY kind, key`);
  const of = (k: Kind) => rows.filter((r) => r.kind === k).map((r) => ({ key: r.key, body: r.approved_body }));
  return {
    rows,
    patterns: of('PATTERN') as { key: string; body: PatternBodyT }[],
    general: (of('GENERAL')[0]?.body ?? DEFAULT_GENERAL) as ScanSettings,
    proxies: of('PROXY') as { key: string; body: ProxySettings }[],
  };
}
/** version per item in an environment: what is live, for production what was last prepared for the release-prod job */
async function deployedVersions(env: { name: string; production: boolean }): Promise<Map<string, number>> {
  if (!env.production) {
    const rows = await query<{ item_id: string; version: number }>('SELECT item_id, version FROM sqli_live WHERE environment=$1', [env.name]);
    return new Map(rows.map((r) => [r.item_id, r.version]));
  }
  const d = await queryOne<{ items: DeployedItem[] }>(
    `SELECT d.items FROM sqli_deployments d JOIN config_changes c ON c.id = d.config_change_id WHERE d.environment=$1 AND c.status IN ('AWAITING_MANUAL','SUCCEEDED') ORDER BY d.created_at DESC LIMIT 1`, [env.name]);
  return new Map((d?.items ?? []).map((i) => [i.id, i.version]));
}

export const sqliService = {
  standard() {
    return {
      sharedFlow: SQLI_FLOW,
      kvm: SQLI_KVM,
      modes: MODES,
      actions: ACTIONS,
      locations: LOCATIONS,
      maxScanKb: MAX_SCAN_KB,
      errors: SQLI_ERRORS,
      flowCallout: FLOW_CALLOUT,
      builtIn: builtInPatterns().map((p) => p.id),
      roles: { staff: SQLI_STAFF, authors: SQLI_AUTHORS, reviewers: SQLI_REVIEWERS, deployers: SQLI_DEPLOYERS },
      environments: configEnvironments().map((e) => ({ name: e.name, production: e.production })),
      jobs: { nonProduction: CONFIG_JOB, production: releaseJobName('kvm', SQLI_KVM, 'prod') },
      path: repoPath.kvm('<env>', SQLI_KVM),
    };
  },

  async overview() {
    const items = await query<ItemRow & Record<string, any>>(`${SELECT} ORDER BY i.kind, i.key`);
    const unprotected = await query<{ proxy_name: string; environments: string[]; dev_request_id: string | null }>(
      `SELECT d.proxy_name, array_agg(DISTINCT d.environment ORDER BY d.environment) AS environments, (array_agg(d.dev_request_id ORDER BY d.deployed_at DESC))[1] AS dev_request_id
         FROM api_deployments d WHERE NOT EXISTS (SELECT 1 FROM sqli_items i WHERE i.kind='PROXY' AND i.key = d.proxy_name AND i.wired)
        GROUP BY d.proxy_name ORDER BY d.proxy_name`,
    );
    const approved = (await approvedState()).rows;
    const environments = [];
    for (const e of configEnvironments()) {
      const deployed = await deployedVersions(e);
      const last = await queryOne(
        `SELECT d.id, d.created_at, c.status, c.finished_at, u.name AS requested_by_name FROM sqli_deployments d LEFT JOIN config_changes c ON c.id = d.config_change_id LEFT JOIN users u ON u.id = d.requested_by
          WHERE d.environment=$1 ORDER BY d.created_at DESC LIMIT 1`, [e.name]);
      environments.push({ name: e.name, production: e.production, lastDeployment: last, pending: approved.filter((r) => deployed.get(r.id) !== r.approved_version).length });
    }
    return {
      general: items.find((i) => i.kind === 'GENERAL') ?? null,
      patterns: items.filter((i) => i.kind === 'PATTERN'),
      proxies: items.filter((i) => i.kind === 'PROXY'),
      unprotected,
      environments,
    };
  },

  async get(id: string) {
    const i = await load(id);
    const hist = await query('SELECT h.*, u.name AS user_name FROM sqli_item_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.item_id=$1 ORDER BY h.created_at DESC LIMIT 100', [id]);
    const value = i.kind === 'GENERAL' ? generalValue(i.body) : i.kind === 'PROXY' ? proxyValue(i.body) : (patternsValue([{ key: i.key, body: { ...i.body, enabled: true } }]).patterns[0] ?? null);
    return { ...i, history: hist, kvmValue: value };
  },

  checkPattern: (re: string) => ({ problems: patternProblems(re) }),

  async createPattern(input: PatternCreate, user: AuthUser) {
    const body = checkBody('PATTERN', input.body);
    if (await queryOne(`SELECT id FROM sqli_items WHERE kind='PATTERN' AND key=$1`, [input.key])) throw Conflict(`The pattern ${input.key} already exists`);
    const row = await withTx(async (db) => {
      const { rows } = await db.query<ItemRow>(
        `INSERT INTO sqli_items(kind, key, title, description, body, created_by, updated_by) VALUES ('PATTERN',$1,$2,$3,$4,$5,$5) RETURNING *`,
        [input.key, input.title, input.description ?? null, JSON.stringify(body), user.id]);
      await history(db, rows[0]!, 'CREATED', user.id, input.comment ?? null, body);
      return rows[0]!;
    });
    await audit(user.id, 'SQLI_ITEM_CREATED', 'sqli_item', row.id, { kind: 'PATTERN', key: input.key });
    return this.get(row.id);
  },

  async update(id: string, input: ItemUpdate, user: AuthUser) {
    const i = await load(id);
    if (i.status === 'SUBMITTED') throw InvalidState('The change is waiting for review – withdraw it before changing it');
    if (i.kind === 'PROXY' && !i.wired) throw InvalidState(`${i.key} does not call the check: switch the SQL injection protection on in a development request of this API first`);
    const body = checkBody(i.kind, input.body);
    if (i.kind === 'PROXY') {
      const unknown = await unknownPatterns(body.excludePatterns);
      if (unknown.length) throw BadRequest(`Unknown pattern(s): ${unknown.join(', ')}`);
    }
    const row = await withTx(async (db) => {
      // a draft keeps its number; the first change after an approval starts the next version
      const { rows } = await db.query<ItemRow>(
        `UPDATE sqli_items SET title=$3, description=$4, body=$5, version = CASE WHEN version = approved_version THEN version + 1 ELSE version END, status='DRAFT', updated_by=$6, review_comment=NULL, updated_at=now()
          WHERE id=$1 AND version=$2 AND status <> 'SUBMITTED' RETURNING *`,
        [id, input.version, input.title ?? i.title, input.description ?? i.description, JSON.stringify(body), user.id]);
      if (!rows[0]) throw Conflict('Someone else changed this in the meantime – reload and try again');
      await history(db, rows[0], 'UPDATED', user.id, input.comment ?? null, body);
      return rows[0];
    });
    await audit(user.id, 'SQLI_ITEM_UPDATED', 'sqli_item', id, { kind: i.kind, key: i.key, version: row.version });
    return this.get(id);
  },

  async submit(id: string, user: AuthUser) {
    const i = await load(id);
    if (!['DRAFT', 'REJECTED'].includes(i.status)) throw InvalidState(`Only DRAFT or REJECTED changes can be submitted (status ${i.status})`);
    checkBody(i.kind, i.body);
    await withTx(async (db) => {
      await db.query(`UPDATE sqli_items SET status='SUBMITTED', updated_by=$2, updated_at=now() WHERE id=$1`, [id, user.id]);
      await history(db, i, 'SUBMITTED', user.id);
    });
    await audit(user.id, 'SQLI_ITEM_SUBMITTED', 'sqli_item', id, { kind: i.kind, key: i.key, version: i.version });
    for (const r of ['REVIEWER', 'SECURITY'] as const)
      await notifyRole(r, `SQL injection protection to review: ${label(i)}`, `${user.name} submitted version ${i.version}.`, linkTo(i)).catch(() => undefined);
    return this.get(id);
  },

  async approve(id: string, input: { version?: number; comment?: string }, user: AuthUser) {
    const i = await load(id);
    if (i.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED changes can be approved (status ${i.status})`);
    if (input.version && input.version !== i.version) throw Conflict('The change is not the one you looked at – reload and review it again');
    // whoever worked on this change (not only the one who submitted it) cannot approve it
    const own = await queryOne(
      `SELECT 1 FROM sqli_item_history h WHERE h.item_id=$1 AND h.user_id=$2 AND h.action IN ('CREATED','UPDATED','SUBMITTED')
         AND h.created_at > coalesce((SELECT max(p.created_at) FROM sqli_item_history p WHERE p.item_id=$1 AND p.action IN ('APPROVED','DISCARDED','PROVISIONED')), '-infinity')`, [id, user.id]);
    if (own || i.updated_by === user.id) throw Forbidden('You cannot approve your own change – another reviewer must approve it');
    const body = checkBody(i.kind, i.body);
    await withTx(async (db) => {
      const { rows } = await db.query(
        `UPDATE sqli_items SET status='APPROVED', approved_version=version, approved_body=$3, reviewed_by=$4, reviewed_at=now(), review_comment=$5, updated_at=now() WHERE id=$1 AND status='SUBMITTED' AND version=$2 RETURNING id`,
        [id, i.version, JSON.stringify(body), user.id, input.comment ?? null]);
      if (!rows[0]) throw Conflict('The change was withdrawn or decided in the meantime');
      await history(db, i, 'APPROVED', user.id, input.comment ?? null, body);
    });
    await audit(user.id, 'SQLI_ITEM_APPROVED', 'sqli_item', id, { kind: i.kind, key: i.key, version: i.version });
    if (i.updated_by) await notify(i.updated_by, `SQL injection protection approved: ${label(i)}`, `Version ${i.version} is approved. It takes effect with the next deployment (Security → SQL Injection → Deployments).`, linkTo(i));
    return this.get(id);
  },

  async reject(id: string, comment: string, user: AuthUser) {
    const i = await load(id);
    if (i.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED changes can be rejected (status ${i.status})`);
    await withTx(async (db) => {
      await db.query(`UPDATE sqli_items SET status='REJECTED', reviewed_by=$2, reviewed_at=now(), review_comment=$3, updated_at=now() WHERE id=$1`, [id, user.id, comment]);
      await history(db, i, 'REJECTED', user.id, comment);
    });
    await audit(user.id, 'SQLI_ITEM_REJECTED', 'sqli_item', id, { kind: i.kind, key: i.key, version: i.version });
    if (i.updated_by) await notify(i.updated_by, `SQL injection protection rejected: ${label(i)}`, comment, linkTo(i));
    return this.get(id);
  },

  /** Back to the approved version (also withdraws a submitted change); a pattern that was never approved is deleted. */
  async discard(id: string, user: AuthUser) {
    const i = await load(id);
    if (i.status === 'APPROVED') throw InvalidState('There is no open change to discard');
    if (i.status === 'SUBMITTED' && i.updated_by !== user.id) throw Forbidden('Only the person who submitted the change can withdraw it');
    if (!i.approved_body) {
      await query('DELETE FROM sqli_items WHERE id=$1', [id]);
      await audit(user.id, 'SQLI_ITEM_DISCARDED', 'sqli_item', id, { kind: i.kind, key: i.key, deleted: true });
      return { id, deleted: true };
    }
    await withTx(async (db) => {
      await db.query(`UPDATE sqli_items SET body=approved_body, version=approved_version, status='APPROVED', review_comment=NULL, updated_at=now() WHERE id=$1`, [id]);
      await history(db, i, 'DISCARDED', user.id);
    });
    await audit(user.id, 'SQLI_ITEM_DISCARDED', 'sqli_item', id, { kind: i.kind, key: i.key, version: i.version });
    return this.get(id);
  },

  // ---------------------------------------------------------------- try a request
  async tryRequest(input: TryInput): Promise<TryResult> {
    let kvm: { patterns: unknown; general: unknown; proxy?: unknown };
    if (input.re !== undefined) {
      const problems = patternProblems(input.re);
      if (problems.length) throw BadRequest(problems.join('; '));
      const everywhere = { scan: true, names: [] };
      kvm = {
        patterns: patternsValue([{ key: 'this-pattern', body: { re: input.re, locations: [], enabled: true } }]),
        general: generalValue({ action: 'BLOCK', query: everywhere, path: everywhere, headers: everywhere, payload: everywhere }),
      };
    } else {
      const items = await query<ItemRow>('SELECT * FROM sqli_items');
      const pick = (i: ItemRow) => (input.drafts ? i.body : i.approved_body);
      const proxy = input.proxy ? items.find((i) => i.kind === 'PROXY' && i.key === input.proxy) : undefined;
      if (input.proxy && !proxy) throw NotFound(`SQL injection settings of ${input.proxy}`);
      const general = items.find((i) => i.kind === 'GENERAL');
      kvm = {
        patterns: patternsValue(items.filter((i) => i.kind === 'PATTERN' && pick(i)).map((i) => ({ key: i.key, body: pick(i) }))),
        general: generalValue((general && pick(general)) ?? DEFAULT_GENERAL),
        ...(proxy ? { proxy: proxyValue(pick(proxy)) } : {}),
      };
    }
    try {
      return runScan(kvm, input.request);
    } catch {
      throw BadRequest('The check took too long for this request');
    }
  },

  // ---------------------------------------------------------------- development request
  /** What the zod schema cannot know: excluded patterns must exist. */
  async requestIssues(c: DevRequestConfig): Promise<{ path: string; message: string }[]> {
    if (!usesSqli(c) || requestSettings(c).mode !== 'SPECIFIC') return [];
    const unknown = await unknownPatterns(c.sqlInjection.excludePatterns);
    return unknown.length ? [{ path: 'sqlInjection.excludePatterns', message: `Unknown SQL injection pattern(s): ${unknown.join(', ')}` }] : [];
  },

  /**
   * After a successful provisioning: the settings of the reviewed development request are the proxy's approved settings
   * and live in dev (its KVM entry was written by the DEPLOY_KVMS step). Switched off = the proxy no longer calls the check.
   */
  async recordProvisioned(c: DevRequestConfig, userId: string | null) {
    const env = configEnvironments().find((e) => !e.production && (e.apigeeEnv === config.apigee.devEnv || e.name === config.apigee.devEnv))?.name ?? config.apigee.devEnv;
    const cur = await queryOne<ItemRow>(`SELECT * FROM sqli_items WHERE kind='PROXY' AND key=$1`, [c.proxyName]);
    if (!usesSqli(c)) {
      if (cur?.wired) {
        await withTx(async (db) => {
          await db.query('UPDATE sqli_items SET wired=false, updated_at=now() WHERE id=$1', [cur.id]);
          await history(db, cur, 'PROVISIONED', userId, 'switched off in the development request: the proxy no longer calls the check');
          await db.query('DELETE FROM sqli_live WHERE item_id=$1 AND environment=$2', [cur.id, env]);
        });
      }
      return;
    }
    const body = requestSettings(c);
    if (body.maxScanKb) body.maxScanKb = Math.min(body.maxScanKb, MAX_SCAN_KB);
    await withTx(async (db) => {
      let row: ItemRow;
      if (!cur) {
        const { rows } = await db.query<ItemRow>(
          `INSERT INTO sqli_items(kind, key, title, body, status, approved_version, approved_body, created_by, updated_by) VALUES ('PROXY',$1,$2,$3,'APPROVED',1,$3,$4,$4) RETURNING *`,
          [c.proxyName, c.description || c.proxyName, JSON.stringify(body), userId]);
        row = rows[0]!;
      } else {
        const unchanged = same(cur.approved_body, body);
        const { rows } = await db.query<ItemRow>(
          `UPDATE sqli_items SET body=$2, approved_body=$2, version=$3, approved_version=$3, status='APPROVED', wired=true, updated_by=$4, review_comment=NULL, updated_at=now() WHERE id=$1 RETURNING *`,
          [cur.id, JSON.stringify(body), unchanged ? cur.approved_version : Math.max(cur.version, cur.approved_version ?? 0) + 1, userId]);
        row = rows[0]!;
      }
      await history(db, row, 'PROVISIONED', userId, 'settings of the approved development request', body);
      await db.query(
        `INSERT INTO sqli_live(item_id, environment, version, deployment_id, deployed_at) VALUES ($1,$2,$3,NULL,now())
         ON CONFLICT (item_id, environment) DO UPDATE SET version=EXCLUDED.version, deployment_id=NULL, deployed_at=now()`, [row.id, env, row.version]);
    });
  },

  // ---------------------------------------------------------------- deployments
  async preview(environment: string) {
    const env = environmentOf(environment);
    const state = await approvedState();
    const deployed = await deployedVersions(env);
    const file = environmentFile(env.folder, state);
    const open = await query<ItemRow>(`SELECT * FROM sqli_items WHERE status <> 'APPROVED' ORDER BY kind, key`);
    const warnings: string[] = [];
    if (env.apigeeEnv && env.readable) {
      const missing = await apigeeClient.undeployedSharedFlows([SQLI_FLOW], env.apigeeEnv).catch(() => [] as string[]);
      if (missing.length) warnings.push(`${SQLI_FLOW} is not deployed in ${env.name} yet: the settings are stored but nothing reads them (Admin → Integration Health → Platform artifacts)`);
    }
    if (!state.patterns.some((p) => p.body.enabled)) warnings.push('Every pattern is switched off: the shared flow then uses its built-in patterns');
    return {
      environment: env.name,
      production: env.production,
      items: state.rows.map((r) => {
        const v = deployed.get(r.id);
        return { id: r.id, kind: r.kind, key: r.key, title: r.title, version: r.approved_version, deployedVersion: v ?? null, change: v === undefined ? 'NEW' : v === r.approved_version ? 'UNCHANGED' : 'CHANGED' };
      }),
      notIncluded: open.map((o) => ({ id: o.id, kind: o.kind, key: o.key, title: o.title, version: o.version, status: o.status })),
      file: file.path,
      branch: changeBranch({ source: 'SQLI', proxy_name: null, environment: env.name }),
      job: env.production ? releaseJobName('kvm', SQLI_KVM, 'prod') : CONFIG_JOB,
      warnings,
    };
  },

  async deploy(input: { environment: string; comment?: string }, user: AuthUser) {
    const env = environmentOf(input.environment);
    const state = await approvedState();
    let file;
    try {
      file = environmentFile(env.folder, state);
    } catch (e: any) {
      throw BadRequest(e.message);
    }
    const change = await createCatalogueChange({ environment: env.name, source: 'SQLI', files: [file], kvms: [SQLI_KVM], secretRefs: [], prune: false, comment: input.comment ?? null }, user);
    const items: DeployedItem[] = state.rows.map((r) => ({ id: r.id, kind: r.kind, key: r.key, version: r.approved_version! }));
    const d = await queryOne<{ id: string }>(
      'INSERT INTO sqli_deployments(environment, items, config_change_id, comment, requested_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [env.name, JSON.stringify(items), change.id, input.comment ?? null, user.id]);
    await audit(user.id, 'SQLI_DEPLOYMENT_REQUESTED', 'sqli_deployment', d!.id, { environment: env.name, items: items.length, configChange: change.id });
    return this.getDeployment(d!.id);
  },

  listDeployments: () =>
    query(
      `SELECT d.id, d.environment, d.comment, d.created_at, jsonb_array_length(d.items)::int AS item_count, u.name AS requested_by_name,
              c.id AS change_id, c.status, c.pr_url, c.build_url, c.error, c.manual_jobs, c.finished_at
         FROM sqli_deployments d LEFT JOIN config_changes c ON c.id = d.config_change_id LEFT JOIN users u ON u.id = d.requested_by
        ORDER BY d.created_at DESC LIMIT 200`),

  async getDeployment(id: string) {
    if (!UUID_RE.test(id)) throw NotFound('SQL injection deployment');
    const d = await queryOne<any>('SELECT d.*, u.name AS requested_by_name FROM sqli_deployments d LEFT JOIN users u ON u.id = d.requested_by WHERE d.id=$1', [id]);
    if (!d) throw NotFound('SQL injection deployment');
    const change = d.config_change_id ? await configService.getChange(d.config_change_id) : null;
    const { files: _files, ...changeView } = (change ?? {}) as any;
    return { ...d, change: change ? changeView : null, status: change?.status ?? 'PENDING', run: change ? await latestRunFor(d.config_change_id) : null };
  },

  async retryDeployment(id: string, user: AuthUser) {
    const d = await this.getDeployment(id);
    if (!d.config_change_id) throw InvalidState('No configuration change to retry');
    await configService.retryChange(d.config_change_id, user);
    return this.getDeployment(id);
  },

  /** Called by the F7 change workflow when an SQLI change finished (non-prod: applied and verified). */
  async onChangeFinished(changeId: string, outcome: 'SUCCEEDED' | 'AWAITING_MANUAL') {
    const d = await queryOne<{ id: string; environment: string; items: DeployedItem[] }>('SELECT id, environment, items FROM sqli_deployments WHERE config_change_id=$1', [changeId]);
    if (!d) return;
    const ids = d.items.map((i) => i.id);
    const known = new Set((await query<{ id: string }>('SELECT id FROM sqli_items WHERE id = ANY($1::uuid[])', [ids])).map((r) => r.id));
    await withTx(async (db) => {
      for (const i of d.items.filter((x) => known.has(x.id))) {
        if (outcome === 'SUCCEEDED')
          await db.query(
            `INSERT INTO sqli_live(item_id, environment, version, deployment_id, deployed_at) VALUES ($1,$2,$3,$4,now())
             ON CONFLICT (item_id, environment) DO UPDATE SET version=EXCLUDED.version, deployment_id=EXCLUDED.deployment_id, deployed_at=now()`, [i.id, d.environment, i.version, d.id]);
        await history(db, i, outcome === 'SUCCEEDED' ? 'DEPLOYED' : 'PREPARED_FOR_PRODUCTION', null, `${d.environment} (deployment ${d.id.slice(0, 8)})`);
      }
    });
  },
};
