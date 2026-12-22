/**
 * F3 files committed to the APIM repo (pure functions: no database, tested in tests/data.test.ts).
 *
 *   data/environments/<folder>.json           everything of one environment: the debug mask (baseline + the mask set of
 *                                             every registered API) and A.<proxy> of each API; prune = true (the pipeline
 *                                             REPLACES the environment's debug mask and deletes A.* keys not in the file).
 *   data/registrations/<folder>/<proxy>.json  ONE API, written by its development request: its mask set is ADDED to the
 *                                             live debug mask and its A.<proxy> key written; prune = false.
 *   data/logging/retention.json               log retention per class + the Cloud Logging filter of each class (OPS
 *                                             routes the entries to buckets with that retention).
 * The files hold JSON paths, variable names, classes and numbers – never data and never a secret.
 */
import { toFile } from '../security/security.files';
import { LOG_ID } from '../observability/observability.standard';
import {
  apiEntry, apiKey, BASELINE_MASK, ClassPolicy, DATA_KVM, DATA_SCHEMA, DataClass, DebugMask, envFilePath, maskFieldsOf, maskSize, mergeMasks, registrationPath, RETENTION_FILE, retentionFilter,
} from './data.standard';

export { toFile };

/** One API as the files need it (built by the service from the design behind the latest development request). */
export interface RegisteredApi {
  proxyName: string;
  designId: string;
  title: string;
  version: string;
  apiClass: DataClass;
  mask: DebugMask;
}

export interface DataFile {
  schema: string;
  environment: string;
  kvm: string;
  /** true = replace the environment's debug mask and delete A.* keys not in entries; false = add to them */
  prune: boolean;
  debugMask: DebugMask;
  entries: { key: string; value: Record<string, any> }[];
  apis: { proxy: string; design: string; version: string; class: DataClass; masked: number }[];
  generated: { by: string; deploymentId?: string; portal?: string };
}

const retentionOf = (policies: Pick<ClassPolicy, 'class' | 'logRetentionDays'>[], cls: DataClass) => policies.find((p) => p.class === cls)?.logRetentionDays ?? 30;

function entryOf(a: RegisteredApi, policies: Pick<ClassPolicy, 'class' | 'logRetentionDays'>[]) {
  return { key: apiKey(a.proxyName), value: apiEntry(a.apiClass, retentionOf(policies, a.apiClass), maskSize(a.mask), a.version, maskFieldsOf(a.mask)) as any };
}
const apiLine = (a: RegisteredApi) => ({ proxy: a.proxyName, design: a.designId, version: a.version, class: a.apiClass, masked: maskSize(a.mask) });

/** The environment file of a full data deployment. */
export function environmentFile(input: { folder: string; apis: RegisteredApi[]; policies: Pick<ClassPolicy, 'class' | 'logRetentionDays'>[]; meta: { generatedBy: string; deploymentId?: string; portalUrl?: string } }) {
  const seen = new Set<string>();
  const apis = [...input.apis].sort((a, b) => a.proxyName.localeCompare(b.proxyName)).filter((a) => !seen.has(a.proxyName) && !!seen.add(a.proxyName));
  const content: DataFile = {
    schema: DATA_SCHEMA,
    environment: input.folder,
    kvm: DATA_KVM,
    prune: true,
    debugMask: mergeMasks(BASELINE_MASK, ...apis.map((a) => a.mask)),
    entries: apis.map((a) => entryOf(a, input.policies)),
    apis: apis.map(apiLine),
    generated: { by: input.meta.generatedBy, deploymentId: input.meta.deploymentId, portal: input.meta.portalUrl },
  };
  return { path: envFilePath(input.folder), content, apis: apis.map((a) => a.proxyName), masked: maskSize(content.debugMask) };
}

/** The registration file of one API (development request, dev environment): its mask set + the baseline, added to the live mask. */
export function registrationFile(folder: string, a: RegisteredApi, policies: Pick<ClassPolicy, 'class' | 'logRetentionDays'>[], meta: { generatedBy: string; deploymentId?: string }) {
  const content: DataFile = {
    schema: DATA_SCHEMA,
    environment: folder,
    kvm: DATA_KVM,
    prune: false,
    debugMask: mergeMasks(BASELINE_MASK, a.mask),
    entries: [entryOf(a, policies)],
    apis: [apiLine(a)],
    generated: { by: meta.generatedBy, deploymentId: meta.deploymentId },
  };
  return { path: registrationPath(folder, a.proxyName), content, masked: maskSize(content.debugMask) };
}

/** data/logging/retention.json: retention per class and the filter of its log entries (dataClass in the structured log). */
export function retentionFile(policies: Pick<ClassPolicy, 'class' | 'logRetentionDays'>[]) {
  return {
    schema: DATA_SCHEMA,
    logId: LOG_ID,
    note: 'Route each class to a Cloud Logging bucket with this retention (sink with the filter); ${PROJECT} = the Apigee org project. Entries of proxies without an A.<proxy> key have dataClass null and stay in _Default.',
    classes: [...policies]
      .sort((a, b) => a.class.localeCompare(b.class))
      .map((p) => ({ class: p.class, retentionDays: p.logRetentionDays, bucket: `apim-logs-${p.class.toLowerCase()}`, filter: retentionFilter(p.class, LOG_ID) })),
  };
}

export const retentionPath = RETENTION_FILE;
