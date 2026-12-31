/**
 * F7 drift check – pure comparison of what git says (the APIM repo, one config folder) with what is live in Apigee.
 * Findings carry NAMES only (items, fields, keys), never values: KVM values may be secrets, and even plain values
 * have no business in a report. The portal resolves a finding by reverting (re-apply git), bringing the live state
 * into git (target servers, property sets) or accepting it with a note.
 */
import { configCheck, PLACEHOLDER } from './config.standard';

export type DriftKind = 'TARGET_SERVER' | 'KVM' | 'KVM_ENTRY' | 'PROPERTY_SET' | 'FLOW_HOOK' | 'SECRET';
export type DriftIssue = 'MISSING_LIVE' | 'EXTRA_LIVE' | 'DIFFERENT' | 'PLACEHOLDER' | 'SECRET_MISSING' | 'SECRET_OLD';
export type Severity = 'HIGH' | 'MEDIUM' | 'LOW';
export interface DriftFinding {
  kind: DriftKind;
  name: string;
  issue: DriftIssue;
  severity: Severity;
  detail: string;
  fields: string[];
}
export const fingerprint = (f: Pick<DriftFinding, 'kind' | 'name' | 'issue'>) => `${f.kind}:${f.name}:${f.issue}`;

/** Which resolutions make sense for a finding (the UI offers only these). */
export function resolutionsFor(f: Pick<DriftFinding, 'kind' | 'issue'>, production: boolean): ('REVERT' | 'TO_GIT' | 'ACCEPT')[] {
  const out: ('REVERT' | 'TO_GIT' | 'ACCEPT')[] = [];
  const applyable = ['TARGET_SERVER', 'KVM', 'KVM_ENTRY', 'PROPERTY_SET'].includes(f.kind);
  // revert = apply the git file again (MISSING_LIVE / DIFFERENT), or prune an extra KVM entry; production only via release-prod jobs
  if (!production && applyable && (['MISSING_LIVE', 'DIFFERENT'].includes(f.issue) || (f.kind === 'KVM_ENTRY' && f.issue === 'EXTRA_LIVE'))) out.push('REVERT');
  // live -> git: target servers and property sets only (KVMs can hold secrets, they are never copied into git)
  if (['TARGET_SERVER', 'PROPERTY_SET'].includes(f.kind) && ['DIFFERENT', 'EXTRA_LIVE'].includes(f.issue)) out.push('TO_GIT');
  out.push('ACCEPT');
  return out;
}

