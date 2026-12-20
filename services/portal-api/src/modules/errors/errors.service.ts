/**
 * Error catalogue: error systems, error definitions (KVM key SYSTEM.CODE), review workflow and tracking.
 *
 * Lifecycle:  DRAFT ─submit─▶ SUBMITTED ─approve─▶ APPROVED      (reject ─▶ REJECTED ─edit─▶ DRAFT)
 *             APPROVED ─edit─▶ DRAFT (version+1; the approved version stays deployable until the new one is approved)
 *             any ─deprecate─▶ DEPRECATED (next deployment that selects it removes the key from the KVM)
 * Every change is written to error_definition_history together with its APIM task.
 */
import { withTx } from '../../db/pool';
import { AppError, BadRequest, Conflict, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { notify, notifyRole } from '../notifications/notification.service';
import { config } from '../../config';
import { errorsRepo, ErrorFilter, ErrorRow } from './errors.repository';
import {
  DEFAULT_CODE, diff, ErrorSnapshot, errorKey, GLOBAL_SYSTEM, kvmObject, kvmValueBytes, MAX_KVM_VALUE_BYTES, searchTerms, searchText,
} from './errors.kvm';
import type { ErrorDefinitionInput, ErrorDefinitionUpdate } from './errors.schema';

const AUTHORS = ['DESIGNER', 'DEVELOPER'] as const;
const REVIEWERS = ['REVIEWER', 'APPROVER'] as const;
const link = (id: string) => `/errors/${id}`;

export const snapshotOf = (e: Pick<ErrorRow, 'system_code' | 'error_code' | 'http_status' | 'default_language' | 'messages' | 'return_actual_code' | 'return_actual_message' | 'version'>): ErrorSnapshot => ({
  system_code: e.system_code,
  error_code: e.error_code,
  http_status: e.http_status,
  default_language: e.default_language,
  messages: e.messages,
  return_actual_code: e.return_actual_code === true,
  return_actual_message: e.return_actual_message === true,
  version: e.version,
});

function assertKvmSize(s: ErrorSnapshot) {
  const bytes = kvmValueBytes(s);
  if (bytes > MAX_KVM_VALUE_BYTES) throw BadRequest(`The KVM value would be ${bytes} bytes (max ${MAX_KVM_VALUE_BYTES}). Shorten the messages or remove languages.`);
}

const isUniqueViolation = (e: any) => e?.code === '23505';

function view(e: ErrorRow) {
  const pending = e.approved_version !== null && e.approved_version !== e.version && e.status !== 'DEPRECATED';
  return {
    ...e,
    kvm: { key: e.error_key, value: kvmObject(snapshotOf(e)) },
    deployable: e.status !== 'DEPRECATED' && !!e.approved_snapshot,
    pendingChange: pending,
  };
}

export const errorsService = {
  // ================================================================ systems
  listSystems: () => errorsRepo.listSystems(),

  async createSystem(input: { code: string; name: string; description?: string; ownerTeam?: string }, user: AuthUser) {
    if (input.code === GLOBAL_SYSTEM) throw Conflict('GLOBAL is reserved');
    if (await errorsRepo.getSystemByCode(input.code)) throw Conflict(`Error system ${input.code} already exists`);
    try {
      const s = await errorsRepo.createSystem(input, user.id);
      await audit(user.id, 'ERROR_SYSTEM_CREATED', 'error_system', s!.id, { code: input.code });
      return s;
    } catch (e) {
      if (isUniqueViolation(e)) throw Conflict(`Error system ${input.code} already exists`);
      throw e;
    }
  },

  async updateSystem(id: string, input: { name?: string; description?: string; ownerTeam?: string; active?: boolean }, user: AuthUser) {
    const s = await errorsRepo.getSystem(id);
    if (!s) throw NotFound('Error system');
    if (s.code === GLOBAL_SYSTEM && input.active === false) throw InvalidState('GLOBAL cannot be deactivated');
    const out = await errorsRepo.updateSystem(id, input);
    await audit(user.id, 'ERROR_SYSTEM_UPDATED', 'error_system', id, input);
    return out;
  },

  async deleteSystem(id: string, user: AuthUser) {
    const s = (await errorsRepo.listSystems()).find((x) => x.id === id);
    if (!s) throw NotFound('Error system');
    if (s.code === GLOBAL_SYSTEM) throw InvalidState('GLOBAL cannot be deleted');
    if ((s.error_count ?? 0) > 0) throw InvalidState(`${s.code} has ${s.error_count} error(s) – deactivate it instead`);
    await errorsRepo.deleteSystem(id);
    await audit(user.id, 'ERROR_SYSTEM_DELETED', 'error_system', id, { code: s.code });
  },

  // ================================================================ search / duplicates / tracking
  async search(f: ErrorFilter & { text?: string }) {
    const r = await errorsRepo.search({ ...f, q: f.text ? searchTerms(f.text) : undefined });
    return { total: r.total, items: r.items.map(view) };
  },

  facets: async () => ({ ...(await errorsRepo.facets()), environments: [...config.apigee.nonProdEnvs, config.apigee.prodConfigFolder] }),

  /** Live checks for the editor: key already used? same reason in the system? similar texts? */
  async check(input: { systemCode?: string; errorCode?: string; text?: string; reasons?: string[]; excludeId?: string }) {
    const out: Record<string, unknown> = {};
    if (input.systemCode && input.errorCode) {
      const key = errorKey(input.systemCode, input.errorCode);
      const existing = await errorsRepo.getByKey(key);
      out.key = key;
      out.keyExists = !!existing && existing.id !== input.excludeId;
      if (out.keyExists) out.existing = { id: existing!.id, key, status: existing!.status, message: Object.values(existing!.messages)[0]?.message };
    }
    if (input.systemCode && input.reasons?.length)
      out.sameReason = await errorsRepo.sameReason(input.systemCode.toUpperCase(), input.reasons.map((r) => r.toUpperCase()), input.excludeId);
    if (input.text) {
      const terms = searchTerms(input.text);
      out.similar = terms.length
        ? (await errorsRepo.similar(terms, input.excludeId)).map((e) => ({
            id: e.id, key: e.error_key, status: e.status, httpStatus: e.http_status, score: e.score, terms: terms.length,
            message: e.messages[e.default_language]?.message ?? Object.values(e.messages)[0]?.message,
          }))
        : [];
    }
    return out;
  },

  tasks: (q?: string) => errorsRepo.tasks(q),
  async taskDetail(task: string) {
    const changes = await errorsRepo.taskChanges(task);
    if (!changes.length) throw NotFound(`APIM task ${task}`);
    const byKey = new Map<string, any>();
    for (const c of changes) {
      const row = byKey.get(c.error_key) ?? { errorId: c.error_id, key: c.error_key, status: c.status, httpStatus: c.http_status, proxies: c.proxies, tags: c.tags, introduced: false, modified: false, deprecated: false, changes: [] };
      if (c.action === 'CREATED') row.introduced = true;
      if (c.action === 'UPDATED') row.modified = true;
      if (c.action === 'DEPRECATED') row.deprecated = true;
      row.changes.push({ action: c.action, version: c.version, changes: c.changes, comment: c.comment, actor: c.actor_name, at: c.created_at });
      byKey.set(c.error_key, row);
    }
    const errors = [...byKey.values()];
    return {
      task,
      introduced: errors.filter((e) => e.introduced).length,
      modified: errors.filter((e) => !e.introduced && (e.modified || e.deprecated)).length,
      errors,
    };
  },

  // ================================================================ definitions
  async get(id: string) {
    const e = await errorsRepo.get(id);
    if (!e) throw NotFound('Error definition');
    const [history, environments] = await Promise.all([errorsRepo.history(id), errorsRepo.environmentState(id)]);
    return { ...view(e), history, environments };
  },

  async create(input: ErrorDefinitionInput, user: AuthUser) {
    const system = await errorsRepo.getSystemByCode(input.systemCode);
    if (!system) throw BadRequest(`Unknown error system ${input.systemCode} – add it on the Error Systems page first`);
    if (!system.active) throw InvalidState(`Error system ${system.code} is inactive`);
    const key = errorKey(system.code, input.errorCode);
    const existing = await errorsRepo.getByKey(key);
    if (existing) throw new AppError(409, 'DUPLICATE_ERROR_KEY', `${key} already exists (status ${existing.status})`, { id: existing.id, key });
    const snap: ErrorSnapshot = { system_code: system.code, error_code: input.errorCode, http_status: input.httpStatus, default_language: input.defaultLanguage, messages: input.messages, return_actual_code: input.returnActualCode, return_actual_message: input.returnActualMessage, version: 1 };
    assertKvmSize(snap);
    try {
      const row = await withTx(async (db) => {
        const r = await errorsRepo.insert(db, {
          system_id: system.id, system_code: system.code, error_code: input.errorCode, error_key: key, http_status: input.httpStatus,
          default_language: input.defaultLanguage, messages: input.messages, proxies: input.proxies, tags: input.tags, apim_task: input.apimTask,
          notes: input.notes ?? null, created_by: user.id, return_actual_code: input.returnActualCode, return_actual_message: input.returnActualMessage,
          search_text: searchText({ error_key: key, messages: input.messages, notes: input.notes, tags: input.tags, proxies: input.proxies, apim_task: input.apimTask }),
        });
        await errorsRepo.addHistory(db, { errorId: r.id, key, version: 1, action: 'CREATED', apimTask: input.apimTask, snapshot: { ...snap, proxies: input.proxies, tags: input.tags }, actorId: user.id });
        return r;
      });
      await audit(user.id, 'ERROR_CREATED', 'error_definition', row.id, { key, apimTask: input.apimTask });
      return this.get(row.id);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError(409, 'DUPLICATE_ERROR_KEY', `${key} already exists`, { key });
      throw e;
    }
  },

  async update(id: string, input: ErrorDefinitionUpdate, user: AuthUser) {
    const e = await errorsRepo.get(id);
    if (!e) throw NotFound('Error definition');
    if (e.status === 'SUBMITTED') throw InvalidState('The error is waiting for review – ask the reviewer to reject it before changing it');
    if (e.status === 'DEPRECATED') throw InvalidState('Deprecated errors cannot be changed – create a new error code');
    const returnActualCode = input.returnActualCode ?? e.return_actual_code;
    const returnActualMessage = input.returnActualMessage ?? e.return_actual_message;
    const before = { http_status: e.http_status, default_language: e.default_language, messages: e.messages, return_actual_code: e.return_actual_code, return_actual_message: e.return_actual_message, proxies: e.proxies, tags: e.tags, notes: e.notes };
    const after = { http_status: input.httpStatus, default_language: input.defaultLanguage, messages: input.messages, return_actual_code: returnActualCode, return_actual_message: returnActualMessage, proxies: input.proxies, tags: input.tags, notes: input.notes ?? null };
    const changes = diff(before, after, Object.keys(after));
    if (!Object.keys(changes).length && e.apim_task === input.apimTask) return this.get(id);
    // editing approved content starts a new version; edits of an unapproved draft stay on the same version
    const version = e.approved_version === e.version ? e.version + 1 : e.version;
    const snap: ErrorSnapshot = {
      ...snapshotOf(e), http_status: input.httpStatus, default_language: input.defaultLanguage, messages: input.messages,
      return_actual_code: returnActualCode, return_actual_message: returnActualMessage, version,
    };
    assertKvmSize(snap);
    await withTx(async (db) => {
      await errorsRepo.update(db, id, {
        http_status: input.httpStatus, default_language: input.defaultLanguage, messages: input.messages, proxies: input.proxies, tags: input.tags,
        return_actual_code: returnActualCode, return_actual_message: returnActualMessage,
        notes: input.notes ?? null, apim_task: input.apimTask, version, status: 'DRAFT', updated_by: user.id, review_comment: null,
        search_text: searchText({ error_key: e.error_key, messages: input.messages, notes: input.notes, tags: input.tags, proxies: input.proxies, apim_task: input.apimTask }),
      });
      await errorsRepo.addHistory(db, { errorId: id, key: e.error_key, version, action: 'UPDATED', apimTask: input.apimTask, snapshot: { ...snap, proxies: input.proxies, tags: input.tags }, changes, actorId: user.id });
    });
    await audit(user.id, 'ERROR_UPDATED', 'error_definition', id, { key: e.error_key, apimTask: input.apimTask, fields: Object.keys(changes) });
    return this.get(id);
  },

  async submit(id: string, user: AuthUser) {
    const e = await errorsRepo.get(id);
    if (!e) throw NotFound('Error definition');
    if (!['DRAFT', 'REJECTED'].includes(e.status)) throw InvalidState(`Only DRAFT or REJECTED errors can be submitted (status ${e.status})`);
    await withTx(async (db) => {
      await errorsRepo.update(db, id, { status: 'SUBMITTED', updated_by: user.id });
      await errorsRepo.addHistory(db, { errorId: id, key: e.error_key, version: e.version, action: 'SUBMITTED', apimTask: e.apim_task, snapshot: snapshotOf(e), actorId: user.id });
    });
    for (const role of REVIEWERS) await notifyRole(role, `Error to review: ${e.error_key}`, `${user.name} submitted ${e.error_key} v${e.version} (${e.apim_task}).`, link(id));
    await audit(user.id, 'ERROR_SUBMITTED', 'error_definition', id, { key: e.error_key });
    return this.get(id);
  },

  async approve(id: string, comment: string | undefined, user: AuthUser) {
    const e = await errorsRepo.get(id);
    if (!e) throw NotFound('Error definition');
    if (e.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED errors can be approved (status ${e.status})`);
    if (e.updated_by === user.id) throw Forbidden('You cannot approve your own change – another reviewer must approve it');
    const snap = snapshotOf(e);
    await withTx(async (db) => {
      await errorsRepo.update(db, id, { status: 'APPROVED', approved_version: e.version, approved_snapshot: snap, reviewed_by: user.id, reviewed_at: new Date(), review_comment: comment ?? null });
      await errorsRepo.addHistory(db, { errorId: id, key: e.error_key, version: e.version, action: 'APPROVED', apimTask: e.apim_task, snapshot: snap, comment, actorId: user.id });
    });
    if (e.updated_by) await notify(e.updated_by, `Error approved: ${e.error_key}`, `${e.error_key} v${e.version} is approved and can be deployed.`, link(id));
    await audit(user.id, 'ERROR_APPROVED', 'error_definition', id, { key: e.error_key, version: e.version });
    return this.get(id);
  },

  async reject(id: string, comment: string, user: AuthUser) {
    const e = await errorsRepo.get(id);
    if (!e) throw NotFound('Error definition');
    if (e.status !== 'SUBMITTED') throw InvalidState(`Only SUBMITTED errors can be rejected (status ${e.status})`);
    await withTx(async (db) => {
      await errorsRepo.update(db, id, { status: 'REJECTED', reviewed_by: user.id, reviewed_at: new Date(), review_comment: comment });
      await errorsRepo.addHistory(db, { errorId: id, key: e.error_key, version: e.version, action: 'REJECTED', apimTask: e.apim_task, snapshot: snapshotOf(e), comment, actorId: user.id });
    });
    if (e.updated_by) await notify(e.updated_by, `Changes requested: ${e.error_key}`, comment, link(id));
    await audit(user.id, 'ERROR_REJECTED', 'error_definition', id, { key: e.error_key });
    return this.get(id);
  },

  async deprecate(id: string, input: { apimTask: string; comment: string }, user: AuthUser) {
    const e = await errorsRepo.get(id);
    if (!e) throw NotFound('Error definition');
    if (e.error_key === `${GLOBAL_SYSTEM}.${DEFAULT_CODE}`) throw InvalidState('GLOBAL.DEFAULT is required by the shared flow and cannot be deprecated');
    if (e.status === 'DEPRECATED') throw InvalidState('Already deprecated');
    await withTx(async (db) => {
      await errorsRepo.update(db, id, { status: 'DEPRECATED', apim_task: input.apimTask, updated_by: user.id });
      await errorsRepo.addHistory(db, { errorId: id, key: e.error_key, version: e.version, action: 'DEPRECATED', apimTask: input.apimTask, snapshot: snapshotOf(e), comment: input.comment, actorId: user.id });
    });
    await audit(user.id, 'ERROR_DEPRECATED', 'error_definition', id, { key: e.error_key, apimTask: input.apimTask });
    return this.get(id);
  },

  /**
   * F5: runbook link of an error code (shown in the catalogue, linked from alerts and dashboards). Operational metadata:
   * no new version, no review, not part of the KVM entry. Recorded in the history as RUNBOOK.
   */
  async setRunbook(id: string, runbookUrl: string | null, user: AuthUser) {
    const e = await errorsRepo.get(id);
    if (!e) throw NotFound('Error definition');
    if ((e.runbook_url ?? null) === runbookUrl) return this.get(id);
    await withTx(async (db) => {
      await errorsRepo.update(db, id, { runbook_url: runbookUrl });
      await errorsRepo.addHistory(db, {
        errorId: id, key: e.error_key, version: e.version, action: 'RUNBOOK', snapshot: snapshotOf(e),
        changes: { runbook_url: { from: e.runbook_url ?? null, to: runbookUrl } }, comment: runbookUrl ? 'Runbook link set' : 'Runbook link removed', actorId: user.id,
      });
    });
    await audit(user.id, 'ERROR_RUNBOOK_SET', 'error_definition', id, { key: e.error_key, runbookUrl });
    return this.get(id);
  },

  canAuthor: (u?: AuthUser) => hasRole(u, ...AUTHORS),
  canReview: (u?: AuthUser) => hasRole(u, ...REVIEWERS),
};
