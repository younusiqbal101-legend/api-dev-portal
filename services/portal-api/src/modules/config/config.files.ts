/**
 * F7 – files of the environment configuration in the APIM repo:
 *   propertysets/<folder>/<name>.properties   (new: non-secret settings, propertyset.<name>.<key>)
 *   targetservers/<folder>/<name>.json, kvms/<folder>/<name>.json  (existing layout, see generator/configGenerator.ts)
 * Used by the development request (property sets for dev + CHANGE-ME placeholders for the other folders) and by the
 * API configuration editor (values per environment; secrets only as Secret Manager references).
 */
import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import type { GeneratedFile } from '../generator/xml';
import { BadRequest } from '../../common/errors';
import { configCheck, PLACEHOLDER, PROPERTY_KEY_RE, PROPERTY_SET_NAME_RE, repoPath, SECRET_LIKE_KEY_RE, SECRET_REF_RE } from './config.standard';

const json = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

export interface PropertyEntry {
  key: string;
  value: string;
}

export function propertiesText(name: string, folder: string, entries: PropertyEntry[], generatedBy = 'the API Developer Portal') {
  return (
    `# Property set ${name} – environment ${folder}. Managed by ${generatedBy} (F7).\n` +
    `# Non-secret settings only. Proxies read them as propertyset.${name}.<key>.\n` +
    entries.map((e) => `${e.key}=${e.value}`).join('\n') +
    '\n'
  );
}

/** Property sets of a development request for the environment the portal deploys (dev). */
export function generatePropertySets(c: Pick<DevRequestConfig, 'propertySets'>, env: string): GeneratedFile[] {
  return (c.propertySets ?? []).map((p) => ({ path: repoPath.propertyset(env, p.name), content: propertiesText(p.name, env, p.entries) }));
}

/** Write-once placeholders for the other environments (filled per environment in Configuration → API configuration). */
export function propertySetPlaceholders(c: Pick<DevRequestConfig, 'propertySets'>, folders: string[]): GeneratedFile[] {
  return folders.flatMap((f) =>
    (c.propertySets ?? []).map((p) => ({
      path: repoPath.propertyset(f, p.name),
      ifMissing: true,
      content: propertiesText(p.name, f, p.entries.map((e) => ({ key: e.key, value: PLACEHOLDER }))),
    })),
  );
}

/** Problems with a property set (shared by the development request schema and the editor). */
export function propertySetProblems(p: { name: string; entries: PropertyEntry[] }): string[] {
  const out: string[] = [];
  if (!PROPERTY_SET_NAME_RE.test(p.name)) out.push(`Property set name "${p.name}": letters, digits and _ (2–63, starting with a letter)`);
  const seen = new Set<string>();
  for (const e of p.entries) {
    if (!PROPERTY_KEY_RE.test(e.key)) out.push(`${p.name}: key "${e.key}" may contain letters, digits, _ and . (starting with a letter)`);
    if (SECRET_LIKE_KEY_RE.test(e.key)) out.push(`${p.name}: "${e.key}" looks like a secret. Secrets belong in an encrypted KVM with a Secret Manager reference, not in a property set.`);
    if (/[\r\n\\]/.test(e.value)) out.push(`${p.name}.${e.key}: line breaks and backslashes are not allowed in property values`);
    if (seen.has(e.key)) out.push(`${p.name}: key "${e.key}" appears twice`);
    seen.add(e.key);
  }
  return out;
}

// ---------------------------------------------------------------- API configuration editor
export interface TargetServerValues {
  name: string;
  host: string;
  port: number;
  sslEnabled: boolean;
  isEnabled?: boolean;
  mtls?: { keystore: string; keyAlias: string; truststore: string } | null;
}
export interface KvmValues {
  name: string;
  encrypted: boolean;
  entries: { key: string; secret?: boolean; value?: string; secretRef?: string }[];
}
export interface PropertySetValues {
  name: string;
  entries: PropertyEntry[];
}
export interface ConfigValues {
  targetServers: TargetServerValues[];
  kvms: KvmValues[];
  propertySets: PropertySetValues[];
}

export function targetServerJson(t: TargetServerValues) {
  return {
    name: t.name,
    host: t.host,
    port: t.port,
    isEnabled: t.isEnabled !== false,
    protocol: 'HTTP',
    sSLInfo: {
      enabled: t.sslEnabled,
      enforce: true,
      ignoreValidationErrors: false,
      protocols: ['TLSv1.2', 'TLSv1.3'],
      ...(t.mtls ? { clientAuthEnabled: true, keyStore: t.mtls.keystore, keyAlias: t.mtls.keyAlias, trustStore: t.mtls.truststore } : {}),
    },
  };
}

/**
 * Validates the values entered for one environment and returns the files to commit, the items the pipeline applies and
 * the Secret Manager references used. Throws BadRequest listing every problem.
 */
