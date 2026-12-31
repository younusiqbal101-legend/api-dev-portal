/**
 * F3 Data Governance & Privacy in the portal:
 *   - the standard (classes, markers, rules, baseline mask, runtime contract) for every staff role
 *   - class policies (DATA): log retention, DATA review, caching – versioned with history
 *   - field catalogue (DATA): business terms with class, owner, purposes, retention, aliases – versioned with history
 *   - the data view of a design (fields, effective class, masks, suggestions) and the DATA review state
 *   - exposures (data flow register, light): which APIs expose a term / a class, through which fields
 *   - data deployments: commit data/environments/<env>.json (+ data/logging/retention.json) and run Jenkins
 *     apigee-datagov-platform (non-production) or prepare release-prod/apigee-datagov-platform (production)
 *   - registration of one API by its development request (data/registrations/<env>/<proxy>.json)
 *   - coverage KPIs and what is live in an environment (debug mask + KVM data-governance)
 */
import { config, isMock } from '../../config';
import { query, queryOne } from '../../db/pool';
import { BadRequest, Conflict, InvalidState, NotFound } from '../../common/errors';
import { logger } from '../../common/logger';
import type { AuthUser } from '../../types/domain';
import { audit } from '../audit/audit.service';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { jobName, releaseJobName } from '../../integrations/jenkins/jenkins.client';
import { canonical, isProdFolder, secEnvironments } from '../security/security.service';
import { environmentFile, RegisteredApi, registrationFile, retentionFile, toFile } from './data.files';
import {
  cacheIssues,
  BASELINE_MASK, CLASS_MARKER, ClassPolicy, classifyApi, DATA_ARTIFACT, DATA_CLASSES, DATA_DEPLOYERS, DATA_KVM, DATA_OWNERS, DATA_SCHEMA, DataClass, dataReviewRequired,
  DataTerm, DEFAULT_CLASS_POLICIES, DebugMask, isDataClass, maskMissing, maskSize, PII_MARKER, policyProblems, RETENTION_FILE, TERM_MARKER, TermIndex, termProblems,
} from './data.standard';
import type { PolicyUpdateInput, TermCreateInput, TermUpdateInput } from './data.schema';

/** apigee-datagov-platform (+ release-prod / release-nonprod). DATA_FILE: the file to apply (default: the environment file). */
export const DATA_JOB = jobName('datagov', DATA_ARTIFACT);
export const dataJobParams = (branch: string, env: string, file = '') => ({ BRANCH: branch, APIGEE_ENV: env, APIGEE_ORG: config.apigee.org, ARTIFACT_NAME: DATA_ARTIFACT, DATA_FILE: file });

const errText = (e: any) => (e?.response?.status ? `HTTP ${e.response.status}${e.response.status === 403 ? ' (no permission)' : ''}` : e?.message ?? String(e));
function assertEnv(env: string) {
  if (!secEnvironments().includes(env)) throw BadRequest(`Unknown environment "${env}". Allowed: ${secEnvironments().join(', ')}`);
}

// ---------------------------------------------------------------- rows
interface PolicyRow {
  class: DataClass;
  title: string;
  description: string;
  log_retention_days: number;
  data_review: boolean;
  cache: ClassPolicy['cache'];
  version: number;
  updated_by_name?: string | null;
  updated_at: string;
}
interface TermRow {
  name: string;
  title: string;
  description: string;
  class: DataClass;
  pii: boolean;
  category: string;
  purposes: string[];
  retention_days: number | null;
  owner_team: string;
  aliases: string[];
  status: 'ACTIVE' | 'DEPRECATED';
  version: number;
  updated_by_name?: string | null;
  updated_at: string;
}
export interface DataDeploymentRow {
  id: string;
  environment: string;
  scope: string;
  file_path: string;
  content: any;
  apis: string[];
  masked: number;
  dev_request_id: string | null;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'AWAITING_MANUAL' | 'FAILED';
  branch: string | null;
  commit_sha: string | null;
  pr_url: string | null;
  job_name: string | null;
  build_url: string | null;
  manual_job: string | null;
  readback: any;
  error: string | null;
  comment: string | null;
  requested_by: string | null;
  requested_by_name?: string | null;
  created_at: string;
  finished_at: string | null;
}
interface DesignRow {
  id: string;
  title: string;
  version: string;
  status: string;
  spec_json: any;
  owner_id: string;
  submitted_at: string | null;
  data_review_required: boolean;
}

