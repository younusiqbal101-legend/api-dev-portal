/**
 * Durable, resumable step runner.
 *  - Each run has an ordered list of steps persisted in provisioning_steps.
 *  - Steps share variables through provisioning_runs.context (e.g. clientIds, commit sha, revisions).
 *  - A failed run can be retried: it resumes from the first non-succeeded step. Steps must be idempotent.
 * For horizontal scaling, move execution to a queue worker (pg-boss / Cloud Tasks); the contract stays the same.
 */
import { query, queryOne } from '../../db/pool';
import { logger } from '../../common/logger';
import { isEncodingError, UTF8_FIX_HINT } from '../../db/encoding';
import { notifyRole } from '../notifications/notification.service';

export type RunKind = 'DEV_REQUEST' | 'ONBOARDING' | 'SPEC_GENERATION' | 'SPEC_BUILD' | 'CERT_RENEWAL' | 'CERT_RENEWAL_FINISH' | 'ERROR_DEPLOYMENT' | 'PLATFORM_DEPLOYMENT' | 'TRAFFIC_DEPLOYMENT' | 'OBSERVABILITY_DEPLOYMENT' | 'CONFIG_CHANGE' | 'RELEASE_REQUEST' | 'SECURITY_DEPLOYMENT' | 'DATA_DEPLOYMENT';

export interface StepContext {
  runId: string;
  subjectId: string;
  vars: Record<string, any>;
}

export interface StepDef {
  key: string;
  title: string;
  /** return true to mark the step SKIPPED */
  skip?: (ctx: StepContext) => Promise<boolean> | boolean;
  /** returned object is stored as step output and merged into ctx.vars */
  run: (ctx: StepContext) => Promise<Record<string, any> | void>;
}

export interface Workflow {
  kind: RunKind;
  steps: StepDef[];
  onSuccess: (ctx: StepContext) => Promise<void>;
  onFailure: (ctx: StepContext, error: Error) => Promise<void>;
}

const workflows = new Map<RunKind, Workflow>();
export const registerWorkflow = (w: Workflow) => workflows.set(w.kind, w);

export async function createRun(kind: RunKind, subjectId: string, initialVars: Record<string, any> = {}) {
  const wf = workflows.get(kind);
  if (!wf) throw new Error(`Workflow ${kind} not registered`);
  const run = await queryOne<{ id: string }>(
    `INSERT INTO provisioning_runs(kind, subject_id, context) VALUES ($1,$2,$3) RETURNING id`,
    [kind, subjectId, initialVars],
  );
  for (const [i, s] of wf.steps.entries())
    await query(`INSERT INTO provisioning_steps(run_id, seq, step_key, title) VALUES ($1,$2,$3,$4)`, [run!.id, i + 1, s.key, s.title]);
  return run!.id;
}

/** Fire-and-forget execution; status is observable via getRun(). */
export function startRun(runId: string) {
  executeRun(runId).catch((e) => logger.error({ e, runId }, 'provisioning run crashed'));
}

export async function executeRun(runId: string) {
  // claim the run atomically so two workers never execute it concurrently
  const run = await queryOne<{ id: string; kind: RunKind; subject_id: string; context: any }>(
    `UPDATE provisioning_runs SET status='RUNNING', started_at=COALESCE(started_at, now()), error=NULL
     WHERE id=$1 AND status IN ('PENDING','FAILED') RETURNING id, kind, subject_id, context`,
    [runId],
  );
  if (!run) return;
  const wf = workflows.get(run.kind)!;
  const ctx: StepContext = { runId, subjectId: run.subject_id, vars: run.context ?? {} };
  const done = new Set(
    (await query<{ step_key: string }>(`SELECT step_key FROM provisioning_steps WHERE run_id=$1 AND status IN ('SUCCEEDED','SKIPPED')`, [runId])).map((r) => r.step_key),
  );

  for (const step of wf.steps) {
    if (done.has(step.key)) continue;
    await query(`UPDATE provisioning_steps SET status='RUNNING', attempts=attempts+1, started_at=now(), error=NULL WHERE run_id=$1 AND step_key=$2`, [runId, step.key]);
    try {
      if (step.skip && (await step.skip(ctx))) {
        await query(`UPDATE provisioning_steps SET status='SKIPPED', finished_at=now() WHERE run_id=$1 AND step_key=$2`, [runId, step.key]);
        continue;
      }
      const out = (await step.run(ctx)) ?? {};
      ctx.vars = { ...ctx.vars, ...out };
      await query(`UPDATE provisioning_steps SET status='SUCCEEDED', output=$3, finished_at=now() WHERE run_id=$1 AND step_key=$2`, [runId, step.key, out]);
      await query(`UPDATE provisioning_runs SET context=$2 WHERE id=$1`, [runId, ctx.vars]);
    } catch (e: any) {
      let msg = e.response?.data ? `${e.message}: ${JSON.stringify(e.response.data).slice(0, 1500)}` : e.message;
      if (isEncodingError(e)) msg += `. The portal database is not UTF8. ${UTF8_FIX_HINT}`;
      logger.error({ runId, step: step.key, err: msg }, 'provisioning step failed');
      await query(`UPDATE provisioning_steps SET status='FAILED', error=$3, finished_at=now() WHERE run_id=$1 AND step_key=$2`, [runId, step.key, msg]);
      await query(`UPDATE provisioning_runs SET status='FAILED', error=$2, finished_at=now(), context=$3 WHERE id=$1`, [runId, `${step.title}: ${msg}`, ctx.vars]);
      await wf.onFailure(ctx, new Error(`${step.title}: ${msg}`)).catch((x) => logger.error(x));
      await alertFailedRun(run.kind, run.subject_id, runId, step.title, msg);
      return;
    }
  }
  await query(`UPDATE provisioning_runs SET status='SUCCEEDED', finished_at=now() WHERE id=$1`, [runId]);
  await wf.onSuccess(ctx);
}

