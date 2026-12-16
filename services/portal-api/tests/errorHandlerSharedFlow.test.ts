/**
 * Runs the JavaScript of sharedflows/sf-error-handler-v1 against a simulated Apigee message context and KVM,
 * following the step conditions of sharedflows/default.xml.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { kvmValue } from '../src/modules/errors/errors.kvm';

const JSC = path.join(__dirname, '../../../templates/apim-repo/sharedflows/sf-error-handler-v1/sharedflowbundle/resources/jsc');
const prepare = fs.readFileSync(path.join(JSC, 'errfw-prepare.js'), 'utf8');
const build = fs.readFileSync(path.join(JSC, 'errfw-build-error.js'), 'utf8');

function runSharedFlow(kvm: Record<string, string>, vars: Record<string, string>) {
  const v: Record<string, any> = { messageid: 'msg-1', ...vars };
  const context = { getVariable: (n: string) => (n in v ? v[n] : null), setVariable: (n: string, x: any) => (v[n] = x) };
  vm.runInNewContext(prepare, { context });
  v['errfw.kvm.error'] = kvm[v['errfw.lookup.key']] ?? null;
  v['errfw.kvm.systemDefault'] = kvm[v['errfw.lookup.systemDefaultKey']] ?? null;
  v['errfw.kvm.globalDefault'] = kvm[v['errfw.lookup.globalDefaultKey']] ?? null;
  vm.runInNewContext(build, { context });
  return { status: Number(v['errfw.response.status']), body: JSON.parse(v['errfw.response.body']), vars: v };
}

const entry = (system: string, code: string, status: number, messages: Record<string, { reason: string; message: string }>) =>
  kvmValue({ system_code: system, error_code: code, http_status: status, default_language: 'en', messages, version: 1 });

const KVM: Record<string, string> = {
  'PAYMENTS.E1001': entry('PAYMENTS', 'E1001', 404, {
    en: { reason: 'PAYMENT_NOT_FOUND', message: 'The payment does not exist.' },
    hi: { reason: 'PAYMENT_NOT_FOUND', message: 'भुगतान मौजूद नहीं है।' },
  }),
  'PAYMENTS.DEFAULT': entry('PAYMENTS', 'DEFAULT', 502, { en: { reason: 'PAYMENTS_UNAVAILABLE', message: 'Payment processing failed.' } }),
  'GLOBAL.DEFAULT': entry('GLOBAL', 'DEFAULT', 500, { en: { reason: 'INTERNAL_ERROR', message: 'Something went wrong.' } }),
};

describe('sf-error-handler-v1', () => {
  it('returns the catalogue entry with its HTTP status', () => {
    const r = runSharedFlow(KVM, { 'errfw.input.system': 'payments', 'errfw.input.code': 'e1001' });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('E1001');
    expect(r.body.reason).toBe('PAYMENT_NOT_FOUND');
    expect(r.vars['errfw.result.source']).toBe('CATALOG');
    expect(r.body.correlationId).toBe('msg-1');
  });

  it('picks the language from input, then Accept-Language, then the default language', () => {
    expect(runSharedFlow(KVM, { 'errfw.input.system': 'PAYMENTS', 'errfw.input.code': 'E1001', 'errfw.input.language': 'hi' }).body.message).toBe('भुगतान मौजूद नहीं है।');
    const viaHeader = runSharedFlow(KVM, { 'errfw.input.system': 'PAYMENTS', 'errfw.input.code': 'E1001', 'request.header.Accept-Language': 'hi-IN,hi;q=0.9' });
    expect(viaHeader.vars['errfw.result.language']).toBe('hi');
    const fallback = runSharedFlow(KVM, { 'errfw.input.system': 'PAYMENTS', 'errfw.input.code': 'E1001', 'errfw.input.language': 'fr' });
    expect(fallback.vars['errfw.result.language']).toBe('en');
  });

  it('never overrides a catalogue entry', () => {
    const r = runSharedFlow(KVM, { 'errfw.input.system': 'PAYMENTS', 'errfw.input.code': 'E1001', 'errfw.input.override': 'true', 'errfw.input.httpStatus': '400', 'errfw.input.message': 'x' });
    expect(r.status).toBe(404);
    expect(r.vars['errfw.result.overridden']).toBe('false');
  });

  it('unknown code: system default, without and with override', () => {
    const plain = runSharedFlow(KVM, { 'errfw.input.system': 'PAYMENTS', 'errfw.input.code': 'E9999', 'errfw.input.httpStatus': '400' });
    expect(plain.status).toBe(502);
    expect(plain.body.code).toBe('DEFAULT');
    expect(plain.vars['errfw.result.source']).toBe('SYSTEM_DEFAULT');
    const over = runSharedFlow(KVM, {
      'errfw.input.system': 'PAYMENTS', 'errfw.input.code': 'E9999', 'errfw.input.override': 'true',
      'errfw.input.httpStatus': '400', 'errfw.input.message': 'Amount is invalid', 'errfw.input.reason': 'INVALID_AMOUNT',
    });
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('E9999');
    expect(over.body.message).toBe('Amount is invalid');
    expect(over.body.reason).toBe('INVALID_AMOUNT');
    expect(over.vars['errfw.result.overridden']).toBe('true');
  });

  it('unknown system falls back to GLOBAL.DEFAULT, then to the built-in error', () => {
    expect(runSharedFlow(KVM, { 'errfw.input.system': 'ORDERS', 'errfw.input.code': 'X1' }).vars['errfw.result.source']).toBe('GLOBAL_DEFAULT');
    const builtIn = runSharedFlow({}, { 'errfw.input.system': 'ORDERS', 'errfw.input.code': 'X1' });
    expect(builtIn.status).toBe(500);
    expect(builtIn.vars['errfw.result.source']).toBe('BUILT_IN');
  });

  it('ignores invalid override status and malformed KVM values, and adds details', () => {
    const r = runSharedFlow({ 'PAYMENTS.E1002': '{not json', ...KVM }, {
      'errfw.input.system': 'PAYMENTS', 'errfw.input.code': 'E1002', 'errfw.input.override': 'true', 'errfw.input.httpStatus': '200',
      'errfw.input.details': '[{"field":"amount","issue":"must be positive"}]',
    });
    expect(r.status).toBe(502); // 200 is not an error status -> default status kept
    expect(r.vars['errfw.result.warning']).toBeTruthy();
    expect(r.body.details).toEqual([{ field: 'amount', issue: 'must be positive' }]);
  });
});
