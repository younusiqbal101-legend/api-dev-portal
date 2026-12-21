import { query } from '../../db/pool';
import type { Role } from '../../types/domain';
import { buildJourney, type Journey, type JourneyFacts, type Person } from './journey.rules';

/**
 * Loads everything the journey graph needs for one design or for all of them, with a handful of bulk queries:
 * designs, design reviews, development requests (+ reviews, provisioning, deployments), publications, onboarding
 * requests (+ approvals) for the API's products, and the audit events that the tables do not keep (each submission,
 * provisioning failures / retries, Confluence publishing).
 */
export async function loadJourneys(designId?: string): Promise<Journey[]> {
  const designs = await query(
    `SELECT id, name, title, version, status, consumer_type, data_classification, data_review_required, owner_id, product_owner_id, created_at, submitted_at,
            approved_at, deprecated_at, deprecated_by, deprecation_reason, sunset_date::text AS sunset_date, retired_at, retired_by
       FROM api_designs ${designId ? 'WHERE id = $1' : ''} ORDER BY updated_at DESC`,
    designId ? [designId] : [],
  );
  if (!designs.length) return [];
  const ids: string[] = designs.map((d) => d.id);

  const [users, reviews, devs, pubs, deployments] = await Promise.all([
    query(`SELECT id, name, roles, active FROM users`),
    query(`SELECT design_id, decision, reviewer_id, comments, created_at FROM design_reviews WHERE design_id = ANY($1) ORDER BY created_at`, [ids]),
    query(`SELECT id, design_id, status, assignee_id, assigned_by, created_at FROM dev_requests WHERE design_id = ANY($1) ORDER BY created_at`, [ids]),
    query(`SELECT id, design_id, status, audience, version, requested_by, created_at, reviewed_by, reviewed_at, review_comments
             FROM api_publications WHERE design_id = ANY($1) ORDER BY created_at`, [ids]),
    query(`SELECT design_id, dev_request_id, environment, revision, proxy_name, product_name, deployed_at FROM api_deployments
            WHERE design_id = ANY($1) ORDER BY deployed_at DESC`, [ids]),
  ]);
  const devIds: string[] = devs.map((r) => r.id);
  const products = [...new Set(deployments.map((p) => p.product_name).filter(Boolean))] as string[];

  const [devReviews, failedSteps, onboardings, events] = await Promise.all([
    devIds.length ? query(`SELECT dev_request_id, decision, reviewer_id, comments, created_at FROM dev_reviews WHERE dev_request_id = ANY($1) ORDER BY created_at`, [devIds]) : [],
    devIds.length ? query(
      `SELECT DISTINCT ON (r.subject_id) r.subject_id, s.title FROM provisioning_runs r JOIN provisioning_steps s ON s.run_id = r.id
        WHERE r.subject_id = ANY($1) AND s.status = 'FAILED' ORDER BY r.subject_id, s.finished_at DESC NULLS LAST`, [devIds]) : [],
    products.length ? query(
      `SELECT id, org_name, app_name, status, requester_id, requested_products, created_at, updated_at FROM onboarding_requests
        WHERE requested_products && $1::text[] ORDER BY created_at`, [products]) : [],
    query(
      `SELECT action, entity_type, entity_id, actor_id, details, created_at FROM audit_log
        WHERE ((entity_type = 'design' AND entity_id = ANY($1::text[]) AND action IN ('DESIGN_SUBMITTED', 'DESIGN_PUBLISHED'))
           OR (entity_type = 'dev_request' AND entity_id = ANY($2::text[])
               AND action IN ('DEV_REQUEST_SUBMITTED', 'PROVISIONING_FAILED', 'PROVISIONING_RETRY', 'PROVISIONING_SUCCEEDED')))
        ORDER BY created_at`,
      [ids, devIds],
    ),
  ]);
  const onbIds: string[] = onboardings.map((o) => o.id);
  const approvals = onbIds.length
    ? await query(`SELECT onboarding_id, step, status, assigned_user_id, decided_by, comments, decided_at FROM onboarding_approvals
                    WHERE onboarding_id = ANY($1) ORDER BY created_at`, [onbIds])
    : [];

  const userById = new Map<string, Person>(users.map((u) => [u.id, { id: u.id, name: u.name }]));
  const person = (uid: string | null | undefined): Person | null => (uid ? userById.get(uid) ?? { id: uid, name: 'Unknown user' } : null);
  const must = (uid: string) => person(uid)!;
  const roleHolders: Partial<Record<Role, Person[]>> = {};
  for (const u of users.filter((x) => x.active))
    for (const r of u.roles as Role[]) (roleHolders[r] ??= []).push({ id: u.id, name: u.name });
  const iso = (t: Date | string | null) => (t ? new Date(t).toISOString() : null);
  const isoMust = (t: Date | string) => new Date(t).toISOString();
  const group = <T extends Record<string, any>>(rows: T[], key: string) => {
    const m = new Map<string, T[]>();
    for (const r of rows) { const k = String(r[key]); (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
    return m;
  };
  const reviewsBy = group(reviews, 'design_id');
  const devsBy = group(devs, 'design_id');
  const pubsBy = group(pubs, 'design_id');
  const depsBy = group(deployments, 'design_id');
  const devReviewsBy = group(devReviews, 'dev_request_id');
  const approvalsBy = group(approvals, 'onboarding_id');
  const failedBy = new Map<string, string>(failedSteps.map((s: any) => [s.subject_id, s.title]));
  const eventsBy = group(events, 'entity_id');

  return designs.map((d) => {
    const designEvents = eventsBy.get(d.id) ?? [];
    const myProducts = new Set((depsBy.get(d.id) ?? []).map((p) => p.product_name).filter(Boolean));
    const facts: JourneyFacts = {
      design: {
        id: d.id, name: d.name, title: d.title, version: d.version, status: d.status, consumer_type: d.consumer_type,
        data_classification: d.data_classification, data_review_required: !!d.data_review_required, owner: must(d.owner_id), productOwner: person(d.product_owner_id),
        created_at: isoMust(d.created_at), submitted_at: iso(d.submitted_at), approved_at: iso(d.approved_at),
        deprecated_at: iso(d.deprecated_at), deprecated_by: person(d.deprecated_by), deprecation_reason: d.deprecation_reason,
        sunset_date: d.sunset_date, retired_at: iso(d.retired_at), retired_by: person(d.retired_by),
      },
      submissions: designEvents.filter((e) => e.action === 'DESIGN_SUBMITTED').map((e) => ({ at: isoMust(e.created_at), actor: person(e.actor_id) })),
      confluencePublished: designEvents
        .filter((e) => e.action === 'DESIGN_PUBLISHED' && (e.details?.targets ?? []).includes('CONFLUENCE'))
        .map((e) => ({ at: isoMust(e.created_at), actor: person(e.actor_id) })),
      designReviews: (reviewsBy.get(d.id) ?? []).map((r) => ({ decision: r.decision, reviewer: must(r.reviewer_id), comments: r.comments, at: isoMust(r.created_at) })),
      devRequests: (devsBy.get(d.id) ?? []).map((r) => {
        const ev = eventsBy.get(r.id) ?? [];
        return {
          id: r.id, status: r.status, assignee: must(r.assignee_id), assignedBy: must(r.assigned_by), created_at: isoMust(r.created_at),
          submissions: ev.filter((e) => e.action === 'DEV_REQUEST_SUBMITTED').map((e) => ({ at: isoMust(e.created_at), actor: person(e.actor_id) })),
          reviews: (devReviewsBy.get(r.id) ?? []).map((v) => ({ decision: v.decision, reviewer: must(v.reviewer_id), comments: v.comments, at: isoMust(v.created_at) })),
          provisioning: ev
            .filter((e) => e.action.startsWith('PROVISIONING_'))
            .map((e) => ({ kind: e.action.replace('PROVISIONING_', '') as 'FAILED' | 'SUCCEEDED' | 'RETRY', at: isoMust(e.created_at), actor: person(e.actor_id),
              detail: typeof e.details?.error === 'string' ? e.details.error.slice(0, 300) : null })),
          failedStep: failedBy.get(r.id) ?? null,
          deployments: (depsBy.get(d.id) ?? []).filter((p) => p.dev_request_id === r.id)
            .map((p) => ({ environment: p.environment, revision: p.revision, proxy_name: p.proxy_name, deployed_at: isoMust(p.deployed_at) })),
        };
      }),
      publications: (pubsBy.get(d.id) ?? []).map((p) => ({
        id: p.id, status: p.status, audience: p.audience, version: p.version, requestedBy: must(p.requested_by), created_at: isoMust(p.created_at),
        reviewedBy: person(p.reviewed_by), reviewed_at: iso(p.reviewed_at), review_comments: p.review_comments,
      })),
      onboardings: onboardings
        .filter((o) => (o.requested_products as string[]).some((x) => myProducts.has(x)))
        .map((o) => ({
          id: o.id, org_name: o.org_name, app_name: o.app_name, status: o.status, requester: must(o.requester_id),
          created_at: isoMust(o.created_at), updated_at: isoMust(o.updated_at),
          approvals: (approvalsBy.get(o.id) ?? []).map((a) => ({
            step: a.step, status: a.status, assigned: person(a.assigned_user_id), decidedBy: person(a.decided_by), comments: a.comments, decided_at: iso(a.decided_at),
          })),
        })),
      roleHolders,
    };
    return buildJourney(facts);
  });
}
