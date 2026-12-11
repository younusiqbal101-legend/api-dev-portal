import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { config } from '../config';

// DATE columns (due dates, sunset dates) stay 'YYYY-MM-DD' strings: converting them to a JS Date at local midnight
// shifts the day when the value is serialised as UTC (e.g. India, UTC+5:30).
types.setTypeParser(1082, (v: string) => v);

// client_encoding UTF8 is the pg default; set explicitly so behaviour does not depend on the environment
export const pool = new Pool({ connectionString: config.databaseUrl, max: 10, client_encoding: 'UTF8' } as any);

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool.query<T>(text, params);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/** Runs fn inside a transaction; commits on success, rolls back on error. */
export async function withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
