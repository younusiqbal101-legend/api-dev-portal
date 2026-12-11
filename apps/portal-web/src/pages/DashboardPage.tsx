import { Card, Col, List, Row, Statistic, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../components/common';

/** Role-aware landing page: shows the work waiting for the current user. */
export default function DashboardPage() {
  const { user, hasRole } = useAuth();
  const designs = useQuery({ queryKey: ['designs', 'dash'], queryFn: () => api.designs.list({}), enabled: hasRole('DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER') });
  const devReqs = useQuery({ queryKey: ['dev-requests', 'dash'], queryFn: () => api.devRequests.list(), enabled: hasRole('DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER') });
  const onboarding = useQuery({ queryKey: ['onboarding', 'dash'], queryFn: api.onboarding.list });
  const catalog = useQuery({ queryKey: ['catalog', 'dash'], queryFn: () => api.catalog.list() });
  const changeReqs = useQuery({ queryKey: ['consumer-requests', 'dash'], queryFn: api.consumerRequests.list });
  const notif = useQuery({ queryKey: ['notifications'], queryFn: api.notifications.list });

  const count = (arr: any[] | undefined, status: string) => arr?.filter((x) => x.status === status).length ?? 0;
  const tasks: { title: string; link: string; status: string; date: string }[] = [];
  if (hasRole('APPROVER')) designs.data?.filter((d) => d.status === 'SUBMITTED').forEach((d) => tasks.push({ title: `Review design: ${d.title} v${d.version}`, link: `/designs/${d.id}`, status: d.status, date: d.updated_at }));
  if (hasRole('DESIGNER')) designs.data?.filter((d) => d.status === 'CHANGES_REQUESTED' && d.owner_name === user?.name).forEach((d) => tasks.push({ title: `Rework design: ${d.title}`, link: `/designs/${d.id}`, status: d.status, date: d.updated_at }));
  if (hasRole('REVIEWER')) devReqs.data?.filter((r) => r.status === 'SUBMITTED').forEach((r) => tasks.push({ title: `Review development: ${r.proxy_name ?? r.design_title}`, link: `/dev-requests/${r.id}`, status: r.status, date: r.updated_at }));
  if (hasRole('DEVELOPER')) devReqs.data?.filter((r) => ['ASSIGNED', 'IN_PROGRESS', 'CHANGES_REQUESTED', 'FAILED'].includes(r.status)).forEach((r) => tasks.push({ title: `Develop: ${r.design_title} v${r.design_version}`, link: `/dev-requests/${r.id}`, status: r.status, date: r.updated_at }));
  if (hasRole('SECURITY')) designs.data?.filter((d) => d.security_review_pending).forEach((d) => tasks.push({ title: `Security review: ${d.title} v${d.version}`, link: `/designs/${d.id}`, status: d.status, date: d.updated_at }));
  // onboarding: the approval step waiting for this user (Security, product owner or design approver)
  onboarding.data?.filter((o) => o.awaiting_me).forEach((o) => tasks.push({ title: `Approve onboarding: ${o.org_name}`, link: `/onboarding/${o.id}`, status: o.status, date: o.created_at }));
  // quota requests (product owner) and certificate renewals (Security); the consumer finishes a renewal in its overlap
  changeReqs.data?.filter((r) => r.awaiting_me).forEach((r) => tasks.push({ title: `Approve ${r.kind === 'QUOTA' ? 'quota' : 'certificate renewal'}: ${r.app_name}`, link: `/consumer-requests/${r.id}`, status: r.status, date: r.created_at }));
  changeReqs.data?.filter((r) => r.mine && r.status === 'OVERLAP').forEach((r) => tasks.push({ title: `Switch to the new certificate, then finish: ${r.app_name}`, link: `/consumer-requests/${r.id}`, status: r.status, date: r.created_at }));

  return (
    <>
      <PageHeader title={`Welcome, ${user?.name}`} subtitle="Your API governance workspace" />
      <Row gutter={16}>
        <Col span={6}><Card><Statistic title="APIs in catalog" value={catalog.data?.length ?? 0} /></Card></Col>
        <Col span={6}><Card><Statistic title="Designs awaiting review" value={count(designs.data, 'SUBMITTED')} /></Card></Col>
        <Col span={6}><Card><Statistic title="Dev requests in review" value={count(devReqs.data, 'SUBMITTED')} /></Card></Col>
        <Col span={6}><Card><Statistic title="Deployed to dev" value={count(devReqs.data, 'DEPLOYED_DEV')} /></Card></Col>
      </Row>
      <Row gutter={16} style={{ marginTop: 16 }}>
        <Col span={14}>
          <Card title="My work queue">
            <List dataSource={tasks} locale={{ emptyText: 'Nothing waiting for you' }}
              renderItem={(t) => (
                <List.Item extra={<StatusTag status={t.status} />}>
                  <List.Item.Meta title={<Link to={t.link}>{t.title}</Link>} description={fmtDate(t.date)} />
                </List.Item>
              )} />
          </Card>
        </Col>
        <Col span={10}>
          <Card title="Recent notifications" extra={<Link to="/notifications">All</Link>}>
            <List size="small" dataSource={notif.data?.items.slice(0, 8) ?? []}
              renderItem={(n: any) => (
                <List.Item>
                  <List.Item.Meta title={n.link ? <Link to={n.link}>{n.title}</Link> : n.title}
                    description={<Typography.Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(n.created_at)}</Typography.Text>} />
                </List.Item>
              )} />
          </Card>
        </Col>
      </Row>
    </>
  );
}
