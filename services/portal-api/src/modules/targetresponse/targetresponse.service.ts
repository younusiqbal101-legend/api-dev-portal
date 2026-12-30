import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { errorsRepo } from '../errors/errors.repository';

/** The error system of every set of response rules must be an active system of the error catalogue. */
export async function responseSystemIssues(c: DevRequestConfig): Promise<{ path: string; message: string }[]> {
  const used = [
    { path: 'target.response.errorSystem', code: c.target.response.errorSystem },
    ...c.targetServers.map((t, i) => ({ path: `targetServers.${i}.response.errorSystem`, code: t.response?.errorSystem })),
    ...c.resources.map((r, i) => ({ path: `resources.${i}.target.response.errorSystem`, code: r.enabled ? r.target?.response?.errorSystem : undefined })),
  ];
  const out: { path: string; message: string }[] = [];
  for (const u of used) {
    if (!u.code) continue;
    const s = await errorsRepo.getSystemByCode(u.code);
    if (!s?.active) out.push({ path: u.path, message: `Error system ${u.code} is ${s ? 'not active' : 'not in the error catalogue'} – choose another one or add it under Error framework → Error Systems` });
  }
  return out;
}
