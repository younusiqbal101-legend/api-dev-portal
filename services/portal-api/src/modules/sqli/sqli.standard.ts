/**
 * SQL injection protection – the standard.
 *
 *   runtime     sf-sqli-protection-v1 (FlowCallout FC-SqlInjection in the request PreFlow of every proxy whose developer
 *               switched it on) checks query string, path, headers and payload against the approved patterns.
 *   patterns    maintained by developers on the page Security → SQL Injection; approved by a second person
 *   settings    GENERAL (one document, used by every proxy that did not choose its own) and one document per proxy:
 *               GENERAL | SPECIFIC (own locations, parameter / header / field names, excluded patterns) | OFF
 *   KVM         "sqli-protection": PATTERNS, GENERAL, P.<proxy>. The development request writes the proxy's entry for dev
 *               (kvms/<dev>/framework/<proxy>/sqli-protection.json); a portal deployment writes all approved entries of an
 *               environment (kvms/<env>/sqli-protection.json) through the F7 configuration change (source SQLI)
 *   errors      system SQLI of the error framework
 * sqli-scan.js is the only implementation of the check: the portal runs the same file for "Try a request" and reads the
 * built-in patterns from it. Migration 024 seeds the same patterns (tested: tests/sqli.test.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { config } from '../../config';
import type { Role } from '../../types/domain';
import type { GeneratedFile } from '../generator/xml';
import { repoPath, SQLI_KVM } from '../config/config.standard';

export { SQLI_KVM };
export const SQLI_FLOW = 'sf-sqli-protection-v1';
export const SQLI_STEP = 'FC-SqlInjection';
export const PATTERNS_KEY = 'PATTERNS';
export const GENERAL_KEY = 'GENERAL';
export const proxyKey = (proxy: string) => `P.${proxy}`;

// ---------------------------------------------------------------- roles
export const SQLI_STAFF: Role[] = ['DEVELOPER', 'REVIEWER', 'SECURITY', 'ARCHITECT', 'OPS', 'TESTER', 'APPROVER', 'PRODUCT_OWNER'];
/** patterns, general settings and settings per API */
export const SQLI_AUTHORS: Role[] = ['DEVELOPER', 'SECURITY', 'ARCHITECT'];
/** approve / reject – never their own change */
export const SQLI_REVIEWERS: Role[] = ['REVIEWER', 'SECURITY', 'ARCHITECT'];
export const SQLI_DEPLOYERS: Role[] = ['DEVELOPER', 'SECURITY', 'ARCHITECT', 'OPS'];

// ---------------------------------------------------------------- settings
export const LOCATIONS = ['query', 'path', 'header', 'payload'] as const;
export type Location = (typeof LOCATIONS)[number];
export const MODES = ['OFF', 'GENERAL', 'SPECIFIC'] as const;
export type Mode = (typeof MODES)[number];
export const ACTIONS = ['BLOCK', 'MONITOR'] as const;
export type Action = (typeof ACTIONS)[number];
/** largest payload the shared flow checks (sqli-scan.js MAX_SCAN_KB – tested); larger ones are refused with 413 */
export const MAX_SCAN_KB = 1024;
export const PATTERN_KEY_RE = /^[a-z][a-z0-9-]{2,62}$/;
/** query / form parameter and header names, JSON / XML field names, or a path from the root: $.customer.name, $.items[*].note */
export const PARAM_NAME_RE = /^[A-Za-z0-9_$@.:~-]{1,100}$/;
export const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,100}$/;
export const FIELD_NAME_RE = /^(?:[A-Za-z0-9_@:-]{1,100}|\$(?:\.[A-Za-z0-9_@:-]{1,100}(?:\[(?:\*|\d{1,4})\])?){1,20})$/;

export interface Scope {
  scan: boolean;
  /** empty = everything there */
  names: string[];
}
export interface ScanSettings {
  action: Action;
  query: Scope;
  path: { scan: boolean };
  headers: Scope;
  payload: Scope;
}
export interface ProxySettings extends ScanSettings {
  mode: Mode;
  excludePatterns: string[];
  maxScanKb?: number;
}
export interface PatternBody {
  re: string;
  /** empty = everywhere */
  locations: Location[];
  enabled: boolean;
}

/** Used until general settings are approved – the same as the built-in default of sqli-scan.js. */
export const DEFAULT_GENERAL: ScanSettings = {
  action: 'BLOCK',
  query: { scan: true, names: [] },
  path: { scan: true },
  headers: { scan: false, names: [] },
  payload: { scan: true, names: [] },
};
export const scansNothing = (s: Pick<ScanSettings, 'query' | 'path' | 'headers' | 'payload'>) => !s.query?.scan && !s.path?.scan && !s.headers?.scan && !s.payload?.scan;

