/**
 * Who sees which published API specs on the developer portal (API Catalog).
 *   INTERNAL -> internal developers only (portal staff roles)
 *   PUBLIC   -> public developers (CONSUMER role) – and staff, who see everything published
 *   BOTH     -> everyone
 */
import type { Role } from '../../types/domain';

export const AUDIENCES = ['INTERNAL', 'PUBLIC', 'BOTH'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** A user is an internal developer when they hold any role other than CONSUMER. */
export const isInternal = (roles: Role[]) => roles.some((r) => r !== 'CONSUMER');

export function visibleAudiences(roles: Role[]): Audience[] {
  return isInternal(roles) ? ['INTERNAL', 'PUBLIC', 'BOTH'] : ['PUBLIC', 'BOTH'];
}

/** "v1" for 1.4.2 – a newer approved spec of the same major version replaces the published one. */
export const majorOf = (version: string) => `v${String(version).split('.')[0]}`;
