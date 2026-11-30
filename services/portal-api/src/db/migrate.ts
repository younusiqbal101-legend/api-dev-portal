import fs from 'node:fs';
import path from 'node:path';
import { pool } from './pool';
import { logger } from '../common/logger';
import { assertUtf8Database } from './encoding';

/** Minimal forward-only migration runner. Files in ./migrations are applied in name order once. */
export async function migrate() {
  await assertUtf8Database(); // fail fast with instructions instead of failing later on the first non-ASCII character
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())`);
  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const applied = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
      await client.query('COMMIT');
      logger.info({ migration: f }, 'migration applied');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
}

if (require.main === module) {
  migrate()
    .then(() => pool.end())
    .catch((e) => {
      logger.error(e, 'migration failed');
      process.exit(1);
    });
}
