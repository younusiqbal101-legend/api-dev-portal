import { Button, Table, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate } from '../../components/common';

export default function OnboardingListPage() {
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['onboarding'], queryFn: api.onboarding.list });
  return (
    <>
      <PageHeader title="Consumer onboarding" subtitle="Automated onboarding: request → security approval → credentials, no manual Apigee work"
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => nav('/onboarding/new')}>New onboarding request</Button>} />
      <Table rowKey="id" loading={isLoading} dataSource={data}
        columns={[
          { title: 'Organisation', dataIndex: 'org_name', render: (t, r) => <Link to={`/onboarding/${r.id}`}>{t}</Link> },
          { title: 'App', dataIndex: 'app_name' },
          { title: 'Type', dataIndex: 'consumer_type', render: (t) => <ConsumerTypeTag type={t} /> },
          { title: 'APIs', dataIndex: 'requested_products', render: (p: string[]) => p.map((x) => <Tag key={x}>{x}</Tag>) },
          { title: 'Environment', dataIndex: 'environment' },
          { title: 'Status', dataIndex: 'status', render: (s, r: any) => <><StatusTag status={s} />{r.status === 'SUBMITTED' && r.pending_steps?.length > 0 && <div><small>waiting for {r.pending_steps.map((p: string) => ({"PRODUCT_OWNER":"product owner","SECURITY":"Security","GOVERNANCE":"Security / approver"} as Record<string, string>)[p] ?? p).join(', ')}</small></div>}{r.awaiting_me && <Tag color="gold">your approval</Tag>}</> },
          { title: 'Created', dataIndex: 'created_at', render: fmtDate },
        ]} />
    </>
  );
}
