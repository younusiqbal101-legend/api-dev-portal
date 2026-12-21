import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { generateProxyBundle } from './proxyGenerator';
import { generateAppManifests, generateKvms, generateProduct, generateReleasePlaceholders, generateSharedFlowScaffold, generateTargetServer } from './configGenerator';
import { generateFrameworkKvms } from './frameworks';
import { generateReadme } from './readmeGenerator';
import { proxyMonitoringFiles } from '../observability/observability.files';
import { generatePropertySets, propertySetPlaceholders } from '../config/config.files';
import type { GeneratedFile } from './xml';

export interface GenerateInput {
  config: DevRequestConfig;
  specJson: unknown;
  env: string;
  meta: { title: string; version: string; designUrl: string; devHost: string; branch: string; portalUrl?: string };
  /** extra config folders (e.g. "prod", "sandbox") that get write-once CHANGE-ME target server / KVM / property set files */
  placeholderFolders?: string[];
}

/** Generates every artifact for a development request – one commit in the APIM repo. */
export function generateAll(input: GenerateInput): GeneratedFile[] {
  const { config: c, env } = input;
  return [
    ...generateProxyBundle(c, input.specJson),
    ...(c.target.isNew ? [generateTargetServer(c, env)] : []),
    ...generateKvms(c, env),
    // F7: environment property sets (dev values) + write-once CHANGE-ME files for the other environments
    ...generatePropertySets(c, env),
    ...generateFrameworkKvms(c, env),
    ...c.sharedFlows.newSharedFlows.flatMap((s) => generateSharedFlowScaffold(s.name, s.description)),
    generateProduct(c, input.specJson),
    ...generateAppManifests(c, env),
    generateReadme(c, input.meta),
    // F5: golden-signal dashboard + alert policies of this proxy (applied by apigee-observability-platform)
    ...proxyMonitoringFiles(c.proxyName, input.meta.portalUrl ?? 'the API Developer Portal'),
    ...generateReleasePlaceholders(c, (input.placeholderFolders ?? []).filter((f) => f !== env)),
    ...propertySetPlaceholders(c, (input.placeholderFolders ?? []).filter((f) => f !== env)),
  ];
}

export type { GeneratedFile };
