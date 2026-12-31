import { useMemo, useState } from 'react';
import { Alert, App, Button, Card, Col, DatePicker, Drawer, Form, Input, Row, Select, Space, Statistic, Table, Tabs, Tag, theme, Typography } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import type { Dayjs } from 'dayjs';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { LcApi, LcLevel, LcState, LcTask, Role } from '../../types';
import { CompatView, FindingsTable, LEVEL_COLOR } from '../../components/lifecycle/CompatView';

/**
 * F10 API lifecycle, versioning & deprecation (RACI): PRODUCT_OWNER owns lifecycle decisions, sunset dates and consumer
 * communication; ARCHITECT the versioning policy and diff rules; DESIGNER compatible changes or new majors; DEVELOPER runs
 * v2 next to v1; OPS retirement and remaining traffic; DATA retention and data entries on retirement.
 */
export const LIFECYCLE_STAFF: Role[] = ['PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'OPS', 'DATA', 'SECURITY', 'TESTER', 'PUBLISHER'];

export const STATE_COLOR: Record<LcState, string> = { PLANNED: 'purple', DESIGN: 'gold', BUILD: 'cyan', PUBLISHED: 'green', DEPRECATED: 'orange', RETIRED: 'default', REJECTED: 'red' };
export const StateTag = ({ s }: { s: LcState }) => <Tag color={STATE_COLOR[s]}>{s.toLowerCase()}</Tag>;

function useParamsState() {
  const [params, setParams] = useSearchParams();
  const update = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };
  return { params, update };
}

