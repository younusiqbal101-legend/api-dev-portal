import { Alert, Button, Table, Flex } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate } from '../../components/common';
import { LinkButton } from '../../components/ui';
import { BuildModeTag } from './options';

/** Designer-only: history of YAML generations from requirement documents. */
export default function SpecGenListPage() {
  const { data, isLoading } = useQuery({ queryKey: ['spec-generation'], queryFn: api.specGen.list, refetchInterval: 10000 });
  const settings = useQuery({ queryKey: ['spec-generation-settings'], queryFn: api.specGen.settings });

  return (
    <>
      <PageHeader
        title="YAML Generator"
        subtitle="Upload requirement and design documents and the target specifications – the portal generates governed OpenAPI YAML, one per integration point"
        extra={<LinkButton type="primary" icon={<PlusOutlined />} to={'/yaml-generator/new'}>New generation</LinkButton>}
      />
      <Flex vertical gap={16}>{settings.data && (
        <Alert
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
          { title: 'Build type', dataIndex: 'build_mode', responsive: ['md'], render: (m) => <BuildModeTag mode={m} /> },
          { title: 'Consumer', dataIndex: 'consumer_type', responsive: ['md'], render: (c) => <ConsumerTypeTag type={c} /> },
          { title: 'Documents', dataIndex: 'document_count', responsive: ['lg'] },
          { title: 'APIs generated', dataIndex: 'api_count', responsive: ['sm'] },
          { title: 'Analyzer', dataIndex: 'analyzer', responsive: ['lg'], render: (a) => a ?? '–' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Created', dataIndex: 'created_at', responsive: ['sm'], render: fmtDate },
        ]} /></Flex>
    </>
  );
}
