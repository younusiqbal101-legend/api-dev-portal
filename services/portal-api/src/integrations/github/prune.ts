/**
 * Folders the portal regenerates completely on every commit. Files below them that the portal no longer
 * generates (e.g. CORS-Add.xml after CORS is switched off) are deleted, otherwise apigeelint and Apigee keep
 * seeing them. Only the proxy bundle qualifies: shared-flow scaffolds are edited by developers afterwards.
 */
export function prunePrefixesForProxy(proxyName: string): string[] {
  if (!/^[a-z][a-z0-9-]{2,62}$/.test(proxyName)) throw new Error(`Invalid proxy name for pruning: ${proxyName}`);
  return [`proxies/${proxyName}/apiproxy/`];
}

/** Paths that exist on the branch under one of the prefixes but are not part of the new set of files. */
export function stalePaths(existing: string[], generated: string[], prefixes: string[]): string[] {
  for (const p of prefixes) if (!p.endsWith('/') || p === '/' || p.startsWith('/')) throw new Error(`Unsafe prune prefix: ${p}`);
  const keep = new Set(generated);
  return existing.filter((path) => prefixes.some((p) => path.startsWith(p)) && !keep.has(path)).sort();
}
