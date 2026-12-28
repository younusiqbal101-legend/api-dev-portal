import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { pool, query } from '../../db/pool';
import { logger } from '../../common/logger';

/**
 * Live notifications (Server-Sent Events). notify() / markRead() call signalUser(), which does a Postgres NOTIFY;
 * every API instance LISTENs and pushes a small "changed" event to the user's open browser tabs, which then refetch
 * the list. Works with several instances; the event carries no notification content.
 */
const CHANNEL = 'portal_notifications';
const HEARTBEAT_MS = 25_000;

const clients = new Map<string, Set<Response>>();
let listener: PoolClient | null = null;
let stopping = false;

export async function signalUser(userId: string) {
  try {
    await query('SELECT pg_notify($1, $2)', [CHANNEL, userId]);
  } catch (e) {
    logger.warn({ e }, 'notification signal failed (clients fall back to polling)');
  }
}

function fanOut(userId: string) {
  for (const res of clients.get(userId) ?? []) res.write(`event: notifications\ndata: {}\n\n`);
}

/** Starts the LISTEN connection; reconnects after errors. */
export async function startNotificationListener(): Promise<void> {
  if (listener || stopping) return;
  try {
    const client = await pool.connect();
    listener = client;
    client.on('notification', (m) => m.payload && fanOut(m.payload));
    client.on('error', (e) => {
      logger.warn({ e }, 'notification listener lost; reconnecting');
      client.release(true);
      listener = null;
      setTimeout(() => void startNotificationListener(), 5_000);
    });
    await client.query(`LISTEN ${CHANNEL}`);
  } catch (e) {
    logger.warn({ e }, 'notification listener could not start; retrying');
    listener = null;
    setTimeout(() => void startNotificationListener(), 5_000);
  }
}

export function stopNotificationListener() {
  stopping = true;
  for (const set of clients.values()) for (const res of set) res.end();
  clients.clear();
  listener?.release();
  listener = null;
}

/** GET /notifications/stream – an authenticated EventSource-style stream for the current user. */
export function notificationStream(req: Request, res: Response) {
  const userId = req.user!.id;
  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // nginx: do not buffer the stream
  });
  res.flushHeaders();
  res.write(`retry: 10000\nevent: ready\ndata: {}\n\n`);

  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId)!.add(res);
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = clients.get(userId);
    set?.delete(res);
    if (set && !set.size) clients.delete(userId);
  });
}

/** Ends the open streams of a user (e.g. just disabled); the browser's reconnect is then refused by `authenticate`. */
export function endUserStreams(userId: string) {
  for (const res of clients.get(userId) ?? []) res.end();
  clients.delete(userId);
}
