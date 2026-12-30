/**
 * Environment configuration artifacts committed to the APIM repo and applied by the Jenkins pipelines:
 *   targetservers/<env>/<name>.json   kvms/<env>/<name>.json   products/<name>.json   apps/<env>/<app>.json
 *   sharedflows/<name>/sharedflowbundle/**   (scaffold for newly requested shared flows)
 * Secret KVM values are NEVER written to git – only a Secret Manager reference that the pipeline resolves.
 */
import { targetAuthKvmFile } from '../patterns/patterns.standard';
import type { DevRequestConfig, TargetServerConfig } from '../devrequests/devRequest.schema';
import { newTargetServers, targetResponseRules } from './targets';
import { targetResponseKvmFile } from '../targetresponse/targetresponse.standard';
import { operationScopes, PROFILE_STRUCTURE } from '../security/security.standard';
import { esc, GeneratedFile, toMatchPath, XML_HEADER } from './xml';

const json = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

const sslInfo = (t: TargetServerConfig) => ({
  enabled: t.sslEnabled,
  enforce: true,
  ignoreValidationErrors: false,
  protocols: ['TLSv1.2', 'TLSv1.3'],
  ...(t.mtls ? { clientAuthEnabled: true, keyStore: t.mtls.keystore, keyAlias: t.mtls.keyAlias, trustStore: t.mtls.truststore } : {}),
});

/** One file per target server the request creates: the default target and every new server a resource uses. */
export function generateTargetServers(c: DevRequestConfig, env: string): GeneratedFile[] {
  return newTargetServers(c).map((t) => generateTargetServer(t, env));
}

export function generateTargetServer(t: TargetServerConfig, env: string): GeneratedFile {
  return {
    path: `targetservers/${env}/${t.serverName}.json`,
    content: json({
      name: t.serverName,
      host: t.host,
      port: t.port,
      isEnabled: true,
      protocol: 'HTTP',
      sSLInfo: sslInfo(t),
    }),
  };
}

/** Secret entries carry only their Secret Manager reference (set on submission by SecretService). */
export function generateKvms(c: DevRequestConfig, env: string): GeneratedFile[] {
  return c.kvms.map((k) => ({
    path: `kvms/${env}/${k.name}.json`,
    content: json({
      name: k.name,
      encrypted: k.encrypted,
      entries: k.entries.map((e) => {
        if (!e.secret) return { name: e.key, value: e.value };
        if (!e.secretRef) throw new Error(`KVM ${k.name}/${e.key} is secret but has no Secret Manager reference`);
        return { name: e.key, valueFrom: { secretManager: e.secretRef } };
      }),
    }),
  }));
}

/**
 * F2: OAuth scopes the product grants – the API-wide scopes plus, with a security profile, every scope an operation
 * requires in the OpenAPI document (a client-credentials token only gets scopes its product lists).
 */
export function productScopes(c: DevRequestConfig, spec?: unknown) {
  const ops = c.security.profile && PROFILE_STRUCTURE[c.security.profile].scopes && spec
    ? c.resources.filter((r) => r.enabled).flatMap((r) => operationScopes(spec, r.path, r.verb))
    : [];
  return [...new Set([...c.security.scopes, ...ops])];
}

export function productPayload(c: DevRequestConfig, spec?: unknown) {
  const enabled = c.resources.filter((r) => r.enabled);
  const byPath = new Map<string, Set<string>>();
  for (const r of enabled) {
    const p = toMatchPath(r.path);
    byPath.set(p, (byPath.get(p) ?? new Set()).add(r.verb.toUpperCase()));
  }
  return {
    name: c.product.name,
    displayName: c.product.displayName,
    description: c.description ?? '',
    approvalType: c.product.approvalType,
    environments: c.product.environments,
    scopes: productScopes(c, spec),
    attributes: [
      { name: 'access', value: c.consumerType === 'INTERNAL' ? 'internal' : 'private' },
      { name: 'consumerType', value: c.consumerType },
      // F2: the security profile applied by sf-security-baseline-v1 (documentation and audits; the runtime reads the KVM)
      ...(c.security.profile ? [{ name: 'security.profile', value: c.security.profile }] : []),
      // F4: tier and the product-level spike arrest default read by sf-traffic-policy-v1 (apiproduct.traffic.spike)
      ...(c.traffic.tier ? [{ name: 'tier', value: c.traffic.tier }] : []),
      ...(c.frameworks?.traffic && c.traffic.productSpike ? [{ name: 'traffic.spike', value: c.traffic.productSpike }] : []),
    ],
    operationGroup: {
      operationConfigType: 'proxy',
      // Apigee requires exactly one operation per operation config, so each resource path gets its own config.
      operationConfigs: [...byPath.entries()].map(([resource, methods]) => ({
        apiSource: c.proxyName,
        operations: [{ resource, methods: [...methods] }],
        quota: { limit: String(c.traffic.quota.limit), interval: String(c.traffic.quota.interval), timeUnit: c.traffic.quota.timeUnit },
      })),
    },
  };
}