/** SPECIFIC without any location means "no details given": the general settings apply. */
export const effectiveMode = (s: ProxySettings): Mode => (s.mode === 'SPECIFIC' && scansNothing(s) ? 'GENERAL' : s.mode);

type RequestLike = { sqlInjection?: Partial<ProxySettings> & { mode?: Mode }; threatProtection?: { maxPayloadKb?: number } };
export const usesSqli = (c: RequestLike) => !!c.sqlInjection?.mode && c.sqlInjection.mode !== 'OFF';

/** The settings document of a development request (mode OFF when it is switched off). */
export function requestSettings(c: RequestLike): ProxySettings {
  const x = c.sqlInjection ?? {};
  const s: ProxySettings = {
    mode: x.mode ?? 'OFF',
    action: x.action ?? 'BLOCK',
    query: { scan: !!x.query?.scan, names: x.query?.names ?? [] },
    path: { scan: !!x.path?.scan },
    headers: { scan: !!x.headers?.scan, names: x.headers?.names ?? [] },
    payload: { scan: !!x.payload?.scan, names: x.payload?.names ?? [] },
    excludePatterns: x.excludePatterns ?? [],
    maxScanKb: c.threatProtection?.maxPayloadKb,
  };
  return { ...s, mode: effectiveMode(s) };
}

/** Name problems of one settings document (path relative to the document). */
export function settingsProblems(s: Pick<ScanSettings, 'query' | 'headers' | 'payload'>): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  for (const n of s.query?.names ?? []) if (!PARAM_NAME_RE.test(n)) out.push({ path: 'query.names', message: `"${n}" is not a parameter name` });
  for (const n of s.headers?.names ?? []) if (!HEADER_NAME_RE.test(n)) out.push({ path: 'headers.names', message: `"${n}" is not a header name` });
  for (const n of s.payload?.names ?? []) if (!FIELD_NAME_RE.test(n)) out.push({ path: 'payload.names', message: `"${n}" is not a field: use its name (customerName) or its path from the root ($.customer.name, $.items[*].note)` });
  return out;
}

/** Problems of the development request's settings (zod superRefine). */
export function requestProblems(c: RequestLike): { path: string; message: string }[] {
  if (!usesSqli(c)) return [];
  const s = requestSettings(c);
  const out = s.mode === 'SPECIFIC' ? settingsProblems(s).map((p) => ({ path: `sqlInjection.${p.path}`, message: p.message })) : [];
  if ((s.mode === 'GENERAL' || s.payload.scan) && (s.maxScanKb ?? 0) > MAX_SCAN_KB)
    out.push({ path: 'threatProtection.maxPayloadKb', message: `SQL injection protection checks payloads up to ${MAX_SCAN_KB} KB – lower the max payload, or choose specific settings without the payload` });
  return out;
}

// ---------------------------------------------------------------- KVM entries
const scopeValue = (s: Scope) => ({ scan: !!s.scan, ...(s.scan && s.names.length ? { names: s.names } : {}) });
const scanValue = (s: ScanSettings) => ({ action: s.action, query: scopeValue(s.query), path: { scan: !!s.path.scan }, headers: scopeValue(s.headers), payload: scopeValue(s.payload) });
export const generalValue = (s: ScanSettings) => scanValue(s);
export function proxyValue(s: ProxySettings) {
  const mode = effectiveMode(s);
  const size = s.maxScanKb ? { maxScanKb: Math.min(s.maxScanKb, MAX_SCAN_KB) } : {};
  if (mode === 'OFF') return { mode };
  if (mode === 'GENERAL') return { mode, ...size };
  return { mode, ...scanValue(s), ...(s.excludePatterns.length ? { excludePatterns: s.excludePatterns } : {}), ...size };
}
export function patternsValue(list: { key: string; body: PatternBody }[]) {
  return {
    patterns: list
      .filter((p) => p.body.enabled)
      .map((p) => ({ id: p.key, re: p.body.re, ...(p.body.locations.length && p.body.locations.length < LOCATIONS.length ? { in: p.body.locations } : {}) })),
  };
}
export const kvmFile = (entries: { name: string; value: unknown }[]) =>
  JSON.stringify({ name: SQLI_KVM, encrypted: true, entries: entries.map((e) => ({ name: e.name, value: JSON.stringify(e.value) })) }, null, 2) + '\n';

