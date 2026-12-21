/**
 * F2 files committed to the APIM repo (pure functions: no database, tested in tests/security.test.ts).
 *
 *   security/environments/<folder>.json            everything of one environment: SETTINGS, P.<proxy> of every proxy with a
 *                                                  profile and the NO_PROFILE exceptions; prune = true (the pipeline deletes
 *                                                  P.* keys that are no longer in the file). folder = environment, "prod".
 *   security/registrations/<folder>/<proxy>.json    the entry of ONE proxy, written by its development request so the proxy
 *                                                  works in dev right after provisioning; prune = false. One file per proxy,
 *                                                  so two development branches never change the same file.
 *   security/exceptions.json                       approved, unexpired exceptions; read by the "security" quality gate
 * All three hold names, URLs and flags only – never a secret.
 */
import type { GeneratedFile } from '../generator/xml';
import {
  envFilePath, EXCEPTIONS_FILE, exceptionEntry, EnvironmentSettings, ExceptionRule, isProfileName, ProfileName, ProfileParams, proxyEntry, proxyKey,
  ProxySecurity, SECURITY_KVM, SECURITY_SCHEMA, SETTINGS_KEY, settingsEntry,
} from './security.standard';

export const registrationPath = (folder: string, proxy: string) => `security/registrations/${folder}/${proxy}.json`;

export interface ProfileState {
  params: ProfileParams;
  version: number;
}
export interface ApprovedException {
  id: string;
  proxyName: string;
  rule: ExceptionRule;
  environments: string[];
  /** YYYY-MM-DD, valid until the end of that day (UTC) */
  validTo: string;
  apimTask?: string;
}

export interface KvmFile {
  schema: string;
  environment: string;
  kvm: string;
  /** true = delete P.* keys that are not in entries */
  prune: boolean;
  entries: { key: string; value: Record<string, any> }[];
  generated: { by: string; deploymentId?: string; portal?: string };
}

export const exceptionEnd = (validTo: string) => `${validTo}T23:59:59Z`;
const json = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

/** The P.<proxy> value of one proxy, or why it cannot be registered in this environment. */
export function resolveProxy(x: ProxySecurity, profiles: Partial<Record<ProfileName, ProfileState>>, folder: string): { value: Record<string, any> } | { reason: string } {
  if (!isProfileName(x.profile)) return { reason: `unknown profile ${x.profile}` };
  const p = profiles[x.profile];
  if (!p) return { reason: `profile ${x.profile} not found` };
  try {
    return { value: proxyEntry(x, p.params, p.version, folder) as any };
  } catch (e: any) {
    return { reason: e.message };
  }
}

/** The environment file of a full security deployment. Proxies that cannot be resolved are skipped (they fail closed). */
export function environmentFile(input: {
  folder: string;
  settings: EnvironmentSettings;
  profiles: Partial<Record<ProfileName, ProfileState>>;
  proxies: ProxySecurity[];
  exceptions: ApprovedException[];
  today?: string;
  meta: { generatedBy: string; deploymentId?: string; portalUrl?: string };
}) {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const entries: KvmFile['entries'] = [{ key: SETTINGS_KEY, value: settingsEntry(input.settings) }];
  const registered: string[] = [];
  const skipped: { proxy: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const x of [...input.proxies].sort((a, b) => a.proxyName.localeCompare(b.proxyName))) {
    if (seen.has(x.proxyName)) continue;
    seen.add(x.proxyName);
    const r = resolveProxy(x, input.profiles, input.folder);
    if ('reason' in r) skipped.push({ proxy: x.proxyName, reason: r.reason });
    else {
      entries.push({ key: proxyKey(x.proxyName), value: r.value });
      registered.push(x.proxyName);
    }
  }
  const excepted: string[] = [];
  for (const e of [...input.exceptions].sort((a, b) => a.proxyName.localeCompare(b.proxyName))) {
    // only a proxy WITHOUT a profile gets an exception entry (it is then exempt from requireProfile); the other rules
    // concern the pipeline gate only
    if (e.rule !== 'NO_PROFILE' || !e.environments.includes(input.folder) || e.validTo < today || seen.has(e.proxyName)) continue;
    seen.add(e.proxyName);
    entries.push({ key: proxyKey(e.proxyName), value: exceptionEntry(e.rule, exceptionEnd(e.validTo)) });
    excepted.push(e.proxyName);
  }
  const content: KvmFile = {
    schema: SECURITY_SCHEMA,
    environment: input.folder,
    kvm: SECURITY_KVM,
    prune: true,
    entries,
    generated: { by: input.meta.generatedBy, deploymentId: input.meta.deploymentId, portal: input.meta.portalUrl },
  };
  return { path: envFilePath(input.folder), content, registered, excepted, skipped };
}

/** The registration file of one proxy (development request, dev environment). Throws when it cannot be resolved. */
export function registrationFile(folder: string, x: ProxySecurity, profiles: Partial<Record<ProfileName, ProfileState>>, meta: { generatedBy: string; deploymentId?: string }) {
  const r = resolveProxy(x, profiles, folder);
  if ('reason' in r) throw new Error(`${x.proxyName} cannot use ${x.profile} in ${folder}: ${r.reason}`);
  const content: KvmFile = {
    schema: SECURITY_SCHEMA,
    environment: folder,
    kvm: SECURITY_KVM,
    prune: false,
    entries: [{ key: proxyKey(x.proxyName), value: r.value }],
    generated: { by: meta.generatedBy, deploymentId: meta.deploymentId },
  };
  return { path: registrationPath(folder, x.proxyName), content };
}

/** security/exceptions.json for the quality gate. */
export function exceptionsFile(exceptions: ApprovedException[], today = new Date().toISOString().slice(0, 10)) {
  return {
    schema: SECURITY_SCHEMA,
    exceptions: exceptions
      .filter((e) => e.validTo >= today)
      .sort((a, b) => a.proxyName.localeCompare(b.proxyName) || a.rule.localeCompare(b.rule))
      .map((e) => ({ id: e.id, proxy: e.proxyName, rule: e.rule, environments: [...e.environments].sort(), validTo: e.validTo, apimTask: e.apimTask ?? null })),
  };
}

export const toFile = (path: string, content: unknown): GeneratedFile => ({ path, content: json(content) });
