import { describe, expect, it } from 'vitest';
import {
  apigeeEnvOf,
  canDecideQuota,
  canDecideRenewal,
  canManageCredential,
  canRotate,
  generateKeyPair,
  overlapFingerprints,
  ownerOf,
  revokeCheck,
} from '../src/modules/credentials/selfservice.rules';

describe('consumer self-service (RG10 steps 8-9)', () => {
  it('app owner in Apigee: AppGroup for partners, developer otherwise', () => {
    expect(ownerOf({ app_group: 'partner-inc', developer_email: null })).toEqual({ kind: 'APP_GROUP', id: 'partner-inc' });
    expect(ownerOf({ app_group: null, developer_email: 'a@b.c' })).toEqual({ kind: 'DEVELOPER', id: 'a@b.c' });
    expect(ownerOf({ app_group: null, developer_email: null })).toBeNull();
  });

  it('Apigee environment of a credential', () => {
    const envs = { devEnv: 'eval', sandboxEnv: 'sbx' };
    expect(apigeeEnvOf({ source: 'ONBOARDING', environment: 'sandbox' }, envs)).toBe('sbx');
    expect(apigeeEnvOf({ source: 'ONBOARDING', environment: 'dev' }, envs)).toBe('eval');
    expect(apigeeEnvOf({ source: 'DEV_REQUEST', environment: 'eval' }, envs)).toBe('eval');
  });

  it('owner manages own credentials; Security may act on any (incident response)', () => {
    expect(canManageCredential({ owner_user_id: 'u1' }, { id: 'u1', roles: ['CONSUMER'] })).toBe(true);
    expect(canManageCredential({ owner_user_id: 'u1' }, { id: 'u2', roles: ['CONSUMER'] })).toBe(false);
    expect(canManageCredential({ owner_user_id: 'u1' }, { id: 's', roles: ['SECURITY'] })).toBe(true);
  });

  it('rotation: at most one new key next to the old one', () => {
    expect(canRotate(1)).toBe(true);
    expect(canRotate(2)).toBe(false);
  });

  it('the owner cannot revoke the last active key; Security can', () => {
    expect(revokeCheck(2, true).ok).toBe(true);
    expect(revokeCheck(1, true).ok).toBe(false);
    expect(revokeCheck(1, false).ok).toBe(true);
  });

  it('generated keys are long random letters and digits', () => {
    const a = generateKeyPair();
    const b = generateKeyPair();
    expect(a.consumerKey).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(a.consumerSecret).toMatch(/^[A-Za-z0-9]{48}$/);
    expect(a.consumerKey).not.toBe(b.consumerKey);
  });

  it('certificate renewal: both fingerprints during the overlap', () => {
    expect(overlapFingerprints('AA:BB', 'CC:DD')).toBe('AA:BB,CC:DD');
    expect(overlapFingerprints(null, 'CC:DD')).toBe('CC:DD');
  });

  it('quota requests: the API’s product owner decides; renewals: Security', () => {
    expect(canDecideQuota('po-1', { id: 'po-1', roles: ['PRODUCT_OWNER'] })).toBe(true);
    expect(canDecideQuota('po-1', { id: 'po-2', roles: ['PRODUCT_OWNER'] })).toBe(false);
    expect(canDecideQuota(null, { id: 'po-2', roles: ['PRODUCT_OWNER'] })).toBe(true);
    expect(canDecideQuota(null, { id: 's', roles: ['SECURITY'] })).toBe(false);
    expect(canDecideRenewal({ roles: ['SECURITY'] })).toBe(true);
    expect(canDecideRenewal({ roles: ['PRODUCT_OWNER'] })).toBe(false);
  });
});
