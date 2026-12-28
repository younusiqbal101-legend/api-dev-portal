import { useState } from 'react';
import { Card, Segmented, Table, Tag } from 'antd';
import { useScreen } from '../../layout/shellTheme';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate } from '../../components/common';
import { LinkButton } from '../../components/ui';

export default function OnboardingListPage() {
  const { data, isLoading } = useQuery({ queryKey: ['onboarding'], queryFn: api.onboarding.list });
  const [status, setStatus] = useState('ALL');
  const { phone } = useScreen();
  const rows: any[] = data ?? [];
  /* Status filter with counts, from the statuses present (as on the other request lists) */
  const counts = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
  const filter = (
    <Segmented size="small" value={status} onChange={(v) => setStatus(String(v))}
      options={[{ value: 'ALL', label: `All (${rows.length})` }, ...Object.entries(counts).map(([s, n]) => ({ value: s, label: `${s.replace(/_/g, ' ').toLowerCase()} (${n})` }))]} />
  );
  const shown = status === 'ALL' ? rows : rows.filter((r) => r.status === status);
  return (
    <>
      <PageHeader title="Consumer onboarding" subtitle="Automated onboarding: request → security approval → credentials, no manual Apigee work"
        extra={<LinkButton type="primary" icon={<PlusOutlined />} to={'/onboarding/new'}>New onboarding request</LinkButton>} />
      <Card size="small" title={rows.length === 1 ? '1 request' : `${rows.length} requests`} extra={!phone && filter}>
      {phone && <div style={{ marginBottom: 12 }}>{filter}</div>}
      <Table size="small" rowKey="id" loading={isLoading} dataSource={shown} pagination={{ pageSize: 25, hideOnSinglePage: true }}
        columns={[
          { title: 'Organisation', dataIndex: 'org_name', render: (t, r) => <Link to={`/onboarding/${r.id}`}>{t}</Link> },
          { title: 'App', dataIndex: 'app_name', responsive: ['sm'] },
          { title: 'Type', dataIndex: 'consumer_type', responsive: ['md'], render: (t) => <ConsumerTypeTag type={t} /> },
          { title: 'APIs', dataIndex: 'requested_products', responsive: ['lg'], render: (p: string[]) => p.map((x) => <Tag key={x}>{x}</Tag>) },
          { title: 'Environment', dataIndex: 'environment', responsive: ['md'] },
          { title: 'Status', dataIndex: 'status', render: (s, r: any) => <><StatusTag status={s} />{r.status === 'SUBMITTED' && r.pending_steps?.length > 0 && <div><small>waiting for {r.pending_steps.map((p: string) => ({"PRODUCT_OWNER":"product owner","SECURITY":"Security","GOVERNANCE":"Security / approver"} as Record<string, string>)[p] ?? p).join(', ')}</small></div>}{r.awaiting_me && <Tag color="gold">your approval</Tag>}</> },
          { title: 'Created', dataIndex: 'created_at', responsive: ['sm'], render: (d: string) => <span className="nowrap">{fmtDate(d)}</span> },
        ]} />
      </Card>
    </>
  );
}
