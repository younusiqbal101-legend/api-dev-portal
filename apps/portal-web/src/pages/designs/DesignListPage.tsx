import { Card, Input, Segmented, Table, Flex } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate } from '../../components/common';
import { LinkButton } from '../../components/ui';

const STATUSES = [['ALL', 'All'], ['DRAFT', 'Draft'], ['SUBMITTED', 'Submitted'], ['CHANGES_REQUESTED', 'Changes requested'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']];

export default function DesignListPage() {
  const { hasRole } = useAuth();
  const [params] = useSearchParams(); // dashboard tiles link here with ?status=
  const [status, setStatus] = useState<string>(params.get('status') ?? 'ALL');
  const [q, setQ] = useState<string>();
  const [mine, setMine] = useState(hasRole('DESIGNER') && !hasRole('APPROVER'));
  const { data, isLoading } = useQuery({
    queryKey: ['designs', status, q, mine],
    queryFn: () => api.designs.list({ status: status === 'ALL' ? undefined : status, q, mine }),
  });

  return (
    <>
      <PageHeader
        title="API Designs"
        subtitle="API-first: every API starts as a governed OpenAPI specification"
        extra={hasRole('DESIGNER') && <LinkButton type="primary" icon={<PlusOutlined />} to={'/designs/new'}>New design</LinkButton>}
      />
      <Card title={isLoading ? 'Designs' : `${data?.length ?? 0} design${data?.length === 1 ? '' : 's'}`} styles={{ title: { whiteSpace: 'normal' } }}>
      <Flex wrap gap={12} style={{ marginBottom: 16 }}>
        <Segmented style={{ maxWidth: '100%', overflowX: 'auto' }} value={status} onChange={(v) => setStatus(v as string)} options={STATUSES.map(([value, label]) => ({ value, label }))} />
        <Input.Search placeholder="Title, API name or owner" allowClear onSearch={(v) => setQ(v || undefined)} style={{ width: 260, maxWidth: '100%' }} />
        {hasRole('DESIGNER') && <Segmented value={mine ? 'Mine' : 'All'} onChange={(v) => setMine(v === 'Mine')} options={['Mine', 'All']} />}
      </Flex>
      <Table rowKey="id" size="small" loading={isLoading} dataSource={data} pagination={{ pageSize: 25, hideOnSinglePage: true }}
        columns={[
          { title: 'Title', dataIndex: 'title', render: (t, r) => <Link className="cell-title" to={`/designs/${r.id}`}>{t}</Link> },
          { title: 'API name', dataIndex: 'name', responsive: ['sm'], render: (n) => <span className="nowrap">{n}</span> },
          { title: 'Version', dataIndex: 'version', responsive: ['xl'] },
          { title: 'Domain', dataIndex: 'domain', responsive: ['xl'] },
          { title: 'Consumer', dataIndex: 'consumer_type', responsive: ['md'], render: (t) => <ConsumerTypeTag type={t} /> },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Owner', dataIndex: 'owner_name', responsive: ['lg'] },
          { title: 'Updated', dataIndex: 'updated_at', responsive: ['md'], render: (d) => <span className="nowrap">{fmtDate(d)}</span> },
        ]} /></Card>
    </>
  );
}
