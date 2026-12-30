/**
 * Target response handling – the standard.
 *
 *   captured    with the target details of the development request (Targets → Backend response): the format of the backend's
 *               answers, the HTTP status codes that are a success, for XML / SOAP the error object or status field of the
 *               payload, and where the error code, description and system stand. Default target → additional target server →
 *               resource: the nearest level that has rules decides, complete (levels are never mixed).
 *   KVM         "target-responses", one entry per proxy (key = proxy name), written for every environment to
 *               kvms/<env>/framework/<proxy>/target-responses.json – the rules describe the backend's contract, so they are the
 *               same everywhere
 *   runtime     sf-target-response-v1 (FC-TargetResponse-<endpoint>, first response step of EVERY TargetEndpoint): a success
 *               is returned as it is, an error is raised through sf-error-handler-v1
 * tresp-check.js in the shared flow is the only implementation of the decision; its built-in rules equal DEFAULT_RESPONSE
 * and it understands the fields FIELD_RE accepts (tested: tests/targetResponse.test.ts).
 */
import type { GeneratedFile } from '../generator/xml';

export const TARGET_RESPONSE_FLOW = 'sf-target-response-v1';
export const TARGET_RESPONSE_KVM = 'target-responses';
/** FlowCallout policy of one TargetEndpoint. */
export const targetResponseStep = (endpoint: string) => `FC-TargetResponse-${endpoint}`;

export const RESPONSE_FORMATS = ['JSON', 'XML', 'SOAP', 'OTHER'] as const;
export type ResponseFormat = (typeof RESPONSE_FORMATS)[number];

export interface TargetResponse {
  format: ResponseFormat;
  /** HTTP status codes that are a success; every other one is an error */
  successCodes: number[];
  /** XML / SOAP: element that is present and filled only when the call failed */
  errorObject?: string;
  /** XML / SOAP: element or attribute with the result of the call … */
  statusField?: string;
  /** … and its values that mean success */
  successValues: string[];
  /** where the error stands in the payload (JSON, XML, SOAP) */
  error: { code?: string; message?: string; system?: string };
  /** error system of the error framework when the payload names none */
  errorSystem: string;
  /** HTTP status for the consumer when the backend's status cannot be used and the error is not in the catalogue */
  errorStatus: number;
}

/** Error system seeded by migration 026 (BACKEND.DEFAULT, BACKEND.UNEXPECTED_RESPONSE). */
export const DEFAULT_ERROR_SYSTEM = 'BACKEND';
export const DEFAULT_RESPONSE: TargetResponse = { format: 'JSON', successCodes: [200, 201, 202, 204], successValues: [], error: {}, errorSystem: DEFAULT_ERROR_SYSTEM, errorStatus: 502 };

/** a name at any depth: errorCode */
const NAME = '[A-Za-z_][A-Za-z0-9_.-]{0,99}';
const QNAME = `(?:${NAME}:)?${NAME}`;
/** JSON: errorCode, $.error.code, $.errors[0].code, $.errors[*].code */
export const JSON_FIELD_RE = new RegExp(`^(?:[A-Za-z0-9_@-]{1,100}|\\$(?:\\.[A-Za-z0-9_@-]{1,100}(?:\\[(?:\\*|\\d{1,4})\\])?){1,20})$`);
/** XML / SOAP: errorCode, @code, /Envelope/Body/result/code, /result/@code (prefixes are allowed and ignored) */
export const XML_FIELD_RE = new RegExp(`^(?:@${QNAME}|${QNAME}(?:/@${QNAME})?|(?:/${QNAME}){1,20}(?:/@${QNAME})?)$`);

export const isXml = (r: Pick<TargetResponse, 'format'>) => r.format === 'XML' || r.format === 'SOAP';