export function buildConfigFiles(v: ConfigValues, folder: string, production: boolean): { files: GeneratedFile[]; items: { kind: 'targetserver' | 'kvm' | 'propertyset'; name: string }[]; secretRefs: string[] } {
  const problems: string[] = [];
  const noPlaceholder = (where: string, value: string) => {
    if (value.includes(PLACEHOLDER)) problems.push(`${where} still contains ${PLACEHOLDER}`);
  };
  const files: GeneratedFile[] = [];
  const items: { kind: 'targetserver' | 'kvm' | 'propertyset'; name: string }[] = [];
  const refs: string[] = [];

  for (const t of v.targetServers) {
    noPlaceholder(`Target server ${t.name} host`, t.host);
    if (!/^[A-Za-z0-9.-]+$/.test(t.host)) problems.push(`Target server ${t.name}: host must be a host name without scheme or path`);
    if (!t.sslEnabled) problems.push(`Target server ${t.name}: southbound TLS is mandatory`);
    if (production && /(^|\.)(localhost|example\.com)$|^127\./.test(t.host)) problems.push(`Target server ${t.name}: ${t.host} is not a production host`);
    files.push({ path: repoPath.targetserver(folder, t.name), content: json(targetServerJson(t)) });
    items.push({ kind: 'targetserver', name: t.name });
  }

  for (const k of v.kvms) {
    const seen = new Set<string>();
    const entries = k.entries.map((e) => {
      if (seen.has(e.key)) problems.push(`KVM ${k.name}: key "${e.key}" appears twice`);
      seen.add(e.key);
      if (e.secretRef) {
        if (!SECRET_REF_RE.test(e.secretRef)) problems.push(`KVM ${k.name}/${e.key}: "${e.secretRef}" is not a Secret Manager reference (projects/<p>/secrets/<name>/versions/<n|latest>)`);
        if (!k.encrypted) problems.push(`KVM ${k.name}: secret entries need an encrypted KVM`);
        noPlaceholder(`KVM ${k.name}/${e.key}`, e.secretRef);
        refs.push(e.secretRef);
        return { name: e.key, valueFrom: { secretManager: e.secretRef } };
      }
      if (e.secret) problems.push(`KVM ${k.name}/${e.key} is a secret: give its Secret Manager reference (the owning team creates the secret)`);
      else if (SECRET_LIKE_KEY_RE.test(e.key)) problems.push(`KVM ${k.name}/${e.key} looks like a secret: give a Secret Manager reference instead of a value`);
      noPlaceholder(`KVM ${k.name}/${e.key}`, e.value ?? '');
      return { name: e.key, value: e.value ?? '' };
    });
    files.push({ path: repoPath.kvm(folder, k.name), content: json({ name: k.name, encrypted: k.encrypted, entries }) });
    items.push({ kind: 'kvm', name: k.name });
  }

  for (const p of v.propertySets) {
    problems.push(...propertySetProblems(p));
    for (const e of p.entries) noPlaceholder(`${p.name}.${e.key}`, e.value);
    files.push({ path: repoPath.propertyset(folder, p.name), content: propertiesText(p.name, folder, p.entries) });
    items.push({ kind: 'propertyset', name: p.name });
  }

  if (!items.length) problems.push('Nothing to change');
  if (problems.length) throw BadRequest(`Configuration for ${folder} is not valid: ${problems.join(' · ')}`);
  return { files, items, secretRefs: [...new Set(refs)] };
}

/** Current values of a folder from the files in git (secrets as references – git never has values). */
export function valuesFromFiles(files: Record<string, string>, names: { targetServers: string[]; kvms: string[]; propertySets: string[] }, folder: string) {
  const parse = (p: string) => {
    try {
      return files[p] === undefined ? undefined : JSON.parse(files[p]!);
    } catch {
      return undefined;
    }
  };
  return {
    targetServers: names.targetServers.map((n) => {
      const d = parse(repoPath.targetserver(folder, n));
      return d
        ? { name: n, present: true, host: d.host ?? '', port: Number(d.port ?? 443), sslEnabled: d.sSLInfo?.enabled !== false, isEnabled: d.isEnabled !== false,
            mtls: d.sSLInfo?.clientAuthEnabled ? { keystore: d.sSLInfo.keyStore, keyAlias: d.sSLInfo.keyAlias, truststore: d.sSLInfo.trustStore } : null }
        : { name: n, present: false, host: '', port: 443, sslEnabled: true, isEnabled: true, mtls: null };
    }),
    kvms: names.kvms.map((n) => {
      const d = parse(repoPath.kvm(folder, n));
      return {
        name: n,
        present: !!d,
        encrypted: d?.encrypted !== false,
        entries: ((d?.entries ?? []) as any[]).map((e) => (e.valueFrom?.secretManager ? { key: e.name, secret: true, secretRef: e.valueFrom.secretManager } : { key: e.name, secret: false, value: String(e.value ?? '') })),
      };
    }),
    propertySets: names.propertySets.map((n) => {
      const text = files[repoPath.propertyset(folder, n)];
      return { name: n, present: text !== undefined, entries: Object.entries(text === undefined ? {} : configCheck().parseProperties(text)).map(([key, value]) => ({ key, value })) };
    }),
  };
}
