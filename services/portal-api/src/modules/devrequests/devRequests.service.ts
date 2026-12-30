import { BadRequest, Forbidden, InvalidState, NotFound } from '../../common/errors';
import { hasRole } from '../../middleware/auth';
import type { AuthUser, DevRequestStatus } from '../../types/domain';
import { devRequestsRepo } from './devRequests.repository';
import { designsRepo } from '../designs/designs.repository';
import { summarizeSpec } from '../designs/specParser';
import { DevRequestConfig, normalizeConfig } from './devRequest.schema';
import { defaultConfigForDesign } from '../generator/flowPlan';
import { generateAll } from '../generator';
import { config } from '../../config';
import { secretService } from '../../integrations/secrets/secret.service';
import { apigeeClient } from '../../integrations/apigee/apigee.client';
import { frameworkSharedFlows } from '../generator/frameworks';
import { patternHints, patternSharedFlows } from '../patterns/patterns.standard';
import { createRun, latestRunFor, startRun } from '../provisioning/engine';
import { notify, notifyRole } from '../notifications/notification.service';
import { trafficService } from '../traffic/traffic.service';
import { requestTrafficProblems } from '../traffic/traffic.request';
import { heavyOperations } from '../traffic/traffic.context';
import { resourceTargets } from '../generator/targets';
import { audit } from '../audit/audit.service';
import { securityService } from '../security/security.service';
import { dataIssues } from '../data/data.service';
import { sqliService } from '../sqli/sqli.service';
import { usesSqli } from '../sqli/sqli.standard';
import { responseSystemIssues } from '../targetresponse/targetresponse.service';

/** Advice on the routing: resources that did not choose their own target endpoint, and APIs without the traffic framework. */
function targetHints(c: DevRequestConfig): string[] {
  const out: string[] = [];
  const inherited = resourceTargets(c).filter((t) => t.inherited).map((t) => t.operationId);
  if (inherited.length && c.resources.filter((r) => r.enabled).length > 1)
    out.push(`Target endpoint: ${inherited.join(', ')} use the default target (${c.target.serverName}${c.target.basePath}) – confirm the target of each resource in Target & KVM.`);
  if (!c.frameworks.traffic && ['API_KEY', 'OAUTH2_CC'].includes(c.security.authType))
    out.push('Traffic: use the traffic framework (F4, sf-traffic-policy-v1) for per-consumer product / proxy / resource quota and spike arrest instead of proxy-wide policies.');
  if (!usesSqli(c)) out.push('SQL injection: the protection is off for this API – switch it on in Traffic & protection when a request value can reach a database.');
  return out;
}

const EDITABLE: DevRequestStatus[] = ['ASSIGNED', 'IN_PROGRESS', 'CHANGES_REQUESTED'];

async function mustGet(id: string) {
  const r = await devRequestsRepo.get(id);
  if (!r) throw NotFound('Development request');
  return r;
}

/**
 * F6: backend authentication credentials go to Secret Manager as soon as the request is saved (draft or submit); the
 * request keeps only the reference. Works on unvalidated drafts.
 */
async function sealPatternCredentials(cfg: any) {
  const proxy = typeof cfg?.proxyName === 'string' && /^[a-z][a-z0-9-]{2,62}$/.test(cfg.proxyName) ? cfg.proxyName : null;
  const creds = cfg?.patterns?.targetAuth?.credentials;
  if (!Array.isArray(creds)) return;
  for (const cred of creds)
    if (cred && typeof cred.value === 'string' && cred.value && typeof cred.key === 'string' && /^[A-Za-z]{2,20}$/.test(cred.key)) {
      if (!proxy) throw BadRequest('Enter the proxy name before the backend credentials');
      cred.secretRef = await secretService.put(`target-auth-${config.apigee.devEnv}-${proxy}-${cred.key}`, cred.value, { pattern: 'sf-target-auth-v1', proxy });
      cred.value = '';
    }
}

