/**
 * npm run preflight
 * Checks every live integration with the credentials in .env / the environment and prints what to fix.
 * Exit code 1 when any check FAILs (use it in CI before deploying with INTEGRATIONS_MODE=live).
 */
import { integrationHealth } from '../modules/admin/health.service';
import { pool } from '../db/pool';

const ICON: Record<string, string> = { OK: '✔', WARN: '!', FAIL: '✖', MOCK: '~' };

integrationHealth()
  .then((r) => {
    console.log(`\nIntegration preflight – mode: ${r.mode}${Array.isArray(r.mocked) && r.mocked.length ? ` (still mocked: ${r.mocked.join(', ')})` : ''}\n`);
    for (const c of r.checks) {
      console.log(`${ICON[c.status]} ${c.status.padEnd(4)} ${c.name.padEnd(28)} ${c.message} (${c.durationMs} ms)`);
      for (const h of c.hints) console.log(`         → ${h}`);
    }
    const failed = r.checks.filter((c) => c.status === 'FAIL').length;
    console.log(`\n${failed ? `${failed} check(s) failed` : 'No failures'}.`);
    return pool.end().then(() => process.exit(failed ? 1 : 0));
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
