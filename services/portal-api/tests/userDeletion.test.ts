/**
 * Delete user (Users & roles): after the 24-hour grace period the scheduler hides the user (deleted_at, row kept)
 * and notifies the admin who deleted them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const audit = vi.fn();
const notify = vi.fn();
vi.mock('../src/db/pool', () => ({ query: (...a: unknown[]) => query(...a), queryOne: vi.fn() }));
vi.mock('../src/modules/audit/audit.service', () => ({ audit: (...a: unknown[]) => audit(...a) }));
vi.mock('../src/modules/notifications/notification.service', () => ({ notify: (...a: unknown[]) => notify(...a) }));

import { completeUserDeletions, DELETE_GRACE } from '../src/modules/users/users.routes';

describe('completeUserDeletions', () => {
  beforeEach(() => [query, audit, notify].forEach((m) => m.mockReset()));

  it('hides users after 24 hours without removing the row', async () => {
    query.mockResolvedValue([]);
    expect(DELETE_GRACE).toBe('24 hours');
    expect(await completeUserDeletions()).toBe(0);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toMatch(/^\s*UPDATE users SET deleted_at=now\(\)/);
    expect(sql).toContain("delete_requested_at <= now() - interval '24 hours'");
    expect(sql).toContain('deleted_at IS NULL');
    expect(sql).not.toMatch(/DELETE FROM/i);
    expect(notify).not.toHaveBeenCalled();
  });

  it('notifies the admin who deleted each user and writes USER_DELETED to the audit log', async () => {
    query.mockResolvedValue([
      { id: 'u1', email: 'a@example.com', name: 'A', delete_requested_by: 'admin1' },
      { id: 'u2', email: 'b@example.com', name: 'B', delete_requested_by: null },
    ]);
    expect(await completeUserDeletions()).toBe(2);
    expect(audit).toHaveBeenCalledWith('admin1', 'USER_DELETED', 'user', 'u1', { email: 'a@example.com' });
    expect(audit).toHaveBeenCalledWith(null, 'USER_DELETED', 'user', 'u2', { email: 'b@example.com' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe('admin1');
    expect(notify.mock.calls[0][1]).toBe('User deleted: A');
    expect(notify.mock.calls[0][3]).toBe('/admin/users');
  });
});