/** The pipeline passes a value as one command argument (128 KB at most). */
export const MAX_ENTRY_BYTES = 100 * 1024;
/** kvms/<env>/sqli-protection.json: everything approved, for one environment. */
export function environmentFile(folder: string, input: { patterns: { key: string; body: PatternBody }[]; general: ScanSettings; proxies: { key: string; body: ProxySettings }[] }): GeneratedFile {
  const patterns = patternsValue(input.patterns);
  if (Buffer.byteLength(JSON.stringify(patterns)) > MAX_ENTRY_BYTES) throw new Error(`The active patterns are larger than ${MAX_ENTRY_BYTES / 1024} KB together – shorten or switch off some of them`);
  return {
    path: repoPath.kvm(folder, SQLI_KVM),
    content: kvmFile([
      { name: PATTERNS_KEY, value: patterns },
      { name: GENERAL_KEY, value: generalValue(input.general) },
      ...[...input.proxies].sort((a, b) => a.key.localeCompare(b.key)).map((p) => ({ name: proxyKey(p.key), value: proxyValue(p.body) })),
    ]),
  };
}
/** The proxy's own entry, written by its development request (one file per proxy: no conflicts between branches). */
export const proxyKvmPath = (env: string, proxyName: string) => `kvms/${env}/framework/${proxyName}/${SQLI_KVM}.json`;
export function proxyKvmFile(c: RequestLike & { proxyName: string }, env: string): GeneratedFile | null {
  if (!usesSqli(c)) return null;
  return { path: proxyKvmPath(env, c.proxyName), content: kvmFile([{ name: proxyKey(c.proxyName), value: proxyValue(requestSettings(c)) }]) };
}

// ---------------------------------------------------------------- the shared flow's script (single implementation)
export const SCAN_SCRIPT = path.join(config.templatesDir, 'apim-repo/sharedflows', SQLI_FLOW, 'sharedflowbundle/resources/jsc/sqli-scan.js');
let source: string | undefined;
let script: vm.Script | undefined;
const scanSource = () => (source ??= fs.readFileSync(SCAN_SCRIPT, 'utf8'));

/** The patterns built into the shared flow (used when the KVM has none; seeded into the portal by migration 024). */
export function builtInPatterns(): { id: string; re: string }[] {
  const m = /BUILT_IN:BEGIN \(JSON\)\s*var BUILT_IN = (\[[\s\S]*?\]);\s*\/\/ BUILT_IN:END/.exec(scanSource());
  if (!m) throw new Error('sqli-scan.js has no BUILT_IN block');
  return (JSON.parse(m[1]!) as [string, string][]).map(([id, re]) => ({ id, re }));
}

export interface TryRequest {
  query?: string;
  path?: string;
  headers?: { name: string; value: string }[];
  contentType?: string;
  body?: string;
}
export interface TryResult {
  detected: boolean;
  blocked: boolean;
  action: string | null;
  mode: string | null;
  rule: string | null;
  location: string | null;
  field: string | null;
  status: number | null;
  warning: string | null;
}
/** Runs sqli-scan.js on a sample request with the given KVM entries – exactly what the gateway does. */
export function runScan(kvm: { patterns?: unknown; general?: unknown; proxy?: unknown }, req: TryRequest): TryResult {
  const entry = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));
  const vars: Record<string, unknown> = {
    'sqli.kvm.patterns': entry(kvm.patterns), 'sqli.kvm.general': entry(kvm.general), 'sqli.kvm.proxy': entry(kvm.proxy),
    'request.querystring': (req.query ?? '').replace(/^\?/, ''),
    'proxy.pathsuffix': req.path ?? '',
    'request.content': req.body ?? '',
    'request.headers.names': `[${(req.headers ?? []).map((h) => h.name).join(', ')}]`,
  };
  if (req.contentType) vars['request.header.Content-Type'] = req.contentType;
  for (const h of req.headers ?? []) vars[`request.header.${h.name}.values.string`] = h.value;
  // Apigee header variables are not case-sensitive
  const lower = new Map(Object.keys(vars).filter((k) => k.startsWith('request.header.')).map((k) => [k.toLowerCase(), k]));
  const context = {
    getVariable: (n: string) => (n in vars ? vars[n] : n.startsWith('request.header.') ? (vars[lower.get(n.toLowerCase()) ?? ''] ?? null) : null),
    setVariable: (n: string, v: unknown) => { vars[n] = v; },
  };
  script ??= new vm.Script(scanSource(), { filename: 'sqli-scan.js' });
  script.runInNewContext({ context }, { timeout: 3000 });
  const out = (n: string) => (vars[`sqli.${n}`] === undefined || vars[`sqli.${n}`] === '' ? null : String(vars[`sqli.${n}`]));
  return {
    detected: out('detected') === 'true', blocked: out('result.raise') === 'true', action: out('action'), mode: out('mode'),
    rule: out('rule'), location: out('location'), field: out('field'), status: out('result.status') ? Number(out('result.status')) : null, warning: out('warning'),
  };
}

