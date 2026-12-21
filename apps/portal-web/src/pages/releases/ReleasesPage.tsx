import { useState } from 'react';
import { Card, Empty, Radio, Segmented, Space, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { RelLiveCell } from '../../types';
import { DoraCards, SourceTag } from './releaseCommon';

/** F8: releases overview – DORA metrics and which revision of each API is live where. */
export default function ReleasesPage() {
  const [days, setDays] = useState(30);
  const { data, isLoading } = useQuery({ queryKey: ['rel-overview', days], queryFn: () => api.releases.overview(days) });
  const [env, setEnv] = useState<string | undefined>();
  const doraEnv = env ?? data?.doraEnvironment;
  const { data: dora } = useQuery({ queryKey: ['rel-dora', doraEnv, days], queryFn: () => api.releases.dora(doraEnv!, days), enabled: !!doraEnv && !!data });
  const { data: pending } = useQuery({ queryKey: ['rel-requests', 'awaiting'], queryFn: () => api.releases.requests({ awaiting: 'me' }) });
  if (isLoading || !data) return <ListSkeleton rows={6} />;
  const cell = (c: RelLiveCell | null) =>
    c ? (
      <Space size={4} wrap>
        <Typography.Text strong>r{c.revision}</Typography.Text>
        {c.release && <Typography.Text code>{c.release}</Typography.Text>}
        <SourceTag source={c.source} />
      </Space>
    ) : <Typography.Text type="secondary">–</Typography.Text>;
  return (
    <>
      <PageHeader title="Releases"
        subtitle="Every change through one golden pipeline: the same quality gates, promotion of the same revision along the path with approvals, and rollback in one action." />
      {pending && pending.length > 0 && (
        <Card size="small" title={`Waiting for your approval (${pending.length})`} style={{ marginBottom: 16 }}>
          {pending.map((r) => (
            <div key={r.id}><Link to={`/releases/requests/${r.id}`}>{r.type === 'PROMOTION' ? `Promote ${r.proxy_name} to ${r.target_env}` : `Roll back ${r.proxy_name} in ${r.target_env}`}</Link> · {r.requested_by_name} · {fmtDate(r.created_at)}</div>
          ))}
        </Card>
      )}
      <Card size="small" title="DORA metrics" style={{ marginBottom: 16 }}
        extra={<Space wrap>
          <Radio.Group size="small" optionType="button" value={doraEnv} onChange={(e) => setEnv(e.target.value)} options={data.path.map((e) => ({ label: e, value: e }))} />
          <Segmented size="small" value={days} onChange={(v) => setDays(Number(v))} options={[{ label: '30 d', value: 30 }, { label: '90 d', value: 90 }, { label: '180 d', value: 180 }]} />
        </Space>}>
        {dora ? <DoraCards d={dora} /> : <ListSkeleton rows={1} />}
      </Card>
      <Card size="small" title={<>Promotion path: {data.path.map((e, i) => <span key={e}>{i > 0 && ' → '}<Tag>{e}</Tag></span>)}</>}
        extra={<Space><Link to="/releases/requests">All requests</Link><Link to="/releases/policy">Release policy</Link></Space>}>
        {data.apis.length === 0 ? <Empty description="No API deployed yet" /> : (
          <Table size="small" rowKey="proxy" dataSource={data.apis} pagination={{ pageSize: 25 }} scroll={{ x: true }}
            columns={[
              { title: 'API', dataIndex: 'proxy', fixed: 'left', render: (p: string, r) => <Space><Link to={`/releases/apis/${p}`}>{p}</Link>{r.openRequests > 0 && <Tag color="processing">{r.openRequests} open</Tag>}</Space> },
              ...data.path.map((e) => ({ title: e, key: e, render: (_: unknown, r: (typeof data.apis)[number]) => cell(r.environments[e]) })),
            ]} />
        )}
      </Card>
    </>
  );
}

/** F8: promotion and rollback requests. */
export function ReleaseRequestsPage() {
  const [params, setParams] = useSearchParams();
  const filter = params.get('filter') ?? 'open';
  const { data, isLoading } = useQuery({
    queryKey: ['rel-requests', filter],
    queryFn: () => (filter === 'awaiting' ? api.releases.requests({ awaiting: 'me' }) : api.releases.requests(filter === 'all' ? {} : { status: filter === 'open' ? undefined : filter })),
  });
  const rows = filter === 'open' ? (data ?? []).filter((r) => ['PENDING_APPROVAL', 'RUNNING', 'AWAITING_MANUAL', 'FAILED'].includes(r.status)) : data ?? [];
  return (
    <>
      <PageHeader title="Release requests" subtitle="Promotions to the next environment and rollbacks, with their approvals." />
      <Space style={{ marginBottom: 12 }}>
        <Segmented value={filter} onChange={(v) => setParams({ filter: String(v) }, { replace: true })}
          options={[{ label: 'Open', value: 'open' }, { label: 'Waiting for me', value: 'awaiting' }, { label: 'Deployed', value: 'DEPLOYED' }, { label: 'All', value: 'all' }]} />
      </Space>
      {isLoading ? <ListSkeleton rows={5} /> : (
        <Card size="small">
          <Table size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 25 }}
            columns={[
              { title: 'Requested', dataIndex: 'created_at', render: (d: string, r) => <Link to={`/releases/requests/${r.id}`}>{fmtDate(d)}</Link> },
              { title: 'Type', dataIndex: 'type', render: (t: string) => <Tag color={t === 'ROLLBACK' ? 'volcano' : 'green'}>{t.toLowerCase()}</Tag> },
              { title: 'API', dataIndex: 'proxy_name', render: (p: string) => <Link to={`/releases/apis/${p}`}>{p}</Link> },
              { title: 'Environment', render: (_: unknown, r) => (r.type === 'PROMOTION' ? <>{r.source_env} → <b>{r.target_env}</b></> : <b>{r.target_env}</b>) },
              { title: 'Revision', render: (_: unknown, r) => (r.revision ? `r${r.revision}` : r.type === 'PROMOTION' ? 'built by the -prod job' : '–') },
              { title: 'Approvals', dataIndex: 'required_approvals', render: (a: string[]) => (a.length ? a.map((x) => <Tag key={x}>{x}</Tag>) : <Typography.Text type="secondary">none</Typography.Text>) },
              { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
              { title: 'By', dataIndex: 'requested_by_name' },
            ]} />
        </Card>
      )}
    </>
  );
}
