import { Alert, App, Button, Card, Skeleton, Space, Table, Tabs, Tag, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Download } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import SwaggerUI from 'swagger-ui-react';
import 'swagger-ui-react/swagger-ui.css';
import { api } from '../../api';
import { AudienceTag, ConsumerTypeTag, DeprecatedTag, PageHeader, fmtDate, DESC_COLUMNS_WIDE } from '../../components/common';
import { errorBody } from '../../api/client';
import { track } from '../../analytics/track';
import { downloadText } from '../../utils/download';
import { ScoreBadge, ScorecardPanel } from './Scorecard';
import TryItPanel from './TryItPanel';
import VersionsPanel from './VersionsPanel';
import { useAuth } from '../../auth/AuthContext';
import { OBS_STAFF } from '../observability/ObservabilityPage';

/** F5: dashboard and log links of the API's proxy (staff only: logs hold every consumer's calls). */
function MonitoringLinks({ proxy }: { proxy: string }) {
  const { data } = useQuery({ queryKey: ['obs-api-links', proxy], queryFn: () => api.observability.apiLinks(proxy) });
  if (!data) return <>–</>;
  return (
    <Space wrap size={[16, 0]}>
      <a href={data.dashboardsUrl} target="_blank" rel="noreferrer" title={`Open the dashboard "${data.dashboardTitle}"`}>Dashboard: {data.dashboardTitle}</a>
      <a href={data.logsUrl} target="_blank" rel="noreferrer">Logs</a>
      <a href={data.errorLogsUrl} target="_blank" rel="noreferrer">Failed calls</a>
      <Link to="/observability?tab=find">Find a call</Link>
    </Space>
  );
}

