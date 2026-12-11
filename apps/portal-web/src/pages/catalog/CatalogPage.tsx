import { Card, Col, Empty, Input, Row, Select, Space, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { AudienceTag, DeprecatedTag, ConsumerTypeTag, PageHeader } from '../../components/common';

export default function CatalogPage() {
  const nav = useNavigate();
  const [q, setQ] = useState<string>();
  const [domain, setDomain] = useState<string>();
  const [env, setEnv] = useState<string>();
  const { data, isLoading } = useQuery({ queryKey: ['catalog', q, domain, env], queryFn: () => api.catalog.list(q, domain, env) });
  const domains = useQuery({ queryKey: ['catalog-domains'], queryFn: api.catalog.domains });
  const envs = useQuery({ queryKey: ['catalog-envs'], queryFn: api.catalog.environments });

  return (
    <>
      <PageHeader title="API Catalog" subtitle="Discover governed APIs, read the specification and request access" />
      <Space style={{ marginBottom: 16 }}>
        <Input.Search placeholder="Name, domain or capability – e.g. customer address" allowClear onSearch={(v) => setQ(v || undefined)} style={{ width: 380 }} />
        <Select placeholder="Domain" allowClear style={{ width: 200 }} onChange={setDomain} options={domains.data?.map((d) => ({ value: d, label: d }))} />
        <Select placeholder="Environment" allowClear style={{ width: 180 }} onChange={setEnv} options={envs.data?.map((e) => ({ value: e, label: e }))} />
      </Space>
      {!isLoading && !data?.length && <Empty description="No published APIs yet" />}
      <Row gutter={[16, 16]}>
        {data?.map((a) => (
          <Col span={8} key={a.id}>
            <Card hoverable onClick={() => nav(`/catalog/${a.id}`)} title={<>{a.title} <Tag>v{a.version}</Tag></>} extra={<ConsumerTypeTag type={a.consumer_type} />}>
              <Typography.Paragraph ellipsis={{ rows: 3 }}>{a.description}</Typography.Paragraph>
              <Space wrap>
                {a.lifecycle_status === 'DEPRECATED' && <DeprecatedTag sunset={a.sunset_date} />}
                <AudienceTag audience={a.audience} />
                {a.domain && <Tag color="blue">{a.domain}</Tag>}
                {a.data_classification && <Tag>{a.data_classification}</Tag>}
                {a.deployments.map((d: any) => <Tag color="green" key={d.environment}>{d.environment}</Tag>)}
                {!a.deployments.length && <Tag color="orange">specification only – not deployed yet</Tag>}
              </Space>
            </Card>
          </Col>
        ))}
      </Row>
    </>
  );
}
