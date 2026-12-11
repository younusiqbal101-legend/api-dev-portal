/**
 * npm run truststore:sync [-- --envs dev,sandbox] [--apply]
 *
 * Shows (default, read-only) or restores (--apply) the partner trust store of each environment from the portal database:
 * every live partner app's current certificate, plus the new one during a renewal overlap (see truststore.rules.ts).
 * --apply commits the complete set to GITHUB_TRUSTSTORE_BRANCH and runs the apigee-truststore job, which rebuilds the load
 * balancer trust config. Use it once after upgrading from per-onboarding branches, or whenever the trust config is in doubt.
 * Safe to re-run: the same database state gives the same files.
 */
import { config, isMock } from '../config';
import { pool } from '../db/pool';
import { syncTruststore, truststoreEnvironments, truststoreState } from '../modules/provisioning/truststore';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const i = args.indexOf('--envs');
const requested = i >= 0 && args[i + 1] ? args[i + 1].split(',').map((s) => s.trim()).filter(Boolean) : null;

async function main() {
  const envs = requested ?? (await truststoreEnvironments());
  if (!envs.length) {
    console.log('No partner certificates in the portal – nothing to do.');
    return;
  }
  console.log(`Trust store branch: ${config.github.truststoreBranch} (base ${config.github.baseBranch})${isMock('github') ? '  [github mock]' : ''}\n`);
  for (const env of envs) {
    const s = await truststoreState(env);
    console.log(`${env}: ${s.files.length} certificate(s) to trust, ${s.remove.length} portal-managed path(s) to remove if present`);
    for (const f of s.files) console.log(`  + ${f.path}`);
    for (const p of s.remove) console.log(`  - ${p}`);
    if (s.skipped.length) console.log(`  ! skipped (unsafe app names): ${s.skipped.join(', ')}`);
    if (!apply) continue;
    if (!s.files.length) {
      console.log('  no certificate to trust – skipped (the job refuses an empty trust config)');
      continue;
    }
    const r = await syncTruststore(env, 'restore the complete partner trust store');
    console.log(`  commit ${r.commit.slice(0, 10)} · job ${r.build}${r.pullRequest ? ` · PR ${r.pullRequest}` : ''}`);
  }
  if (!apply) console.log('\nRead-only. Re-run with "-- --apply" to commit these files and rebuild the trust config.');
}

main()
  .catch((e) => {
    console.error(`truststore:sync failed: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