export default function ApiDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ['catalog', id], queryFn: () => api.catalog.get(id!) });
  useEffect(() => {
    if (data?.id) track.apiView(data.id);
  }, [data?.id]);
  if (isLoading || !data) return <><Skeleton active title={{ width: '40%' }} paragraph={{ rows: 1 }} /><Card><Skeleton active paragraph={{ rows: 6 }} /></Card></>;
  const downloadMarkdown = async () => {
    try {
      downloadText(`${data.name}-v${data.version}.md`, await api.catalog.markdown(data.id), 'text/markdown');
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  const products = data.deployments.map((d: any) => d.product_name).filter(Boolean);

  return (
    <>
      <PageHeader
        title={<>{data.title} <Tag>v{data.version}</Tag> {data.scorecard && <ScoreBadge score={data.scorecard} />} {data.lifecycle_status === 'DEPRECATED' && <DeprecatedTag sunset={data.sunset_date} />}</>}
        subtitle={data.description}
        extra={<>
          <Button icon={<Download size={16} />} onClick={downloadMarkdown} title="The API as one Markdown file – for AI coding assistants or offline reading">Download as Markdown</Button>
          <Button type="primary" disabled={!products.length} onClick={() => nav(`/onboarding/new?products=${products.join(',')}`)}>Request access</Button>
        </>}
      />
      <Flex vertical gap={16}>{data.lifecycle_status === 'DEPRECATED' && (
        <Alert showIcon type="warning"
          message={`This API is deprecated and will be switched off on ${fmtDate(data.sunset_date).slice(0, 11)}`}
          description={<>
            {data.replacement_design_id && <div>Use <Link to={`/catalog/${data.replacement_design_id}`}>{data.replacement_title} v{data.replacement_version}</Link> instead.</div>}
            {data.deprecation_reason && <div>Reason: {data.deprecation_reason}</div>}
            <div>Migrate before the sunset date. New integrations should not start on this API.</div>
          </>} />
      )}
      <Tabs
        items={[
          {
            key: 'info', label: 'Overview', children: (
              <Card>
                <Descriptions column={DESC_COLUMNS_WIDE} bordered size="small">
                  <Descriptions.Item label="API name">{data.name}</Descriptions.Item>
                  <Descriptions.Item label="Consumer type"><ConsumerTypeTag type={data.consumer_type} /></Descriptions.Item>
                  <Descriptions.Item label="Domain">{data.domain}</Descriptions.Item>
                  <Descriptions.Item label="Data classification">{data.data_classification}</Descriptions.Item>
                  <Descriptions.Item label="Published">{fmtDate(data.published_at)}</Descriptions.Item>
                  <Descriptions.Item label="Available to"><AudienceTag audience={data.audience} /></Descriptions.Item>
                  <Descriptions.Item label="Design documentation">{data.confluence?.url ? <a href={data.confluence.url} target="_blank" rel="noreferrer">Confluence</a> : '–'}</Descriptions.Item>
                  <Descriptions.Item label="Authentication" span="filled">
                    {data.authentication?.length ? data.authentication.map((a: any) => (
                      <div key={a.scheme + a.description}>
                        {a.description}
                        {a.scopes.length > 0 && <> · scopes {a.scopes.map((s: string) => <Tag key={s}>{s}</Tag>)}</>}
                      </div>
                    )) : '–'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Quotas" span="filled">
                    {data.quotas ? (
                      <>
                        {data.quotas.quota && <div>{data.quotas.quota}</div>}
                        {data.quotas.spikeArrest && <div>{data.quotas.spikeArrest}</div>}
                        {data.quotas.overrides.map((o: any) => <div key={o.operation}><code>{o.operation}</code>: {o.quota}</div>)}
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>Calls over the limit get HTTP 429 – back off and retry after the Retry-After time.</Typography.Text>
                      </>
                    ) : 'Set when the API is deployed'}
                  </Descriptions.Item>
                  {hasRole(...OBS_STAFF) && data.deployments[0]?.proxy_name && (
                    <Descriptions.Item label="Monitoring (F5)" span="filled"><MonitoringLinks proxy={data.deployments[0].proxy_name} /></Descriptions.Item>
                  )}
                  <Descriptions.Item label="Contact" span="filled">
                    <Space wrap size={[16, 0]}>
                      {data.contact?.name && <span>{data.contact.name}</span>}
                      {data.contact?.email && <a href={`mailto:${data.contact.email}`}>{data.contact.email}</a>}
                      {data.contact?.url && <a href={data.contact.url} target="_blank" rel="noreferrer">{data.contact.url}</a>}
                      {data.contact?.ownerTeam && <span>Team: {data.contact.ownerTeam}</span>}
                      {data.contact?.productOwner && <span>Product owner: {data.contact.productOwner}</span>}
                    </Space>
                  </Descriptions.Item>
                </Descriptions>
                <Typography.Title level={5} style={{ marginTop: 16 }}>Environments</Typography.Title>
                <Table size="small" rowKey="environment" pagination={false} dataSource={data.deployments} locale={{ emptyText: 'Not deployed yet – specification only' }}
                  columns={[{ title: 'Environment', dataIndex: 'environment' }, { title: 'Gateway URL', dataIndex: 'gateway_url', render: (u) => <code>{u}</code> }, { title: 'Proxy', dataIndex: 'proxy_name' },
                    { title: 'Product', dataIndex: 'product_name' }, { title: 'Revision', dataIndex: 'revision' }, { title: 'Deployed', dataIndex: 'deployed_at', render: fmtDate }]} />
              </Card>
            ),
          },
          { key: 'spec', label: 'Specification', children: <Card><SwaggerUI spec={data.spec_json} docExpansion="list" supportedSubmitMethods={[]} /></Card> },
          { key: 'try', label: 'Code samples & try it', children: <TryItPanel spec={data.spec_json} deployments={data.deployments} /> },
          ...(data.scorecard ? [{ key: 'quality', label: 'Quality', children: <ScorecardPanel score={data.scorecard} /> }] : []),
          { key: 'versions', label: 'Versions & changes', children: <VersionsPanel id={data.id} /> },
        ]}
      /></Flex>
    </>
  );
}