export async function getRun(runId: string) {
  const run = await queryOne('SELECT * FROM provisioning_runs WHERE id=$1', [runId]);
  if (!run) return null;
  const steps = await query('SELECT * FROM provisioning_steps WHERE run_id=$1 ORDER BY seq', [runId]);
  return { ...run, steps };
}

export async function latestRunFor(subjectId: string) {
  const r = await queryOne<{ id: string }>('SELECT id FROM provisioning_runs WHERE subject_id=$1 ORDER BY created_at DESC LIMIT 1', [subjectId]);
  return r ? getRun(r.id) : null;
}

/** Called on boot: runs interrupted by a restart are put back to FAILED so they can be resumed. */
export async function recoverInterruptedRuns() {
  const rows = await query<{ id: string }>(`UPDATE provisioning_runs SET status='FAILED', error='Interrupted by service restart' WHERE status='RUNNING' RETURNING id`);
  if (rows.length) {
    await query(`UPDATE provisioning_steps SET status='FAILED', error='Interrupted' WHERE status='RUNNING'`);
    logger.warn({ count: rows.length }, 'marked interrupted provisioning runs as FAILED; resuming');
    rows.forEach((r) => startRun(r.id));
  }
}

/** Where admins can look at (and retry) a failed run, per workflow kind. */
export const RUN_LINKS: Record<RunKind, (subjectId: string) => string> = {
  DEV_REQUEST: (id) => `/dev-requests/${id}`,
  ONBOARDING: (id) => `/onboarding/${id}`,
  SPEC_GENERATION: (id) => `/yaml-generator/${id}`,
  SPEC_BUILD: (id) => `/yaml-generator/${id}`,
  CERT_RENEWAL: (id) => `/consumer-requests/${id}`,
  CERT_RENEWAL_FINISH: (id) => `/consumer-requests/${id}`,
  ERROR_DEPLOYMENT: (id) => `/error-deployments/${id}`,
  PLATFORM_DEPLOYMENT: () => '/admin/integrations',
  TRAFFIC_DEPLOYMENT: (id) => `/traffic/deployments/${id}`,
  OBSERVABILITY_DEPLOYMENT: (id) => `/observability/deployments/${id}`,
  CONFIG_CHANGE: (id) => `/config/changes/${id}`,
  RELEASE_REQUEST: (id) => `/releases/requests/${id}`,
  SECURITY_DEPLOYMENT: (id) => `/security/deployments/${id}`,
  DATA_DEPLOYMENT: (id) => `/data/deployments/${id}`,
};

/**
 * US-1303: a failed run alerts the platform admins (in-app + email) and writes one structured log line
 * (alert="provisioning_failed") for a Cloud Logging log-based alert. See docs/guides/08-go-live-guide.md.
 */
async function alertFailedRun(kind: RunKind, subjectId: string, runId: string, stepTitle: string, msg: string) {
  logger.error({ alert: 'provisioning_failed', kind, runId, subjectId, step: stepTitle }, 'provisioning run failed');
  await notifyRole('ADMIN', `Provisioning failed: ${kind.toLowerCase().replace(/_/g, ' ')} – ${stepTitle}`, msg.slice(0, 500), RUN_LINKS[kind](subjectId)).catch((e) =>
    logger.error(e, 'could not alert admins about the failed run'),
  );
}
