import { Input, Select, Space, Table, Flex } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { PageHeader, fmtDate, ShortId } from '../../components/common';

export default function AuditPage() {
  const [entityType, setEntityType] = useState<string>();
  const [entityId, setEntityId] = useState<string>();
  const { data, isLoading } = useQuery({ queryKey: ['audit', entityType, entityId], queryFn: () => api.admin.audit({ entityType, entityId }) });
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every governance decision, provisioning action, secret reveal and login" />
      <Flex vertical gap={16}><Space wrap>
        <Select allowClear placeholder="Entity type" style={{ width: 200, maxWidth: '100%' }} onChange={setEntityType}
          options={['design', 'dev_request', 'onboarding', 'credential', 'ruleset', 'template', 'user'].map((v) => ({ value: v, label: v }))} />
        <Input.Search allowClear placeholder="Entity id" style={{ width: 320, maxWidth: '100%' }} onSearch={(v) => setEntityId(v || undefined)} />
      </Space>
      <Table rowKey="id" size="small" loading={isLoading} dataSource={data}
        columns={[
          { title: 'When', dataIndex: 'created_at', render: fmtDate, width: 150 },
          { title: 'Actor', dataIndex: 'actor_email', responsive: ['sm'], onCell: () => ({ style: { overflowWrap: 'anywhere' } }), render: (a) => a ?? 'system' },
          { title: 'Action', dataIndex: 'action', render: (a) => <span className="nowrap">{a}</span> },
          { title: 'Entity', responsive: ['md'], render: (_, r) => <span className="nowrap">{r.entity_type} <ShortId value={r.entity_id} copyable /></span> },
          { title: 'Details', dataIndex: 'details', responsive: ['lg'], onCell: () => ({ style: { overflowWrap: 'anywhere' } }), render: (d) => (d ? <code className="code-wrap" style={{ fontSize: 11 }}>{JSON.stringify(d)}</code> : '') },
        ]} /></Flex>
    </>
  );
}
