import { describe, expect, it } from 'vitest';
import { desiredTruststore, OnboardingCert, RenewalCert, validationPath } from '../src/modules/provisioning/truststore.rules';

const ob = (app: string, over: Partial<OnboardingCert> = {}): OnboardingCert => ({
  appName: app, apigeeEnv: 'sandbox', status: 'ACTIVE', pem: `PEM-${app}`, createdAt: '2026-01-01T00:00:00Z', hasCredentials: true, hasLiveCredentials: true, ...over,
});
const rn = (app: string, status: string, over: Partial<RenewalCert> = {}): RenewalCert => ({
  appName: app, apigeeEnv: 'sandbox', status, pem: `NEW-${app}`, createdAt: '2026-06-01T00:00:00Z', ...over,
});
const paths = (s: { files: { path: string }[] }) => s.files.map((f) => f.path);

describe('desiredTruststore', () => {
  it('keeps every live partner – a new onboarding never drops the others (the bug this fixes)', () => {
    const s = desiredTruststore('sandbox', [ob('partner-a'), ob('partner-b'), ob('partner-c', { status: 'PROVISIONING', hasCredentials: false, hasLiveCredentials: false })], []);
    expect(paths(s)).toEqual(['truststore/sandbox/partner-a.pem', 'truststore/sandbox/partner-b.pem', 'truststore/sandbox/partner-c.pem']);
    expect(s.files[0].content).toBe('PEM-partner-a');
  });

  it('only includes the requested environment', () => {
    const s = desiredTruststore('sandbox', [ob('a'), ob('b', { apigeeEnv: 'dev' })], []);
    expect(paths(s)).toEqual(['truststore/sandbox/a.pem']);
  });

  it('removes the certificate of a deleted app and of requests that never became live', () => {
    const s = desiredTruststore('sandbox', [ob('gone', { hasLiveCredentials: false }), ob('rejected', { status: 'REJECTED', hasCredentials: false })], []);
    expect(s.files).toEqual([]);
    expect(s.remove).toEqual([
      'truststore/sandbox/gone.pem', 'truststore/sandbox/gone-renewal.pem', 'truststore/sandbox/rejected.pem', 'truststore/sandbox/rejected-renewal.pem',
    ]);
  });

  it('keeps an app whose keys are only revoked (the app still exists)', () => {
    expect(paths(desiredTruststore('sandbox', [ob('a', { hasLiveCredentials: true })], []))).toEqual(['truststore/sandbox/a.pem']);
  });

  it('a failed onboarding keeps its certificate so the retry works', () => {
    expect(paths(desiredTruststore('sandbox', [ob('a', { status: 'FAILED', hasCredentials: false, hasLiveCredentials: false })], []))).toEqual(['truststore/sandbox/a.pem']);
  });

  it('renewal overlap: old certificate + renewal file', () => {
    for (const status of ['PROVISIONING', 'OVERLAP', 'FAILED']) {
      const s = desiredTruststore('sandbox', [ob('a')], [rn('a', status)]);
      expect(s.files).toEqual([
        { path: 'truststore/sandbox/a.pem', content: 'PEM-a' },
        { path: 'truststore/sandbox/a-renewal.pem', content: 'NEW-a' },
      ]);
      expect(s.remove).toEqual([]);
    }
  });

  it('finished renewal: the new certificate replaces the old one, renewal file removed', () => {
    for (const status of ['FINISHING', 'COMPLETED']) {
      const s = desiredTruststore('sandbox', [ob('a')], [rn('a', status)]);
      expect(s.files).toEqual([{ path: 'truststore/sandbox/a.pem', content: 'NEW-a' }]);
      expect(s.remove).toEqual(['truststore/sandbox/a-renewal.pem']);
    }
  });

  it('second renewal after a completed one overlaps with the renewed certificate', () => {
    const s = desiredTruststore('sandbox', [ob('a')], [rn('a', 'COMPLETED'), rn('a', 'OVERLAP', { pem: 'NEWER-a', createdAt: '2026-09-01T00:00:00Z' })]);
    expect(s.files.map((f) => f.content)).toEqual(['NEW-a', 'NEWER-a']);
  });

  it('rejected or unapproved renewals change nothing', () => {
    for (const status of ['SUBMITTED', 'REJECTED']) expect(desiredTruststore('sandbox', [ob('a')], [rn('a', status)]).files.map((f) => f.content)).toEqual(['PEM-a']);
  });

  it('a newer onboarding of the same app wins over an older finished renewal', () => {
    const s = desiredTruststore('sandbox', [ob('a', { pem: 'REONBOARDED', createdAt: '2026-08-01T00:00:00Z' })], [rn('a', 'COMPLETED')]);
    expect(s.files.map((f) => f.content)).toEqual(['REONBOARDED']);
  });

  it('never writes outside truststore/<env>/: unsafe names are skipped, unsafe environments refused', () => {
    const s = desiredTruststore('sandbox', [ob('../ci/Jenkinsfile'), ob('ok-app')], []);
    expect(paths(s)).toEqual(['truststore/sandbox/ok-app.pem']);
    expect(s.skipped).toEqual(['../ci/Jenkinsfile']);
    expect(() => desiredTruststore('../x', [], [])).toThrow();
  });

  it('validationPath prefers the changed certificate, else any trusted one, else none', () => {
    const s = desiredTruststore('sandbox', [ob('a'), ob('b')], []);
    expect(validationPath(s, 'truststore/sandbox/b.pem')).toBe('truststore/sandbox/b.pem');
    expect(validationPath(s, 'truststore/sandbox/zzz.pem')).toBe('truststore/sandbox/a.pem');
    expect(validationPath({ files: [], remove: [], skipped: [] })).toBe('');
  });
});