const toPolicy = (r: PolicyRow): ClassPolicy & { version: number; updatedBy: string | null; updatedAt: string } => ({
  class: r.class, title: r.title, description: r.description, logRetentionDays: r.log_retention_days, dataReview: r.data_review, cache: r.cache,
  version: r.version, updatedBy: r.updated_by_name ?? null, updatedAt: r.updated_at,
});
const toTerm = (r: TermRow): DataTerm & { version: number; updatedBy: string | null; updatedAt: string } => ({
  name: r.name, title: r.title, description: r.description, class: r.class, pii: r.pii, category: r.category, purposes: r.purposes, retentionDays: r.retention_days,
  ownerTeam: r.owner_team, aliases: r.aliases, status: r.status, version: r.version, updatedBy: r.updated_by_name ?? null, updatedAt: r.updated_at,
});
const DEP_SELECT = `SELECT d.*, u.name AS requested_by_name FROM data_deployments d LEFT JOIN users u ON u.id = d.requested_by`;

// ---------------------------------------------------------------- data the files are built from
async function policies(): Promise<ClassPolicy[]> {
  const rows = await query<PolicyRow>('SELECT * FROM data_class_policies');
  return rows.length ? rows.map(toPolicy) : DEFAULT_CLASS_POLICIES;
}
export async function termIndex(): Promise<TermIndex> {
  const rows = await query<{ name: string; class: DataClass; pii: boolean; status: string }>('SELECT name, class, pii, status FROM data_terms');
  return new Map(rows.map((r) => [r.name, { class: r.class, pii: r.pii, status: r.status }]));
}
/** Active catalogue terms with their aliases (the YAML generator marks matching fields). */
export const activeTerms = () => query<{ name: string; class: DataClass; pii: boolean; aliases: string[] }>(`SELECT name, class, pii, aliases FROM data_terms WHERE status='ACTIVE' ORDER BY name`);
async function aliasIndex(): Promise<Map<string, string>> {
  const rows = await query<{ name: string; aliases: string[] }>(`SELECT name, aliases FROM data_terms WHERE status='ACTIVE'`);
  const m = new Map<string, string>();
  for (const r of rows) for (const a of r.aliases) if (!m.has(a.toLowerCase())) m.set(a.toLowerCase(), r.name);
  return m;
}

/** APIs with a proxy: the latest development request of each proxy and its design (retired designs are closed). */
export async function registeredApis(terms?: TermIndex): Promise<(RegisteredApi & { devRequestId: string })[]> {
  const t = terms ?? (await termIndex());
  const rows = await query<{ id: string; proxy: string; design_id: string; title: string; version: string; spec_json: any; design_status: string }>(
    `SELECT DISTINCT ON (r.config->>'proxyName') r.id, r.config->>'proxyName' AS proxy, d.id AS design_id, d.title, d.version, d.spec_json, d.status AS design_status
     FROM dev_requests r JOIN api_designs d ON d.id = r.design_id
     WHERE r.config ? 'proxyName' AND r.status IN ('APPROVED','PROVISIONING','DEPLOYED_DEV','FAILED')
     ORDER BY r.config->>'proxyName', r.updated_at DESC`,
  );
  const out: (RegisteredApi & { devRequestId: string })[] = [];
  for (const r of rows) {
    if (r.design_status === 'RETIRED') continue;
    try {
      const c = classifyApi(r.spec_json, t);
      out.push({ proxyName: r.proxy, designId: r.design_id, title: r.title, version: r.version, apiClass: c.apiClass, mask: c.mask, devRequestId: r.id });
    } catch (e) {
      logger.warn({ e, devRequest: r.id }, 'data: design not readable');
    }
  }
  return out;
}

/** Problems of a development request with the class policy of its API (F3 cache rule). */
export async function dataIssues(specJson: any, sharedFlows: { preFlow: string[]; postFlow: string[]; targetPreFlow: string[]; targetPostFlow: string[] }, patternFlows: string[] = []) {
  const c = classifyApi(specJson, await termIndex());
  return cacheIssues(c.highestFieldClass, await policies(), sharedFlows, patternFlows);
}

/** Whether the data review of a design (spec) is required by the class policies or restricted fields. */
export async function reviewRequiredFor(spec: any, terms?: TermIndex) {
  const c = classifyApi(spec, terms ?? (await termIndex()));
  return dataReviewRequired(c.apiClass, c.highestFieldClass, await policies());
}