export const devRequestsService = {
  list: (user: AuthUser, status?: string) =>
    devRequestsRepo.list({ status, assigneeId: hasRole(user, 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER') ? undefined : user.id }),

  async get(id: string, user: AuthUser) {
    const r = await mustGet(id);
    if (r.assignee_id !== user.id && !hasRole(user, 'REVIEWER', 'APPROVER', 'SECURITY', 'PRODUCT_OWNER')) throw Forbidden();
    const design = await designsRepo.get(r.design_id);
    return { ...r, design: { id: design!.id, title: design!.title, version: design!.version, resources: design!.resources, consumer_type: design!.consumer_type, confluence: design!.confluence, confluence_dev: design!.confluence_dev }, reviews: await devRequestsRepo.reviews(id), provisioning: await latestRunFor(id) };
  },

  /** Pre-filled configuration derived from the approved YAML – the developer only completes what the spec cannot know. */
  async prefill(id: string) {
    const r = await mustGet(id);
    if (r.config) return r.config;
    const design = await designsRepo.get(r.design_id);
    const s = summarizeSpec(design!.spec_json);
    const d = defaultConfigForDesign(s.consumerType);
    return {
      proxyName: `${s.name}-${s.majorVersion}`,
      basePath: s.basePath,
      description: s.title,
      consumerType: s.consumerType,
      // every resource starts on the default target (server + base path from x-backend); the developer confirms or changes it
      resources: s.resources.map((x) => ({
        path: x.path, verb: x.verb, operationId: x.operationId, enabled: true,
        target: { serverName: s.backend?.name ?? `${s.name}-backend`, path: s.backend?.basePath ?? '/' },
      })),
      // F4: quota and spike arrest per consumer through the traffic framework wherever the authentication allows it
      frameworks: { traffic: ['API_KEY', 'OAUTH2_CC'].includes(d.security.authType) },
      security: { ...d.security, scopes: [...new Set(s.resources.flatMap((x) => x.scopes))] },
      traffic: d.traffic,
      cors: d.cors,
      ipAllowlist: d.ipAllowlist,
      threatProtection: d.threatProtection,
      sqlInjection: d.sqlInjection,
      target: {
        ...d.target,
        serverName: s.backend?.name ?? `${s.name}-backend`,
        host: s.backend?.host ?? '',
        port: s.backend?.port ?? 443,
        basePath: s.backend?.basePath ?? '/',
      },
      targetServers: [],
      kvms: [],
      sharedFlows: d.sharedFlows,
      consumers: [],
      product: { name: `${s.name}-${s.majorVersion}-product`, displayName: `${s.title} ${s.majorVersion}`, approvalType: 'manual', environments: [config.apigee.devEnv] },
    };
  },

  /** Save work-in-progress (no strict validation). */
  async saveDraft(id: string, cfg: unknown, user: AuthUser) {
    const r = await mustGet(id);
    if (r.assignee_id !== user.id) throw Forbidden('Only the assigned developer can edit');
    if (!EDITABLE.includes(r.status)) throw InvalidState(`Request in status ${r.status} cannot be edited`);
    await sealPatternCredentials(cfg);
    return devRequestsRepo.saveConfig(id, cfg, r.status === 'CHANGES_REQUESTED' ? 'CHANGES_REQUESTED' : 'IN_PROGRESS');
  },

  /** Full validation (schema + governance rules + consistency with the approved spec). */
  async validate(id: string, cfg: unknown) {
    const r = await mustGet(id);
    const parsed = DevRequestConfig.safeParse(normalizeConfig(cfg));
    if (!parsed.success) return { valid: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
    const design = await designsRepo.get(r.design_id);
    const specOps = new Set((design!.resources as any[]).map((x) => x.operationId));
    const issues = parsed.data.resources.filter((x) => !specOps.has(x.operationId)).map((x) => ({ path: 'resources', message: `Resource ${x.operationId} is not in the approved specification` }));
    if (parsed.data.consumerType !== design!.consumer_type) issues.push({ path: 'consumerType', message: `Consumer type must match the approved design (${design!.consumer_type})` });
    const notDeployed = await apigeeClient.undeployedSharedFlows(frameworkSharedFlows(parsed.data), config.apigee.devEnv).catch((e: Error) => {
      issues.push({ path: 'frameworks', message: `Could not check the framework shared flows in Apigee: ${e.message}` });
      return [] as string[];
    });
    for (const sf of notDeployed) issues.push({ path: 'frameworks', message: `Framework ${sf} is not deployed in ${config.apigee.devEnv}; choose the policy instead or ask the platform team` });
    // F2: the profile must be active, have its IdP for dev, and the security baseline must be deployed to dev
    if (parsed.data.security.profile) issues.push(...(await securityService.profileIssues(parsed.data.security.profile, config.apigee.devEnv)));
    issues.push(...(await sqliService.requestIssues(parsed.data)));
    issues.push(...(await responseSystemIssues(parsed.data)));
    // F3: the class policy of the API's most sensitive data (RESTRICTED: no response cache)
    issues.push(...(await dataIssues(design!.spec_json, parsed.data.sharedFlows, patternSharedFlows(parsed.data))));
    // F4: the captured proxy / resource limits with the framework's own rules (heavy operations from the approved OAS)
    const traffic = requestTrafficProblems(parsed.data, heavyOperations(design!.spec_json));
    issues.push(...traffic.errors.map((message) => ({ path: 'traffic', message })));
    if (!issues.length) {
      try {
        generateAll({ config: parsed.data, specJson: design!.spec_json, env: config.apigee.devEnv, meta: { title: '', version: '', designUrl: '', devHost: '', branch: '' } });
      } catch (e: any) {
        if (!/Secret Manager reference/.test(e.message)) issues.push({ path: '', message: `Artifact generation dry-run failed: ${e.message}` });
      }
    }
    // F6: hand-written equivalents of catalogue patterns (advice for the developer and the reviewer, not blocking)
    const hints = [...patternHints(parsed.data), ...traffic.warnings.map((w) => `Traffic (F4): ${w}`), ...targetHints(parsed.data)];
    return { valid: issues.length === 0, issues, hints, config: parsed.data };
  },

  async submit(id: string, cfg: unknown, user: AuthUser) {
    const r = await mustGet(id);
    if (r.assignee_id !== user.id) throw Forbidden('Only the assigned developer can submit');
    if (!EDITABLE.includes(r.status)) throw InvalidState(`Request in status ${r.status} cannot be submitted`);
    const v = await this.validate(id, cfg);
    if (!v.valid) throw BadRequest('Development request is incomplete or violates governance rules', v.issues);
    const final = v.config!;
    // Move secret KVM values to Secret Manager – plaintext never persisted.
    for (const k of final.kvms)
      for (const e of k.entries)
        if (e.secret && e.value) {
          e.secretRef = await secretService.put(`kvm-${config.apigee.devEnv}-${k.name}-${e.key}`, e.value, { kvm: k.name });
          e.value = '';
        }
    await sealPatternCredentials(final);
    await devRequestsRepo.saveConfig(id, final, 'SUBMITTED');
    await devRequestsRepo.setStatus(id, 'SUBMITTED');
    await audit(user.id, 'DEV_REQUEST_SUBMITTED', 'dev_request', id);
    await notifyRole('REVIEWER', `Development review: ${final.proxyName}`, `${user.name} submitted a development request.`, `/dev-requests/${id}`);
    return mustGet(id);
  },

  async review(id: string, input: { decision: 'APPROVED' | 'CHANGES_REQUESTED'; comments?: string; checklist?: Record<string, boolean> }, user: AuthUser) {
    const r = await mustGet(id);
    if (r.status !== 'SUBMITTED') throw InvalidState('Only submitted requests can be reviewed');
    if (r.assignee_id === user.id) throw Forbidden('Segregation of duties: you cannot review your own request');
    if (input.decision === 'CHANGES_REQUESTED' && !input.comments) throw BadRequest('Comments are mandatory when requesting changes');
    if (input.decision === 'APPROVED' && input.checklist && Object.values(input.checklist).some((v) => !v))
      throw BadRequest('All review checklist items must be confirmed before approval');
    await devRequestsRepo.addReview(id, user.id, input.decision, input.comments, input.checklist);
    await audit(user.id, `DEV_REQUEST_${input.decision}`, 'dev_request', id, { comments: input.comments });
    if (input.decision === 'CHANGES_REQUESTED') {
      await devRequestsRepo.setStatus(id, 'CHANGES_REQUESTED');
      await notify(r.assignee_id, `Changes requested: ${r.config?.proxyName}`, input.comments!, `/dev-requests/${id}`);
      return mustGet(id);
    }
    await devRequestsRepo.setStatus(id, 'APPROVED');
    const runId = await createRun('DEV_REQUEST', id);
    await devRequestsRepo.setStatus(id, 'PROVISIONING');
    startRun(runId);
    await notify(r.assignee_id, `Approved: ${r.config?.proxyName}`, 'Your request was approved. Automated provisioning has started.', `/dev-requests/${id}`);
    // F4: APIs using the traffic framework get draft proxy limits to complete (best effort, never blocks provisioning)
    await trafficService.seedFromDevRequest(id, user.id).catch(() => null);
    return { ...(await mustGet(id)), runId };
  },

  async retry(id: string, user: AuthUser) {
    const r = await mustGet(id);
    if (r.status !== 'FAILED') throw InvalidState('Only failed provisioning can be retried');
    const run = await latestRunFor(id);
    if (!run) throw NotFound('Provisioning run');
    await devRequestsRepo.setStatus(id, 'PROVISIONING');
    await audit(user.id, 'PROVISIONING_RETRY', 'dev_request', id, { runId: run.id });
    startRun(run.id);
    return { runId: run.id };
  },
};