// ---------------------------------------------------------------- pattern check
export const MAX_PATTERN_LENGTH = 2000;
/** Ordinary values a pattern must not match (it would refuse normal traffic). */
export const ORDINARY_VALUES = [
  '', ' ', 'a', '1', '42', 'John Smith', "O'Brien", 'Rock and roll', 'jane.doe@example.com', '2026-12-28T10:15:00Z', 'https://www.example.com/a?b=1', '+44 20 7946 0958',
  'b3b0c442-98fc-4c14-9afb-f4c8996fb924', 'Select your item from the list', 'application/json, text/plain, */*', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36', '{"id": 1, "name": "Tom"}', '100% cotton; size 4',
];
const UNSUPPORTED: [RegExp, string][] = [
  [/\(\?<|\\k</, 'lookbehind and named groups are not supported by Apigee JavaScript'],
  [/\(\?[a-z]+[):]/i, 'inline flags such as (?i) are not supported – matching always ignores upper / lower case'],
  [/\\p\{|\\P\{|\\u\{/, 'Unicode classes are not supported by Apigee JavaScript'],
  [/(^|[^\\])(\\\\)*\\[1-9]/, 'back references are not allowed (they can make a check very slow)'],
  [/(^|[^\\])(\\\\)*\.(\*|\+|\{\d+,\})/, 'use a limit instead of .* or .+, e.g. .{0,100}'],
  [/\[\^[^\]]*\](\*|\+|\{\d+,\})/, 'use a limit after a negated class, e.g. [^;]{0,100}'],
  [/\((?:[^()\\]|\\.)*(?:[*+]|\{\d+,\})(?:[^()\\]|\\.)*\)(?:[*+]|\{\d+,)/, 'a repeated group with an unlimited repetition inside can make a check very slow'],
];
/** Problems that keep a pattern from being saved: syntax, Apigee's ES5 engine, matches ordinary text, too slow. */
export function patternProblems(re: string): string[] {
  if (re.trim().length < 3) return ['Enter a regular expression of at least 3 characters'];
  if (re.length > MAX_PATTERN_LENGTH) return [`At most ${MAX_PATTERN_LENGTH} characters`];
  const out = UNSUPPORTED.filter(([x]) => x.test(re)).map(([, m]) => m);
  if (out.length) return out;
  let compiled: RegExp;
  try {
    compiled = new RegExp(re, 'i');
  } catch (e: any) {
    return [`Not a valid regular expression: ${String(e.message).replace(/^Invalid regular expression: /, '')}`];
  }
  // worst cases first and with a time limit: the loop below must not hang on a slow pattern
  const words = [...new Set(re.replace(/\\[a-zA-Z]/g, ' ').match(/[A-Za-z0-9_]+|['"();=\-#/*,<>|&]/g) ?? [])].slice(0, 40);
  const seeds = [...new Set([...words, ...words.map((w) => `${w} `), words.join(' ') + ' ', 'a', '1', ' ', "'", 'a ', "' "])];
  try {
    vm.runInNewContext('(function (re, list) { var r = new RegExp(re, "i"); for (var i = 0; i < list.length; i++) { r.test(list[i]); r.test(list[i] + "\\u0001"); } })(re, JSON.parse(values))', { re, values: JSON.stringify(seeds.map((s) => s.repeat(Math.ceil(20000 / s.length)))) }, { timeout: 500 });
  } catch {
    return ['The pattern is too slow on long values – use limits such as {0,50} and avoid nested or neighbouring repetitions'];
  }
  const hits = ORDINARY_VALUES.filter((v) => compiled.test(v));
  if (hits.length) out.push(`The pattern matches ordinary content, e.g. ${hits[0] === '' ? 'an empty value' : `“${hits[0]}”`} – it would refuse normal requests`);
  return out;
}

/** FlowCallout for a proxy that is not generated by the portal. */
export const FLOW_CALLOUT = `<FlowCallout continueOnError="false" enabled="true" name="${SQLI_STEP}">\n  <SharedFlowBundle>${SQLI_FLOW}</SharedFlowBundle>\n</FlowCallout>`;
export const SQLI_ERRORS = [
  { code: 'SQLI.INJECTION_DETECTED', status: 400, description: 'A pattern was found and the action is BLOCK' },
  { code: 'SQLI.PAYLOAD_TOO_LARGE', status: 413, description: 'The payload is larger than the size that is checked' },
  { code: 'SQLI.SCAN_FAILED', status: 500, description: 'The check could not finish (time limit, too many or too deeply nested values)' },
];
