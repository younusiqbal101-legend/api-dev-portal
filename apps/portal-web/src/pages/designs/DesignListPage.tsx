import { Button, Input, Segmented, Space, Table, Flex } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate } from '../../components/common';
import { LinkButton } from '../../components/ui';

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
      <Flex vertical gap={16}><Space wrap>
        <Segmented value={status} onChange={(v) => setStatus(v as string)} options={['ALL', 'DRAFT', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED']} />
        <Input.Search placeholder="Search" allowClear onSearch={(v) => setQ(v || undefined)} style={{ width: 240 }} />
        {hasRole('DESIGNER') && <Segmented value={mine ? 'Mine' : 'All'} onChange={(v) => setMine(v === 'Mine')} options={['Mine', 'All']} />}
      </Space>
      <Table rowKey="id" loading={isLoading} dataSource={data}
        columns={[
          { title: 'Title', dataIndex: 'title', render: (t, r) => <Link className="cell-title" to={`/designs/${r.id}`}>{t}</Link> },
          { title: 'API name', dataIndex: 'name', render: (n) => <span className="nowrap">{n}</span> },
          { title: 'Version', dataIndex: 'version', responsive: ['xl'] },
          { title: 'Domain', dataIndex: 'domain', responsive: ['xl'] },
          { title: 'Consumer', dataIndex: 'consumer_type', render: (t) => <ConsumerTypeTag type={t} /> },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Owner', dataIndex: 'owner_name' },
          { title: 'Updated', dataIndex: 'updated_at', render: fmtDate },
        ]} /></Flex>
    </>
  );
}
