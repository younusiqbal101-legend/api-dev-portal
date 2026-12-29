/**
 * The expected output of the YAML generator samples (templates/samples/spec-generation/expected-output) is what the
 * generator writes today. After an intended change: UPDATE_SAMPLES=1 npx vitest run tests/specgenSamples.test.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { analyzeHeuristically } from '../src/modules/specgen/analyzers/heuristicAnalyzer';
import { matchDocuments } from '../src/modules/specgen/planner';
import { buildOpenApi } from '../src/modules/specgen/specBuilder';
import { buildFromTarget, EMPTY_CONTEXT } from '../src/modules/specgen/targetBuilder';
import { parseStructured, readOpenApi } from '../src/modules/specgen/targetSpec';
import { GenerationInput, type BuildMode, type DocType } from '../src/modules/specgen/specgen.schema';
import { lintSpec } from '../src/modules/governance/ruleEngine';

const DIR = path.join(__dirname, '../../../templates/samples/spec-generation');
const TYPES: Record<string, DocType> = { '01': 'BRD', '02': 'USER_STORIES', '03': 'SOLUTION_DESIGN' };
const docs = fs.readdirSync(DIR).filter((f) => f.endsWith('.md')).sort().map((f) => ({ fileName: f, docType: TYPES[f.slice(0, 2)], text: fs.readFileSync(path.join(DIR, f), 'utf8') }));
const targets = fs.readdirSync(path.join(DIR, 'target')).sort().map((f) => readOpenApi(f, parseStructured(f, fs.readFileSync(path.join(DIR, 'target', f), 'utf8'))!));
const input = (buildMode: BuildMode) =>
  GenerationInput.parse({ title: 'Partner Order Fulfilment', buildMode, consumerType: 'PARTNER', dataClassification: 'CONFIDENTIAL', domain: 'order', ownerTeam: 'partner-channel', contactName: 'Partner Channel API Team', contactEmail: 'partner-api@company.com' });
const analysis = analyzeHeuristically(docs, input('STANDARD'));
const meta = (sources: string[]) => ({ jobId: 'sample', analyzer: 'heuristic', sources, usedNames: new Set<string>() });
const all = [...docs.map((d) => d.fileName), ...targets.map((t) => t.fileName)];

const fromTargets = (mode: BuildMode) => {
  const m = matchDocuments(analysis, targets);
  const shared = meta(all);
  return targets.map((t, i) => buildFromTarget(t, m.contexts[i] ?? EMPTY_CONTEXT, input(mode), shared));
};
const fromDocuments = () => {
  const shared = meta(docs.map((d) => d.fileName));
  return analysis.apis.map((a) => buildOpenApi(a, input('STANDARD'), shared));
};
const comparable = (yaml: string) => {
  const doc = YAML.parse(yaml);
  delete doc['x-generation'].generatedAt;
  return doc;
};

describe('expected output of the samples', () => {
  it.each([
    ['documents only', '', fromDocuments],
    ['standard with target specifications', 'standard-from-target', () => fromTargets('STANDARD')],
    ['pass-through', 'pass-through', () => fromTargets('PASS_THROUGH')],
  ] as const)('%s', async (_n, folder, generate) => {
    const dir = path.join(DIR, 'expected-output', folder);
    for (const b of generate()) {
      const file = path.join(dir, `${b.apiName}-v1.yaml`);
      if (process.env.UPDATE_SAMPLES) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, b.yaml);
      }
      expect(comparable(fs.readFileSync(file, 'utf8')), path.basename(file)).toEqual(comparable(b.yaml));
      expect((await lintSpec(YAML.parse(b.yaml))).violations.filter((v) => v.severity === 'error')).toEqual([]);
    }
  });
});
