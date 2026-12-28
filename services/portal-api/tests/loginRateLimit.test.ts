/**
 * The login limit counts only FAILED attempts: a correct password (response < 400) is un-counted
 * (`skipSuccessfulRequests`), so a team behind one shared client address can keep signing in, while 20 failed attempts
 * in the window still trip the limit. Exercised with the real options but a small limit on an ephemeral server.
 */
import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import rateLimit from 'express-rate-limit';
import type { Server } from 'node:http';
import { loginRateLimit } from '../src/modules/auth/auth.routes';

let server: Server | undefined;
afterEach(() => server?.close());

/** Starts a tiny app where /try returns 200 when ok=1 and 401 otherwise, behind the login limiter (limit 3 here). */
async function start(limit = 3) {
  const app = express();
  app.set('trust proxy', false);
  app.get('/try', rateLimit({ ...loginRateLimit, windowMs: 60_000, limit }), (req, res) => {
    if (req.query.ok) return res.json({ ok: true });
    res.status(401).json({ error: 'nope' });
  });
  server = app.listen(0);
  await new Promise((r) => server!.once('listening', r));
  const { port } = server!.address() as { port: number };
  return async (ok: boolean) => (await fetch(`http://127.0.0.1:${port}/try${ok ? '?ok=1' : ''}`)).status;
}

describe('login rate limit (count only failed attempts)', () => {
  it('uses the shared options with skipSuccessfulRequests on and a 20 / 15-minute budget', () => {
    expect(loginRateLimit.skipSuccessfulRequests).toBe(true);
    expect(loginRateLimit.limit).toBe(20);
    expect(loginRateLimit.windowMs).toBe(15 * 60 * 1000);
  });

  it('never blocks successful logins, however many', async () => {
    const hit = await start(3);
    for (let i = 0; i < 10; i++) expect(await hit(true)).toBe(200);
  });

  it('blocks after `limit` failed attempts', async () => {
    const hit = await start(3);
    expect(await hit(false)).toBe(401);
    expect(await hit(false)).toBe(401);
    expect(await hit(false)).toBe(401);
    expect(await hit(false)).toBe(429); // the 4th failure is over the limit
  });

  it('does not count successes against the failure budget', async () => {
    const hit = await start(3);
    for (let i = 0; i < 20; i++) expect(await hit(true)).toBe(200); // plenty of good logins
    expect(await hit(false)).toBe(401); // then two failures still allowed
    expect(await hit(false)).toBe(401);
    expect(await hit(true)).toBe(200); // a good login in between is fine
    expect(await hit(false)).toBe(401); // third failure
    expect(await hit(false)).toBe(429); // fourth trips it
  });
});
