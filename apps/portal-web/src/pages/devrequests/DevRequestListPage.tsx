import { Card, Segmented, Table } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { EmptyState } from '../../components/feedback';

const STATUS_LABEL: Record<string, string> = {
  ALL: 'All', ASSIGNED: 'Assigned', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', CHANGES_REQUESTED: 'Changes requested',
  PROVISIONING: 'Provisioning', DEPLOYED_DEV: 'Deployed to dev', FAILED: 'Failed',
};

export default function DevRequestListPage() {
  const [params] = useSearchParams(); // dashboard tiles link here with ?status=
  const [status, setStatus] = useState(params.get('status') ?? 'ALL');
  const { data, isLoading } = useQuery({ queryKey: ['dev-requests', status], queryFn: () => api.devRequests.list(status === 'ALL' ? undefined : status) });
  return (
    <>
      <PageHeader title="Development Requests" subtitle="Approved designs assigned by design governance for implementation on Apigee X" />
      <Card title={isLoading ? 'Requests' : `${data?.length ?? 0} request${data?.length === 1 ? '' : 's'}`} styles={{ title: { whiteSpace: 'normal' } }}>
      <Segmented style={{ marginBottom: 16, maxWidth: '100%', overflowX: 'auto' }} value={status} onChange={(v) => setStatus(v as string)}
        options={['ALL', 'ASSIGNED', 'IN_PROGRESS', 'SUBMITTED', 'CHANGES_REQUESTED', 'PROVISIONING', 'DEPLOYED_DEV', 'FAILED'].map((v) => ({ value: v, label: STATUS_LABEL[v] }))} />
      <Table rowKey="id" size="small" loading={isLoading} dataSource={data} pagination={{ pageSize: 25, hideOnSinglePage: true }}
        locale={{ emptyText: <EmptyState compact title={status === 'ALL' ? 'No development requests yet' : `No requests ${STATUS_LABEL[status].toLowerCase()}`} description="Design governance assigns an approved design to a developer; the request appears here." /> }}
        columns={[
          { title: 'API', dataIndex: 'design_title', render: (t, r) => <Link className="cell-title" to={`/dev-requests/${r.id}`}>{t} v{r.design_version}</Link> },
          { title: 'Proxy', dataIndex: 'proxy_name', responsive: ['md'], render: (n) => <span className="nowrap">{n ?? '–'}</span> },
          { title: 'Developer', dataIndex: 'assignee_name', responsive: ['lg'] },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Due', dataIndex: 'due_date', responsive: ['lg'], render: (d) => <span className="nowrap">{d ?? '–'}</span> },
          { title: 'Updated', dataIndex: 'updated_at', responsive: ['sm'], render: (d) => <span className="nowrap">{fmtDate(d)}</span> },
        ]} />
      </Card>
    </>
  );
}
