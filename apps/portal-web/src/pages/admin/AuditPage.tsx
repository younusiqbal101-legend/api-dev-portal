import { Input, Select, Space, Table } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { PageHeader, fmtDate } from '../../components/common';

export default function AuditPage() {
  const [entityType, setEntityType] = useState<string>();
  const [entityId, setEntityId] = useState<string>();
  const { data, isLoading } = useQuery({ queryKey: ['audit', entityType, entityId], queryFn: () => api.admin.audit({ entityType, entityId }) });
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every governance decision, provisioning action, secret reveal and login" />
      <Space style={{ marginBottom: 16 }}>
        <Select allowClear placeholder="Entity type" style={{ width: 200 }} onChange={setEntityType}
          options={['design', 'dev_request', 'onboarding', 'credential', 'ruleset', 'template', 'user'].map((v) => ({ value: v, label: v }))} />
        <Input.Search allowClear placeholder="Entity id" style={{ width: 320 }} onSearch={(v) => setEntityId(v || undefined)} />
      </Space>
      <Table rowKey="id" size="small" loading={isLoading} dataSource={data}
        columns={[
          { title: 'When', dataIndex: 'created_at', render: fmtDate, width: 170 },
          { title: 'Actor', dataIndex: 'actor_email', render: (a) => a ?? 'system' },
          { title: 'Action', dataIndex: 'action' },
          { title: 'Entity', render: (_, r) => `${r.entity_type}:${r.entity_id ?? ''}` },
          { title: 'Details', dataIndex: 'details', render: (d) => (d ? <code style={{ fontSize: 11 }}>{JSON.stringify(d)}</code> : '') },
        ]} />
    </>
  );
}
