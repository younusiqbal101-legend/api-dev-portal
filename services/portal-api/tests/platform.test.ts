import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { descriptorPath, PLATFORM, PLATFORM_ARTIFACTS, platformJobParams, platformReleaseJobs, selectPlatformArtifacts } from '../src/modules/platform/platform.artifacts';

const APIM_REPO = path.join(__dirname, '../../../templates/apim-repo');

describe('platform artifacts', () => {
  it('every artifact exists in templates/apim-repo (what bootstrap commits)', () => {
    for (const a of PLATFORM_ARTIFACTS) expect(fs.existsSync(path.join(APIM_REPO, descriptorPath(a))), descriptorPath(a)).toBe(true);
  });

  it('includes the error handler shared flow and keeps the health-check shape', () => {
    expect(PLATFORM.sharedFlows).toContain('sf-error-handler-v1');
    expect(PLATFORM.proxies).toEqual(['oauth-token-v1']);
  });

  it('selects in deploy order (shared flows before the proxy) and rejects unknown names', () => {
    expect(selectPlatformArtifacts(undefined).map((a) => a.name)).toEqual(PLATFORM_ARTIFACTS.map((a) => a.name));
    expect(selectPlatformArtifacts(['oauth-token-v1', 'sf-error-handler-v1']).map((a) => a.name)).toEqual(['sf-error-handler-v1', 'oauth-token-v1']);
    expect(() => selectPlatformArtifacts(['sf-nope'])).toThrow(/sf-nope/);
  });

  it('builds the Jenkins job parameters', () => {
    const sf = PLATFORM_ARTIFACTS.find((a) => a.name === 'sf-error-handler-v1')!;
    expect(platformJobParams(sf, { branch: 'develop', env: 'eval', org: 'my-org', serviceAccount: '' })).toEqual({
      BRANCH: 'develop', ARTIFACT_NAME: 'sf-error-handler-v1', ARTIFACT_PATH: 'sharedflows/sf-error-handler-v1/sharedflowbundle', APIGEE_ENV: 'eval', APIGEE_ORG: 'my-org', PROXY_SERVICE_ACCOUNT: '',
    });
  });

  it('names the manual release jobs so ci/Jenkinsfile.release-* can parse them, with bundles where apigee-deploy.sh looks', () => {
    // the job-name pattern exactly as the Jenkinsfile's parseJobName() uses it
    const parse = (file: string) => {
      const src = fs.readFileSync(path.join(APIM_REPO, 'ci', file), 'utf8');
      const groovy = src.match(/name =~ \/(.+)\/\s*$/m)?.[1];
      expect(groovy, `parseJobName pattern in ${file}`).toBeTruthy();
      return new RegExp(groovy!);
    };
    const prod = parse('Jenkinsfile.release-prod');
    const branch = parse('Jenkinsfile.release-branch');
    for (const a of PLATFORM_ARTIFACTS) {
      const jobs = platformReleaseJobs(a);
      expect(jobs.prod.split('/')[1].match(prod)?.slice(1)).toEqual([a.kind, a.name]);
      expect(jobs.branch.split('/')[1].match(branch)?.slice(1)).toEqual([a.kind, a.name]);
      // apigee-deploy.sh: proxies/<name>/apiproxy and sharedflows/<name>/sharedflowbundle
      expect(a.path).toBe(a.kind === 'proxy' ? `proxies/${a.name}/apiproxy` : `sharedflows/${a.name}/sharedflowbundle`);
    }
    // the whole rest is the artifact: "tag-prod" must never be released as "tag"
    for (const re of [prod, branch]) for (const a of ['tag', 'tag-prod', 'tag-branch']) expect(`apigee-errors-${a}`.match(re)?.slice(1)).toEqual(['errors', a]);
    expect(platformReleaseJobs(PLATFORM_ARTIFACTS.find((a) => a.name === 'sf-error-handler-v1')!)).toEqual({
      prod: 'release-prod/apigee-sharedflow-sf-error-handler-v1',
      branch: 'release-nonprod/apigee-sharedflow-sf-error-handler-v1',
    });
  });
});
