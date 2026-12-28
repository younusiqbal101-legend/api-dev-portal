/**
 * COM-03: a token issued before an admin disabled the user (or changed their roles) must not keep the old access
 * until it expires – `authenticate` loads the user on every request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';

const queryOne = vi.fn();
vi.mock('../src/db/pool', () => ({ queryOne: (...a: unknown[]) => queryOne(...a) }));

import { authenticate, signToken } from '../src/middleware/auth';

const signedIn = { id: '00000000-0000-4000-8000-000000000001', email: 'u@example.com', name: 'U', roles: ['APPROVER'] as any };

async function run(token?: string) {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} } as Request;
  let passed: unknown = 'not called';
  await authenticate(req, {} as any, (e?: unknown) => { passed = e; });
  return { req, error: passed as { status?: number; message?: string } | undefined };
}

describe('authenticate checks the user on every request (COM-03)', () => {
  beforeEach(() => queryOne.mockReset());

  it('refuses the token of a user who was disabled after signing in', async () => {
    queryOne.mockResolvedValue(null); // SELECT … WHERE id = $1 AND active finds nothing
    const { req, error } = await run(signToken(signedIn));
    expect(error?.status).toBe(401);
    expect(req.user).toBeUndefined();
    expect(queryOne.mock.calls[0][0]).toMatch(/AND active/);
    expect(queryOne.mock.calls[0][1]).toEqual([signedIn.id]);
  });

  it('uses the current roles, not the ones in the token', async () => {
    queryOne.mockResolvedValue({ ...signedIn, roles: ['CONSUMER'] });
    const { req, error } = await run(signToken(signedIn));
    expect(error).toBeUndefined();
    expect(req.user?.roles).toEqual(['CONSUMER']);
  });

  it('refuses a bad token without a database lookup', async () => {
    const { error } = await run('not-a-token');
    expect(error?.status).toBe(401);
    expect(queryOne).not.toHaveBeenCalled();
  });

  it('refuses a request without a token', async () => {
    expect((await run()).error?.status).toBe(401);
  });
});