// ---------------------------------------------------------------- API drawer
function ApiDrawer({ designId, onClose }: { designId: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['lc-api', designId], queryFn: () => api.lifecycle.api(designId!), enabled: !!designId });
  const impact = useQuery({ queryKey: ['lc-impact', designId], queryFn: () => api.lifecycle.impact(designId!), enabled: !!designId });
  const [cmp, setCmp] = useState<{ from?: string; to?: string }>({});
  const comparison = useQuery({ queryKey: ['lc-compare', cmp.from, cmp.to], queryFn: () => api.lifecycle.compare(cmp.from!, cmp.to!), enabled: !!cmp.from && !!cmp.to && cmp.from !== cmp.to });
  const x = q.data;
  const sel = x?.versions.find((v) => v.designId === designId);
  const opts = (x?.versions ?? []).map((v) => ({ value: v.designId, label: `v${v.version} (${v.state.toLowerCase()})` }));
  return (
    <Drawer width={980} open={!!designId} onClose={onClose} destroyOnHidden title={sel ? <>{sel.title} <Typography.Text type="secondary">{sel.name} v{sel.version}</Typography.Text> <StateTag s={sel.state} /></> : 'API'}>
      {!x || !sel ? <ListSkeleton /> : (
        <Tabs items={[
          {
            key: 'versions', label: 'Versions', children: (
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                <Table size="small" rowKey="designId" dataSource={x.versions} pagination={false}
                  columns={[
                    { title: 'Version', dataIndex: 'version', render: (v: string, r) => <Link to={`/designs/${r.designId}`}>v{v}</Link> },
                    { title: 'State', dataIndex: 'state', render: (s: LcState) => <StateTag s={s} /> },
                    { title: 'Environments', dataIndex: 'environments', render: (e: string[]) => e.join(', ') || '–' },
                    { title: 'Consumers', dataIndex: 'consumers', align: 'right' as const },
                    { title: 'Sunset', dataIndex: 'sunsetDate', render: (s: string | null, r) => (s ? <>{s}{r.pastSunset && <Tag color="red" style={{ marginLeft: 4 }}>past</Tag>}</> : '–') },
                    { title: 'Compatibility', key: 'c', render: (_: unknown, r: LcApi) => (r.compat?.baselineVersion
                      ? <>vs v{r.compat.baselineVersion}: <Tag color={r.compat.counts.BREAKING ? 'red' : 'green'}>{r.compat.requiredBump}</Tag>{!r.compat.ok && <Tag color="red">failed</Tag>}</>
                      : <Typography.Text type="secondary">{r.compat ? 'first version' : 'not checked'}</Typography.Text>) },
                  ]} />
                <Card size="small" title={`Compatibility of v${sel.version}`}><CompatView c={x.compat} /></Card>
                <Card size="small" title="Compare two versions">
                  <Space wrap>
                    <Select style={{ width: 220 }} placeholder="older" options={opts} value={cmp.from} onChange={(v) => setCmp({ ...cmp, from: v })} />
                    <span>→</span>
                    <Select style={{ width: 220 }} placeholder="newer" options={opts} value={cmp.to} onChange={(v) => setCmp({ ...cmp, to: v })} />
                  </Space>
                  {comparison.error && <Alert style={{ marginTop: 8 }} type="error" showIcon message={errorBody(comparison.error).message} />}
                  {comparison.data && (
                    <div style={{ marginTop: 8 }}>
                      <Space wrap style={{ marginBottom: 8 }}>
                        <span>v{comparison.data.oldVersion} → v{comparison.data.newVersion}:</span>
                        {(['BREAKING', 'WARNING', 'COMPATIBLE', 'INFO'] as LcLevel[]).map((l) => <Tag key={l} color={LEVEL_COLOR[l]}>{l.toLowerCase()} {comparison.data!.counts[l]}</Tag>)}
                        <span>needs <b>{comparison.data.requiredBump}</b></span>
                      </Space>
                      <FindingsTable findings={comparison.data.findings} />
                    </div>
                  )}
                </Card>
              </Space>
            ),
          },
          {
            key: 'impact', label: 'Consumer impact', children: impact.isLoading ? <ListSkeleton /> : impact.error ? <Alert type="error" showIcon message={errorBody(impact.error).message} /> : impact.data && (
              <Space direction="vertical" style={{ width: '100%' }}>
                <Row gutter={16}>
                  <Col xs={24} sm={8}><Statistic title="Consumer apps" value={impact.data.totals.consumers} /></Col>
                  <Col xs={24} sm={8}><Statistic title="Calls, last 30 days" value={impact.data.totals.calls30 ?? '–'} /></Col>
                  <Col xs={24} sm={8}><Statistic title="Calls, last 90 days" value={impact.data.totals.calls90 ?? '–'} /></Col>
                </Row>
                {impact.data.notes.map((n) => <Alert key={n} type="info" showIcon message={n} />)}
                <Table size="small" rowKey="id" dataSource={impact.data.consumers} pagination={false}
                  columns={[
                    { title: 'App', dataIndex: 'app' },
                    { title: 'Consumer', dataIndex: 'consumer' },
                    { title: 'Environment', dataIndex: 'environment' },
                    { title: 'Owner', dataIndex: 'owner', render: (o: { name: string } | null) => o?.name ?? '–' },
                    { title: '30 days', dataIndex: 'calls30', align: 'right' as const, render: (n: number | null) => n ?? '–' },
                    { title: '90 days', dataIndex: 'calls90', align: 'right' as const, render: (n: number | null) => n ?? '–' },
                    { title: 'Since', dataIndex: 'since', render: (d: string) => fmtDate(d) },
                  ]} />
                {impact.data.unknownApps.length > 0 && (
                  <Alert type="warning" showIcon message="Traffic from apps the portal does not know"
                    description={impact.data.unknownApps.map((a) => `${a.app} (${a.environment}): ${a.calls90} calls in 90 days`).join(' · ')} />
                )}
              </Space>
            ),
          },
          {
            key: 'tasks', label: `Retirement tasks (${x.tasks.length})`, children: <TasksTable tasks={x.tasks} />,
          },
        ]} />
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------- inventory
function InventoryTab({ open }: { open: (id: string) => void }) {
  const { params, update } = useParamsState();
  const q = useQuery({ queryKey: ['lc-inventory'], queryFn: api.lifecycle.inventory });
  const [search, setSearch] = useState('');
  const state = params.get('state');
  const flag = params.get('flag');
  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (q.data?.apis ?? [])
      .filter((a) => (state ? a.state === state : a.state !== 'REJECTED'))
      .filter((a) => (flag === 'no-owner' ? !a.productOwner : flag === 'past-sunset' ? a.pastSunset : true))
      .filter((a) => !t || [a.name, a.title, a.productOwner?.name ?? '', a.designer.name].some((s) => s.toLowerCase().includes(t)));
  }, [q.data, state, flag, search]);
  const { token } = theme.useToken();
  if (q.error) return <Alert type="error" showIcon message={errorBody(q.error).message} />;
  if (!q.data) return <ListSkeleton />;
  const live = q.data.apis.filter((a) => a.state !== 'REJECTED');
  const noOwner = live.filter((a) => !a.productOwner).length;
  const summary = [
    ...(['DESIGN', 'BUILD', 'PUBLISHED', 'DEPRECATED'] as LcState[]).map((s) => ({
      key: s, label: s[0] + s.slice(1).toLowerCase(), value: live.filter((a) => a.state === s).length,
      active: state === s, warn: false, click: () => update({ state: state === s ? null : s }),
    })),
    { key: 'no-owner', label: 'Without product owner', value: noOwner, active: flag === 'no-owner', warn: noOwner > 0,
      click: () => update({ flag: flag === 'no-owner' ? null : 'no-owner' }) },
  ];
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Row gutter={[12, 12]} style={{ marginBottom: 4 }}>
        {summary.map((t) => (
          <Col xs={8} lg={{ flex: '1 1 0' }} key={t.key}>
            <Card hoverable size="small" onClick={t.click} aria-pressed={t.active} role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t.click(); } }}
              style={{ height: '100%', borderColor: t.active ? token.colorPrimary : undefined, background: t.active ? token.colorPrimaryBg : undefined }}>
              <Statistic title={t.label} value={t.value} valueStyle={t.warn ? { color: token.colorWarningText } : undefined} />
            </Card>
          </Col>
        ))}
      </Row>
      <Space wrap>
        <Select allowClear style={{ width: 180 }} placeholder="State (not rejected)" value={state ?? undefined} onChange={(v) => update({ state: v ?? null })}
          options={(['DESIGN', 'BUILD', 'PUBLISHED', 'DEPRECATED', 'RETIRED', 'REJECTED'] as LcState[]).map((s) => ({ value: s, label: s.toLowerCase() }))} />
        <Select allowClear style={{ width: 200 }} placeholder="Attention" value={flag ?? undefined} onChange={(v) => update({ flag: v ?? null })}
          options={[{ value: 'no-owner', label: 'without product owner' }, { value: 'past-sunset', label: 'past sunset date' }]} />
        <Input.Search allowClear placeholder="API, owner or designer" style={{ width: 260 }} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Typography.Text type="secondary">{rows.length} version(s)</Typography.Text>
      </Space>
      <Table size="small" rowKey="designId" dataSource={rows} pagination={{ pageSize: 25 }}
        columns={[
          { title: 'API', dataIndex: 'name', render: (n: string, a: LcApi) => <a onClick={() => open(a.designId)}><b>{n}</b> v{a.version}</a> },
          { title: 'Title', dataIndex: 'title', responsive: ['md'] },
          { title: 'State', dataIndex: 'state', width: 110, render: (s: LcState) => <StateTag s={s} /> },
          { title: 'Product owner', dataIndex: 'productOwner', responsive: ['sm'], render: (p: { name: string } | null) => p?.name ?? <Tag color="red">none</Tag> },
          { title: 'Consumers', dataIndex: 'consumers', width: 95, align: 'right' as const, responsive: ['md'] },
          { title: 'Environments', dataIndex: 'environments', responsive: ['sm'], render: (e: string[]) => e.join(', ') || '–' },
          { title: 'Sunset', dataIndex: 'sunsetDate', width: 150, responsive: ['lg'], render: (s: string | null, a: LcApi) => (s ? <>{s}{a.pastSunset ? <Tag color="red" style={{ marginLeft: 4 }}>past</Tag> : a.daysToSunset !== null ? <Typography.Text type="secondary"> ({a.daysToSunset} d)</Typography.Text> : null}</> : '–') },
          { title: 'Compatibility', key: 'c', width: 150, responsive: ['lg'], render: (_: unknown, a: LcApi) => (a.compat?.baselineVersion ? <Tag color={a.compat.counts.BREAKING ? 'red' : 'green'}>{a.compat.requiredBump} vs v{a.compat.baselineVersion}</Tag> : '–') },
        ]} />
    </Space>
  );
}

