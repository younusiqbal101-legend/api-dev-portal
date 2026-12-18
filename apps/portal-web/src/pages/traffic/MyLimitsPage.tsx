import { Alert, Button, Card, Empty, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { AppEffectiveLimits, EffectiveLevel, TrafficLevel } from '../../types';
import { fmtQuota, LevelTag, QuotaText, SourceTag } from './trafficCommon';

const LEVELS: TrafficLevel[] = ['PRODUCT', 'PROXY', 'RESOURCE'];

const LevelCell = ({ e }: { e: EffectiveLevel }) =>
  !e.quota && !e.spike ? <Typography.Text type="secondary">–</Typography.Text> : (
    <Space direction="vertical" size={2}>
      <QuotaText quota={e.quota} spike={e.spike} />
      <Space size={2}>{e.quota && <SourceTag source={e.quotaSource} />}{e.spike && e.spikeSource !== e.quotaSource && <SourceTag source={e.spikeSource} />}</Space>
    </Space>
  );

/** The effective limits of one app per API, proxy and operation (all levels apply together; the first exhausted one wins). */
export function EffectiveLimitsTable({ data }: { data: AppEffectiveLimits }) {
  return (
    <Table size="small" pagination={false} rowKey={(r) => `${r.proxy}-${r.operation ?? ''}`} dataSource={data.rows}
      columns={[
        { title: 'API', render: (_: unknown, r) => <>{r.operation ? <><code className="err-key is-small">{r.operation}</code><div><Typography.Text type="secondary" className="trf-small">{r.verb} {r.path}</Typography.Text></div></> : <><b>{r.proxy}</b><div><Typography.Text type="secondary" className="trf-small">product {r.product} · all operations</Typography.Text></div></>}</> },
        ...LEVELS.map((l) => ({
          title: <LevelTag level={l} />,
          render: (_: unknown, r: AppEffectiveLimits['rows'][number]) => (l === 'RESOURCE' && !r.operation) ? <Typography.Text type="secondary">–</Typography.Text> : <LevelCell e={r.levels[l]} />,
        })),
        { title: 'Status', render: (_: unknown, r) => r.suspended ? <Tag color="red">suspended ({r.suspended.toLowerCase()})</Tag> : <Tag color="green">active</Tag> },
      ]} />
  );
}

/** Consumers: what limits apply to my apps, which of them are temporary, and how to ask for more. */
export default function MyLimitsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['traffic-my-limits'], queryFn: api.traffic.myLimits });
  return (
    <>
      <PageHeader title="My Limits" subtitle="How many calls your apps may make. Every level applies at the same time; the first one used up returns 429 with a Retry-After header."
        extra={<Link to="/my-apps"><Button type="primary">Request higher quota…</Button></Link>} />
      <Alert type="info" showIcon style={{ marginBottom: 16 }}
        message="Reading the limits"
        description={<>Product = your API product's allowance (tier), proxy = one API, operation = one endpoint. <Tag color="gold">consumer limit</Tag> means a limit agreed for your app only. Responses carry X-RateLimit-Limit, X-RateLimit-Remaining and X-RateLimit-Reset. Limits shown are approved; they are live once the API team has deployed them.</>} />
      {isLoading && <ListSkeleton rows={4} />}
      {!isLoading && !data?.length && <Empty description="You have no apps with active keys yet" />}
      {data?.map((a) => (
        <Card key={a.app} size="small" title={<Space>{a.app}<Typography.Text type="secondary">{a.consumerName}</Typography.Text></Space>} style={{ marginBottom: 16 }}>
          <EffectiveLimitsTable data={a} />
          {a.limits.length > 0 && (
            <>
              <Typography.Title level={5} style={{ marginTop: 16 }}>Limits agreed for this app</Typography.Title>
              <Table size="small" pagination={false} rowKey="id" dataSource={a.limits}
                columns={[
                  { title: 'Target', dataIndex: 'target_key', render: (t: string, r) => <Space size={4}><LevelTag level={r.level} />{t.replace(/^\w+:/, '')}</Space> },
                  { title: 'Limit', render: (_: unknown, r) => r.quota?.limit === 0 ? <Tag color="red">suspended</Tag> : <QuotaText quota={r.quota} spike={r.spike} /> },
                  { title: 'Until', render: (_: unknown, r) => r.valid_to ? <Tooltip title={r.temporary ? 'Temporary – ask for a renewal before it ends' : undefined}><span className="nowrap">{fmtDate(r.valid_to)}</span></Tooltip> : 'permanent' },
                  { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
                ]} />
            </>
          )}
          {a.rows.length === 0 && <Typography.Text type="secondary">No APIs found for this app's products.</Typography.Text>}
        </Card>
      ))}
      <Typography.Paragraph type="secondary" className="trf-small">Product quotas count all calls of your app to every API of the product together; e.g. {fmtQuota({ limit: 10000, interval: 1, unit: 'day' })} means 10,000 calls per day in total (the window starts at midnight UTC).</Typography.Paragraph>
    </>
  );
}
