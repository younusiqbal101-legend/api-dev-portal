import { Alert, Button, Card, Col, Input, Row, Segmented, Select, Space, Switch, Table, Tag, Tooltip, Typography, Flex } from 'antd';
import { Hint, KeyText, LinkButton } from '../../components/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { ConsumerLimit } from '../../types';
import { LevelTag, LIMIT_AUTHORS, QuotaText, targetLabel } from './trafficCommon';

const STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ENDED'];

/**
 * Consumer limits (overrides of one app at product, proxy or resource level). Product owners see what waits for them,
 * architects what is above a ceiling, security can suspend at once. Filters live in the URL, so lists can be linked.
 */
export default function ConsumerLimitsPage() {
  const { hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') ?? (hasRole('PRODUCT_OWNER', 'ARCHITECT') ? 'awaiting' : 'open');
  const set = (k: string, v?: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v); else p.delete(k);
    setParams(p, { replace: true });
  };
  const filters = {
    status: view === 'open' ? 'DRAFT,SUBMITTED,APPROVED,REJECTED' : params.get('status') ?? undefined,
    app: params.get('app') ?? undefined,
    proxy: params.get('proxy') ?? undefined,
    product: params.get('product') ?? undefined,
    level: params.get('level') ?? undefined,
    awaitingMe: view === 'awaiting' ? 'true' : undefined,
    expiring: params.get('expiring') === 'true' ? 'true' : undefined,
  };
  const list = useQuery({ queryKey: ['traffic-limits', filters], queryFn: () => api.traffic.limits(filters) });

  return (
    <>
      <PageHeader title="Consumer Limits"
        subtitle="Higher, lower or suspended limits of one consumer app – per product, proxy or operation. Approved by the API's product owner; above a ceiling also by an architect."
        extra={
          <Space wrap>
            {hasRole(...LIMIT_AUTHORS) && <LinkButton type="primary" to="/traffic/consumers/new">New consumer limit</LinkButton>}
            {hasRole('SECURITY') && <LinkButton danger to="/traffic/consumers/new?emergency=1">Emergency suspension</LinkButton>}
          </Space>
        } />
      <Flex vertical gap={16}><Card size="small">
        <Row gutter={[12, 12]} align="middle">
          <Col>
            <Segmented value={view} onChange={(v) => set('view', String(v))}
              options={[{ value: 'awaiting', label: 'Waiting for me' }, { value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
          </Col>
          {view === 'all' && (
            <Col xs={24} md={6}><Select mode="multiple" allowClear placeholder="Status" style={{ width: '100%' }} value={params.get('status')?.split(',').filter(Boolean) ?? []}
              onChange={(v: string[]) => set('status', v.join(','))} options={STATUSES.map((s) => ({ value: s, label: s }))} /></Col>
          )}
          <Col xs={24} md={4}><Input allowClear placeholder="App" defaultValue={filters.app} onPressEnter={(e) => set('app', (e.target as HTMLInputElement).value)} onBlur={(e) => set('app', e.target.value)} /></Col>
          <Col xs={24} md={4}><Input allowClear placeholder="Proxy" defaultValue={filters.proxy} onPressEnter={(e) => set('proxy', (e.target as HTMLInputElement).value)} onBlur={(e) => set('proxy', e.target.value)} /></Col>
          <Col xs={24} md={3}><Select allowClear placeholder="Level" style={{ width: '100%' }} value={filters.level} onChange={(v) => set('level', v)}
            options={['PRODUCT', 'PROXY', 'RESOURCE'].map((l) => ({ value: l, label: l.toLowerCase() }))} /></Col>
          <Col><Space size={6}><Switch size="small" checked={!!filters.expiring} onChange={(on) => set('expiring', on ? 'true' : null)} /> ending within 7 days</Space></Col>
        </Row>
      </Card>
      <Card size="small">
        <Table<ConsumerLimit> rowKey="id" size="small" loading={list.isLoading} dataSource={list.data} pagination={{ pageSize: 25 }}
          locale={{ emptyText: view === 'awaiting' ? 'Nothing waits for your decision' : 'No consumer limits' }}
          columns={[
            { title: 'App', dataIndex: 'app_name', render: (a: string, r) => <><Link to={`/traffic/consumers/${r.id}`}>{a}</Link><Hint block>{r.consumer_name}</Hint></> },
            { title: 'Target', responsive: ['sm'], render: (_: unknown, r) => <Space size={4} wrap><LevelTag level={r.level} />{targetLabel(r)}</Space> },
            { title: 'Limit', render: (_: unknown, r) => <QuotaText quota={r.quota} spike={r.spike} /> },
            { title: 'Valid', responsive: ['md'], render: (_: unknown, r) => r.valid_to ? <span className="nowrap">until {fmtDate(r.valid_to)}{r.expired && <Tag color="red" style={{ marginLeft: 4 }}>ended</Tag>}</span> : r.valid_from ? `from ${fmtDate(r.valid_from)}` : 'permanent' },
            { title: 'Status', render: (_: unknown, r) => (
              <Space size={4} wrap>
                <StatusTag status={r.status} />
                {r.awaiting && <Tag color="processing">{r.awaiting === 'ARCHITECT' ? 'architect' : 'product owner'}</Tag>}
                {r.needsArchitect && <Tooltip title={r.above_ceiling.join('; ')}><Tag color="volcano">above ceiling</Tag></Tooltip>}
                {r.pendingChange && <Tooltip title={`v${r.approved_version} is approved and deployable; v${r.version} waits`}><Tag color="orange">change pending</Tag></Tooltip>}
                {r.source === 'EMERGENCY' && <Tag color="red">emergency</Tag>}
                {r.source === 'CONSUMER_REQUEST' && <Tag>quota request</Tag>}
              </Space>
            ) },
            { title: 'Task', dataIndex: 'apim_task', responsive: ['lg'], render: (t: string) => <Link to={`/traffic/tasks/${encodeURIComponent(t)}`}>{t}</Link> },
            { title: 'Changed', dataIndex: 'updated_at', responsive: ['lg'], render: (v: string, r) => <span className="nowrap">{fmtDate(v)}<Hint block>{r.updated_by_name ?? r.created_by_name}</Hint></span> },
          ]} />
      </Card></Flex>
    </>
  );
}

/** Everything changed under one APIM task: tiers, proxy limits and consumer limits, in order. */
export function TrafficTaskPage() {
  const { task } = useParams();
  const { data, isLoading, error } = useQuery({ queryKey: ['traffic-task', task], queryFn: () => api.traffic.task(task!), retry: false });
  if (isLoading) return <ListSkeleton rows={5} />;
  if (error || !data) return <Alert type="info" showIcon message={`No traffic changes are recorded for ${task}`} />;
  const link = (r: any) => r.entity_type === 'CONSUMER_LIMIT' ? `/traffic/consumers/${r.entity_id}` : r.entity_type === 'PROXY_LIMITS' ? `/traffic/proxies/${r.ref}` : '/traffic/tiers';
  return (
    <>
      <PageHeader title={<>APIM task <KeyText size="large">{task}</KeyText></>} subtitle="Traffic changes recorded under this task"
        extra={<Link to={`/traffic/deployments?tasks=${encodeURIComponent(task!)}`}><Button type="primary">Deploy this task…</Button></Link>} />
      <Card size="small">
        <Table size="small" dataSource={data.changes.map((r: any, i: number) => ({ ...r, key: `${r.entity_id}-${i}` }))} pagination={{ pageSize: 25 }}
          columns={[
            { title: 'When', dataIndex: 'created_at', render: (v: string) => <span className="nowrap">{fmtDate(v)}</span> },
            { title: 'What', dataIndex: 'entity_type', responsive: ['sm'], render: (t: string) => <Tag>{t.replace(/_/g, ' ').toLowerCase()}</Tag> },
            { title: 'Item', dataIndex: 'ref', render: (ref: string, r: any) => <Link to={link(r)}>{ref}</Link> },
            { title: 'Action', dataIndex: 'action', responsive: ['sm'], render: (a: string, r: any) => <span className="nowrap">{a.replace(/_/g, ' ').toLowerCase()} {r.version ? `v${r.version}` : ''}</span> },
            { title: 'By', dataIndex: 'actor_name', responsive: ['md'] },
            { title: 'Comment', dataIndex: 'comment', responsive: ['md'] },
          ]} />
      </Card>
    </>
  );
}
