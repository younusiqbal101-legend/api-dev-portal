import { useState } from 'react';
import { Button, Card, Segmented, Space, Table, Tag, Typography, Flex } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import type { RelLiveCell } from '../../types';
import { useScreen } from '../../layout/shellTheme';
import { LinkButton } from '../../components/ui';
import { DoraCards, roleName, SourceTag } from './releaseCommon';

/** F8: releases overview – DORA metrics and which revision of each API is live where. */
export default function ReleasesPage() {
  const [days, setDays] = useState(30);
  const { data, isLoading } = useQuery({ queryKey: ['rel-overview', days], queryFn: () => api.releases.overview(days) });
  const [env, setEnv] = useState<string | undefined>();
  const doraEnv = env ?? data?.doraEnvironment;
  const { data: dora } = useQuery({ queryKey: ['rel-dora', doraEnv, days], queryFn: () => api.releases.dora(doraEnv!, days), enabled: !!doraEnv && !!data });
  const { data: pending } = useQuery({ queryKey: ['rel-requests', 'awaiting'], queryFn: () => api.releases.requests({ awaiting: 'me' }) });
  const { phone } = useScreen();
  if (isLoading || !data) return <ListSkeleton rows={6} />;
  /* Card tools sit in the header on wider screens and at the top of the card on phones (the header has no room) */
  const doraTools = (
    <Space wrap>
      <Segmented size="small" value={doraEnv} onChange={(v) => setEnv(String(v))} options={data.path} />
      <Segmented size="small" value={days} onChange={(v) => setDays(Number(v))} options={[{ label: '30 d', value: 30 }, { label: '90 d', value: 90 }, { label: '180 d', value: 180 }]} />
    </Space>
  );
  const pathInfo = <Space size={4} wrap><Typography.Text type="secondary">Promotion path</Typography.Text>{data.path.map((e, i) => <span key={e} className="nowrap">{i > 0 && '→ '}<Tag style={{ marginInlineEnd: 4 }}>{e}</Tag></span>)}</Space>;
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
        subtitle="Every change through one golden pipeline: the same quality gates, promotion of the same revision along the path with approvals, and rollback in one action."
        extra={<Space wrap><LinkButton to="/releases/requests">Release requests</LinkButton><LinkButton to="/releases/policy">Release policy</LinkButton></Space>} />
      <Flex vertical gap={16}>{pending && pending.length > 0 && (
        <Card size="small" title={`Waiting for your approval (${pending.length})`}>
          {pending.map((r) => (
            <div key={r.id}><Link to={`/releases/requests/${r.id}`}>{r.type === 'PROMOTION' ? `Promote ${r.proxy_name} to ${r.target_env}` : `Roll back ${r.proxy_name} in ${r.target_env}`}</Link> · {r.requested_by_name} · {fmtDate(r.created_at)}</div>
          ))}
        </Card>
      )}
      <Card size="small" title="DORA metrics" extra={!phone && doraTools}>
        {phone && <div style={{ marginBottom: 12 }}>{doraTools}</div>}
        {dora ? <DoraCards d={dora} /> : <ListSkeleton rows={1} />}
      </Card>
      <Card size="small" title="What is live where" extra={!phone && pathInfo}>
        {phone && <div style={{ marginBottom: 12 }}>{pathInfo}</div>}
        {data.apis.length === 0 ? <EmptyState compact title="No API deployed yet" description="APIs appear here after their first deployment." /> : (
          <Table size="small" rowKey="proxy" dataSource={data.apis} pagination={{ pageSize: 25, hideOnSinglePage: true }}
            columns={[
              { title: 'API', dataIndex: 'proxy', width: phone ? undefined : 260, render: (p: string, r) => <Space><Link to={`/releases/apis/${p}`}>{p}</Link>{r.openRequests > 0 && <Tag color="processing">{r.openRequests} open</Tag>}</Space> },
              ...data.path.map((e) => ({ title: e, key: e, render: (_: unknown, r: (typeof data.apis)[number]) => cell(r.environments[e]) })),
            ]} />
        )}
      </Card></Flex>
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
          <Table size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }}
            locale={{ emptyText: <EmptyState compact title={filter === 'awaiting' ? 'Nothing waiting for you' : filter === 'open' ? 'No open release requests' : 'No release requests'}
              description="Promotions and rollbacks are requested from an API's release page." /> }}
            columns={[
              { title: 'Requested', dataIndex: 'created_at', render: (d: string, r) => <Link className="nowrap" to={`/releases/requests/${r.id}`}>{fmtDate(d)}</Link> },
              { title: 'Type', dataIndex: 'type', responsive: ['sm'], render: (t: string) => <Tag color={t === 'ROLLBACK' ? 'volcano' : 'green'}>{t.toLowerCase()}</Tag> },
              { title: 'API', dataIndex: 'proxy_name', render: (p: string) => <Link to={`/releases/apis/${p}`}>{p}</Link> },
              { title: 'Environment', responsive: ['sm'], render: (_: unknown, r) => (r.type === 'PROMOTION' ? <>{r.source_env} → <b>{r.target_env}</b></> : <b>{r.target_env}</b>) },
              { title: 'Revision', responsive: ['md'], render: (_: unknown, r) => (r.revision ? `r${r.revision}` : r.type === 'PROMOTION' ? 'built by the release-prod job' : '–') },
              { title: 'Approvals', dataIndex: 'required_approvals', responsive: ['lg'], render: (a: string[]) => (a.length ? a.map((x) => <Tag key={x}>{roleName(x)}</Tag>) : <Typography.Text type="secondary">none</Typography.Text>) },
              { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
              { title: 'By', dataIndex: 'requested_by_name', responsive: ['md'] },
            ]} />
        </Card>
      )}
    </>
  );
}