/** Problems of one set of rules (path relative to it). */
export function responseProblems(r: TargetResponse): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  if (r.format === 'OTHER') return out;
  const xml = isXml(r);
  const check = (path: string, value?: string) => {
    if (value && !(xml ? XML_FIELD_RE : JSON_FIELD_RE).test(value))
      out.push({ path, message: xml
        ? `"${value}" is not an XML field: use an element name (errorCode), a path from the root (/Envelope/Body/result/code) or an attribute (/result/@code)`
        : `"${value}" is not a JSON field: use its name (errorCode) or its path from the root ($.error.code, $.errors[0].code)` });
  };
  for (const k of ['code', 'message', 'system'] as const) check(`error.${k}`, r.error[k]);
  if (!xml) return out;
  check('errorObject', r.errorObject);
  check('statusField', r.statusField);
  if (r.statusField && !r.successValues.length) out.push({ path: 'successValues', message: `Enter the value(s) of ${r.statusField} that mean success` });
  if (!r.statusField && r.successValues.length) out.push({ path: 'statusField', message: 'Enter the field that holds the success values' });
  // SOAP reports errors as a Fault; plain XML has no such standard
  if (r.format === 'XML' && !r.errorObject && !r.statusField)
    out.push({ path: 'errorObject', message: 'XML: enter the error object, or a status field with its success values – they decide whether an answer is an error' });
  return out;
}

type RulesInput = { target: { response?: TargetResponse } };
/** Rules of a target server / resource; without own ones those of the default target. */
export const responseOf = (c: RulesInput, server?: { response?: TargetResponse }, resource?: { response?: TargetResponse }): TargetResponse =>
  resource?.response ?? server?.response ?? c.target.response ?? DEFAULT_RESPONSE;

/** RULES of the KVM entry – only what the format uses. */
export function rulesValue(r: TargetResponse) {
  const error = Object.fromEntries((['code', 'message', 'system'] as const).filter((k) => r.format !== 'OTHER' && r.error[k]).map((k) => [k, r.error[k]!]));
  return {
    format: r.format,
    success: r.successCodes,
    ...(isXml(r) && r.errorObject ? { errorObject: r.errorObject } : {}),
    ...(isXml(r) && r.statusField ? { status: { field: r.statusField, success: r.successValues } } : {}),
    ...(Object.keys(error).length ? { error } : {}),
    system: r.errorSystem,
    errorStatus: r.errorStatus,
  };
}

/** The proxy's KVM entry: the default target's rules, and the endpoints that differ from them. */
export function proxyRules(fallback: TargetResponse, endpoints: { endpoint: string; response: TargetResponse }[]) {
  const def = rulesValue(fallback);
  const own = endpoints.map((e) => [e.endpoint, rulesValue(e.response)] as const).filter(([, v]) => JSON.stringify(v) !== JSON.stringify(def));
  return { default: def, ...(own.length ? { endpoints: Object.fromEntries(own) } : {}) };
}

export const targetResponseKvmPath = (folder: string, proxyName: string) => `kvms/${folder}/framework/${proxyName}/${TARGET_RESPONSE_KVM}.json`;
export const targetResponseKvmFile = (folder: string, proxyName: string, rules: unknown): GeneratedFile => ({
  path: targetResponseKvmPath(folder, proxyName),
  content: JSON.stringify({ name: TARGET_RESPONSE_KVM, encrypted: true, entries: [{ name: proxyName, value: JSON.stringify(rules) }] }, null, 2) + '\n',
});

/** The rules in one line (README, Confluence). */
export function responseText(r: TargetResponse): string {
  const parts = [`${r.format === 'OTHER' ? 'other format' : r.format}, success = HTTP ${r.successCodes.join(', ')}`];
  if (isXml(r)) {
    if (r.format === 'SOAP') parts.push('error = SOAP Fault');
    if (r.errorObject) parts.push(`error object ${r.errorObject}`);
    if (r.statusField) parts.push(`status ${r.statusField} = ${r.successValues.join(' | ')}`);
  }
  if (r.format !== 'OTHER') {
    const e = [r.error.code && `code ${r.error.code}`, r.error.message && `description ${r.error.message}`, r.error.system && `system ${r.error.system}`].filter(Boolean);
    if (e.length) parts.push(`error ${e.join(', ')}`);
  }
  parts.push(`error system ${r.errorSystem}`);
  return parts.join('; ');
}
