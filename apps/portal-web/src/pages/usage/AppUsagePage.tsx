import { Alert, Card, Col, Empty, Flex, Progress, Row, Segmented, Select, Space, Statistic, Table, Tag, Tooltip, Typography, theme } from 'antd';
import { Column } from '@ant-design/charts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import { api, type AppUsage } from '../../api';
import { PageHeader } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import { Hint } from '../../components/ui';
import { useScreen } from '../../layout/shellTheme';
import { FONT_FAMILY, useThemeMode } from '../../theme/ThemeMode';
import { fmtQuota } from '../traffic/trafficCommon';

const PERIODS = [{ value: 1, label: 'Today' }, { value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }];
const n = (v: number) => v.toLocaleString('en-GB');
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const codeColor = (c: string) => (c === '429' ? 'gold' : c.startsWith('2') ? 'green' : c.startsWith('3') ? 'blue' : c.startsWith('4') ? 'orange' : c.startsWith('5') ? 'red' : 'default');
const useBarColor = () => (useThemeMode().dark ? '#4c8df6' : '#0b57d0');

/** Consumers (own apps) and staff (every app): calls, errors, response times and quota use, from Apigee analytics. */
export default function AppUsagePage() {
  const [params, setParams] = useSearchParams();
  const { phone } = useScreen();
  const days = Number(params.get('days')) || 7;
  const apps = useQuery({ queryKey: ['usage-apps'], queryFn: api.usage.apps });
  const app = params.get('app') ?? apps.data?.[0]?.app;
  const appInfo = apps.data?.find((a) => a.app === app);
  const env = params.get('env') ?? appInfo?.environments[0];
  const usage = useQuery({ queryKey: ['usage', app, env, days], queryFn: () => api.usage.app(app!, { env, days }), enabled: !!app && !!env });
  const set = (k: string, v?: string | number) => {
    const p = new URLSearchParams(params);
    if (v === undefined || v === '') p.delete(k);
    else p.set(k, String(v));
    if (k === 'app') p.delete('env');
    setParams(p, { replace: true });
  };

  return (
    <>
      <PageHeader title="App Usage" subtitle="Calls, errors, response times and quota use of your apps, from Apigee analytics"
        extra={<Segmented value={days} onChange={(v) => set('days', v as number)} options={PERIODS} />} />
      {apps.isLoading ? <ListSkeleton rows={4} /> : !apps.data?.length ? (
        <Card><Empty description="You have no apps with active keys yet. Register an app under Onboarding to see its usage here." /></Card>
      ) : (
        <Flex vertical gap={16}>
          <Space wrap>
            <Select showSearch style={{ width: phone ? '100%' : 280 }} value={app} onChange={(v) => set('app', v)} aria-label="App"
              optionFilterProp="label" options={apps.data.map((a) => ({ value: a.app, label: `${a.app} · ${a.consumerName}` }))} />
            {(appInfo?.environments.length ?? 0) > 1 && (
              <Select style={{ width: 160 }} value={env} onChange={(v) => set('env', v)} aria-label="Environment"
                options={appInfo!.environments.map((e) => ({ value: e, label: e }))} />
            )}
            <Link to="/traffic/my-limits">My limits</Link>
          </Space>
          {usage.isLoading || !usage.data ? <ListSkeleton rows={6} /> : <UsageView u={usage.data} />}
        </Flex>
      )}
    </>
  );
}

