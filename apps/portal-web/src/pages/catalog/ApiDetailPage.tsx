import { Button, Card, Descriptions, Spin, Table, Tabs, Tag } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import SwaggerUI from 'swagger-ui-react';
import 'swagger-ui-react/swagger-ui.css';
import { api } from '../../api';
import { AudienceTag, ConsumerTypeTag, PageHeader, fmtDate } from '../../components/common';

export default function ApiDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['catalog', id], queryFn: () => api.catalog.get(id!) });
  if (isLoading || !data) return <Spin />;
  const products = data.deployments.map((d: any) => d.product_name).filter(Boolean);

  return (
    <>
      <PageHeader
        title={<>{data.title} <Tag>v{data.version}</Tag></>}
        subtitle={data.description}
        extra={<Button type="primary" disabled={!products.length} onClick={() => nav(`/onboarding/new?products=${products.join(',')}`)}>Request access</Button>}
      />
      <Tabs
        items={[
          { key: 'spec', label: 'Specification', children: <Card><SwaggerUI spec={data.spec_json} docExpansion="list" supportedSubmitMethods={[]} /></Card> },
          {
            key: 'info', label: 'Overview', children: (
              <Card>
                <Descriptions column={2} bordered size="small">
                  <Descriptions.Item label="API name">{data.name}</Descriptions.Item>
                  <Descriptions.Item label="Consumer type"><ConsumerTypeTag type={data.consumer_type} /></Descriptions.Item>
                  <Descriptions.Item label="Domain">{data.domain}</Descriptions.Item>
                  <Descriptions.Item label="Data classification">{data.data_classification}</Descriptions.Item>
                  <Descriptions.Item label="Published">{fmtDate(data.published_at)}</Descriptions.Item>
                  <Descriptions.Item label="Available to"><AudienceTag audience={data.audience} /></Descriptions.Item>
                  <Descriptions.Item label="Design documentation">{data.confluence?.url ? <a href={data.confluence.url} target="_blank" rel="noreferrer">Confluence</a> : '–'}</Descriptions.Item>
                </Descriptions>
                <Table style={{ marginTop: 16 }} size="small" rowKey="environment" pagination={false} dataSource={data.deployments}
                  columns={[{ title: 'Environment', dataIndex: 'environment' }, { title: 'Proxy', dataIndex: 'proxy_name' }, { title: 'Base path', dataIndex: 'base_path' },
                    { title: 'Product', dataIndex: 'product_name' }, { title: 'Revision', dataIndex: 'revision' }, { title: 'Deployed', dataIndex: 'deployed_at', render: fmtDate }]} />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
