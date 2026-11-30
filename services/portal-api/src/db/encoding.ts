import { pool } from './pool';
import { logger } from '../common/logger';

/**
 * The portal stores user-supplied text (OpenAPI YAML, requirement documents, comments) that can contain any
 * Unicode character (→, ≤, ₹, emoji, Hindi…). The database MUST be UTF8.
 * PostgreSQL installed on Windows creates databases as WIN1252 by default, which fails with
 *   "character with byte sequence 0xe2 0x86 0x92 in encoding "UTF8" has no equivalent in encoding "WIN1252"".
 */
export const UTF8_FIX_HINT = `Re-create the database with UTF8 encoding, e.g.:
  psql -U postgres -c "DROP DATABASE devportal;"
  psql -U postgres -c "CREATE DATABASE devportal WITH OWNER portal ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;"
  npm run seed
(see services/portal-api/scripts/create-database.sql and README "Database encoding")`;

/** Postgres error code 22P05 = untranslatable_character */
export const isEncodingError = (e: any) => e?.code === '22P05' || /has no equivalent in encoding/i.test(e?.message ?? '');

export async function assertUtf8Database() {
  const { rows } = await pool.query(
    `SELECT current_database() AS db, pg_encoding_to_char(encoding) AS encoding FROM pg_database WHERE datname = current_database()`,
  );
  const { db, encoding } = rows[0];
  if (encoding === 'UTF8') return;
  const msg = `Database "${db}" uses encoding ${encoding}; the API Developer Portal requires UTF8.\n${UTF8_FIX_HINT}`;
  if (process.env.DB_ALLOW_NON_UTF8 === 'true') {
    logger.warn(msg + '\nDB_ALLOW_NON_UTF8=true – continuing; documents or specs with non-' + encoding + ' characters will fail to save.');
    return;
  }
  throw new Error(msg);
}
