import { describe, expect, it } from 'vitest';
import { canManageLifecycle, canRetire, earliestSunset, isValidDate, noticeMonths } from '../src/modules/designs/lifecycle.rules';

describe('API deprecation and retirement (role guide RG01)', () => {
  it('6 months notice for partner and public APIs, 3 months for internal ones', () => {
    expect(noticeMonths('PARTNER', [])).toBe(6);
    expect(noticeMonths('EXTERNAL', ['INTERNAL'])).toBe(6);
    expect(noticeMonths('INTERNAL', ['PUBLIC'])).toBe(6);
    expect(noticeMonths('INTERNAL', ['BOTH'])).toBe(6);
    expect(noticeMonths('INTERNAL', ['INTERNAL'])).toBe(3);
    expect(noticeMonths('BROWSER_APP', [])).toBe(3);
  });

  it('earliest sunset date is today plus the notice period', () => {
    expect(earliestSunset(new Date('2026-12-11T10:00:00Z'), 6)).toBe('2027-06-11');
    expect(earliestSunset(new Date('2026-12-11T10:00:00Z'), 3)).toBe('2027-03-11');
    expect(earliestSunset(new Date('2026-08-31T10:00:00Z'), 6) >= '2027-02-28').toBe(true);
  });

  it('dates must be real calendar dates', () => {
    expect(isValidDate('2027-06-11')).toBe(true);
    expect(isValidDate('2027-02-30')).toBe(false);
    expect(isValidDate('11/06/2027')).toBe(false);
  });

  it('retire after the sunset date, or earlier when no consumer is left', () => {
    const today = new Date('2027-06-11T08:00:00Z');
    expect(canRetire('2027-06-11', 3, today).ok).toBe(true);
    expect(canRetire('2027-06-12', 3, today).ok).toBe(false);
    expect(canRetire('2027-12-01', 0, today).ok).toBe(true);
  });

  it('the API’s product owner, a design reviewer or an admin manages the lifecycle', () => {
    expect(canManageLifecycle({ id: 'po', roles: ['PRODUCT_OWNER'] }, 'po')).toBe(true);
    expect(canManageLifecycle({ id: 'po2', roles: ['PRODUCT_OWNER'] }, 'po')).toBe(false);
    expect(canManageLifecycle({ id: 'a', roles: ['APPROVER'] }, 'po')).toBe(true);
    expect(canManageLifecycle({ id: 'd', roles: ['DESIGNER'] }, 'po')).toBe(false);
  });
});
