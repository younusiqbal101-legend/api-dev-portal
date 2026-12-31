/**
 * Branches offered by the manual branch jobs (release-nonprod): the default branch and the branches that belong to the
 * artifact, instead of every branch of the APIM repo. The Git Parameter plugin applies the filter each time the page opens,
 * so new matching branches appear by themselves – and it refuses a branch that is not in the list. The rule must therefore
 * be too wide rather than too narrow (Guide 09, section 3).
 */
import type { ReleaseKind } from './jenkins.client';

export interface RelatedBranches {
  /** APIs whose development request creates the artifact; 'any' = every API writes into it (framework KVMs) */
  apis?: string[] | 'any';
  /** comes from templates/apim-repo: changed on the bootstrap branches */
  platform?: boolean;
  /** further portal branches, by the start of their name after portal/ */
  portal?: string[];
}

const lit = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "booking-v1" also matches a branch that leaves the version out (feature/booking-new-field), but not booking-v2. */
function namePattern(name: string): string {
  const m = name.match(/^(.+)-v(\d+)$/);
  return m ? `${lit(m[1])}(?:-v${m[2]}(?!\\d)|(?!-v\\d))` : lit(name);
}

/** Branches people create: the name must be a whole part of the branch name, e.g. feature/ABC-12-booking-v1-paging. */
const handmade = (names: string[]) => `(?!portal/)(?:.*[/_.-])?(?:${names.map(namePattern).join('|')})(?:[/_.-].*)?`;

/** Branches of the portal with this prefix, e.g. portal/errors-… */
const portal = (prefix: string) => `portal/${prefix}[^/]*`;
/** portal/<api> of any API: all portal branches ending in a major version, except those of the other features. */
const ANY_API = 'portal/(?!bootstrap|errors-|traffic-|config-)[^/]+-v\\d+';

/** Regular expression of the branch names (without origin/); null = no rule for this artifact, offer every branch. */
export function releaseBranchPattern(kind: ReleaseKind, artifact: string, defaultBranch: string, related: RelatedBranches = {}): string | null {
  const own = (): string[] | null => {
    switch (kind) {
      case 'errors':
        return [`portal/errors-${lit(artifact)}`, handmade(['errors'])];
      case 'traffic':
        return [`portal/traffic-${lit(artifact)}`, handmade(['traffic'])];
      case 'observability':
        return [portal('observability-'), handmade(['observability'])];
      case 'security':
        return [portal('security-'), handmade(['security'])];
      case 'datagov':
        return [portal('data-'), handmade(['data', 'datagov'])];
    }
    const anyApi = related.apis === 'any';
    const apis = kind === 'proxy' ? [artifact] : Array.isArray(related.apis) ? related.apis : [];
    const config = kind === 'targetserver' || kind === 'kvm' || kind === 'propertyset';
    // nobody knows where it comes from: a KVM can still come from the KVM catalogue, the others may be on any branch
    if (!apis.length && !anyApi && !related.platform && kind !== 'kvm') return null;
    return [
      ...(related.platform ? [portal('bootstrap')] : []),
      ...(anyApi ? [ANY_API] : apis.map((a) => `portal/${lit(a)}`)),
      ...(kind !== 'sharedflow' ? apis.map((a) => portal(`config-${lit(a)}-`)) : []),
      ...(config ? [portal('config-drift-')] : []),
      // the KVM catalogue refuses the platform's own KVMs
      ...(kind === 'kvm' && !anyApi && !related.portal ? [portal('kvm-config-')] : []),
      ...(related.portal ?? []).map(portal),
      handmade([artifact, ...apis.filter((a) => a !== artifact)]),
    ];
  };
  const patterns = own();
  return patterns && [lit(defaultBranch), ...patterns].join('|');
}

/** branchFilter of the Git Parameter plugin: exactly one group, its content is the value of BRANCH. */
export const branchFilter = (pattern: string | null) => `origin/(${pattern ?? '.*'})`;