export function generateProduct(c: DevRequestConfig, spec?: unknown): GeneratedFile {
  return { path: `products/${c.product.name}.json`, content: json(productPayload(c, spec)) };
}

/** App metadata (no credentials) – documents which consumers were onboarded through the portal. */
export function generateAppManifests(c: DevRequestConfig, env: string): GeneratedFile[] {
  return c.consumers.map((cons) => ({
    path: `apps/${env}/${cons.appName}.json`,
    content: json({
      appName: cons.appName,
      kind: cons.kind,
      owner: cons.kind === 'DEVELOPER' ? cons.developerEmail : cons.appGroupName,
      consumerName: cons.consumerName,
      apiProducts: [c.product.name],
      attributes: { ...cons.attributes, consumerType: c.consumerType, ...(cons.certFingerprint ? { certFingerprint: cons.certFingerprint } : {}) },
    }),
  }));
}

/** Scaffold for a NEW shared flow requested by the developer (pass-through with TODO policy). */
export function generateSharedFlowScaffold(name: string, description = ''): GeneratedFile[] {
  const root = `sharedflows/${name}/sharedflowbundle`;
  return [
    {
      path: `${root}/${name}.xml`,
      content: `${XML_HEADER}<SharedFlowBundle name="${esc(name)}">\n  <DisplayName>${esc(name)}</DisplayName>\n  <Description>${esc(description)}</Description>\n</SharedFlowBundle>\n`,
    },
    {
      path: `${root}/sharedflows/default.xml`,
      content: `${XML_HEADER}<SharedFlow name="default">\n  <Step><Name>AM-${esc(name)}-Placeholder</Name></Step>\n</SharedFlow>\n`,
    },
    {
      path: `${root}/policies/AM-${name}-Placeholder.xml`,
      content: `${XML_HEADER}<AssignMessage continueOnError="false" enabled="true" name="AM-${esc(name)}-Placeholder">
  <!-- TODO: implement shared flow logic. Generated scaffold – replace with real policies. -->
  <AssignVariable><Name>sharedflow.${esc(name)}.executed</Name><Value>true</Value></AssignVariable>
  <IgnoreUnresolvedVariables>true</IgnoreUnresolvedVariables>
</AssignMessage>
`,
    },
  ];
}

export const PLACEHOLDER = 'CHANGE-ME';

/**
 * Write-once placeholder files for the environments the portal does not deploy itself (production and the other
 * non-production environments used by the manual release pipelines). They hold the same structure as the dev files
 * but every environment-specific value is CHANGE-ME, and ci/scripts/apigee-deploy.sh refuses to deploy a file that
 * still contains CHANGE-ME. They are committed with ifMissing, so values filled in later are never overwritten.
 */
export function generateReleasePlaceholders(c: DevRequestConfig, folders: string[]): GeneratedFile[] {
  const out: GeneratedFile[] = [];
  for (const folder of folders) {
    for (const t of newTargetServers(c)) {
      out.push({
        path: `targetservers/${folder}/${t.serverName}.json`,
        ifMissing: true,
        content: json({
          name: t.serverName,
          host: `${PLACEHOLDER}-${folder}-backend-host`,
          port: t.port,
          isEnabled: true,
          protocol: 'HTTP',
          sSLInfo: sslInfo(t),
        }),
      });
    }
    // F6: write-once target-auth placeholder (CHANGE-ME token URL and Secret Manager references)
    const ta = targetAuthKvmFile(c, folder, true);
    if (ta) out.push(ta);
    // response rules describe the backend's contract: the same in every environment, no placeholder
    out.push(targetResponseKvmFile(folder, c.proxyName, targetResponseRules(c)));
    for (const k of c.kvms) {
      out.push({
        path: `kvms/${folder}/${k.name}.json`,
        ifMissing: true,
        content: json({
          name: k.name,
          encrypted: k.encrypted,
          entries: k.entries.map((e) =>
            e.secret
              ? { name: e.key, valueFrom: { secretManager: `projects/${PLACEHOLDER}/secrets/${PLACEHOLDER}-${folder}-${k.name}-${e.key}/versions/latest` } }
              : { name: e.key, value: PLACEHOLDER },
          ),
        }),
      });
    }
  }
  return out;
}
