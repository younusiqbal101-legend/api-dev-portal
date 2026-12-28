import { describe, expect, it } from 'vitest';
import { selfEditRefusal, UserCreate, UserUpdate } from '../src/modules/users/users.routes';

const base = { email: 'new.user@example.com', name: 'New User', roles: ['CONSUMER'] };

describe('admin user input', () => {
  it('refuses a new user without a password (no SSO yet, so they could never sign in)', () => {
    expect(UserCreate.safeParse(base).success).toBe(false);
  });

  it('refuses a new user with a password shorter than 12 characters', () => {
    expect(UserCreate.safeParse({ ...base, password: 'short-pass' }).success).toBe(false);
  });

  it('accepts a new user with a password and makes them active by default', () => {
    const r = UserCreate.safeParse({ ...base, password: 'a-long-enough-pass' });
    expect(r.success).toBe(true);
    expect(r.success && r.data.active).toBe(true);
  });

  it('lets an edit keep the current password', () => {
    expect(UserUpdate.safeParse({ name: 'Renamed', roles: ['DEVELOPER'] }).success).toBe(true);
  });

  it('still checks the length of a reset password', () => {
    expect(UserUpdate.safeParse({ password: 'short' }).success).toBe(false);
  });
});

describe('editing your own account', () => {
  it('refuses disabling yourself or dropping your own ADMIN role', () => {
    expect(selfEditRefusal({ active: false })).toMatch(/disable/);
    expect(selfEditRefusal({ roles: ['DEVELOPER'] })).toMatch(/Administrator/);
  });

  it('allows other changes to your own account', () => {
    expect(selfEditRefusal({ active: true, roles: ['ADMIN', 'DEVELOPER'] })).toBeNull();
    expect(selfEditRefusal({})).toBeNull();
  });
});
