import { Avatar, Card, Col, Flex, List, Row, Statistic, theme, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AppWindow, BellOff, CircleCheck, Code, FilePlus2, Library, ListChecks, Rocket, Sparkles, Upload, UserPlus, type LucideIcon,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../components/common';
import { EmptyState, ListSkeleton } from '../components/feedback';
import type { Role } from '../types';
import { useScreen } from '../layout/shellTheme';

interface QuickAction { title: string; text: string; to: string; icon: LucideIcon; roles?: Role[] }

/** Role-specific actions first, then the ones everybody can use; the first four are shown. */
const ACTIONS: QuickAction[] = [
  { title: 'Design a new API', text: 'Upload or write an OpenAPI YAML; it is checked against the guidelines as you type.', to: '/designs/new', icon: FilePlus2, roles: ['DESIGNER'] },
  { title: 'Generate YAML from a document', text: 'Turn a requirement document into a governed OpenAPI draft.', to: '/yaml-generator/new', icon: Sparkles, roles: ['DESIGNER'] },
  { title: 'Review designs', text: 'Designs submitted and waiting for a decision.', to: '/designs?status=SUBMITTED', icon: ListChecks, roles: ['APPROVER', 'SECURITY', 'DATA'] },
  { title: 'Design standards & waivers', text: 'Standards library, naming registry, rule waivers and design KPIs.', to: '/design-governance', icon: ListChecks, roles: ['ARCHITECT'] },
  { title: 'API inventory & versions', text: 'Every API version with its lifecycle state, owner, consumers and breaking-change check; planned APIs and deprecations.', to: '/inventory', icon: ListChecks, roles: ['PRODUCT_OWNER', 'ARCHITECT', 'OPS'] },
  { title: 'Testing & Quality', text: 'Generated contract tests, test runs per environment, business scenarios and the defect register.', to: '/testing', icon: ListChecks, roles: ['TESTER', 'DEVELOPER', 'PRODUCT_OWNER'] },
  { title: 'Mediation patterns', text: 'Approved shared flows: backend authentication, response cache, idempotency, and proposals.', to: '/patterns', icon: ListChecks, roles: ['DEVELOPER', 'ARCHITECT'] },
  { title: 'Field catalogue', text: 'Business terms, their data class and where they are exposed.', to: '/data/catalogue', icon: ListChecks, roles: ['DATA'] },
  { title: 'Review development', text: 'Development requests waiting for your checklist and decision.', to: '/dev-requests?status=SUBMITTED', icon: ListChecks, roles: ['REVIEWER'] },
  { title: 'My development requests', text: 'Configure, validate and submit the APIs assigned to you.', to: '/dev-requests', icon: Code, roles: ['DEVELOPER'] },
  { title: 'Publish APIs', text: 'Choose which specifications developers can find in the catalog.', to: '/publishing', icon: Upload, roles: ['PUBLISHER'] },
  { title: 'Browse the API catalog', text: 'Find APIs by name, domain or capability and read their specifications.', to: '/catalog', icon: Library },
  { title: 'Request API access', text: 'Register your app and get credentials for the APIs you need.', to: '/onboarding/new', icon: UserPlus },
  { title: 'Open the sandbox', text: 'Your credentials and a console to try APIs against the sandbox.', to: '/my-apps', icon: AppWindow },
];

/** Role-aware landing page: quick actions, key numbers (each opens the matching list) and the work waiting for the user. */
export default function DashboardPage() {
  const { token } = theme.useToken();
  const { user, hasRole } = useAuth();
  const designs = useQuery({ queryKey: ['designs', 'dash'], queryFn: () => api.designs.list({}), enabled: hasRole('DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DATA') });
  const devReqs = useQuery({ queryKey: ['dev-requests', 'dash'], queryFn: () => api.devRequests.list(), enabled: hasRole('DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER') });
  const onboarding = useQuery({ queryKey: ['onboarding', 'dash'], queryFn: api.onboarding.list });
  const catalog = useQuery({ queryKey: ['catalog', 'dash'], queryFn: () => api.catalog.list() });
  const changeReqs = useQuery({ queryKey: ['consumer-requests', 'dash'], queryFn: api.consumerRequests.list });
  // F1: rule waivers waiting for the role that owns the rule (never the requester)
  const waivers = useQuery({ queryKey: ['design-gov-waivers', 'REQUESTED', ''], queryFn: () => api.designGov.waivers({ status: 'REQUESTED' }), enabled: hasRole('ARCHITECT', 'SECURITY', 'DATA') });
  // F9: scenarios waiting for the product owner; fixed defects waiting for the tester; failed runs
  const scenarioReqs = useQuery({ queryKey: ['testing-scenarios', 'dash'], queryFn: () => api.testing.scenarios({ status: 'SUBMITTED' }), enabled: hasRole('PRODUCT_OWNER') });
  const fixedDefects = useQuery({ queryKey: ['testing-defects', 'dash'], queryFn: () => api.testing.defects({ status: 'FIXED' }), enabled: hasRole('TESTER') });
  const failedRuns = useQuery({ queryKey: ['testing-apis', 'dash'], queryFn: api.testing.apis, enabled: hasRole('TESTER') });
  // F10: retirement tasks for OPS / DATA; deprecated APIs past their sunset date for their product owner
  const lcTasks = useQuery({ queryKey: ['lc-tasks', 'OPEN'], queryFn: () => api.lifecycle.tasks('OPEN'), enabled: hasRole('OPS', 'DATA') });
  const lcInventory = useQuery({ queryKey: ['lc-inventory'], queryFn: api.lifecycle.inventory, enabled: hasRole('PRODUCT_OWNER') });
  // F6: pattern proposals waiting for ARCHITECT, sign-offs waiting for SECURITY / DATA
  const patternReqs = useQuery({ queryKey: ['pattern-requests', 'dash'], queryFn: () => api.patterns.requests(), enabled: hasRole('ARCHITECT', 'SECURITY', 'DATA') });
  const notif = useQuery({ queryKey: ['notifications'], queryFn: api.notifications.list });

  const count = (arr: any[] | undefined, status: string) => arr?.filter((x) => x.status === status).length ?? 0;
  const tasks: { title: string; link: string; status: string; date: string }[] = [];
  if (hasRole('APPROVER')) designs.data?.filter((d) => d.status === 'SUBMITTED').forEach((d) => tasks.push({ title: `Review design: ${d.title} v${d.version}`, link: `/designs/${d.id}`, status: d.status, date: d.updated_at }));
  if (hasRole('DESIGNER')) designs.data?.filter((d) => d.status === 'CHANGES_REQUESTED' && d.owner_name === user?.name).forEach((d) => tasks.push({ title: `Rework design: ${d.title}`, link: `/designs/${d.id}`, status: d.status, date: d.updated_at }));
  if (hasRole('REVIEWER')) devReqs.data?.filter((r) => r.status === 'SUBMITTED').forEach((r) => tasks.push({ title: `Review development: ${r.proxy_name ?? r.design_title}`, link: `/dev-requests/${r.id}`, status: r.status, date: r.updated_at }));
  if (hasRole('DEVELOPER')) devReqs.data?.filter((r) => ['ASSIGNED', 'IN_PROGRESS', 'CHANGES_REQUESTED', 'FAILED'].includes(r.status)).forEach((r) => tasks.push({ title: `Develop: ${r.design_title} v${r.design_version}`, link: `/dev-requests/${r.id}`, status: r.status, date: r.updated_at }));
  if (hasRole('SECURITY')) designs.data?.filter((d) => d.security_review_pending).forEach((d) => tasks.push({ title: `Security review: ${d.title} v${d.version}`, link: `/designs/${d.id}`, status: d.status, date: d.updated_at }));
  scenarioReqs.data?.filter((s) => s.created_by !== user?.id)
    .forEach((s) => tasks.push({ title: `Accept scenario: ${s.title} (${s.proxy_name})`, link: `/testing?tab=scenarios&scenario=${s.id}`, status: s.status, date: s.updated_at }));
  fixedDefects.data?.filter((x) => x.fixed_by !== user?.id)
    .forEach((x) => tasks.push({ title: `Verify fixed defect: ${x.title}`, link: `/testing?tab=defects&defect=${x.id}`, status: x.status, date: x.fixed_at ?? x.created_at }));
  failedRuns.data?.forEach((a) => a.latestRuns.filter((r) => r.result === 'fail')
    .forEach((r) => tasks.push({ title: `API tests failed: ${a.proxy} in ${r.environment}`, link: `/testing?tab=runs&proxy=${a.proxy}`, status: 'FAILED', date: r.ranAt })));
  lcTasks.data?.filter((t) => hasRole(t.role))
    .forEach((t) => tasks.push({ title: t.title, link: `/inventory?tab=tasks`, status: t.status, date: t.created_at }));
  lcInventory.data?.apis.filter((a) => a.pastSunset && a.productOwner?.id === user?.id)
    .forEach((a) => tasks.push({ title: `Past sunset – retire: ${a.title} v${a.version} (${a.consumers} consumer(s) left)`, link: `/designs/${a.designId}`, status: 'DEPRECATED', date: a.sunsetDate ?? '' }));
  patternReqs.data?.filter((r) => r.requested_by !== user?.id && (
    (r.status === 'REQUESTED' && hasRole('ARCHITECT'))
    || (r.status === 'ACCEPTED' && ((r.touches_credentials && !r.security_signoff_at && hasRole('SECURITY')) || (r.touches_data && !r.data_signoff_at && hasRole('DATA'))))))
    .forEach((r) => tasks.push({ title: `Pattern ${r.status === 'REQUESTED' ? 'proposal' : 'sign-off'}: ${r.name}`, link: `/patterns?tab=requests&request=${r.id}`, status: r.status, date: r.created_at }));
  waivers.data?.filter((w) => hasRole(w.owner_role) && w.requested_by !== user?.id)
    .forEach((w) => tasks.push({ title: `Rule waiver: ${w.rule_id} on ${w.api_name}`, link: `/design-governance?tab=waivers&waiver=${w.id}`, status: w.status, date: w.created_at }));
  if (hasRole('DATA')) designs.data?.filter((d) => d.data_review_pending).forEach((d) => tasks.push({ title: `Data review: ${d.title} v${d.version}`, link: `/designs/${d.id}?tab=data`, status: d.status, date: d.updated_at }));
  // onboarding: the approval step waiting for this user (Security, product owner or design approver)
  onboarding.data?.filter((o) => o.awaiting_me).forEach((o) => tasks.push({ title: `Approve onboarding: ${o.org_name}`, link: `/onboarding/${o.id}`, status: o.status, date: o.created_at }));
  // quota requests (product owner) and certificate renewals (Security); the consumer finishes a renewal in its overlap
  changeReqs.data?.filter((r) => r.awaiting_me).forEach((r) => tasks.push({ title: `Approve ${r.kind === 'QUOTA' ? 'quota' : 'certificate renewal'}: ${r.app_name}`, link: `/consumer-requests/${r.id}`, status: r.status, date: r.created_at }));
  changeReqs.data?.filter((r) => r.mine && r.status === 'OVERLAP').forEach((r) => tasks.push({ title: `Switch to the new certificate, then finish: ${r.app_name}`, link: `/consumer-requests/${r.id}`, status: r.status, date: r.created_at }));
  const tasksLoading = designs.isLoading || devReqs.isLoading || onboarding.isLoading || changeReqs.isLoading;

  const actions = ACTIONS.filter((a) => !a.roles || hasRole(...a.roles)).slice(0, 4);
  const canDesigns = hasRole('DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DATA');
  const canDev = hasRole('DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER');
  const { phone } = useScreen();
  const tiles = [
    { label: 'APIs in catalog', value: catalog.data?.length, loading: catalog.isLoading, to: '/catalog', show: true, icon: Library, waiting: false },
    { label: 'Designs awaiting review', value: count(designs.data, 'SUBMITTED'), loading: designs.isLoading, to: '/designs?status=SUBMITTED', show: canDesigns, icon: ListChecks, waiting: true },
    { label: 'Dev requests in review', value: count(devReqs.data, 'SUBMITTED'), loading: devReqs.isLoading, to: '/dev-requests?status=SUBMITTED', show: canDev, icon: Code, waiting: true },
    { label: 'Deployed to dev', value: count(devReqs.data, 'DEPLOYED_DEV'), loading: devReqs.isLoading, to: '/dev-requests?status=DEPLOYED_DEV', show: canDev, icon: Rocket, waiting: false },
  ].filter((t) => t.show);

  return (
    <>
      <PageHeader title={`Welcome, ${user?.name}`} subtitle="Choose what you want to do, or pick up the work waiting for you" />

      <Row gutter={[16, 16]} role="region" aria-label="Quick actions" style={{ marginBottom: 16 }}>
        {actions.map((a) => (
          <Col key={a.to} xs={24} sm={12} lg={8} xxl={6}>
            <Link to={a.to}>
              <Card hoverable size="small" style={{ height: '100%' }}>
                <Flex vertical gap={6}>
                  <Avatar shape="square" size={40} icon={<a.icon size={22} />} aria-hidden
                    style={{ marginBottom: 6, borderRadius: token.borderRadiusLG, background: token.colorPrimaryBg, color: token.colorPrimary }} />
                  <Typography.Text strong style={{ fontSize: token.fontSizeLG - 1 }}>{a.title}</Typography.Text>
                  <Typography.Text type="secondary">{a.text}</Typography.Text>
                </Flex>
              </Card>
            </Link>
          </Col>
        ))}
      </Row>

      <Row gutter={[16, 16]}>
        {tiles.map((t) => (
          <Col xs={12} lg={24 / tiles.length} key={t.label}>
            <Link to={t.to} aria-label={`${t.label}: ${t.value ?? 0}, open the list`}>
              <Card hoverable size="small" style={{ height: '100%' }}>
                <Flex align="center" gap={12}>
                  {!phone && <Avatar shape="square" size={36} icon={<t.icon size={18} />} aria-hidden
                    style={{ flex: 'none', borderRadius: token.borderRadiusLG, background: token.colorFillTertiary, color: token.colorTextSecondary }} />}
                  <Statistic title={t.label} value={t.value ?? 0} loading={t.loading}
                    valueStyle={t.waiting && (t.value ?? 0) > 0 ? { color: token.colorWarningText } : undefined} />
                </Flex>
              </Card>
            </Link>
          </Col>
        ))}
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={14}>
          <Card title="My work queue">
            {tasksLoading ? <ListSkeleton /> : tasks.length === 0 ? (
              <EmptyState icon={CircleCheck} title="Nothing waiting for you"
                description="Reviews, approvals and development work assigned to you appear here as soon as they arrive."
                action={<Link to="/catalog">Browse the API catalog</Link>} />
            ) : (
              <List dataSource={tasks}
                renderItem={(t) => (
                  <List.Item extra={<StatusTag status={t.status} />}>
                    <List.Item.Meta title={<Link to={t.link}>{t.title}</Link>} description={fmtDate(t.date)} />
                  </List.Item>
                )} />
            )}
          </Card>
        </Col>
        <Col xs={24} xl={10}>
          <Card title="Recent notifications" extra={<Link to="/notifications">View all</Link>}>
            {notif.isLoading ? <ListSkeleton rows={3} /> : !notif.data?.items.length ? (
              <EmptyState icon={BellOff} title="You're all caught up"
                description="Decisions on your designs and requests, new tasks and credential updates appear here (and by email)." />
            ) : (
              <List size="small" dataSource={notif.data.items.slice(0, 8)}
                renderItem={(n: any) => (
                  <List.Item>
                    <List.Item.Meta title={n.link ? <Link to={n.link}>{n.title}</Link> : n.title}
                      description={<Typography.Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(n.created_at)}</Typography.Text>} />
                  </List.Item>
                )} />
            )}
          </Card>
        </Col>
      </Row>
    </>
  );
}
