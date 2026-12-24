import { Badge, Button, Card, Col, Input, Row, Select, Space, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Library, SearchX } from 'lucide-react';
import { api } from '../../api';
import { AudienceTag, DeprecatedTag, ConsumerTypeTag, PageHeader } from '../../components/common';
import { CardGridSkeleton, EmptyState } from '../../components/feedback';
import { ScoreBadge } from './Scorecard';
import { track } from '../../analytics/track';

export default function CatalogPage() {
  const [q, setQ] = useState<string>();
  const [domain, setDomain] = useState<string>();
  const [env, setEnv] = useState<string>();
  const { data, isLoading } = useQuery({ queryKey: ['catalog', q, domain, env], queryFn: () => api.catalog.list(q, domain, env) });
  const domains = useQuery({ queryKey: ['catalog-domains'], queryFn: api.catalog.domains });
  const envs = useQuery({ queryKey: ['catalog-envs'], queryFn: api.catalog.environments });
  const filtered = !!(q || domain || env);

  // analytics: searches that return nothing point at missing APIs or unclear descriptions
  useEffect(() => {
    if (q && data) track.search(q, data.length);
  }, [q, data]);

  return (
    <>
      <PageHeader title="API Catalog" subtitle="Discover governed APIs, read the specification and request access" />
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search placeholder="Name, domain or capability – e.g. customer address" allowClear onSearch={(v) => setQ(v || undefined)} style={{ width: 380, maxWidth: '100%' }} />
        <Select placeholder="Domain" allowClear style={{ width: 200 }} value={domain} onChange={setDomain} options={domains.data?.map((d) => ({ value: d, label: d }))} />
        <Select placeholder="Environment" allowClear style={{ width: 180 }} value={env} onChange={setEnv} options={envs.data?.map((e) => ({ value: e, label: e }))} />
      </Space>
      {isLoading && <CardGridSkeleton />}
      {!isLoading && !data?.length && (filtered ? (
        <EmptyState icon={SearchX} title="No APIs match these filters"
          description="Try another word (an API name, a domain like “customer”, or what the API does), or clear the filters."
          action={<Button onClick={() => { setQ(undefined); setDomain(undefined); setEnv(undefined); }}>Clear filters</Button>} />
      ) : (
        <EmptyState icon={Library} title="No published APIs yet"
          description="APIs appear here once their design is approved and a publisher releases the specification." />
      ))}
      <Row gutter={[16, 16]}>
        {data?.map((a) => (
          <Col xs={24} md={12} xl={8} key={a.id}>
            {/* The version rides on the card's corner (Ant Design's ribbon); orange once the API is deprecated */}
            <Badge.Ribbon text={`v${a.version}`} color={a.lifecycle_status === 'DEPRECATED' ? 'orange' : undefined}>
            {/* The whole card is a link (right-click "Open link in new tab", the address shown on hover) */}
            <Link to={`/catalog/${a.id}`} style={{ display: 'block', height: '100%', color: 'inherit' }}>
            <Card hoverable className="catalog-card" title={a.title}
              styles={{ title: { paddingInlineEnd: 64 } }}>
              <Typography.Paragraph ellipsis={{ rows: 3 }}>{a.description}</Typography.Paragraph>
              <Space wrap>
                {a.scorecard && <ScoreBadge score={a.scorecard} />}
                <ConsumerTypeTag type={a.consumer_type} />
                {a.lifecycle_status === 'DEPRECATED' && <DeprecatedTag sunset={a.sunset_date} />}
                <AudienceTag audience={a.audience} />
                {a.domain && <Tag color="blue">{a.domain}</Tag>}
                {a.data_classification && <Tag>{a.data_classification}</Tag>}
                {a.deployments.map((d: any) => <Tag color="green" key={d.environment}>{d.environment}</Tag>)}
                {!a.deployments.length && <Tag color="orange">specification only – not deployed yet</Tag>}
              </Space>
            </Card>
            </Link>
            </Badge.Ribbon>
          </Col>
        ))}
      </Row>
    </>
  );
}
