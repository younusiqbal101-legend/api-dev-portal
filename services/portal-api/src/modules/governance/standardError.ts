/**
 * The standard error object (RESP-003, design guidelines §5.3). Its fields are defined once, in the schema Error of the API
 * standards library. The error framework (sf-error-handler-v1), the generated proxies and the API tests return / expect
 * exactly these fields (tested).
 */
import { findComponent, canonicalRef } from './standards';

export const STANDARD_ERROR_REF = canonicalRef('v1', 'common', 'schemas', 'Error');

export function standardErrorFields(): string[] {
  const c = findComponent(STANDARD_ERROR_REF);
  if (!c) throw new Error(`API standards library: ${STANDARD_ERROR_REF} is missing`);
  return Object.keys(c.content.properties);
}

/** Differences between a schema (references already resolved) and the standard error object. */
export function errorSchemaProblems(schema: any): { missing: string[]; notRequired: string[]; extra: string[] } {
  const fields = standardErrorFields();
  const props = Object.keys(schema?.properties ?? {});
  const required: string[] = Array.isArray(schema?.required) ? schema.required : [];
  return {
    missing: fields.filter((f) => !props.includes(f)),
    notRequired: fields.filter((f) => props.includes(f) && !required.includes(f)),
    extra: props.filter((p) => !fields.includes(p)),
  };
}
export const isStandardError = (schema: any) => Object.values(errorSchemaProblems(schema)).every((l) => !l.length);
