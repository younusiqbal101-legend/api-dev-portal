/**
 * API deprecation and retirement (role guide RG01). Pure functions – unit tested.
 *
 *   Notice to consumers before the sunset date: 6 months for partner and public APIs, 3 months for internal APIs.
 *   An API is "partner or public" when its consumer type is PARTNER / EXTERNAL or it is published for public developers.
 *   A deprecated API can be retired once the sunset date is reached, or earlier when no consumer uses it any more.
 */
import type { Role } from '../../types/domain';

export const noticeMonths = (consumerType: string, audiences: string[]) =>
  ['PARTNER', 'EXTERNAL'].includes(consumerType) || audiences.some((a) => a === 'PUBLIC' || a === 'BOTH') ? 6 : 3;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Earliest allowed sunset date (YYYY-MM-DD, UTC) for a deprecation announced on `today`. */
export function earliestSunset(today: Date, months: number): string {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + months, today.getUTCDate()));
  // 31 Aug + 6 months has no 31 Feb: JS rolls over into March, which is still "at least 6 months"
  return iso(d);
}

export const isValidDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(new Date(`${s}T00:00:00Z`)) === s;

export function canRetire(sunsetDate: string | null, activeConsumers: number, today: Date): { ok: boolean; reason?: string } {
  if (activeConsumers === 0) return { ok: true };
  if (sunsetDate && sunsetDate <= iso(today)) return { ok: true };
  return { ok: false, reason: `${activeConsumers} consumer app(s) still use this API – it can be retired on or after the sunset date ${sunsetDate}` };
}

/** The API's product owner, a design reviewer (Design Authority) or an admin manages its lifecycle. */
export const canManageLifecycle = (user: { id: string; roles: Role[] }, productOwnerId: string | null) =>
  user.roles.includes('ADMIN') || user.roles.includes('APPROVER') || (user.roles.includes('PRODUCT_OWNER') && productOwnerId === user.id);
