import { Card, Col, Row, Segmented, Statistic, Table, Tooltip, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { SearchX } from 'lucide-react';
import { api, type AnalyticsSummary } from '../../api';
import { PageHeader } from '../../components/common';
import { EmptyState, StatSkeleton } from '../../components/feedback';
import './AnalyticsPage.css';

/**
 * Portal analytics (ADMIN): who uses the portal, which pages and APIs, which searches find nothing and where
 * onboarding stalls – so the next improvement is chosen with data. Events are kept 180 days.
 */
export default function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const { data, isLoading } = useQuery({ queryKey: ['analytics', days], queryFn: () => api.analytics.summary(days) });

  return (
    <>
      <PageHeader title="Portal analytics" subtitle="How the portal is used – to decide what to improve next"
        extra={<Segmented value={days} onChange={(v) => setDays(v as number)} options={[{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]} />} />

      <Row gutter={[16, 16]}>
        {([
          ['Active users', data?.totals.activeUsers],
          ['Page views', data?.totals.pageViews],
          ['API pages viewed', data?.totals.apiViews],
          ['Searches', data?.totals.searches],
        ] as const).map(([label, value]) => (
          <Col xs={12} lg={6} key={label}>
            <Card>{isLoading ? <><Typography.Text type="secondary">{label}</Typography.Text><br /><StatSkeleton /></> : <Statistic title={label} value={value ?? 0} />}</Card>
          </Col>
        ))}
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={14}>
          <Card title="Active users per day">{data && <DailyChart data={data} />}</Card>
        </Col>
        <Col xs={24} xl={10}>
          <Card title="Onboarding funnel" extra={<Typography.Text type="secondary">last {days} days</Typography.Text>}>
            {data && <Funnel funnel={data.funnel} />}
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={12}>
          <Card title="Most viewed APIs">
            <Table size="small" rowKey="id" pagination={false} loading={isLoading} dataSource={data?.topApis}
              locale={{ emptyText: <EmptyState compact title="No API pages viewed yet" description="Views appear here when people open APIs in the catalog." /> }}
              columns={[
                { title: 'API', dataIndex: 'title', render: (t, r) => (t ? <Link to={`/catalog/${r.id}`}>{t} v{r.version}</Link> : <Typography.Text type="secondary">Removed API</Typography.Text>) },
                { title: 'Views', dataIndex: 'views', align: 'right', width: 90 },
                { title: 'People', dataIndex: 'users', align: 'right', width: 90 },
              ]} />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="Most visited pages">
            <Table size="small" rowKey="path" pagination={false} loading={isLoading} dataSource={data?.topPages}
              locale={{ emptyText: <EmptyState compact title="No page views yet" /> }}
              columns={[
                { title: 'Page', dataIndex: 'path', render: (p) => <code>{p}</code> },
                { title: 'Views', dataIndex: 'views', align: 'right', width: 90 },
                { title: 'People', dataIndex: 'users', align: 'right', width: 90 },
              ]} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={12}>
          <Card title="Searches that found nothing" extra={<Typography.Text type="secondary">missing APIs or wording</Typography.Text>}>
            <Table size="small" rowKey="term" pagination={false} loading={isLoading} dataSource={data?.emptySearches}
              locale={{ emptyText: <EmptyState compact icon={SearchX} title="Every search found something" description="Terms people searched for without results appear here – a hint for missing APIs or better descriptions." /> }}
              columns={[{ title: 'Search term', dataIndex: 'term' }, { title: 'Searches', dataIndex: 'searches', align: 'right', width: 100 }]} />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="Top searches">
            <Table size="small" rowKey="term" pagination={false} loading={isLoading} dataSource={data?.topSearches}
              locale={{ emptyText: <EmptyState compact title="No searches yet" /> }}
              columns={[{ title: 'Search term', dataIndex: 'term' }, { title: 'Searches', dataIndex: 'searches', align: 'right', width: 100 }]} />
          </Card>
        </Col>
      </Row>
    </>
  );
}

/** Single-series column chart (one hue, no legend) with a hover tooltip per day and a table view. */
function DailyChart({ data }: { data: AnalyticsSummary }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const byDay = new Map(data.daily.map((d) => [d.day, d]));
  const series = Array.from({ length: data.days }, (_, i) => {
    const day = dayjs().subtract(data.days - 1 - i, 'day').format('YYYY-MM-DD');
    return byDay.get(day) ?? { day, users: 0, views: 0 };
  });
  const max = Math.max(1, ...series.map((d) => d.users));
  const ticks = [series[0]!, series[Math.floor(series.length / 2)]!, series[series.length - 1]!];

  if (!data.daily.length) return <EmptyState compact title="No activity yet" description="Daily active users appear here once people use the portal." />;

  return (
    <>
      <Segmented size="small" style={{ marginBottom: 12 }} value={view} onChange={(v) => setView(v as 'chart' | 'table')}
        options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
      {view === 'chart' ? (
        <div className="analytics-chart" role="img" aria-label={`Active users per day over the last ${data.days} days, highest ${max}`}>
          <div className="analytics-chart-plot">
            <span className="analytics-chart-max">{max}</span>
            {series.map((d) => (
              <Tooltip key={d.day} title={<>{dayjs(d.day).format('ddd DD MMM')}<br />{d.users} active {d.users === 1 ? 'user' : 'users'} · {d.views} page views</>}>
                <div className="analytics-chart-col">
                  <div className="analytics-chart-bar" style={{ height: `${(d.users / max) * 100}%` }} />
                </div>
              </Tooltip>
            ))}
          </div>
          <div className="analytics-chart-axis">
            {ticks.map((t, i) => <span key={i}>{dayjs(t.day).format('DD MMM')}</span>)}
          </div>
        </div>
      ) : (
        <Table size="small" rowKey="day" pagination={{ pageSize: 10, size: 'small' }} dataSource={[...series].reverse()}
          columns={[{ title: 'Day', dataIndex: 'day', render: (d) => dayjs(d).format('ddd DD MMM YYYY') }, { title: 'Active users', dataIndex: 'users', align: 'right' }, { title: 'Page views', dataIndex: 'views', align: 'right' }]} />
      )}
    </>
  );
}

/** Onboarding funnel: one hue, value labels in text colour, percentage of the previous step. */
function Funnel({ funnel }: { funnel: AnalyticsSummary['funnel'] }) {
  const steps = [
    { label: 'Viewed an API page', value: funnel.viewedApi },
    { label: 'Opened the access request', value: funnel.openedWizard },
    { label: 'Submitted a request', value: funnel.submitted },
    { label: 'Approved', value: funnel.approved },
    { label: 'Credentials active', value: funnel.active },
  ];
  const max = Math.max(1, ...steps.map((s) => s.value));
  return (
    <div className="analytics-funnel">
      {steps.map((s, i) => {
        const prev = steps[i - 1]?.value;
        const pct = prev ? Math.round((s.value / prev) * 100) : null;
        return (
          <div className="analytics-funnel-row" key={s.label}>
            <div className="analytics-funnel-label">
              <span>{s.label}</span>
              <strong>{s.value}{pct !== null && <small> · {pct}% of previous</small>}</strong>
            </div>
            <div className="analytics-funnel-track"><div className="analytics-funnel-bar" style={{ width: `${(s.value / max) * 100}%` }} /></div>
          </div>
        );
      })}
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        The first two steps count people (page views); the last three count onboarding requests created in the period.
      </Typography.Text>
    </div>
  );
}