/** DATA review state of a design (shown on the design and checked before approval). */
export async function dataReviewState(d: Pick<DesignRow, 'id' | 'status' | 'spec_json' | 'submitted_at' | 'data_review_required'>) {
  const required = d.status === 'DRAFT' ? await reviewRequiredFor(d.spec_json) : d.data_review_required;
  const review =
    d.status === 'DRAFT'
      ? null
      : await queryOne<{ decision: string; comments: string | null; reviewer_name: string; created_at: string }>(
          `SELECT r.decision, r.comments, r.created_at, u.name AS reviewer_name FROM design_reviews r JOIN users u ON u.id = r.reviewer_id
           WHERE r.design_id=$1 AND r.decision IN ('DATA_OK','DATA_CONCERNS') AND r.created_at >= COALESCE($2::timestamptz, '-infinity')
           ORDER BY r.created_at DESC LIMIT 1`,
          [d.id, d.submitted_at],
        );
  const status = !required ? 'NOT_REQUIRED' : !review ? 'PENDING' : review.decision === 'DATA_OK' ? 'CLEARED' : 'CONCERNS';
  return { required, status, review };
}

// ---------------------------------------------------------------- service
export const dataService = {
  standard() {
    return {
      schema: DATA_SCHEMA,
      classes: DATA_CLASSES,
      defaults: DEFAULT_CLASS_POLICIES,
      markers: [
        { name: 'x-api-metadata.dataClassification', where: 'info', meaning: 'class of the API = the most sensitive data it exposes (required)' },
        { name: CLASS_MARKER, where: 'property / parameter', meaning: 'class of one field (never above the API); without it the field inherits the API class' },
        { name: TERM_MARKER, where: 'property / parameter', meaning: 'business term from the field catalogue (e.g. customer.email); the term gives the class' },
        { name: PII_MARKER, where: 'property / parameter', meaning: 'personal data: at least CONFIDENTIAL, masked in debug sessions' },
      ],
      rules: [
        { id: 'DATA-001', severity: 'error', text: 'valid x-data-classification values and term names' },
        { id: 'DATA-002', severity: 'error', text: 'no field above the API classification' },
        { id: 'DATA-003', severity: 'error', text: 'personal data (x-pii) at least CONFIDENTIAL' },
        { id: 'DATA-004', severity: 'warn', text: 'fields that look like personal data are marked' },
      ],
      baselineMask: BASELINE_MASK,
      runtime: {
        kvm: DATA_KVM,
        keys: 'A.<proxy> = {class, retentionDays, masked, version}',
        logField: 'dataClass in the structured log (sf-logging-v1), used to route entries to the retention of the class',
        debugMask: 'one per environment: the baseline + the masked fields of every registered API',
        cache: 'every generated proxy answers Cache-Control: no-store; RESTRICTED APIs may not use a response-cache shared flow',
      },
      files: { environment: 'data/environments/<env>.json', registration: 'data/registrations/<env>/<proxy>.json', retention: RETENTION_FILE },
      jenkins: { job: DATA_JOB, prod: releaseJobName('datagov', DATA_ARTIFACT, 'prod') },
      roles: { owners: DATA_OWNERS, deployers: DATA_DEPLOYERS },
      environments: { nonProduction: config.apigee.nonProdEnvs, production: config.apigee.prodConfigFolder, dev: config.apigee.devEnv },
    };
  },

  // ---------------------------------------------------------------- class policies
  async listPolicies() {
    const rows = await query<PolicyRow>(`SELECT p.*, u.name AS updated_by_name FROM data_class_policies p LEFT JOIN users u ON u.id = p.updated_by`);
    return DATA_CLASSES.map((c) => rows.find((r) => r.class === c)).filter((r): r is PolicyRow => !!r).map(toPolicy);
  },

  async updatePolicy(cls: string, input: PolicyUpdateInput, user: AuthUser) {
    if (!isDataClass(cls)) throw NotFound('Data class');
    const current = (await this.listPolicies()).find((p) => p.class === cls);
    if (!current) throw NotFound('Data class');
    if (current.version !== input.version) throw Conflict(`The ${cls} policy was changed by someone else (version ${current.version}). Reload and try again.`);
    const next: ClassPolicy = { ...current, description: input.description, logRetentionDays: input.logRetentionDays, dataReview: input.dataReview, cache: input.cache };
    const problems = policyProblems(next);
    if (problems.length) throw BadRequest(`Class policy not valid: ${problems.join('; ')}`);
    const r = await queryOne<{ version: number }>(
      `UPDATE data_class_policies SET description=$2, log_retention_days=$3, data_review=$4, cache=$5, version=version+1, updated_by=$6, updated_at=now()
       WHERE class=$1 AND version=$7 RETURNING version`,
      [cls, input.description, input.logRetentionDays, input.dataReview, input.cache, user.id, input.version],
    );
    if (!r) throw Conflict(`The ${cls} policy was changed by someone else. Reload and try again.`);
    const content = { class: cls, description: input.description, logRetentionDays: input.logRetentionDays, dataReview: input.dataReview, cache: input.cache };
    await query(`INSERT INTO data_history(kind, key, version, content, comment, changed_by) VALUES ('POLICY',$1,$2,$3,$4,$5)`, [cls, r.version, content, input.comment, user.id]);
    await audit(user.id, 'DATA_POLICY_UPDATED', 'data_class_policy', cls, { version: r.version, ...content });
    return (await this.listPolicies()).find((p) => p.class === cls);
  },

  // ---------------------------------------------------------------- field catalogue
  async listTerms(q?: string) {
    const rows = await query<TermRow>(
      `SELECT t.*, u.name AS updated_by_name FROM data_terms t LEFT JOIN users u ON u.id = t.updated_by
       ${q ? `WHERE t.name ILIKE $1 OR t.title ILIKE $1 OR t.description ILIKE $1 OR EXISTS (SELECT 1 FROM unnest(t.aliases) a WHERE a ILIKE $1)` : ''}
       ORDER BY t.name`,
      q ? [`%${q}%`] : [],
    );
    return rows.map(toTerm);
  },

  async getTerm(name: string) {
    const r = await queryOne<TermRow>(`SELECT t.*, u.name AS updated_by_name FROM data_terms t LEFT JOIN users u ON u.id = t.updated_by WHERE t.name=$1`, [name]);
    if (!r) throw NotFound('Data term');
    const history = await query(
      `SELECT h.version, h.content, h.comment, h.created_at, u.name AS actor_name FROM data_history h LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.kind='TERM' AND h.key=$1 ORDER BY h.version DESC LIMIT 50`,
      [name],
    );
    return { ...toTerm(r), history, exposures: await this.exposures({ term: name }) };
  },

  async createTerm(input: TermCreateInput, user: AuthUser) {
    const t: DataTerm = { name: input.name, title: input.title, description: input.description, class: input.class, pii: input.pii, category: input.category, purposes: input.purposes, retentionDays: input.retentionDays, ownerTeam: input.ownerTeam, aliases: input.aliases, status: input.status };
    const problems = termProblems(t);
    if (problems.length) throw BadRequest(`Term not valid: ${problems.join('; ')}`);
    if (await queryOne('SELECT 1 FROM data_terms WHERE name=$1', [t.name])) throw Conflict(`The term ${t.name} already exists`);
    await query(
      `INSERT INTO data_terms(name, title, description, class, pii, category, purposes, retention_days, owner_team, aliases, status, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [t.name, t.title, t.description, t.class, t.pii, t.category, t.purposes, t.retentionDays, t.ownerTeam, t.aliases, t.status, user.id],
    );
    await query(`INSERT INTO data_history(kind, key, version, content, comment, changed_by) VALUES ('TERM',$1,1,$2,$3,$4)`, [t.name, t, input.comment, user.id]);
    await audit(user.id, 'DATA_TERM_CREATED', 'data_term', t.name, { class: t.class, pii: t.pii });
    return this.getTerm(t.name);
  },

  async updateTerm(name: string, input: TermUpdateInput, user: AuthUser) {
    const current = await queryOne<TermRow>('SELECT * FROM data_terms WHERE name=$1', [name]);
    if (!current) throw NotFound('Data term');
    if (current.version !== input.version) throw Conflict(`${name} was changed by someone else (version ${current.version}). Reload and try again.`);
    const t: DataTerm = { name, title: input.title, description: input.description, class: input.class, pii: input.pii, category: input.category, purposes: input.purposes, retentionDays: input.retentionDays, ownerTeam: input.ownerTeam, aliases: input.aliases, status: input.status };
    const problems = termProblems(t);
    if (problems.length) throw BadRequest(`Term not valid: ${problems.join('; ')}`);
    const r = await queryOne<{ version: number }>(
      `UPDATE data_terms SET title=$2, description=$3, class=$4, pii=$5, category=$6, purposes=$7, retention_days=$8, owner_team=$9, aliases=$10, status=$11,
              version=version+1, updated_by=$12, updated_at=now() WHERE name=$1 AND version=$13 RETURNING version`,
      [name, t.title, t.description, t.class, t.pii, t.category, t.purposes, t.retentionDays, t.ownerTeam, t.aliases, t.status, user.id, input.version],
    );
    if (!r) throw Conflict(`${name} was changed by someone else. Reload and try again.`);
    await query(`INSERT INTO data_history(kind, key, version, content, comment, changed_by) VALUES ('TERM',$1,$2,$3,$4,$5)`, [name, r.version, t, input.comment, user.id]);
    await audit(user.id, 'DATA_TERM_UPDATED', 'data_term', name, { version: r.version, class: t.class, pii: t.pii, status: t.status, classChanged: current.class !== t.class });
    return this.getTerm(name);
  },

  // ---------------------------------------------------------------- designs
  /** The data view of a design: classification of every field, masks, catalogue suggestions and the DATA review state. */
  async designData(id: string) {
    const d = await queryOne<DesignRow>('SELECT id, title, version, status, spec_json, owner_id, submitted_at, data_review_required FROM api_designs WHERE id=$1', [id]);
    if (!d) throw NotFound('API design');
    const [terms, aliases, pols] = await Promise.all([termIndex(), aliasIndex(), policies()]);
    const c = classifyApi(d.spec_json, terms);
    const fields = c.fields.map((f) => ({ ...f, suggestedTerm: !f.term ? aliases.get(f.name.toLowerCase()) ?? null : null }));
    return {
      designId: d.id,
      apiClass: c.apiClass,
      highestFieldClass: c.highestFieldClass,
      policy: pols.find((p) => p.class === c.apiClass) ?? null,
      counts: {
        fields: fields.length,
        explicit: fields.filter((f) => f.explicit).length,
        masked: fields.filter((f) => f.masked).length,
        restricted: c.restrictedFields,
        suspects: fields.filter((f) => f.suspect).length,
        unknownTerms: fields.filter((f) => f.unknownTerm).length,
        suggestions: fields.filter((f) => f.suggestedTerm).length,
      },
      fields,
      mask: c.mask,
      review: await dataReviewState(d),
    };
  },

  /** Data flow register (light): fields of approved APIs that carry a term (or look like it) or a class. */
  async exposures(filter: { term?: string; cls?: string }) {
    if (!filter.term && !filter.cls) throw BadRequest('Give a term or a class');
    if (filter.cls && !isDataClass(filter.cls)) throw BadRequest('Unknown class');
    const [terms, designs, aliases] = await Promise.all([
      termIndex(),
      query<DesignRow & { proxies: string[] }>(
        `SELECT d.id, d.title, d.version, d.status, d.spec_json,
                COALESCE((SELECT array_agg(DISTINCT r.config->>'proxyName') FROM dev_requests r WHERE r.design_id = d.id AND r.config ? 'proxyName'), '{}') AS proxies
         FROM api_designs d WHERE d.status IN ('APPROVED','DEPRECATED','SUBMITTED') ORDER BY d.title, d.version`,
      ),
      query<{ name: string; aliases: string[] }>('SELECT name, aliases FROM data_terms WHERE name=$1', [filter.term ?? '']),
    ]);
    const aliasSet = new Set((aliases[0]?.aliases ?? []).map((a) => a.toLowerCase()));
    const rows: any[] = [];
    for (const d of designs) {
      let c;
      try {
        c = classifyApi(d.spec_json, terms);
      } catch {
        continue;
      }
      for (const f of c.fields) {
        const byTerm = filter.term ? f.term === filter.term || (!f.term && aliasSet.has(f.name.toLowerCase())) : true;
        const byClass = filter.cls ? f.effectiveClass === filter.cls && (f.explicit || f.masked) : true;
        if (!byTerm || !byClass) continue;
        rows.push({
          designId: d.id, title: d.title, version: d.version, status: d.status, proxies: d.proxies, operationId: f.operationId, direction: f.direction,
          location: f.location, name: f.name, jsonPath: f.jsonPath ?? null, term: f.term, match: f.term ? 'term' : filter.term ? 'alias' : 'class',
          effectiveClass: f.effectiveClass, masked: f.masked,
        });
      }
    }
    const apis = new Set(rows.map((r) => r.designId));
    return { term: filter.term ?? null, class: filter.cls ?? null, apis: apis.size, fields: rows.length, rows };
  },

  // ---------------------------------------------------------------- coverage
  async coverage() {
    const [terms, pols] = await Promise.all([termIndex(), policies()]);
    const designs = await query<DesignRow & { data_ok: boolean; proxies: string[] }>(
      `SELECT d.id, d.title, d.version, d.status, d.spec_json, d.owner_id, d.submitted_at, d.data_review_required,
              EXISTS (SELECT 1 FROM design_reviews r WHERE r.design_id = d.id AND r.decision = 'DATA_OK') AS data_ok,
              COALESCE((SELECT array_agg(DISTINCT r.config->>'proxyName') FROM dev_requests r WHERE r.design_id = d.id AND r.config ? 'proxyName'), '{}') AS proxies
       FROM api_designs d WHERE d.status IN ('APPROVED','DEPRECATED') ORDER BY d.title, d.version`,
    );
    const apis = designs.map((d) => {
      let c;
      try {
        c = classifyApi(d.spec_json, terms);
      } catch {
        return { designId: d.id, title: d.title, version: d.version, status: d.status, readable: false } as any;
      }
      const classified = isDataClass(d.spec_json?.info?.['x-api-metadata']?.dataClassification);
      const restricted = c.apiClass === 'RESTRICTED' || c.highestFieldClass === 'RESTRICTED';
      return {
        designId: d.id, title: d.title, version: d.version, status: d.status, proxies: d.proxies, readable: true, classified, apiClass: c.apiClass,
        fields: c.fields.length, explicit: c.fields.filter((f) => f.explicit).length, masked: c.fields.filter((f) => f.masked).length,
        suspects: c.fields.filter((f) => f.suspect).length, unknownTerms: c.fields.filter((f) => f.unknownTerm).length,
        restricted, dataApproved: d.data_ok, reviewRequired: dataReviewRequired(c.apiClass, c.highestFieldClass, pols),
      };
    });
    const ok = apis.filter((a) => a.readable);
    const fields = ok.reduce((n, a) => n + a.fields, 0);
    const explicit = ok.reduce((n, a) => n + a.explicit, 0);
    // masking coverage: the masked paths the portal expects now vs. the last successful full deployment per environment
    const expected = environmentFile({ folder: 'x', apis: await registeredApis(terms), policies: pols, meta: { generatedBy: 'coverage' } }).content.debugMask;
    const last = await query<{ environment: string; content: any; created_at: string; status: string; id: string }>(
      `SELECT DISTINCT ON (environment) id, environment, content, created_at, status FROM data_deployments WHERE scope='all' AND status IN ('SUCCEEDED','AWAITING_MANUAL') ORDER BY environment, created_at DESC`,
    );
    const total = maskSize(expected);
    const masking = secEnvironments().map((env) => {
      const dep = last.find((l) => l.environment === env);
      const missing = maskSize(maskMissing(expected, dep?.content?.debugMask ?? null));
      return { environment: env, deploymentId: dep?.id ?? null, deployedAt: dep?.created_at ?? null, status: dep?.status ?? null, expected: total, covered: total - missing, pct: total ? Math.round(((total - missing) / total) * 1000) / 10 : 100 };
    });
    return {
      kpis: {
        apis: ok.length,
        apisClassifiedPct: ok.length ? Math.round((ok.filter((a) => a.classified).length / ok.length) * 1000) / 10 : 100,
        fields,
        fieldsExplicitPct: fields ? Math.round((explicit / fields) * 1000) / 10 : 100,
        suspectedUnmarked: ok.reduce((n, a) => n + a.suspects, 0),
        restrictedWithoutApproval: ok.filter((a) => a.restricted && !a.dataApproved).length,
        maskingCoveragePct: masking.length ? Math.min(...masking.map((m) => m.pct)) : 100,
        terms: terms.size,
        /** PII findings in log scans: scheduled DLP scan of log samples is not built (F3 Advanced) */
        piiLogFindings: null,
      },
      apis,
      masking,
    };
  },

  // ---------------------------------------------------------------- what is live
  async status(env: string) {
    assertEnv(env);
    const expected = await this.buildEnvironment(env, 'status');
    const last = await queryOne<DataDeploymentRow>(`${DEP_SELECT} WHERE d.environment=$1 AND d.scope='all' ORDER BY d.created_at DESC LIMIT 1`, [env]);
    if (isProdFolder(env))
      return { environment: env, production: true, mocked: isMock('apigee'), expected: { apis: expected.apis, masked: expected.masked }, checks: [], lastDeployment: last, note: 'Production is checked after the release-prod job (the portal reads non-production only).' };
    const mask = await apigeeClient.getDebugMask(env).then((m) => ({ m, error: null as string | null })).catch((e) => ({ m: null, error: errText(e) }));
    const kvm = await apigeeClient.listKvmEntries(env, DATA_KVM).then((l) => ({ l, error: null as string | null })).catch((e) => ({ l: null, error: errText(e) }));
    const missing = mask.m ? maskMissing(expected.content.debugMask, mask.m) : null;
    const diff = kvm.l ? entryDiff(expected.content.entries, kvm.l) : null;
    const checks = [
      { key: 'debugMask', ok: missing === null ? null : maskSize(missing) === 0, text: mask.error ?? (missing === null ? 'Apigee is mocked' : maskSize(missing) ? `Debug mask of ${env} misses ${maskSize(missing)} of ${expected.masked} paths / variables – deploy data governance` : `Debug mask of ${env} covers all ${expected.masked} paths / variables`) },
      { key: 'kvm', ok: diff === null ? null : diff.missing.length + diff.stale.length + diff.extra.length === 0, text: kvm.error ?? (diff === null ? 'Apigee is mocked' : diff.missing.length + diff.stale.length + diff.extra.length ? `KVM ${DATA_KVM} differs: ${diff.missing.length} missing, ${diff.stale.length} outdated, ${diff.extra.length} extra – deploy data governance` : `KVM ${DATA_KVM} matches the portal`) },
    ];
    return { environment: env, production: false, mocked: isMock('apigee'), expected: { apis: expected.apis, masked: expected.masked }, missing, kvm: { diff, error: kvm.error }, checks, lastDeployment: last };
  },

  // ---------------------------------------------------------------- files and deployments
  async buildEnvironment(env: string, generatedBy: string, deploymentId?: string) {
    const terms = await termIndex();
    const [apis, pols] = await Promise.all([registeredApis(terms), policies()]);
    return environmentFile({ folder: env, apis, policies: pols, meta: { generatedBy, deploymentId, portalUrl: config.portalBaseUrl } });
  },

  async retentionFile() {
    return retentionFile(await policies());
  },

  async preview(env: string) {
    assertEnv(env);
    const f = await this.buildEnvironment(env, 'preview');
    return {
      environment: env,
      production: isProdFolder(env),
      job: isProdFolder(env) ? releaseJobName('datagov', DATA_ARTIFACT, 'prod') : DATA_JOB,
      files: [f.path, RETENTION_FILE],
      apis: f.apis,
      masked: f.masked,
      content: f.content,
      retention: await this.retentionFile(),
    };
  },

  async createDeployment(input: { environment: string; comment?: string }, user: AuthUser) {
    assertEnv(input.environment);
    const running = await queryOne(`SELECT id FROM data_deployments WHERE environment=$1 AND scope='all' AND status IN ('PENDING','RUNNING')`, [input.environment]);
    if (running) throw InvalidState(`A data governance deployment to ${input.environment} is already running`);
    const id = (await queryOne<{ id: string }>('SELECT gen_random_uuid() AS id'))!.id;
    const f = await this.buildEnvironment(input.environment, `API Developer Portal (${user.email})`, id);
    await query(
      `INSERT INTO data_deployments(id, environment, scope, file_path, content, apis, masked, comment, requested_by) VALUES ($1,$2,'all',$3,$4,$5,$6,$7,$8)`,
      [id, input.environment, f.path, f.content, f.apis, f.masked, input.comment ?? null, user.id],
    );
    const runId = await createRun('DATA_DEPLOYMENT', id, { environment: input.environment });
    startRun(runId);
    await audit(user.id, 'DATA_DEPLOYMENT_REQUESTED', 'data_deployment', id, { environment: input.environment, apis: f.apis.length, masked: f.masked });
    return this.getDeployment(id);
  },

  list: (env?: string) => query<DataDeploymentRow>(`${DEP_SELECT} ${env ? 'WHERE d.environment=$1' : ''} ORDER BY d.created_at DESC LIMIT 50`, env ? [env] : []),

  async getDeployment(id: string) {
    const d = await queryOne<DataDeploymentRow>(`${DEP_SELECT} WHERE d.id=$1`, [id]);
    if (!d) throw NotFound('Data deployment');
    const run: any = d.scope === 'all' ? await latestRunFor(id) : null;
    return { ...d, run, runId: (run?.id as string | undefined) ?? null };
  },

  async retry(id: string, user: AuthUser) {
    const d = await this.getDeployment(id);
    if (d.status !== 'FAILED') throw InvalidState('Only failed deployments can be retried');
    if (!d.runId) throw InvalidState('No run to retry (a registration is retried with its development request)');
    await query(`UPDATE data_deployments SET status='RUNNING', error=NULL WHERE id=$1`, [id]);
    startRun(d.runId);
    await audit(user.id, 'DATA_DEPLOYMENT_RETRIED', 'data_deployment', id);
    return this.getDeployment(id);
  },

  /** Read-back used by the workflows: every masked path / variable and every A.<proxy> entry of the file must be live. */
  async verify(env: string, content: { debugMask: DebugMask; entries: { key: string; value: any }[]; prune: boolean }) {
    if (isProdFolder(env)) return { verified: false, reason: 'production' };
    if (isMock('apigee')) return { verified: false, reason: 'Apigee is mocked' };
    const mask = await apigeeClient.getDebugMask(env);
    const missing = maskMissing(content.debugMask, mask);
    const live = await apigeeClient.listKvmEntries(env, DATA_KVM);
    if (!live) throw new Error(`KVM ${DATA_KVM} not found in ${env}`);
    const d = entryDiff(content.entries, live);
    const problems = [
      ...(['requestJSONPaths', 'responseJSONPaths', 'faultJSONPaths', 'variables'] as const).flatMap((k) => missing[k].map((p) => `${k} ${p} not masked`)),
      ...d.missing.map((k) => `${k} missing`),
      ...d.stale.map((k) => `${k} has another value`),
      ...(content.prune ? d.extra.map((k) => `${k} should have been deleted`) : []),
    ];
    if (problems.length) throw new Error(`Data governance in ${env} is not as deployed: ${problems.slice(0, 10).join('; ')}`);
    return { verified: true, masked: maskSize(content.debugMask), entries: content.entries.length };
  },

  // ---------------------------------------------------------------- development request
  /** A successful full data deployment exists for the environment (the development request then registers its API). */
  async ready(env: string) {
    return !!(await queryOne(`SELECT 1 FROM data_deployments WHERE environment=$1 AND scope='all' AND status='SUCCEEDED' LIMIT 1`, [env]));
  },

  /** Registration file of the API of a development request for the dev environment. */
  async registrationFor(devRequestId: string, proxyName: string) {
    const terms = await termIndex();
    const r = await queryOne<{ design_id: string; title: string; version: string; spec_json: any }>(
      `SELECT d.id AS design_id, d.title, d.version, d.spec_json FROM dev_requests r JOIN api_designs d ON d.id = r.design_id WHERE r.id=$1`,
      [devRequestId],
    );
    if (!r) throw NotFound('Development request');
    const c = classifyApi(r.spec_json, terms);
    const api: RegisteredApi = { proxyName, designId: r.design_id, title: r.title, version: r.version, apiClass: c.apiClass, mask: c.mask };
    const f = registrationFile(config.apigee.devEnv, api, await policies(), { generatedBy: 'API Developer Portal (development request)' });
    return { ...f, file: toFile(f.path, f.content), apiClass: c.apiClass };
  },

  async recordRegistration(input: { devRequestId: string; proxyName: string; path: string; content: any; masked: number; branch: string; commitSha?: string | null; buildUrl: string | null; status: 'SUCCEEDED' | 'FAILED'; readback?: any; error?: string | null; userId: string | null }) {
    await query(
      `INSERT INTO data_deployments(environment, scope, file_path, content, apis, masked, dev_request_id, status, branch, commit_sha, job_name, build_url, readback, error, requested_by, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now())`,
      [config.apigee.devEnv, `proxy:${input.proxyName}`, input.path, input.content, [input.proxyName], input.masked, input.devRequestId, input.status, input.branch, input.commitSha ?? null, DATA_JOB, input.buildUrl, input.readback ?? null, input.error ?? null, input.userId],
    );
  },
};

/** Live KVM entries vs. the file: missing keys, keys with another value, A.* keys not in the file. */
export function entryDiff(expected: { key: string; value: any }[], live: { name: string; value: string }[]) {
  const liveMap = new Map(live.map((e) => [e.name, e.value]));
  const want = new Set(expected.map((e) => e.key));
  const missing: string[] = [];
  const stale: string[] = [];
  for (const e of expected) {
    const raw = liveMap.get(e.key);
    if (raw === undefined) {
      missing.push(e.key);
      continue;
    }
    let v: any = null;
    try {
      v = JSON.parse(raw);
    } catch {
      /* not JSON: stale */
    }
    if (canonical(v) !== canonical(e.value)) stale.push(e.key);
  }
  return { missing, stale, extra: live.map((e) => e.name).filter((k) => k.startsWith('A.') && !want.has(k)) };
}