// ---------------------------------------------------------------- planned
function PlannedTab() {
  const { user } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['lc-plans'], queryFn: () => api.lifecycle.plans() });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const canPlan = !!user?.roles.some((r) => r === 'PRODUCT_OWNER' || r === 'ADMIN');
  const create = async (v: { name: string; title: string; purpose: string; domain?: string; consumerType: string; targetDate?: Dayjs }) => {
    setBusy(true);
    try {
      await api.lifecycle.createPlan({ ...v, targetDate: v.targetDate ? v.targetDate.format('YYYY-MM-DD') : undefined });
      message.success('Planned – designers are notified');
      setOpen(false);
      qc.invalidateQueries({ queryKey: ['lc-plans'] });
      qc.invalidateQueries({ queryKey: ['lc-inventory'] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (id: string) => {
    const reason = window.prompt('Why is this API no longer planned?');
    if (!reason) return;
    try {
      await api.lifecycle.cancelPlan(id, reason);
      qc.invalidateQueries({ queryKey: ['lc-plans'] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {canPlan && <Button type="primary" onClick={() => setOpen(true)}>Plan an API</Button>}
      <Table size="small" rowKey="id" loading={q.isLoading} dataSource={q.data ?? []} pagination={{ pageSize: 25 }}
        columns={[
          { title: 'API', dataIndex: 'name', render: (n: string, p) => <><b>{n}</b><div><Typography.Text type="secondary">{p.title}</Typography.Text></div></> },
          { title: 'Purpose', dataIndex: 'purpose', ellipsis: true, responsive: ['md'] },
          { title: 'Consumers', dataIndex: 'consumer_type', width: 110, responsive: ['lg'] },
          { title: 'Target', dataIndex: 'target_date', width: 110, responsive: ['sm'], render: (d: string | null) => d ?? '–' },
          { title: 'Product owner', dataIndex: 'product_owner_name', responsive: ['lg'] },
          { title: 'Status', dataIndex: 'status', width: 120, render: (s: string, p) => (s === 'STARTED' && p.design_id ? <Link to={`/designs/${p.design_id}`}><Tag color="green">started v{p.design_version}</Tag></Link> : <Tag color={s === 'PLANNED' ? 'purple' : 'default'}>{s.toLowerCase()}</Tag>) },
          { title: '', key: 'a', width: 90, render: (_: unknown, p) => (p.status === 'PLANNED' && (p.product_owner_id === user?.id || user?.roles.includes('ADMIN')) ? <Button size="small" danger onClick={() => cancel(p.id)}>Cancel</Button> : null) },
        ]} />
      <Drawer title="Plan an API" open={open} onClose={() => setOpen(false)} width={520} destroyOnHidden>
        <Form layout="vertical" onFinish={create} initialValues={{ consumerType: 'INTERNAL' }}>
          <Form.Item name="name" label="API name (x-api-metadata.apiName)" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]*[a-z0-9]$/, message: 'kebab-case, e.g. customer-accounts' }]}><Input /></Form.Item>
          <Form.Item name="title" label="Title" rules={[{ required: true, min: 3 }]}><Input /></Form.Item>
          <Form.Item name="purpose" label="Purpose and consumers" rules={[{ required: true, min: 10 }]}><Input.TextArea rows={4} /></Form.Item>
          <Form.Item name="domain" label="Domain"><Input /></Form.Item>
          <Form.Item name="consumerType" label="Consumer type" rules={[{ required: true }]}>
            <Select options={['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP'].map((v) => ({ value: v, label: v }))} />
          </Form.Item>
          <Form.Item name="targetDate" label="Target date"><DatePicker /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Plan</Button>
        </Form>
      </Drawer>
    </Space>
  );
}

// ---------------------------------------------------------------- deprecations
function DeprecationsTab({ open }: { open: (id: string) => void }) {
  const q = useQuery({ queryKey: ['lc-inventory'], queryFn: api.lifecycle.inventory });
  const rows = (q.data?.apis ?? []).filter((a) => a.state === 'DEPRECATED').sort((a, b) => (a.sunsetDate ?? '').localeCompare(b.sunsetDate ?? ''));
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
        Deprecated versions by sunset date. Open one for its consumers and their remaining traffic. The product owner deprecates, reminds and retires on the design page.
      </Typography.Paragraph>
      <Table size="small" rowKey="designId" loading={q.isLoading} dataSource={rows} pagination={false}
        columns={[
          { title: 'API', dataIndex: 'name', render: (n: string, a: LcApi) => <a onClick={() => open(a.designId)}><b>{n}</b> v{a.version}</a> },
          { title: 'Sunset', dataIndex: 'sunsetDate', render: (s: string | null, a: LcApi) => <>{s ?? '–'}{a.pastSunset && <Tag color="red" style={{ marginLeft: 4 }}>past – retire</Tag>}</> },
          { title: 'Days left', dataIndex: 'daysToSunset', responsive: ['sm'], align: 'right' as const, render: (d: number | null) => (d === null ? '–' : d < 0 ? 0 : d) },
          { title: 'Consumers left', dataIndex: 'consumers', align: 'right' as const, render: (n: number) => (n ? <b>{n}</b> : <Tag color="green">0 – can retire</Tag>) },
          { title: 'Replacement', dataIndex: 'replacement', responsive: ['md'], render: (r: LcApi['replacement']) => (r ? <Link to={`/designs/${r.id}`}>v{r.version}</Link> : '–') },
          { title: 'Product owner', dataIndex: 'productOwner', responsive: ['lg'], render: (p: { name: string } | null) => p?.name ?? <Tag color="red">none</Tag> },
          { title: '', key: 'd', responsive: ['md'], render: (_: unknown, a: LcApi) => <Link to={`/designs/${a.designId}`}>Design page</Link> },
        ]} />
    </Space>
  );
}

// ---------------------------------------------------------------- tasks
function TasksTable({ tasks }: { tasks: LcTask[] }) {
  const { user } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const done = async (t: LcTask) => {
    const note = window.prompt(`What was done? (${t.title})`);
    if (!note) return;
    try {
      await api.lifecycle.completeTask(t.id, note);
      message.success('Task done');
      qc.invalidateQueries({ queryKey: ['lc-tasks'] });
      qc.invalidateQueries({ queryKey: ['lc-api'] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  return (
    <Table size="small" rowKey="id" dataSource={tasks} pagination={false} expandable={{ expandedRowRender: (t) => <Typography.Paragraph style={{ margin: 0 }}>{t.detail}{t.note && <><br /><b>Done:</b> {t.note}</>}</Typography.Paragraph> }}
      columns={[
        { title: 'Task', dataIndex: 'title' },
        { title: 'Role', dataIndex: 'role', width: 80, responsive: ['sm'] },
        { title: 'Status', dataIndex: 'status', width: 90, render: (s: string) => <Tag color={s === 'OPEN' ? 'gold' : 'green'}>{s.toLowerCase()}</Tag> },
        { title: 'Done by', key: 'by', responsive: ['md'], render: (_: unknown, t: LcTask) => (t.done_by_name ? <>{t.done_by_name} · {fmtDate(t.done_at ?? undefined)}</> : '–') },
        { title: '', key: 'a', width: 100, render: (_: unknown, t: LcTask) => (t.status === 'OPEN' && user?.roles.some((r) => r === t.role || r === 'ADMIN') ? <Button size="small" type="primary" onClick={() => done(t)}>Mark done</Button> : null) },
      ]} />
  );
}

function TasksTab() {
  const q = useQuery({ queryKey: ['lc-tasks'], queryFn: () => api.lifecycle.tasks() });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
        Retiring a version opens two tasks: OPS undeploys it and revokes its products (production through the release-prod job), DATA checks retention and removes its data registrations.
      </Typography.Paragraph>
      {q.isLoading ? <ListSkeleton /> : <TasksTable tasks={q.data ?? []} />}
    </Space>
  );
}

// ---------------------------------------------------------------- overview
function OverviewTab({ open }: { open: (id: string) => void }) {
  const k = useQuery({ queryKey: ['lc-kpis'], queryFn: () => api.lifecycle.kpis(365) });
  if (!k.data) return <ListSkeleton />;
  const x = k.data;
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="Breaking changes caught before release" value={x.breakingChanges.caughtPct ?? '–'} suffix={x.breakingChanges.caughtPct === null ? '' : '%'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{x.breakingChanges.caughtAtDesign} blocked at design, {x.breakingChanges.escaped} approved without a new major · target 100 %</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="APIs past their sunset date" value={x.pastSunset.length} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{x.deprecated} deprecated in total</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Median migration time" value={x.migrationDays.median ?? '–'} suffix={x.migrationDays.median === null ? '' : 'days'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>deprecation → retirement, {x.migrationDays.retired} retired in a year</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="APIs with an owner and a state" value={x.ownership.pct ?? '–'} suffix={x.ownership.pct === null ? '' : '%'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{x.ownership.withOwner} of {x.ownership.apis} versions have a product owner</Typography.Text></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}><Card title="By state">
          <Space wrap>{(Object.keys(x.byState) as LcState[]).map((s) => <Tag key={s} color={STATE_COLOR[s]}>{s.toLowerCase()} {x.byState[s]}</Tag>)}</Space>
          <Descriptions column={1} size="small" style={{ marginTop: 8 }}>
            <Descriptions.Item label="New major versions (year)">{x.breakingChanges.newMajorVersions}</Descriptions.Item>
            <Descriptions.Item label="Open retirement tasks">{Object.entries(x.openTasks).map(([r, n]) => `${r} ${n}`).join(', ') || 'none'}</Descriptions.Item>
          </Descriptions>
        </Card></Col>
        <Col xs={24} md={8}><Card title="Past sunset date">
          {x.pastSunset.length ? x.pastSunset.map((p) => <div key={p.designId}><a onClick={() => open(p.designId)}>{p.name} v{p.version}</a> – {p.sunsetDate}, {p.consumers} consumer(s)</div>) : <Typography.Text type="secondary">None</Typography.Text>}
        </Card></Col>
        <Col xs={24} md={8}><Card title="Without product owner">
          {x.ownership.withoutOwner.length ? x.ownership.withoutOwner.map((p) => <div key={p.designId}><a onClick={() => open(p.designId)}>{p.name} v{p.version}</a> <StateTag s={p.state} /></div>) : <Typography.Text type="secondary">None</Typography.Text>}
        </Card></Col>
      </Row>
    </Space>
  );
}

// ---------------------------------------------------------------- policy
function PolicyTab() {
  const q = useQuery({ queryKey: ['lc-standard'], queryFn: api.lifecycle.standard });
  if (!q.data) return <ListSkeleton />;
  const s = q.data;
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card title="Versioning policy"><ul style={{ margin: 0, paddingLeft: 18 }}>{s.versioningPolicy.map((p) => <li key={p}>{p}</li>)}</ul></Card>
      <Card title="Lifecycle states">
        <Table size="small" rowKey="key" pagination={false} dataSource={s.states}
          columns={[
            { title: 'State', dataIndex: 'key', width: 120, render: (k: LcState) => <StateTag s={k} /> },
            { title: 'Owner', dataIndex: 'owner', width: 140, responsive: ['sm'] },
            { title: 'Entry', dataIndex: 'entry', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }) },
            { title: 'Exit', dataIndex: 'exit', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }) },
          ]} />
      </Card>
      <Card title="Version rules">
        {s.versionRules.map((r) => <div key={r.id}><Tag color={r.severity === 'error' ? 'red' : 'orange'}>{r.id}</Tag>{r.text}</div>)}
      </Card>
      <Card title="Change classification (ci/scripts/oas-diff.js – the portal and the pipeline gate use the same file)">
        <Table size="small" rowKey="id" pagination={false} dataSource={s.rules}
          columns={[
            { title: 'Rule', dataIndex: 'id', onCell: () => ({ style: { wordBreak: 'break-all' as const } }), render: (r: string) => <code style={{ whiteSpace: 'normal' }}>{r}</code> },
            { title: 'Level', dataIndex: 'level', width: 120, render: (l: LcLevel) => <Tag color={LEVEL_COLOR[l]}>{l.toLowerCase()}</Tag> },
            { title: 'Meaning', dataIndex: 'text', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }) },
          ]} />
      </Card>
    </Space>
  );
}

export default function InventoryPage() {
  const { params, update } = useParamsState();
  const tab = params.get('tab') ?? 'inventory';
  const selected = params.get('api');
  const open = (id: string) => update({ api: id });
  return (
    <>
      <PageHeader title="API Inventory & Versions" subtitle="Every API version with its lifecycle state, owner, consumers and compatibility; planned APIs, deprecations, retirement tasks (F10)" />
      <Tabs activeKey={tab} onChange={(k) => update({ tab: k, state: null, flag: null })}
        items={[
          { key: 'inventory', label: 'Inventory', children: <InventoryTab open={open} /> },
          { key: 'planned', label: 'Planned', children: <PlannedTab /> },
          { key: 'deprecations', label: 'Deprecations', children: <DeprecationsTab open={open} /> },
          { key: 'tasks', label: 'Retirement tasks', children: <TasksTab /> },
          { key: 'overview', label: 'Overview', children: <OverviewTab open={open} /> },
          { key: 'policy', label: 'Versioning policy', children: <PolicyTab /> },
        ]} />
      <ApiDrawer designId={selected} onClose={() => update({ api: null })} />
    </>
  );
}
