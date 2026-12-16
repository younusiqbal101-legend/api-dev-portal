import { Segmented, Table } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';

export default function DevRequestListPage() {
  const [params] = useSearchParams(); // dashboard tiles link here with ?status=
  const [status, setStatus] = useState(params.get('status') ?? 'ALL');
  const { data, isLoading } = useQuery({ queryKey: ['dev-requests', status], queryFn: () => api.devRequests.list(status === 'ALL' ? undefined : status) });
  return (
    <>
      <PageHeader title="Development Requests" subtitle="Approved designs assigned by design governance for implementation on Apigee X" />
      <Segmented style={{ marginBottom: 16 }} value={status} onChange={(v) => setStatus(v as string)}
        options={['ALL', 'ASSIGNED', 'IN_PROGRESS', 'SUBMITTED', 'CHANGES_REQUESTED', 'PROVISIONING', 'DEPLOYED_DEV', 'FAILED']} />
      <Table rowKey="id" loading={isLoading} dataSource={data}
        columns={[
          { title: 'API', dataIndex: 'design_title', render: (t, r) => <Link className="cell-title" to={`/dev-requests/${r.id}`}>{t} v{r.design_version}</Link> },
          { title: 'Proxy', dataIndex: 'proxy_name', render: (n) => <span className="nowrap">{n ?? '–'}</span> },
          { title: 'Developer', dataIndex: 'assignee_name' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Due', dataIndex: 'due_date', render: (d) => d ?? '–' },
          { title: 'Updated', dataIndex: 'updated_at', render: fmtDate },
        ]} />
    </>
  );
}
