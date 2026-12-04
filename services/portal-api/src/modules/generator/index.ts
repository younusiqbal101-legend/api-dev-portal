import type { DevRequestConfig } from '../devrequests/devRequest.schema';
import { generateProxyBundle } from './proxyGenerator';
import { generateAppManifests, generateKvms, generateProduct, generateSharedFlowScaffold, generateTargetServer } from './configGenerator';
import { generateFrameworkKvms } from './frameworks';
import { generateReadme } from './readmeGenerator';
import type { GeneratedFile } from './xml';

export interface GenerateInput {
  config: DevRequestConfig;
  specJson: unknown;
  env: string;
  meta: { title: string; version: string; designUrl: string; devHost: string; branch: string };
}

/** Generates every artifact for a development request – one commit in the APIM repo. */
export function generateAll(input: GenerateInput): GeneratedFile[] {
  const { config: c, env } = input;
  return [
    ...generateProxyBundle(c, input.specJson),
    ...(c.target.isNew ? [generateTargetServer(c, env)] : []),
    ...generateKvms(c, env),
    ...generateFrameworkKvms(c, env),
    ...c.sharedFlows.newSharedFlows.flatMap((s) => generateSharedFlowScaffold(s.name, s.description)),
    generateProduct(c),
    ...generateAppManifests(c, env),
    generateReadme(c, input.meta),
  ];
}

export type { GeneratedFile };
