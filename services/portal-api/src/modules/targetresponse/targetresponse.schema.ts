import { z } from 'zod';
import { DEFAULT_ERROR_SYSTEM, DEFAULT_RESPONSE, RESPONSE_FORMATS } from './targetresponse.standard';

const Field = z.string().trim().min(1).max(500).optional();

/** Backend response rules of a target (default target, additional target server or one resource). */
export const TargetResponseConfig = z.object({
  format: z.enum(RESPONSE_FORMATS).default('JSON'),
  // the form's tag field sends strings
  successCodes: z
    .array(z.coerce.number().int().min(200, 'Success codes are 200–399').max(399, 'Success codes are 200–399'))
    .min(1, 'Enter at least one HTTP status code that means success')
    .max(30)
    .transform((v) => [...new Set(v)].sort((a, b) => a - b))
    .default(DEFAULT_RESPONSE.successCodes),
  errorObject: Field,
  statusField: Field,
  successValues: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  error: z.object({ code: Field, message: Field, system: Field }).default({}),
  errorSystem: z.string().trim().regex(/^[A-Z][A-Z0-9_-]{1,29}$/, 'Error system such as BACKEND').default(DEFAULT_ERROR_SYSTEM),
  errorStatus: z.coerce.number().int().min(400).max(599).default(DEFAULT_RESPONSE.errorStatus),
});
