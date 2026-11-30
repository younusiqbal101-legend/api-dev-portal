import { Alert, Button, Table } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate } from '../../components/common';

/** Designer-only: history of YAML generations from requirement documents. */
export default function SpecGenListPage() {
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['spec-generation'], queryFn: api.specGen.list, refetchInterval: 10000 });
  const settings = useQuery({ queryKey: ['spec-generation-settings'], queryFn: api.specGen.settings });

  return (
    <>
      <PageHeader
        title="YAML Generator"
        subtitle="Upload business requirements, user stories, solution and target design documents – the portal generates guideline-compliant OpenAPI YAML, one per integration point"
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => nav('/yaml-generator/new')}>New generation</Button>}
      />
      {settings.data && (
        <Alert
          style={{ marginBottom: 16 }}
          showIcon
          type={settings.data.analyzer === 'anthropic' ? 'info' : 'warning'}
          message={
            settings.data.analyzer === 'anthropic'
              ? `Analysis uses AI (${settings.data.model}). Documents are sent to the configured AI provider for analysis.`
              : 'Analysis uses the built-in rule-based analyzer. Structure your documents as described in the Designer YAML Generation guide for best results.'
          }
        />
      )}
      <Table rowKey="id" loading={isLoading} dataSource={data}
        columns={[
          { title: 'Title', dataIndex: 'title', render: (t, r) => <Link to={`/yaml-generator/${r.id}`}>{t}</Link> },
          { title: 'Consumer', dataIndex: 'consumer_type', render: (c) => <ConsumerTypeTag type={c} /> },
          { title: 'Documents', dataIndex: 'document_count' },
          { title: 'APIs generated', dataIndex: 'api_count' },
          { title: 'Analyzer', dataIndex: 'analyzer', render: (a) => a ?? '–' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Created', dataIndex: 'created_at', render: fmtDate },
        ]} />
    </>
  );
}