function UsageView({ u }: { u: AppUsage }) {
  const { token } = theme.useToken();
  const t = u.totals;
  const errRate = pct(t.errors, t.calls);
  return (
    <>
      {u.source === 'unavailable' && <Alert type="warning" showIcon message="Usage could not be read" description={u.message} />}
      {u.source === 'mock' && <Alert type="info" showIcon message="Sample figures – the portal runs in mock mode, so Apigee analytics are simulated." />}
      <Row gutter={[16, 16]}>
        <Col xs={12} lg={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Calls" value={t.calls} formatter={(v) => n(Number(v))} />
            <Typography.Text type="secondary">{u.days === 1 ? 'today' : `last ${u.days} days`} · {u.environment}</Typography.Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Error rate" value={errRate} suffix="%" valueStyle={t.calls ? { color: errRate > 5 ? token.colorWarningText : token.colorSuccessText } : undefined} />
            <Typography.Text type="secondary">{n(t.clientErrors)} client (4xx) · {n(t.serverErrors)} server (5xx)</Typography.Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Rate-limited calls (429)" value={t.rateLimited} formatter={(v) => n(Number(v))} valueStyle={t.rateLimited ? { color: token.colorWarningText } : undefined} />
            <Typography.Text type="secondary">{t.rateLimited ? 'a quota or spike limit was reached' : 'no limit was reached'}</Typography.Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small" style={{ height: '100%' }}>
            <Statistic title="Average response time" value={t.avgResponseMs ?? '–'} suffix={t.avgResponseMs === null ? '' : 'ms'} />
            <Typography.Text type="secondary">gateway + backend, per call</Typography.Text>
          </Card>
        </Col>
      </Row>

      <QuotaCard u={u} />

      <Card size="small" title="Calls per day">
        <DailyChart u={u} />
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={15}>
          <Card size="small" title="By API" style={{ height: '100%' }}>
            <Table size="small" rowKey="proxy" pagination={false} dataSource={u.byApi}
              locale={{ emptyText: <EmptyState compact title="No calls in this period" description="Calls appear here a few minutes after they reach the gateway." /> }}
              columns={[
                { title: 'API (proxy)', dataIndex: 'proxy', render: (p: string) => <code>{p}</code> },
                { title: 'Calls', dataIndex: 'calls', align: 'right', render: n },
                { title: 'Share', key: 'share', width: 120, responsive: ['md'], render: (_: unknown, r) => <Progress percent={pct(r.calls, t.calls)} size="small" format={(p) => `${p}%`} /> },
                { title: 'Errors', dataIndex: 'errors', align: 'right', responsive: ['sm'], render: (e: number, r) => (e ? <Tooltip title={`${pct(e, r.calls)} % of the calls`}><span style={{ color: token.colorWarningText }}>{n(e)}</span></Tooltip> : 0) },
                { title: '429', dataIndex: 'rateLimited', align: 'right', responsive: ['lg'], render: (v: number) => (v ? <Tag color="gold">{n(v)}</Tag> : 0) },
                { title: 'Avg ms', dataIndex: 'avgResponseMs', align: 'right', responsive: ['sm'], render: (v: number | null) => v ?? '–' },
              ]} />
          </Card>
        </Col>
        <Col xs={24} xl={9}>
          <Card size="small" title="Status codes" style={{ height: '100%' }}>
            <Table size="small" rowKey="code" pagination={false} dataSource={u.statusCodes}
              locale={{ emptyText: <EmptyState compact title="No calls in this period" /> }}
              columns={[
                { title: 'Status', dataIndex: 'code', render: (c: string) => <Tag color={codeColor(c)}>{c}</Tag> },
                { title: 'Calls', dataIndex: 'calls', align: 'right', render: n },
                { title: 'Share', key: 'share', align: 'right', render: (_: unknown, r) => `${pct(r.calls, t.calls)} %` },
              ]} />
          </Card>
        </Col>
      </Row>
      <Hint block>
        Figures come from Apigee analytics and lag a few minutes behind the gateway; days are UTC. Quota use is an estimate –
        the gateway's own counter decides when a call gets 429. Per-minute and per-endpoint quotas are not shown here; see <Link to="/traffic/my-limits">My limits</Link>.
      </Hint>
    </>
  );
}

const WINDOW = { hour: 'this hour', day: 'today (UTC)', month: 'this month' } as const;

function QuotaCard({ u }: { u: AppUsage }) {
  const { token } = theme.useToken();
  const warn = u.quotas.filter((q) => q.state !== 'ok');
  return (
    <Card size="small" title="Quota use – current window"
      extra={warn.length ? <Tag color={warn.some((q) => q.state === 'over') ? 'red' : 'orange'}>{warn.length} near or over the limit</Tag> : null}>
      {!u.quotas.length ? (
        <Typography.Text type="secondary">
          {u.source === 'unavailable' ? 'Not available.' : <>No hourly, daily or monthly quota applies to this app. Per-minute and per-endpoint limits are listed under <Link to="/traffic/my-limits">My limits</Link>.</>}
        </Typography.Text>
      ) : (
        <Flex vertical gap={12}>
          {u.quotas.map((q) => (
            <div key={`${q.level}|${q.target}`}>
              <Flex justify="space-between" wrap gap={8}>
                <Space size={6} wrap>
                  <Tag>{q.level === 'PRODUCT' ? 'product' : 'API'}</Tag>
                  <code>{q.target}</code>
                  {q.source === 'CONSUMER' && <Tag color="gold">limit agreed for this app</Tag>}
                </Space>
                <Typography.Text>
                  <b>{n(q.used)}</b> of {n(q.quota.limit)} <Typography.Text type="secondary">({fmtQuota(q.quota)}, {q.quota.interval === 1 ? WINDOW[q.quota.unit as keyof typeof WINDOW] ?? '' : `since ${dayjs(q.windowStart).format('DD MMM HH:mm')} UTC`})</Typography.Text>
                </Typography.Text>
              </Flex>
              <Progress percent={Math.min(100, q.pct)} showInfo={false} size="small" status={q.state === 'over' ? 'exception' : 'normal'}
                strokeColor={q.state === 'warn' ? token.colorWarning : undefined} aria-label={`${q.pct} % of the quota used`} />
              {q.state !== 'ok' && (
                <Typography.Text type={q.state === 'over' ? 'danger' : 'warning'} style={{ fontSize: token.fontSizeSM }}>
                  {q.pct} % used – {q.state === 'over' ? 'calls get 429 until the window resets.' : 'close to the limit.'} <Link to="/my-apps">Request a higher quota</Link>
                </Typography.Text>
              )}
            </div>
          ))}
        </Flex>
      )}
    </Card>
  );
}

/** Single-series column chart (calls per day, one hue) with errors in the tooltip, and a table view – as Portal Analytics. */
function DailyChart({ u }: { u: AppUsage }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const { token } = theme.useToken();
  const bar = useBarColor();
  const { dark } = useThemeMode();
  useEffect(() => setView('chart'), [u.app]);
  const max = Math.max(0, ...u.daily.map((d) => d.calls));
  const s = u.daily;
  const tickDays = new Set([0, Math.floor(s.length / 2), s.length - 1].map((i) => s[i]?.date));
  const ink = { labelFill: token.colorTextSecondary, labelFillOpacity: 1, labelOpacity: 1, labelFontSize: 11, labelFontFamily: FONT_FAMILY };
  if (!max) return <EmptyState compact title="No calls in this period" description="Calls appear here a few minutes after they reach the gateway." />;
  return (
    <>
      <Segmented size="small" style={{ marginBottom: 12 }} value={view} onChange={(v) => setView(v as 'chart' | 'table')}
        options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
      {view === 'chart' ? (
        <div role="img" aria-label={`Calls per day over the last ${u.days} days, highest ${max}`}>
          <Column data={s} xField="date" yField="calls" height={220} autoFit
            theme={{ type: dark ? 'classicDark' : 'classic', view: { viewFill: 'transparent' } }}
            style={{ fill: bar, maxWidth: 24, radiusTopLeft: 4, radiusTopRight: 4 }}
            scale={{ x: { paddingInner: 0.15, paddingOuter: 0.05 }, y: { domainMin: 0, nice: true } }}
            axis={{
              x: { ...ink, title: false, tick: false, line: true, lineStroke: token.colorBorderSecondary, lineStrokeOpacity: 1,
                labelFormatter: (d: string) => dayjs(d).format('DD MMM'), labelFilter: (d: string) => tickDays.has(d), labelAutoRotate: false },
              y: { ...ink, title: false, tick: false, line: false, tickCount: 4, tickFilter: (v: number) => Number.isInteger(v),
                grid: true, gridStroke: token.colorBorderSecondary, gridStrokeOpacity: 1, gridLineWidth: 1, gridLineDash: [0, 0] },
            }}
            interaction={{
              elementHighlight: { background: true, region: true },
              tooltip: { region: true, css: { '.g2-tooltip': { 'font-family': FONT_FAMILY, 'font-size': `${token.fontSizeSM}px` } } },
            }}
            state={{ active: { fill: bar, backgroundFill: bar, backgroundFillOpacity: dark ? 0.14 : 0.08 }, inactive: { fill: bar } }}
            tooltip={{
              title: (d: { date: string }) => dayjs(d.date).format('ddd DD MMM'),
              items: [{ field: 'calls', name: 'Calls' }, { field: 'errors', name: 'Errors', color: 'transparent' }],
            }} />
        </div>
      ) : (
        <Table size="small" rowKey="date" pagination={{ pageSize: 10, size: 'small' }} dataSource={[...s].reverse()}
          columns={[
            { title: 'Day', dataIndex: 'date', render: (d: string) => dayjs(d).format('ddd DD MMM YYYY') },
            { title: 'Calls', dataIndex: 'calls', align: 'right', render: n },
            { title: 'Errors', dataIndex: 'errors', align: 'right', render: n },
          ]} />
      )}
    </>
  );
}
