/**
 * Configuration management framework – the KVM configuration catalogue in the portal:
 *   entries     environment + KVM + key + value (secrets: Secret Manager reference only) with an APIM task;
 *               DRAFT → SUBMITTED → APPROVED (or REJECTED); a removal is a change of its own (approved → REMOVED)
 *   copy        approved / current values of one environment become drafts in another (secrets need their value)
 *   deployments approved snapshots of a selection (KVMs, APIM tasks, entries) are merged into kvms/<env>/<kvm>.json and
 *               applied through the F7 configuration change (source KVM_CATALOGUE); production waits for the release-prod job
 *   live check  what is in the environment KVM compared with the catalogue (secret values are never read or compared)
 */
import { config, isMock } from '../../config';
import { query, queryOne, withTx } from '../../db/pool';
import { BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import type { AuthUser } from '../../types/domain';
import { hasRole } from '../../middleware/auth';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { latestRunFor } from '../provisioning/engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { githubClient } from '../../integrations/github/github.client';
import { releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { secretService } from '../../integrations/secrets/secret.service';
import { CONFIG_JOB, changeBranch, configService, createCatalogueChange } from '../config/config.service';
import { configEnvironments, findEnvironment, repoPath } from '../config/config.standard';
import {
  ChangeType, EntryStatus, flowCalloutSnippet, KVC_AUTHORS, KVC_DEPLOYERS, KVC_REVIEWERS, KVC_STAFF, kvmFileText, LOOKUP_USAGE, MASKED_KEYS_ENTRY, mergeKvmFile,
  reservedKvms, secretIdOf, Snapshot, Upsert, valueProblems,
} from './kvmconfig.standard';
import type { EntryInput, EntryUpdate, Selection } from './kvmconfig.schema';

export interface EntryRow {
  id: string;
  environment: string;
  kvm_name: string;
  key_name: string;
  description: string | null;
  apim_task: string;
  secret: boolean;
  value: string | null;
  secret_ref: string | null;
  version: number;
  status: EntryStatus;
  change_type: ChangeType;
  approved_version: number | null;
  approved_snapshot: Snapshot | null;
  created_by: string | null;
  updated_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_comment: string | null;
  created_at: string;
  updated_at: string;
}

const SELECT = `SELECT e.*, cu.name AS created_by_name, uu.name AS updated_by_name, ru.name AS reviewed_by_name,
    l.version AS live_version, l.deployed_at AS live_at
  FROM kvm_entries e
  LEFT JOIN users cu ON cu.id = e.created_by LEFT JOIN users uu ON uu.id = e.updated_by LEFT JOIN users ru ON ru.id = e.reviewed_by
  LEFT JOIN kvm_entry_live l ON l.entry_id = e.id`;

/** key names of a KVM file in git (empty for a missing or unreadable file – mergeKvmFile reports a broken one) */
const entryNames = (text: string | undefined): string[] => {
  try {
    const f = text === undefined ? null : JSON.parse(text);
    return Array.isArray(f?.entries) ? f.entries.map((e: any) => e?.name).filter((n: unknown) => typeof n === 'string') : [];
  } catch {
    return [];
  }
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function environmentOf(name: string) {
  const e = findEnvironment(name);
  if (!e) throw BadRequest(`Unknown environment "${name}". Allowed: ${configEnvironments().map((x) => x.name).join(', ')}`);
  return e;
}
function notReserved(kvm: string) {
  if (reservedKvms().includes(kvm)) throw BadRequest(`${kvm} belongs to a platform framework and is managed on its own page`);
}
/** what an entry is now, for history and audit – a secret only as its reference */
const snapshotOf = (e: Pick<EntryRow, 'version' | 'secret' | 'value' | 'secret_ref'>, removed = false): Snapshot => ({
  version: e.version, secret: e.secret, value: e.secret ? null : e.value, secretRef: e.secret ? e.secret_ref : null, ...(removed ? { removed: true } : {}),
});
/** pending = a newer version than the approved one is being worked on */
const decorate = (e: EntryRow & Record<string, any>) => ({
  ...e,
  pendingChange: e.approved_version !== null && e.approved_version !== e.version && e.status !== 'APPROVED' && e.status !== 'REMOVED',
  deployable: !!e.approved_snapshot,
  liveInSync: e.live_version !== null && e.live_version !== undefined && e.live_version === e.approved_version,
});

async function load(id: string): Promise<EntryRow & Record<string, any>> {
  if (!UUID_RE.test(id)) throw NotFound('KVM entry');
  const e = await queryOne<EntryRow & Record<string, any>>(`${SELECT} WHERE e.id=$1`, [id]);
  if (!e) throw NotFound('KVM entry');
  return e;
}
async function history(db: { query: (sql: string, args: unknown[]) => Promise<unknown> } | null, e: Pick<EntryRow, 'id' | 'version'>, action: string, user: AuthUser | null, opts: { apimTask?: string | null; comment?: string | null; snapshot?: Snapshot | null } = {}) {
  const sql = `INSERT INTO kvm_entry_history(entry_id, version, action, apim_task, comment, snapshot, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`;
  const args = [e.id, e.version, action, opts.apimTask ?? null, opts.comment ?? null, opts.snapshot ? JSON.stringify(opts.snapshot) : null, user?.id ?? null];
  if (db) await db.query(sql, args);
  else await query(sql, args);
}
const reviewersNotice = async (title: string, body: string, link: string) => {
  for (const r of ['REVIEWER', 'OPS'] as const) await notifyRole(r, title, body, link).catch(() => undefined);
};

/** Stores a secret value in Secret Manager and returns the version reference (the value is never kept). */
async function storeSecret(environment: string, kvm: string, key: string, value: string) {
  if (!value) throw BadRequest('Enter the secret value');
  return secretService.put(secretIdOf(environment, kvm, key), value, { kvm: kvm.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 63), env: environment.toLowerCase().slice(0, 63) });
}

export const kvmConfigService = {
  standard() {
    return {
      environments: configEnvironments().map((e) => ({ name: e.name, production: e.production, readable: e.readable })),
      reservedKvms: reservedKvms(),
      maskedKeysEntry: MASKED_KEYS_ENTRY,
      roles: { staff: KVC_STAFF, authors: KVC_AUTHORS, reviewers: KVC_REVIEWERS, deployers: KVC_DEPLOYERS },
      lookup: { ...LOOKUP_USAGE, example: flowCalloutSnippet('backend-config', 'timeoutMs', { assignTo: 'backend.timeoutMs' }), secretExample: flowCalloutSnippet('backend-config', 'partnerApiKey', { secret: true, assignTo: 'private.partner.apiKey' }) },
      paths: { kvm: repoPath.kvm('<env>', '<kvm>') },
      jobs: { nonProduction: CONFIG_JOB, production: releaseJobName('kvm', '<kvm>', 'prod') },
      baseBranch: config.github.baseBranch,
    };
  },

  // ---------------------------------------------------------------- entries
  async list(f: { environment?: string; kvm?: string; task?: string; status?: string; q?: string }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.environment) where.push(`e.environment=$${args.push(f.environment)}`);
    if (f.kvm) where.push(`e.kvm_name=$${args.push(f.kvm)}`);
    if (f.task) where.push(`(e.apim_task=$${args.push(f.task)} OR EXISTS (SELECT 1 FROM kvm_entry_history h WHERE h.entry_id=e.id AND h.apim_task=$${args.length}))`);
    if (f.status) where.push(`e.status=$${args.push(f.status)}`);
    if (f.q) where.push(`(e.key_name ILIKE $${args.push(`%${f.q}%`)} OR e.kvm_name ILIKE $${args.length} OR coalesce(e.description,'') ILIKE $${args.length})`);
    const rows = await query<EntryRow & Record<string, any>>(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.environment, e.kvm_name, e.key_name LIMIT 1000`, args);
    return rows.map(decorate);
  },

  async facets() {
    const kvms = await query<{ environment: string; kvm_name: string; entries: number; approved: number; pending: number }>(
      `SELECT environment, kvm_name, count(*)::int AS entries,
         count(*) FILTER (WHERE approved_snapshot IS NOT NULL AND status <> 'REMOVED')::int AS approved,
         count(*) FILTER (WHERE status IN ('DRAFT','SUBMITTED','REJECTED'))::int AS pending
       FROM kvm_entries GROUP BY environment, kvm_name ORDER BY environment, kvm_name`,
    );
    const tasks = await query<{ apim_task: string }>(`SELECT DISTINCT apim_task FROM kvm_entry_history WHERE apim_task IS NOT NULL ORDER BY apim_task`);
    const counts = await query<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM kvm_entries GROUP BY status`);
    return { kvms, tasks: tasks.map((t) => t.apim_task), statuses: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
  },

  async get(id: string) {
    const e = await load(id);
    const hist = await query(
      `SELECT h.*, u.name AS user_name FROM kvm_entry_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.entry_id=$1 ORDER BY h.created_at DESC LIMIT 200`, [id]);
    const deployments = await query(
      `SELECT d.id, d.environment, d.created_at, c.status, c.pr_url, c.build_url FROM kvm_deployments d LEFT JOIN config_changes c ON c.id = d.config_change_id
        WHERE d.entries @> $1::jsonb ORDER BY d.created_at DESC LIMIT 20`, [JSON.stringify([{ id }])]);
    const siblings = await query<{ id: string; environment: string; status: string; version: number; approved_version: number | null }>(
      `SELECT id, environment, status, version, approved_version FROM kvm_entries WHERE kvm_name=$1 AND key_name=$2 AND id<>$3 ORDER BY environment`, [e.kvm_name, e.key_name, id]);
    return { ...decorate(e), history: hist, deployments, otherEnvironments: siblings, snippet: flowCalloutSnippet(e.kvm_name, e.key_name, { secret: e.secret, assignTo: e.secret ? 'private.config.value' : undefined }) };
  },

  async create(input: EntryInput, user: AuthUser) {
    const env = environmentOf(input.environment);
    notReserved(input.kvmName);
    if (input.keyName === MASKED_KEYS_ENTRY) throw BadRequest(`${MASKED_KEYS_ENTRY} is written by the portal`);
    const existing = await queryOne<{ id: string; status: string }>(`SELECT id, status FROM kvm_entries WHERE environment=$1 AND kvm_name=$2 AND key_name=$3`, [env.name, input.kvmName, input.keyName]);
    if (existing) throw Conflict(`${input.kvmName} / ${input.keyName} already exists in ${env.name} (status ${existing.status}) – change that entry instead`);
    if (input.value === undefined) throw BadRequest('Enter the value');
    let value: string | null = input.value;
    let secretRef: string | null = null;
    if (input.secret) {
      secretRef = await storeSecret(env.name, input.kvmName, input.keyName, input.value);
      value = null;
    }
    const row = await withTx(async (db) => {
      const { rows } = await db.query<EntryRow>(
        `INSERT INTO kvm_entries(environment, kvm_name, key_name, description, apim_task, secret, value, secret_ref, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *`,
        [env.name, input.kvmName, input.keyName, input.description ?? null, input.apimTask, input.secret, value, secretRef, user.id],
      );
      await history(db, rows[0]!, 'CREATED', user, { apimTask: input.apimTask, snapshot: snapshotOf(rows[0]!) });
      return rows[0]!;
    });
    await audit(user.id, 'KVM_ENTRY_CREATED', 'kvm_entry', row.id, { environment: env.name, kvm: input.kvmName, key: input.keyName, secret: input.secret, apimTask: input.apimTask });
    return this.get(row.id);
  },

  async update(id: string, input: EntryUpdate, user: AuthUser) {
    const e = await load(id);
    if (e.status === 'SUBMITTED') throw InvalidState('The entry is waiting for review – ask the reviewer to reject it before changing it');
    let value: string | null = e.value;
    let secretRef: string | null = e.secret_ref;
    if (input.secret) {
      if (input.value !== undefined && input.value !== '') secretRef = await storeSecret(e.environment, e.kvm_name, e.key_name, input.value);
      else if (!e.secret || !e.secret_ref) throw BadRequest('Enter the secret value');
      value = null;
    } else {
      if (input.value === undefined) {
        if (e.secret) throw BadRequest('Enter the plain value (the secret is not copied into a plain value)');
      } else value = input.value;
      secretRef = null;
    }
    const before = snapshotOf(e);
    const updated = await withTx(async (db) => {
      const { rows } = await db.query<EntryRow>(
        `UPDATE kvm_entries SET value=$2, secret=$3, secret_ref=$4, apim_task=$5, description=$6, version=version+1, status='DRAFT', change_type='UPSERT',
           updated_by=$7, review_comment=NULL, updated_at=now() WHERE id=$1 RETURNING *`,
        [id, value, input.secret, secretRef, input.apimTask, input.description ?? e.description, user.id],
      );
      await history(db, rows[0]!, 'UPDATED', user, { apimTask: input.apimTask, snapshot: snapshotOf(rows[0]!), comment: e.status === 'REMOVED' ? 'entry brought back' : null });
      return rows[0]!;
    });
    const secretChanged = before.secretRef !== snapshotOf(updated).secretRef;
    await audit(user.id, 'KVM_ENTRY_UPDATED', 'kvm_entry', id, { version: updated.version, apimTask: input.apimTask, secret: updated.secret, secretChanged, valueChanged: !updated.secret && before.value !== updated.value });
    return this.get(id);
  },

  async submit(id: string, user: AuthUser) {
    const e = await load(id);
    if (!['DRAFT', 'REJECTED'].includes(e.status)) throw InvalidState(`Only DRAFT or REJECTED entries can be submitted (status ${e.status})`);
    if (e.change_type === 'UPSERT') {
      const problems = valueProblems(e);
      if (problems.length) throw BadRequest(problems.join('; '));
    }
    await withTx(async (db) => {
      await db.query(`UPDATE kvm_entries SET status='SUBMITTED', updated_by=$2, updated_at=now() WHERE id=$1`, [id, user.id]);
      await history(db, e, 'SUBMITTED', user, { apimTask: e.apim_task });
    });
    await audit(user.id, 'KVM_ENTRY_SUBMITTED', 'kvm_entry', id, { version: e.version, changeType: e.change_type });
    await reviewersNotice(`KVM entry to review: ${e.kvm_name} / ${e.key_name} (${e.environment})`, `${user.name} submitted version ${e.version}${e.change_type === 'REMOVE' ? ' (removal)' : ''} for ${e.apim_task}.`, `/kvm-config?entry=${id}`);
    return this.get(id);
  },

  async approve(id: string, comment: string | undefined, user: AuthUser) {
    const e = await load(id);
    if (e.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED entries can be approved (status ${e.status})`);
    if (e.updated_by === user.id || (e.change_type === 'UPSERT' && e.version === 1 && e.created_by === user.id))
      throw Forbidden('You cannot approve your own change – another reviewer must approve it');
    const remove = e.change_type === 'REMOVE';
    if (!remove && e.secret && e.secret_ref) {
      const m = await secretService.metadata(e.secret_ref).catch(() => null);
      if (m && !m.exists) throw InvalidState('The Secret Manager version of this secret no longer exists – the author enters the value again');
    }
    const snap: Snapshot = remove ? { ...(e.approved_snapshot ?? snapshotOf(e)), version: e.version, removed: true } : snapshotOf(e);
    await withTx(async (db) => {
      await db.query(
        `UPDATE kvm_entries SET status=$2, approved_version=$3, approved_snapshot=$4, reviewed_by=$5, reviewed_at=now(), review_comment=$6, updated_at=now() WHERE id=$1`,
        [id, remove ? 'REMOVED' : 'APPROVED', e.version, JSON.stringify(snap), user.id, comment ?? null],
      );
      await history(db, e, 'APPROVED', user, { apimTask: e.apim_task, comment: comment ?? null, snapshot: snap });
    });
    await audit(user.id, 'KVM_ENTRY_APPROVED', 'kvm_entry', id, { version: e.version, changeType: e.change_type });
    if (e.updated_by) await notify(e.updated_by, `KVM entry approved: ${e.kvm_name} / ${e.key_name}`, `Version ${e.version} in ${e.environment} is approved${remove ? ' for removal' : ''} – deploy it from KVM configuration → Deployments.`, `/kvm-config?entry=${id}`);
    return this.get(id);
  },

  async reject(id: string, comment: string, user: AuthUser) {
    const e = await load(id);
    if (e.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED entries can be rejected (status ${e.status})`);
    // a rejected removal leaves the approved entry as it was
    const back = e.change_type === 'REMOVE' && e.approved_snapshot && !e.approved_snapshot.removed;
    await withTx(async (db) => {
      await db.query(
        `UPDATE kvm_entries SET status=$2, change_type='UPSERT', reviewed_by=$3, reviewed_at=now(), review_comment=$4, updated_at=now() ${back ? ', version=approved_version' : ''} WHERE id=$1`,
        [id, back ? 'APPROVED' : 'REJECTED', user.id, comment],
      );
      await history(db, e, 'REJECTED', user, { apimTask: e.apim_task, comment });
    });
    await audit(user.id, 'KVM_ENTRY_REJECTED', 'kvm_entry', id, { version: e.version, changeType: e.change_type });
    if (e.updated_by) await notify(e.updated_by, `KVM entry rejected: ${e.kvm_name} / ${e.key_name}`, comment, `/kvm-config?entry=${id}`);
    return this.get(id);
  },

  /** A removal is a change like any other: approved by another reviewer, then deployed. A never-approved draft is discarded. */
  async remove(id: string, input: { apimTask: string; comment: string }, user: AuthUser) {
    const e = await load(id);
    if (e.status === 'SUBMITTED') throw InvalidState('The entry is waiting for review – ask the reviewer to reject it first');
    if (e.status === 'REMOVED') throw InvalidState('The entry is already removed');
    if (!e.approved_snapshot || e.approved_snapshot.removed) {
      await query('DELETE FROM kvm_entries WHERE id=$1', [id]);
      await audit(user.id, 'KVM_ENTRY_DISCARDED', 'kvm_entry', id, { environment: e.environment, kvm: e.kvm_name, key: e.key_name, apimTask: input.apimTask, comment: input.comment });
      return { id, discarded: true };
    }
    await withTx(async (db) => {
      const { rows } = await db.query<EntryRow>(
        `UPDATE kvm_entries SET status='SUBMITTED', change_type='REMOVE', apim_task=$2, version=version+1, updated_by=$3, review_comment=NULL, updated_at=now() WHERE id=$1 RETURNING *`,
        [id, input.apimTask, user.id],
      );
      await history(db, rows[0]!, 'REMOVAL_REQUESTED', user, { apimTask: input.apimTask, comment: input.comment });
    });
    await audit(user.id, 'KVM_ENTRY_REMOVAL_REQUESTED', 'kvm_entry', id, { apimTask: input.apimTask });
    await reviewersNotice(`KVM entry removal to review: ${e.kvm_name} / ${e.key_name} (${e.environment})`, `${user.name}: ${input.comment} (${input.apimTask})`, `/kvm-config?entry=${id}`);
    return this.get(id);
  },

  /**
   * Copies entries to another environment as drafts (one per key; an existing target entry gets a new draft version).
   * Plain values are copied; a secret is never copied – the target draft asks for its own value.
   */
  async copy(input: { ids: string[]; toEnvironment: string; apimTask: string }, user: AuthUser) {
    const target = environmentOf(input.toEnvironment);
    const sources = await query<EntryRow>(`SELECT * FROM kvm_entries WHERE id = ANY($1::uuid[])`, [input.ids]);
    const created: string[] = [];
    const updated: string[] = [];
    const needValue: string[] = [];
    const skipped: { key: string; reason: string }[] = [];
    for (const s of sources) {
      const label = `${s.kvm_name} / ${s.key_name}`;
      if (s.environment === target.name) { skipped.push({ key: label, reason: 'already in this environment' }); continue; }
      if (s.status === 'REMOVED') { skipped.push({ key: label, reason: 'removed' }); continue; }
      const t = await queryOne<EntryRow>(`SELECT * FROM kvm_entries WHERE environment=$1 AND kvm_name=$2 AND key_name=$3`, [target.name, s.kvm_name, s.key_name]);
      if (t?.status === 'SUBMITTED') { skipped.push({ key: label, reason: `waiting for review in ${target.name}` }); continue; }
      const value = s.secret ? null : (s.approved_snapshot && !s.approved_snapshot.removed && !s.approved_snapshot.secret ? s.approved_snapshot.value : s.value);
      const keepSecret = s.secret && t?.secret && t.secret_ref ? t.secret_ref : null;
      const row = await withTx(async (db) => {
        const { rows } = t
          ? await db.query<EntryRow>(
              `UPDATE kvm_entries SET value=$2, secret=$3, secret_ref=$4, apim_task=$5, description=coalesce(description,$6), version=version+1, status='DRAFT', change_type='UPSERT',
                 updated_by=$7, review_comment=NULL, updated_at=now() WHERE id=$1 RETURNING *`,
              [t.id, value, s.secret, keepSecret, input.apimTask, s.description, user.id],
            )
          : await db.query<EntryRow>(
              `INSERT INTO kvm_entries(environment, kvm_name, key_name, description, apim_task, secret, value, secret_ref, created_by, updated_by)
               VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$8) RETURNING *`,
              [target.name, s.kvm_name, s.key_name, s.description, input.apimTask, s.secret, value, user.id],
            );
        await history(db, rows[0]!, 'COPIED', user, { apimTask: input.apimTask, comment: `copied from ${s.environment} v${s.version}`, snapshot: snapshotOf(rows[0]!) });
        return rows[0]!;
      });
      (t ? updated : created).push(row.id);
      if (row.secret && !row.secret_ref) needValue.push(row.id);
    }
    await audit(user.id, 'KVM_ENTRIES_COPIED', 'kvm_entry', null, { to: target.name, created: created.length, updated: updated.length, skipped: skipped.length, apimTask: input.apimTask });
    return { toEnvironment: target.name, created, updated, needValue, skipped };
  },

  // ---------------------------------------------------------------- deployments
  async resolve(environment: string, sel: Selection) {
    const env = environmentOf(environment);
    const rows = await query<EntryRow>(
      `SELECT e.* FROM kvm_entries e WHERE e.environment=$1 AND (
         e.kvm_name = ANY($2::text[]) OR e.id = ANY($3::uuid[]) OR e.apim_task = ANY($4::text[])
         OR EXISTS (SELECT 1 FROM kvm_entry_history h WHERE h.entry_id=e.id AND h.apim_task = ANY($4::text[])))
       ORDER BY e.kvm_name, e.key_name`,
      [env.name, sel.kvms, sel.ids, sel.tasks],
    );
    const upserts: { id: string; kvm: string; key: string; version: number; secret: boolean; secretRef: string | null; value: string | null; pendingChange: boolean; status: string }[] = [];
    const removals: { id: string; kvm: string; key: string; version: number }[] = [];
    const skipped: { id: string; kvm: string; key: string; status: string; reason: string }[] = [];
    for (const r of rows) {
      const s = r.approved_snapshot;
      if (!s) { skipped.push({ id: r.id, kvm: r.kvm_name, key: r.key_name, status: r.status, reason: 'never approved' }); continue; }
      if (s.removed) { removals.push({ id: r.id, kvm: r.kvm_name, key: r.key_name, version: s.version }); continue; }
      upserts.push({ id: r.id, kvm: r.kvm_name, key: r.key_name, version: s.version, secret: s.secret, secretRef: s.secretRef, value: s.value, pendingChange: r.version !== r.approved_version, status: r.status });
    }
    const kvms = [...new Set([...upserts.map((u) => u.kvm), ...removals.map((r) => r.kvm)])].sort();
    return { env, upserts, removals, skipped, kvms };
  },

  async preview(environment: string, sel: Selection) {
    const r = await this.resolve(environment, sel);
    // keys that are live but in neither git nor the catalogue would be deleted by the prune of a removal (names only)
    let pruneWarning: string | null = null;
    if (r.removals.length) pruneWarning = 'This deployment removes keys: entries that are live in these KVMs but not in their git file are deleted too (git is the truth, F7).';
    return {
      environment: r.env.name,
      production: r.env.production,
      kvms: r.kvms,
      upserts: r.upserts.map(({ value, secretRef, ...u }) => ({ ...u, value: u.secret ? null : value })),
      removals: r.removals,
      skipped: r.skipped,
      files: r.kvms.map((k) => repoPath.kvm(r.env.folder, k)),
      branch: changeBranch({ source: 'KVM_CATALOGUE', proxy_name: null, environment: r.env.name }),
      jobs: r.env.production ? r.kvms.map((k) => releaseJobName('kvm', k, 'prod')) : [CONFIG_JOB],
      pruneWarning,
    };
  },

  async deploy(input: { environment: string; selection: Selection; comment?: string }, user: AuthUser) {
    const r = await this.resolve(input.environment, input.selection);
    if (!r.upserts.length && !r.removals.length) throw BadRequest('Nothing to deploy: the selection contains no approved entries in this environment');
    const reserved = r.kvms.filter((k) => reservedKvms().includes(k));
    if (reserved.length) throw BadRequest(`Platform KVMs cannot be deployed here: ${reserved.join(', ')}`);
    // merge on top of the deployment branch while its pull request is open (an earlier deployment not merged yet),
    // otherwise on top of the base branch (a merged branch may be stale)
    const branch = changeBranch({ source: 'KVM_CATALOGUE', proxy_name: null, environment: r.env.name });
    const wanted = new Set(r.kvms.map((k) => repoPath.kvm(r.env.folder, k)));
    const ref = (await githubClient.openPullRequest(branch)) ? branch : config.github.baseBranch;
    const current = (await githubClient.readFiles(ref, (p) => wanted.has(p))) ?? {};
    const kept = await this.deployedOutsideSelection(r);
    const files = r.kvms.map((k) => {
      const path = repoPath.kvm(r.env.folder, k);
      const inFile = new Set<string>(entryNames(current[path]));
      // safety floor: what is deployed from the catalogue and not part of this selection stays as deployed
      const floor: Upsert[] = kept.filter((x) => x.kvm === k && !inFile.has(x.key)).map((x) => ({ key: x.key, value: x.value, secretRef: x.secretRef }));
      const upserts: Upsert[] = [...floor, ...r.upserts.filter((u) => u.kvm === k).map((u) => ({ key: u.key, value: u.value, secretRef: u.secretRef }))];
      const merged = mergeKvmFile(current[path], k, upserts, r.removals.filter((x) => x.kvm === k).map((x) => x.key));
      return { path, content: kvmFileText(merged) };
    });
    const secretRefs = [...new Set(r.upserts.filter((u) => u.secret && u.secretRef).map((u) => u.secretRef!))];
    const missing: string[] = [];
    for (const s of secretRefs) {
      const m = await secretService.metadata(s).catch(() => null);
      if (m && !m.exists) missing.push(s);
    }
    if (missing.length) throw BadRequest(`Secret Manager version(s) not found: ${missing.join(', ')} – change the entry and enter its value again`);
    const tasks = [...new Set([...(input.selection.tasks ?? [])])];
    const change = await createCatalogueChange(
      { environment: r.env.name, files, kvms: r.kvms, secretRefs, prune: r.removals.length > 0, comment: input.comment ?? null, taskRef: tasks.join(', ') || null },
      user,
    );
    const entries = [
      ...r.upserts.map((u) => ({ id: u.id, kvm: u.kvm, key: u.key, version: u.version, secret: u.secret, removed: false })),
      ...r.removals.map((x) => ({ id: x.id, kvm: x.kvm, key: x.key, version: x.version, secret: false, removed: true })),
    ];
    const d = await queryOne<{ id: string }>(
      `INSERT INTO kvm_deployments(environment, selection, entries, kvms, config_change_id, comment, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [r.env.name, JSON.stringify(input.selection), JSON.stringify(entries), r.kvms, change.id, input.comment ?? null, user.id],
    );
    await audit(user.id, 'KVM_DEPLOYMENT_REQUESTED', 'kvm_deployment', d!.id, { environment: r.env.name, kvms: r.kvms, upserts: r.upserts.length, removals: r.removals.length, configChange: change.id });
    return this.getDeployment(d!.id);
  },

  /**
   * Catalogue entries of the selected KVMs that are deployed but not part of this deployment, with the snapshot of the
   * deployed version – merged back when the git file lacks them, so a deployment never drops keys it was not asked to change.
   */
  async deployedOutsideSelection(r: { env: { name: string }; kvms: string[]; upserts: { id: string }[]; removals: { id: string }[] }) {
    const selected = [...r.upserts.map((u) => u.id), ...r.removals.map((x) => x.id)];
    const rows = await query<{ kvm_name: string; key_name: string; snapshot: Snapshot }>(
      `SELECT e.kvm_name, e.key_name, h.snapshot FROM kvm_entries e
         JOIN kvm_entry_live l ON l.entry_id = e.id
         JOIN LATERAL (SELECT snapshot FROM kvm_entry_history WHERE entry_id = e.id AND version = l.version AND action = 'APPROVED' AND snapshot IS NOT NULL
                        ORDER BY created_at DESC LIMIT 1) h ON true
        WHERE e.environment=$1 AND e.kvm_name = ANY($2::text[]) AND NOT (e.id = ANY($3::uuid[]))`,
      [r.env.name, r.kvms, selected],
    );
    return rows.filter((x) => !x.snapshot.removed).map((x) => ({ kvm: x.kvm_name, key: x.key_name, value: x.snapshot.secret ? null : x.snapshot.value, secretRef: x.snapshot.secret ? x.snapshot.secretRef : null }));
  },

  async listDeployments(f: { environment?: string }) {
    return query(
      `SELECT d.id, d.environment, d.kvms, d.comment, d.created_at, jsonb_array_length(d.entries)::int AS entry_count, u.name AS requested_by_name,
              c.id AS change_id, c.status, c.pr_url, c.build_url, c.error, c.manual_jobs, c.finished_at
         FROM kvm_deployments d LEFT JOIN config_changes c ON c.id = d.config_change_id LEFT JOIN users u ON u.id = d.requested_by
        WHERE ($1::text IS NULL OR d.environment=$1) ORDER BY d.created_at DESC LIMIT 200`,
      [f.environment ?? null],
    );
  },

  async getDeployment(id: string) {
    if (!UUID_RE.test(id)) throw NotFound('KVM deployment');
    const d = await queryOne<any>(
      `SELECT d.*, u.name AS requested_by_name FROM kvm_deployments d LEFT JOIN users u ON u.id = d.requested_by WHERE d.id=$1`, [id]);
    if (!d) throw NotFound('KVM deployment');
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

  /** Called by the F7 change workflow when a KVM_CATALOGUE change finished (non-prod: applied and verified). */
  async onChangeFinished(changeId: string, outcome: 'SUCCEEDED' | 'AWAITING_MANUAL') {
    const d = await queryOne<{ id: string; entries: { id: string; version: number; removed: boolean }[]; requested_by: string | null }>(
      'SELECT id, entries, requested_by FROM kvm_deployments WHERE config_change_id=$1', [changeId]);
    if (!d) return;
    for (const e of d.entries) {
      const row = await queryOne<{ id: string; version: number }>('SELECT id, version FROM kvm_entries WHERE id=$1', [e.id]);
      if (!row) continue;
      if (outcome === 'SUCCEEDED') {
        if (e.removed) await query('DELETE FROM kvm_entry_live WHERE entry_id=$1', [e.id]);
        else
          await query(
            `INSERT INTO kvm_entry_live(entry_id, version, deployment_id, deployed_at) VALUES ($1,$2,$3,now())
             ON CONFLICT (entry_id) DO UPDATE SET version=EXCLUDED.version, deployment_id=EXCLUDED.deployment_id, deployed_at=now()`,
            [e.id, e.version, d.id],
          );
      }
      await history(null, { id: e.id, version: e.version }, outcome === 'SUCCEEDED' ? 'DEPLOYED' : 'PREPARED_FOR_PRODUCTION', null, { comment: `deployment ${d.id}${e.removed ? ' (removed)' : ''}` });
    }
  },

  /**
   * What is in the environment KVM compared with the catalogue: plain values are compared, secrets only for presence
   * (their live value is dropped without being looked at). Never returns a value.
   */
  async live(environment: string, kvm: string) {
    const env = environmentOf(environment);
    notReserved(kvm);
    if (!env.apigeeEnv || !env.readable) return { environment: env.name, kvm, readable: false, reason: 'This environment cannot be read from the portal (production: run the release-prod job and check in Apigee)' };
    if (isMock('apigee')) return { environment: env.name, kvm, readable: false, reason: 'Apigee is in mock mode' };
    const maps = (await apigeeClient.listKvms(env.apigeeEnv)) ?? [];
    const entries = await query<EntryRow>(`SELECT * FROM kvm_entries WHERE environment=$1 AND kvm_name=$2 ORDER BY key_name`, [env.name, kvm]);
    if (!maps.includes(kvm)) return { environment: env.name, kvm, readable: true, kvmExists: false, keys: entries.map((e) => ({ id: e.id, key: e.key_name, state: e.approved_snapshot && !e.approved_snapshot.removed ? 'MISSING' : 'NOT_DEPLOYED' })), extra: [] };
    const live = (await apigeeClient.listKvmEntries(env.apigeeEnv, kvm)) ?? [];
    const liveKeys = new Map<string, boolean>();
    const maskedLive = new Set((live.find((l) => l.name === MASKED_KEYS_ENTRY)?.value ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    const plainMatch = new Map<string, boolean>();
    for (const l of live) {
      if (l.name === MASKED_KEYS_ENTRY) continue;
      liveKeys.set(l.name, true);
      const e = entries.find((x) => x.key_name === l.name);
      // compare only plain values: a key that is (or is marked) secret is never compared
      if (e && e.approved_snapshot && !e.approved_snapshot.secret && !maskedLive.has(l.name)) plainMatch.set(l.name, l.value === e.approved_snapshot.value);
    }
    const keys = entries.map((e) => {
      const s = e.approved_snapshot;
      const present = liveKeys.has(e.key_name);
      let state: string;
      if (!s) state = present ? 'LIVE_NOT_APPROVED' : 'NOT_DEPLOYED';
      else if (s.removed) state = present ? 'REMOVAL_NOT_DEPLOYED' : 'REMOVED';
      else if (!present) state = 'MISSING';
      else if (s.secret) state = 'PRESENT';
      else state = plainMatch.get(e.key_name) ? 'IN_SYNC' : 'DIFFERENT';
      return { id: e.id, key: e.key_name, secret: e.secret, approvedVersion: e.approved_version, state };
    });
    const known = new Set(entries.map((e) => e.key_name));
    return { environment: env.name, kvm, readable: true, kvmExists: true, keys, extra: [...liveKeys.keys()].filter((k) => !known.has(k)).sort() };
  },

  /** Entries waiting for the current user's review (never their own). */
  async reviewQueue(user: AuthUser) {
    const rows = await query<EntryRow & Record<string, any>>(`${SELECT} WHERE e.status='SUBMITTED' ORDER BY e.updated_at`);
    return rows.map((r) => ({ ...decorate(r), own: r.updated_by === user.id })).filter((r) => hasRole(user, ...KVC_REVIEWERS) || r.own);
  },
};
