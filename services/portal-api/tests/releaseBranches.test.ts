/** Branches offered by the manual branch jobs: the default branch and those of the artifact, never somebody else's. */
import { describe, expect, it } from 'vitest';
import { releaseJobXml } from '../src/integrations/jenkins/jenkins.client';
import { branchFilter, releaseBranchPattern, type RelatedBranches } from '../src/integrations/jenkins/releaseBranches';
import { createsArtifact, relatedBranches } from '../src/modules/releases/release.related';

const BRANCHES = [
  'develop', 'develop-old', 'feature/ABC-12-booking-v1-paging', 'feature/booking-new-field', 'feature/booking-v2', 'feature/booking-v10-x', 'feature/cooking-v1', 'feature/jenkins-job-names',
  'feature/booking-backend-timeout', 'feature/errors-texts', 'feature/sf-cache-v1-ttl',
  'portal/booking-v1', 'portal/booking-v10', 'portal/customer-booking-v1', 'portal/parking-v1', 'portal/bootstrap', 'portal/bootstrap-f5', 'portal/config-booking-v1-eval', 'portal/config-drift-eval',
  'portal/data-eval', 'portal/errors-all', 'portal/errors-proxy-booking-v1', 'portal/kvm-config-eval', 'portal/observability-eval', 'portal/security-eval', 'portal/sqli-eval', 'portal/traffic-proxy-booking-v1',
];
/** as the Git Parameter plugin does it: the whole name must match, one group = the value */
const listed = (kind: any, artifact: string, related?: RelatedBranches) => {
  const re = new RegExp(`^(?:${branchFilter(releaseBranchPattern(kind, artifact, 'develop', related))})$`);
  return BRANCHES.map((b) => `origin/${b}`.match(re)).filter((m) => m).map((m) => (expect(m!).toHaveLength(2), m![1]));
};
const HANDMADE = ['feature/ABC-12-booking-v1-paging', 'feature/booking-new-field'];

describe('branches of the manual branch jobs', () => {
  it('proxy: the default branch, its portal branches and branches people named after it', () => {
    expect(listed('proxy', 'booking-v1')).toEqual(['develop', ...HANDMADE, 'feature/booking-backend-timeout', 'portal/booking-v1', 'portal/config-booking-v1-eval']);
    expect(listed('proxy', 'booking-v10')).toEqual(['develop', 'feature/booking-new-field', 'feature/booking-v10-x', 'feature/booking-backend-timeout', 'portal/booking-v10']);
  });

  it('target server, KVM, property set: the branches of the APIs that create it', () => {
    const apis = ['booking-v1', 'parking-v1'];
    const own = ['develop', ...HANDMADE, 'feature/booking-backend-timeout', 'portal/booking-v1', 'portal/parking-v1', 'portal/config-booking-v1-eval', 'portal/config-drift-eval'];
    expect(listed('targetserver', 'booking-backend', { apis })).toEqual(own);
    expect(listed('propertyset', 'booking_core', { apis })).toEqual(own);
    expect(listed('kvm', 'booking-secrets', { apis })).toEqual([...own, 'portal/kvm-config-eval']);
    expect(listed('kvm', 'testuser', { apis: [] })).toEqual(['develop', 'portal/config-drift-eval', 'portal/kvm-config-eval']); // from the KVM catalogue
    expect(listed('kvm', 'sqli-protection', { portal: ['sqli-'] })).toEqual(['develop', 'portal/config-drift-eval', 'portal/sqli-eval']);
    expect(listed('kvm', 'target-responses', { apis: 'any' })).toEqual(['develop', 'portal/booking-v1', 'portal/booking-v10', 'portal/customer-booking-v1', 'portal/parking-v1', 'portal/config-drift-eval']);
  });

  it('platform artifacts and sets: the branches of their feature', () => {
    expect(listed('sharedflow', 'sf-cache-v1', { platform: true })).toEqual(['develop', 'feature/sf-cache-v1-ttl', 'portal/bootstrap', 'portal/bootstrap-f5']);
    expect(listed('errors', 'all')).toEqual(['develop', 'feature/errors-texts', 'portal/errors-all']);
    expect(listed('traffic', 'proxy-booking-v1')).toEqual(['develop', 'portal/traffic-proxy-booking-v1']);
    expect(listed('security', 'platform')).toEqual(['develop', 'portal/security-eval']);
    expect(listed('datagov', 'platform')).toEqual(['develop', 'portal/data-eval']);
    expect(listed('observability', 'platform')).toEqual(['develop', 'portal/observability-eval']);
  });

  it('offers every branch when nobody knows where the artifact comes from: the plugin refuses a branch that is not listed', () => {
    expect(listed('targetserver', 'old-backend', { apis: [] })).toEqual(BRANCHES);
    expect(listed('sharedflow', 'sf-old')).toEqual(BRANCHES);
  });

  it('takes names literally', () => {
    const re = new RegExp(`^(?:${releaseBranchPattern('proxy', 'a.b-v1', 'release/1.0')})$`);
    expect(['release/1.0', 'release/1x0', 'portal/a.b-v1', 'portal/axb-v1'].map((b) => re.test(b))).toEqual([true, false, true, false]);
  });

  it('writes the filter into the branch job', () => {
    const xml = releaseJobXml('branch', 'proxy', 'booking-v1', { repoUrl: 'https://github.com/o/r.git', defaultBranch: 'develop', nonProdEnvs: ['dev'], branchPicker: 'dropdown' });
    expect(xml).toContain('<branchFilter>origin/(develop|portal/booking-v1|');
    expect(xml).not.toContain('origin/(.*)');
  });
});

describe('where an artifact comes from', () => {
  const c = {
    proxyName: 'booking-v1', target: { serverName: 'booking-backend', isNew: true }, targetServers: [{ serverName: 'shared-backend', isNew: false }], kvms: [{ name: 'booking-secrets' }, { name: 'reused', isNew: false }],
    propertySets: [{ name: 'booking' }], sharedFlows: { newSharedFlows: [{ name: 'sf-booking' }] },
  };
  it('only from the request that creates it', () => {
    const yes = [['targetserver', 'booking-backend'], ['kvm', 'booking-secrets'], ['propertyset', 'booking'], ['sharedflow', 'sf-booking']] as const;
    const no = [['targetserver', 'shared-backend'], ['kvm', 'reused'], ['kvm', 'booking-backend'], ['proxy', 'booking-v1']] as const;
    expect(yes.map(([k, n]) => createsArtifact(c, k, n))).toEqual([true, true, true, true]);
    expect(no.map(([k, n]) => createsArtifact(c, k, n))).toEqual([false, false, false, false]);
    expect(createsArtifact({}, 'targetserver', 'x')).toBe(false); // incomplete draft
  });
  it('platform artifacts and framework KVMs need no request', async () => {
    expect(await relatedBranches('sharedflow', 'sf-cache-v1')).toEqual({ platform: true });
    expect(await relatedBranches('kvm', 'target-responses')).toEqual({ apis: 'any' });
    expect(await relatedBranches('kvm', 'sqli-protection')).toEqual({ portal: ['sqli-'] });
    expect(await relatedBranches('proxy', 'booking-v1')).toEqual({});
  });
});
