import { describe, expect, it } from 'vitest';
import { deriveSetName, errorKey, kvmValue, kvmValueBytes, searchTerms, setFile } from '../src/modules/errors/errors.kvm';
import { ErrorDefinitionInput } from '../src/modules/errors/errors.schema';

describe('error catalogue helpers', () => {
  it('builds upper-case SYSTEM.CODE keys', () => {
    expect(errorKey(' payments ', 'e1001')).toBe('PAYMENTS.E1001');
  });

  it('names sets (and so pipelines) after the selection', () => {
    expect(deriveSetName({})).toBe('all');
    expect(deriveSetName({ proxies: ['Orders-V1'] })).toBe('proxy-orders-v1');
    expect(deriveSetName({ tasks: ['APIM-1234'] })).toBe('task-apim-1234');
    expect(deriveSetName({ tags: ['payments'] })).toBe('tag-payments');
    expect(deriveSetName({ systems: ['PAYMENTS'] })).toBe('system-payments');
    expect(deriveSetName({ keys: ['B.X', 'A.Y'] })).toBe(deriveSetName({ keys: ['A.Y', 'B.X'] })); // order independent
    expect(deriveSetName({ keys: ['A.Y'] })).toMatch(/^codes-[0-9a-f]{8}$/);
    expect(deriveSetName({ proxies: ['a', 'b'] })).toMatch(/^custom-[0-9a-f]{8}$/);
    expect(deriveSetName({ proxies: ['a'], tags: ['t'] })).toMatch(/^custom-/);
  });

  it('produces the KVM value the shared flow expects', () => {
    const v = JSON.parse(kvmValue({ system_code: 'P', error_code: 'E1', http_status: 404, default_language: 'en', messages: { en: { reason: 'R', message: 'm' } }, version: 2 }));
    expect(v).toEqual({ errorSystem: 'P', errorCode: 'E1', httpStatusCode: 404, defaultLanguage: 'en', messages: { en: { reason: 'R', message: 'm' } }, returnActualCode: false, returnActualMessage: false, version: 2 });
    const passThrough = JSON.parse(kvmValue({ system_code: 'P', error_code: 'E1', http_status: 502, default_language: 'en', messages: { en: { reason: 'R', message: 'm' } }, return_actual_code: true, return_actual_message: true, version: 1 }));
    expect([passThrough.returnActualCode, passThrough.returnActualMessage]).toEqual([true, true]);
    expect(kvmValueBytes({ system_code: 'P', error_code: 'E1', http_status: 404, default_language: 'en', messages: { hi: { reason: 'R', message: 'भुगतान' } }, version: 1 })).toBeGreaterThan(90);
  });

  it('set file is sorted and lists removals', () => {
    const f = JSON.parse(setFile({ name: 'all', kvm: 'error-catalog', selection: {}, entries: [{ key: 'B.X', version: 1, value: {} as any }, { key: 'A.Y', version: 1, value: {} as any }], removals: ['Z.Z', 'C.C'], deploymentId: 'd', requestedBy: 'u' }));
    expect(f.entries.map((e: any) => e.key)).toEqual(['A.Y', 'B.X']);
    expect(f.remove).toEqual(['C.C', 'Z.Z']);
  });

  it('search terms ignore short words and duplicates', () => {
    expect(searchTerms('The payment payment is not FOUND')).toEqual(['the', 'payment', 'not', 'found']);
  });

  it('validates definitions', () => {
    const ok = ErrorDefinitionInput.safeParse({ systemCode: 'payments', errorCode: 'e1001', httpStatus: 404, messages: { EN: { reason: 'NOT_FOUND', message: 'Not found' } }, apimTask: 'APIM-1' });
    expect(ok.success).toBe(true);
    const badStatus = ErrorDefinitionInput.safeParse({ systemCode: 'P1', errorCode: 'E1', httpStatus: 200, messages: { en: { reason: 'X_Y', message: 'abc' } }, apimTask: 'APIM-1' });
    expect(badStatus.success).toBe(false);
    const noDefaultLang = ErrorDefinitionInput.safeParse({ systemCode: 'P1', errorCode: 'E1', httpStatus: 400, defaultLanguage: 'hi', messages: { en: { reason: 'X_Y', message: 'abc' } }, apimTask: 'APIM-1' });
    expect(noDefaultLang.success).toBe(false);
    const badReason = ErrorDefinitionInput.safeParse({ systemCode: 'P1', errorCode: 'E1', httpStatus: 400, messages: { en: { reason: 'not upper', message: 'abc' } }, apimTask: 'APIM-1' });
    expect(badReason.success).toBe(false);
  });
});
