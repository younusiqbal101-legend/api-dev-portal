import { pool, query } from '../db/pool';
import { logger } from '../common/logger';
import { sendCertificateReminders } from './credentials/certReminders';
import { trafficService } from './traffic/traffic.service';
import { configService } from './config/config.service';
import { releaseService } from './releases/release.service';
import { securityService } from './security/security.service';
import { designGovService } from './designgov/designgov.service';
import { testingService } from './testing/testing.service';
import { completeUserDeletions } from './users/users.routes';

/**
 * Background jobs (every 6 hours, first run 1 minute after start). A Postgres advisory lock makes sure only one API
 * instance runs a job at a time; the jobs themselves are idempotent, so a missed or repeated run is harmless.
 */
const INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_RUN_MS = 60 * 1000;
const LOCK_KEY = 820_301; // arbitrary, unique to this job runner
/** Short jobs whose timing users see (e.g. "deleted in 24 hours") run every 5 minutes, under their own lock. */
const FREQUENT_MS = 5 * 60 * 1000;
const FREQUENT_LOCK_KEY = 820_302;

interface Job {
  name: string;
  run: () => Promise<unknown>;
}

const JOBS: Job[] = [
  { name: 'certificate-expiry-reminders', run: () => sendCertificateReminders() },
  { name: 'traffic-limit-expiry-notices', run: () => trafficService.expiryNotices() },
  // F7: daily drift check (git vs live) of the environments with the check enabled
  { name: 'config-drift-check', run: () => configService.scheduledDrift() },
  // F8: release records from the pipelines' build descriptions and what is live (deployments outside the pipelines)
  { name: 'release-sync', run: () => releaseService.scheduledSync() },
  // F2: approved security exceptions past their end date become EXPIRED
  { name: 'security-exception-expiry', run: () => securityService.expireExceptions() },
  // F1: approved rule waivers past their end date become EXPIRED
  { name: 'rule-waiver-expiry', run: () => designGovService.expireWaivers() },
  // F9: test runs from the "apim-tests" lines of the pipelines' build descriptions
  { name: 'test-run-sync', run: () => testingService.scheduledSync() },
  { name: 'portal-events-retention', run: () => query(`DELETE FROM portal_events WHERE created_at < now() - interval '180 days'`) },
];

const FREQUENT_JOBS: Job[] = [
  // Users & roles: users deleted more than 24 hours ago are hidden; the admin who deleted them is notified
  { name: 'user-deletions', run: () => completeUserDeletions() },
];

async function runJobs(jobs: Job[], lockKey: number) {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [lockKey]);
    if (!rows[0]?.locked) return; // another instance is running them
    try {
      for (const job of jobs) {
        try {
          await job.run();
        } catch (e) {
          logger.error({ e, job: job.name }, 'scheduled job failed');
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [lockKey]);
    }
  } finally {
    client.release();
  }
}

let timers: NodeJS.Timeout[] = [];

export function startScheduler() {
  const tick = () => void runJobs(JOBS, LOCK_KEY).catch((e) => logger.error(e, 'scheduler run failed'));
  const frequent = () => void runJobs(FREQUENT_JOBS, FREQUENT_LOCK_KEY).catch((e) => logger.error(e, 'scheduler run failed'));
  timers = [setTimeout(tick, FIRST_RUN_MS), setInterval(tick, INTERVAL_MS), setTimeout(frequent, FIRST_RUN_MS), setInterval(frequent, FREQUENT_MS)];
  timers.forEach((t) => t.unref());
}

export function stopScheduler() {
  timers.forEach((t) => clearTimeout(t));
  timers = [];
}