const hasPlaceholder = (text: string) => text.includes(PLACEHOLDER);
const nameOf = (p: string) => p.replace(/^.*\//, '').replace(/\.[^.]+$/, '');

// ---------------------------------------------------------------- target servers
/** Fields compared (a dotted path into the target server definition). */
export const TS_FIELDS = [
  'host', 'port', 'isEnabled', 'protocol',
  'sSLInfo.enabled', 'sSLInfo.enforce', 'sSLInfo.ignoreValidationErrors', 'sSLInfo.clientAuthEnabled', 'sSLInfo.keyStore', 'sSLInfo.keyAlias', 'sSLInfo.trustStore',
];
/** Apigee leaves defaults out of its responses: normalise both sides the same way. */
const TS_DEFAULTS: Record<string, unknown> = { isEnabled: true, protocol: 'HTTP', 'sSLInfo.enabled': false, 'sSLInfo.enforce': false, 'sSLInfo.ignoreValidationErrors': false, 'sSLInfo.clientAuthEnabled': false };
function tsField(o: any, f: string) {
  const v = f.split('.').reduce((x, k) => (x === undefined || x === null ? undefined : x[k]), o);
  const val = v === undefined || v === null || v === '' ? TS_DEFAULTS[f] : v;
  return f === 'port' && val !== undefined ? Number(val) : val;
}

export function compareTargetServers(git: Record<string, string>, live: Record<string, any>): DriftFinding[] {
  const out: DriftFinding[] = [];
  for (const [file, text] of Object.entries(git)) {
    const name = nameOf(file);
    if (hasPlaceholder(text)) {
      out.push({ kind: 'TARGET_SERVER', name, issue: 'PLACEHOLDER', severity: 'MEDIUM', detail: `${file} still contains ${PLACEHOLDER}`, fields: [] });
      continue;
    }
    let def: any;
    try {
      def = JSON.parse(text);
    } catch {
      out.push({ kind: 'TARGET_SERVER', name, issue: 'DIFFERENT', severity: 'HIGH', detail: `${file} is not valid JSON`, fields: [] });
      continue;
    }
    const l = live[name];
    if (!l) {
      out.push({ kind: 'TARGET_SERVER', name, issue: 'MISSING_LIVE', severity: 'HIGH', detail: `in git (${file}), not in the environment`, fields: [] });
      continue;
    }
    const fields = TS_FIELDS.filter((f) => JSON.stringify(tsField(def, f)) !== JSON.stringify(tsField(l, f)));
    if (fields.length) out.push({ kind: 'TARGET_SERVER', name, issue: 'DIFFERENT', severity: 'HIGH', detail: `live differs from ${file}: ${fields.join(', ')}`, fields });
  }
  const inGit = new Set(Object.keys(git).map(nameOf));
  for (const name of Object.keys(live).filter((n) => !inGit.has(n)).sort())
    out.push({ kind: 'TARGET_SERVER', name, issue: 'EXTRA_LIVE', severity: 'MEDIUM', detail: 'in the environment, not in git (created outside the pipeline?)', fields: [] });
  return out;
}

/** Live target server -> the JSON committed by "bring into git" (only the managed fields). */
export function targetServerFromLive(live: any) {
  const ssl = live.sSLInfo ?? {};
  return {
    name: live.name,
    host: live.host,
    port: Number(live.port),
    isEnabled: live.isEnabled !== false,
    protocol: live.protocol ?? 'HTTP',
    sSLInfo: {
      enabled: !!ssl.enabled,
      enforce: !!ssl.enforce,
      ignoreValidationErrors: !!ssl.ignoreValidationErrors,
      ...(ssl.protocols ? { protocols: ssl.protocols } : {}),
      ...(ssl.clientAuthEnabled ? { clientAuthEnabled: true, keyStore: ssl.keyStore, keyAlias: ssl.keyAlias, trustStore: ssl.trustStore } : {}),
    },
  };
}

// ---------------------------------------------------------------- KVMs
interface GitKvm {
  files: string[];
  placeholder: boolean;
  /** entry name -> plain value, or null for a secret (Secret Manager reference: value not compared) */
  entries: Map<string, string | null>;
}

/** Groups kvms/<folder>/<name>.json and the framework files kvms/<folder>/framework/<proxy>/<name>.json by KVM name. */
export function gitKvms(files: Record<string, string>): Map<string, GitKvm> {
  const out = new Map<string, GitKvm>();
  for (const [file, text] of Object.entries(files)) {
    if (!file.endsWith('.json')) continue;
    const name = nameOf(file);
    const k: GitKvm = out.get(name) ?? { files: [], placeholder: false, entries: new Map() };
    k.files.push(file);
    if (hasPlaceholder(text)) k.placeholder = true;
    try {
      for (const e of JSON.parse(text).entries ?? []) k.entries.set(e.name, e.valueFrom?.secretManager ? null : String(e.value ?? ''));
    } catch {
      k.placeholder = true;
    }
    out.set(name, k);
  }
  return out;
}

/**
 * @param git        result of gitKvms
 * @param liveMaps   names of the environment KVMs
 * @param liveEntries entries of the KVMs that are in git (name -> entries), read from Apigee
 * @param platform   KVMs managed by platform pipelines (ignored)
 */
export function compareKvms(git: Map<string, GitKvm>, liveMaps: string[], liveEntries: Record<string, { name: string; value: string }[]>, platform: string[]): DriftFinding[] {
  const out: DriftFinding[] = [];
  for (const [name, k] of [...git.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (platform.includes(name)) continue;
    if (k.placeholder) {
      out.push({ kind: 'KVM', name, issue: 'PLACEHOLDER', severity: 'MEDIUM', detail: `${k.files.join(', ')} still contain ${PLACEHOLDER}`, fields: [] });
      continue;
    }
    if (!liveMaps.includes(name)) {
      out.push({ kind: 'KVM', name, issue: 'MISSING_LIVE', severity: 'HIGH', detail: `in git (${k.files.join(', ')}), not in the environment`, fields: [] });
      continue;
    }
    const live = new Map((liveEntries[name] ?? []).map((e) => [e.name, e.value]));
    const missing = [...k.entries.keys()].filter((e) => !live.has(e));
    const extra = [...live.keys()].filter((e) => !k.entries.has(e));
    // plain values only; secret entries (Secret Manager reference) are checked for presence, not value
    const different = [...k.entries.entries()].filter(([e, v]) => v !== null && live.has(e) && live.get(e) !== v).map(([e]) => e);
    if (missing.length) out.push({ kind: 'KVM_ENTRY', name, issue: 'MISSING_LIVE', severity: 'HIGH', detail: `entries in git, not live: ${missing.join(', ')}`, fields: missing });
    if (different.length) out.push({ kind: 'KVM_ENTRY', name, issue: 'DIFFERENT', severity: 'HIGH', detail: `live value differs from git: ${different.join(', ')}`, fields: different });
    if (extra.length) out.push({ kind: 'KVM_ENTRY', name, issue: 'EXTRA_LIVE', severity: 'LOW', detail: `entries live, not in git: ${extra.join(', ')}`, fields: extra });
  }
  for (const name of liveMaps.filter((m) => !git.has(m) && !platform.includes(m)).sort())
    out.push({ kind: 'KVM', name, issue: 'EXTRA_LIVE', severity: 'LOW', detail: 'in the environment, not in git', fields: [] });
  return out;
}

// ---------------------------------------------------------------- property sets
export function comparePropertySets(git: Record<string, string>, live: Record<string, string>): DriftFinding[] {
  const { parseProperties } = configCheck();
  const out: DriftFinding[] = [];
  for (const [file, text] of Object.entries(git)) {
    if (!file.endsWith('.properties')) continue;
    const name = nameOf(file);
    if (hasPlaceholder(text)) {
      out.push({ kind: 'PROPERTY_SET', name, issue: 'PLACEHOLDER', severity: 'MEDIUM', detail: `${file} still contains ${PLACEHOLDER}`, fields: [] });
      continue;
    }
    if (live[name] === undefined) {
      out.push({ kind: 'PROPERTY_SET', name, issue: 'MISSING_LIVE', severity: 'HIGH', detail: `in git (${file}), not in the environment`, fields: [] });
      continue;
    }
    const a = parseProperties(text);
    const b = parseProperties(live[name]);
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
    if (keys.length) out.push({ kind: 'PROPERTY_SET', name, issue: 'DIFFERENT', severity: 'HIGH', detail: `keys differ: ${keys.join(', ')}`, fields: keys });
  }
  const inGit = new Set(Object.keys(git).filter((f) => f.endsWith('.properties')).map(nameOf));
  for (const name of Object.keys(live).filter((n) => !inGit.has(n)).sort())
    out.push({ kind: 'PROPERTY_SET', name, issue: 'EXTRA_LIVE', severity: 'MEDIUM', detail: 'in the environment, not in git', fields: [] });
  return out;
}

// ---------------------------------------------------------------- flow hooks
/** expected: hook -> shared flow ('' = must be empty); hooks not listed are not managed. */
export function compareFlowHooks(expected: Record<string, string>, live: Record<string, { sharedFlow: string }>): DriftFinding[] {
  return Object.entries(expected)
    .filter(([hook, sf]) => (live[hook]?.sharedFlow ?? '') !== sf)
    .map(([hook, sf]) => ({
      kind: 'FLOW_HOOK' as const,
      name: hook,
      issue: 'DIFFERENT' as const,
      severity: 'HIGH' as const,
      detail: `live "${live[hook]?.sharedFlow || 'empty'}", expected "${sf || 'empty'}" (Observability settings)`,
      fields: [],
    }));
}

// ---------------------------------------------------------------- secrets
/** Secret Manager references used by the KVM files of the folder, with the KVM/entry that uses each. */
export function secretRefs(files: Record<string, string>): { ref: string; usedBy: string[] }[] {
  const refs = new Map<string, string[]>();
  for (const [file, text] of Object.entries(files)) {
    if (!file.startsWith('kvms/') || !file.endsWith('.json')) continue;
    try {
      for (const e of JSON.parse(text).entries ?? []) {
        const ref = e.valueFrom?.secretManager;
        if (typeof ref === 'string' && !ref.includes(PLACEHOLDER)) refs.set(ref, [...(refs.get(ref) ?? []), `${nameOf(file)}/${e.name}`]);
      }
    } catch {
      /* reported by the KVM comparison */
    }
  }
  return [...refs.entries()].map(([ref, usedBy]) => ({ ref, usedBy })).sort((a, b) => a.ref.localeCompare(b.ref));
}

export const secretAgeDays = (createTime: string | undefined, now: Date) => (createTime ? Math.floor((now.getTime() - new Date(createTime).getTime()) / 86_400_000) : null);

export function secretFindings(
  refs: { ref: string; usedBy: string[] }[],
  meta: Record<string, { exists: boolean; state?: string; createTime?: string } | null>,
  maxAgeDays: number,
  now: Date = new Date(),
): DriftFinding[] {
  const out: DriftFinding[] = [];
  for (const { ref, usedBy } of refs) {
    const m = meta[ref];
    if (m === null || m === undefined) continue; // not checked (mock or no permission)
    if (!m.exists || (m.state && m.state !== 'ENABLED')) {
      out.push({ kind: 'SECRET', name: ref, issue: 'SECRET_MISSING', severity: 'HIGH', detail: `${m.exists ? `version is ${m.state}` : 'does not exist'} – used by ${usedBy.join(', ')}`, fields: usedBy });
      continue;
    }
    const age = secretAgeDays(m.createTime, now);
    if (age !== null && age > maxAgeDays)
      out.push({ kind: 'SECRET', name: ref, issue: 'SECRET_OLD', severity: 'MEDIUM', detail: `${age} days old (rotation policy ${maxAgeDays} days) – used by ${usedBy.join(', ')}`, fields: usedBy });
  }
  return out;
}

export const SEVERITY_ORDER: Record<Severity, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
export const sortFindings = (f: DriftFinding[]) => [...f].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
