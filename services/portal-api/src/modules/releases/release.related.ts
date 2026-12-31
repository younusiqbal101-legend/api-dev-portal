/** Which APIs an artifact belongs to: decides the branches offered by its manual branch job (jenkins/releaseBranches.ts). */
import { query } from '../../db/pool';
import type { ReleaseKind } from '../../integrations/jenkins/jenkins.client';
import type { RelatedBranches } from '../../integrations/jenkins/releaseBranches';
import { SQLI_KVM } from '../config/config.standard';
import { targetServersOf } from '../generator/targets';
import { platformArtifact } from '../platform/platform.artifacts';
import { TARGET_AUTH_KVM } from '../patterns/patterns.standard';
import { TARGET_RESPONSE_KVM } from '../targetresponse/targetresponse.standard';

/** True when the development request creates the artifact (a reused one is not changed on the API's branch). */
export function createsArtifact(c: any, kind: ReleaseKind, name: string): boolean {
  switch (kind) {
    case 'targetserver':
      return !!c.target && targetServersOf(c).some((t) => t.serverName === name && t.isNew !== false);
    case 'kvm':
      return (c.kvms ?? []).some((k: any) => k.name === name && k.isNew !== false);
    case 'propertyset':
      return (c.propertySets ?? []).some((p: any) => p.name === name);
    case 'sharedflow':
      return (c.sharedFlows?.newSharedFlows ?? []).some((s: any) => s.name === name);
    default:
      return false;
  }
}

export async function relatedBranches(kind: ReleaseKind, name: string): Promise<RelatedBranches> {
  if (platformArtifact(name)) return { platform: true };
  if (kind === 'kvm' && (name === TARGET_RESPONSE_KVM || name === TARGET_AUTH_KVM)) return { apis: 'any' };
  if (kind === 'kvm' && name === SQLI_KVM) return { portal: ['sqli-'] };
  if (kind !== 'targetserver' && kind !== 'kvm' && kind !== 'propertyset' && kind !== 'sharedflow') return {};
  const rows = await query<{ config: any }>('SELECT config FROM dev_requests WHERE config IS NOT NULL');
  const apis = rows.filter((r) => createsArtifact(r.config, kind, name)).map((r) => r.config.proxyName as string).filter(Boolean);
  return { apis: [...new Set(apis)].sort() };
}
