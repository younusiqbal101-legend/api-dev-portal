import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Col, Drawer, Form, Input, List, Row, Select, Space, Statistic, Table, Tabs, Tag, Typography } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, fmtDate } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import type { Defect, DefectBody, Role, Severity, SuiteTest, TestingApi, TestRun, TestScenario } from '../../types';

/**
 * F9 API testing & quality (RACI): TESTER owns the test strategy, scenarios and evidence; DEVELOPER keeps the generated
 * tests green and fixes defects; SECURITY defines the security test set and reviews findings; DESIGNER writes the
 * examples the tests come from; OPS runs the test stages; PRODUCT_OWNER accepts business scenarios.
 */
export const TEST_STAFF: Role[] = ['TESTER', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DESIGNER', 'APPROVER', 'OPS', 'PRODUCT_OWNER', 'ARCHITECT', 'DATA'];
const SCENARIO_AUTHORS: Role[] = ['TESTER', 'DEVELOPER'];
const DEFECT_REPORTERS: Role[] = ['TESTER', 'DEVELOPER', 'REVIEWER', 'OPS', 'SECURITY', 'ARCHITECT', 'PRODUCT_OWNER'];
const SYNCERS: Role[] = ['TESTER', 'DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER'];

const RESULT_COLOR: Record<string, string> = { pass: 'green', fail: 'red', none: 'default', off: 'default', PASS: 'green', FAIL: 'red', SKIP: 'default' };
const SEV_COLOR: Record<Severity, string> = { CRITICAL: 'magenta', HIGH: 'red', MEDIUM: 'orange', LOW: 'default' };
const STATUS_COLOR: Record<string, string> = { DRAFT: 'default', SUBMITTED: 'gold', ACCEPTED: 'green', REJECTED: 'red', OPEN: 'red', FIXED: 'gold', CLOSED: 'green' };
const ResultTag = ({ r }: { r: string | null | undefined }) => (r ? <Tag color={RESULT_COLOR[r] ?? 'default'}>{r}</Tag> : <Tag>–</Tag>);
const KIND_LABEL: Record<string, string> = {
  POSITIVE: 'positive', AUTH_MISSING: 'missing auth → 401', SCOPE_WRONG: 'wrong scope → 403', NOT_FOUND: 'unknown id → 404', BODY_INVALID: 'invalid body → 400',
  STRING_TOO_LONG: 'over-long string → 400', PAYLOAD_TOO_LARGE: 'oversized payload → 413', RATE_LIMIT: 'rate limit → 429 (traffic profile)',
};

function useParamsState() {
  const [params, setParams] = useSearchParams();
  const update = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };
  return { params, update };
}
const useApis = () => useQuery({ queryKey: ['testing-apis'], queryFn: api.testing.apis });
const apiOptions = (apis: TestingApi[] | undefined) => (apis ?? []).map((a) => ({ value: a.proxy, label: `${a.proxy} – ${a.title} v${a.version}` }));

// ---------------------------------------------------------------- overview
function OverviewTab() {
  const [days, setDays] = useState(90);
  const k = useQuery({ queryKey: ['testing-kpis', days], queryFn: () => api.testing.kpis(days) });
  if (!k.data) return <ListSkeleton />;
  const x = k.data;
  const sev = (r: Record<Severity, number>) => (['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Severity[]).map((s) => <Tag key={s} color={SEV_COLOR[s]}>{s.toLowerCase()} {r[s]}</Tag>);
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Select style={{ width: 160 }} value={days} onChange={setDays} options={[30, 90, 180, 365].map((d) => ({ value: d, label: `last ${d} days` }))} />
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Operations with positive + negative tests" value={x.operationCoverage.pct ?? '–'} suffix={x.operationCoverage.pct === null ? '' : '%'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{x.operationCoverage.covered} of {x.operationCoverage.operations} operations in {x.operationCoverage.apis} APIs · target 100 %</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Executed coverage in dev (median)" value={x.executedCoverageDev ?? '–'} suffix={x.executedCoverageDev === null ? '' : '%'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>tests that ran (not skipped) in the latest dev run</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Contract violations per release" value={x.contractViolations.perRelease ?? '–'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{x.contractViolations.total} in {x.contractViolations.releases} tested revisions</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Escaped defects" value={x.escapedDefects.total} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>found in production</Typography.Text></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}><Card size="small" title="Test runs" style={{ height: '100%' }}>
          <Descriptions column={1} size="small">
            <Descriptions.Item label="Runs">{x.runs.total} ({x.runs.passed} pass, {x.runs.failed} fail)</Descriptions.Item>
            <Descriptions.Item label="Pass rate">{x.runs.passRatePct ?? '–'}{x.runs.passRatePct === null ? '' : ' %'}</Descriptions.Item>
            <Descriptions.Item label="Failed security tests">{x.securityTestFailures}</Descriptions.Item>
            <Descriptions.Item label="Skipped (no example)">{x.operationCoverage.missingExamples}</Descriptions.Item>
          </Descriptions></Card></Col>
        <Col xs={24} md={8}><Card size="small" title="Security findings by severity" style={{ height: '100%' }}>
          <Descriptions column={1} size="small" layout="vertical">
            <Descriptions.Item label="Security defects (all)"><Space size={[6, 6]} wrap>{sev(x.securityFindings)}</Space></Descriptions.Item>
            <Descriptions.Item label="Escaped to production"><Space size={[6, 6]} wrap>{sev(x.escapedDefects.bySeverity)}</Space></Descriptions.Item>
          </Descriptions>
        </Card></Col>
        <Col xs={24} md={8}><Card size="small" title="Defects and scenarios" style={{ height: '100%' }}>
          <Descriptions column={1} size="small">
            <Descriptions.Item label="Reported / open">{x.defects.total} / {x.defects.open}</Descriptions.Item>
            <Descriptions.Item label="By category">{Object.entries(x.defects.byCategory).filter(([, n]) => n).map(([c, n]) => <Tag key={c}>{c.toLowerCase()} {n}</Tag>)}</Descriptions.Item>
            <Descriptions.Item label="Median days to close">{x.defects.medianDaysToClose ?? '–'}</Descriptions.Item>
            <Descriptions.Item label="Scenarios">{x.scenarios.ACCEPTED} accepted, {x.scenarios.SUBMITTED} waiting, {x.scenarios.DRAFT} draft</Descriptions.Item>
          </Descriptions></Card></Col>
      </Row>
    </Space>
  );
}

// ---------------------------------------------------------------- APIs and suites
function SuiteDrawer({ proxy, onClose }: { proxy: string | null; onClose: () => void }) {
  const s = useQuery({ queryKey: ['testing-suite', proxy], queryFn: () => api.testing.suite(proxy!), enabled: !!proxy, retry: false });
  const download = () => {
    if (!s.data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(s.data.suite, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.data.proxy}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Drawer title={proxy ? `Generated tests – ${proxy}` : ''} width={980} open={!!proxy} onClose={onClose} destroyOnHidden extra={s.data && <Button onClick={download}>Download {s.data.path.split('/').pop()}</Button>}>
      {s.isError ? <Alert type="warning" showIcon message={errorBody(s.error).message} /> : !s.data ? <ListSkeleton /> : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Alert type="info" showIcon message={<>Generated from the approved contract of <b>{s.data.title} v{s.data.version}</b> and committed as <Typography.Text code>{s.data.path}</Typography.Text> at every provisioning. The pipelines run it after each deployment. Scenario suites of the testers live in <Typography.Text code>{s.data.functionalDir}</Typography.Text>.</>} />
          <Descriptions size="small" column={3} bordered>
            <Descriptions.Item label="Operations">{s.data.coverage.operations}</Descriptions.Item>
            <Descriptions.Item label="With positive + negative">{s.data.coverage.covered} ({s.data.coverage.pct ?? '–'} %)</Descriptions.Item>
            <Descriptions.Item label="Suite">{s.data.suite.hash.slice(0, 19)}…</Descriptions.Item>
          </Descriptions>
          <Table<SuiteTest> size="small" rowKey="id" pagination={false} dataSource={s.data.suite.tests}
            columns={[
              { title: 'Operation', dataIndex: 'operationId', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }), render: (o: string, t) => <><b>{o}</b><br /><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t.method} {t.path}</Typography.Text></> },
              { title: 'Test', dataIndex: 'kind', render: (k: string, t) => <>{KIND_LABEL[k] ?? k}<br /><Tag>{t.category.toLowerCase()}</Tag></> },
              { title: 'Expects', dataIndex: 'expect', width: 130, responsive: ['sm'], render: (e: SuiteTest['expect']) => <>{e.status.join(' | ')}{e.errorModel ? <><br /><small>error model</small></> : null}</> },
              { title: 'Credential', dataIndex: 'auth', width: 100, responsive: ['md'], render: (a: string) => (a === 'none' ? 'none' : a === 'limited' ? 'without scopes' : 'test app') },
              { title: 'Note', key: 'note', responsive: ['lg'], render: (_: unknown, t) => (t.skip ? <Typography.Text type="warning">skipped: {t.skip}</Typography.Text> : t.note ?? (t.mutating ? 'creates / changes data – not run in production' : '')) },
            ]} />
        </Space>
      )}
    </Drawer>
  );
}

function ApisTab() {
  const { params, update } = useParamsState();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const qc = useQueryClient();
  const apis = useApis();
  const [syncing, setSyncing] = useState<string | null>(null);
  const sync = async (proxy: string) => {
    setSyncing(proxy);
    try {
      const r = await api.testing.sync(proxy);
      message.success(`${r.recorded} new run(s)${r.notes.length ? ` – ${r.notes.join('; ')}` : ''}`);
      qc.invalidateQueries({ queryKey: ['testing-apis'] });
      qc.invalidateQueries({ queryKey: ['testing-runs'] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setSyncing(null);
    }
  };
  return (
    <>
      <Table<TestingApi> size="small" rowKey="proxy" loading={apis.isLoading} dataSource={apis.data ?? []}
        columns={[
          { title: 'API', dataIndex: 'proxy', render: (p: string, a) => <><b>{p}</b><br /><Typography.Text type="secondary" style={{ fontSize: 12 }}>{a.title} v{a.version}</Typography.Text></> },
          { title: 'Generated tests', dataIndex: 'tests', width: 120, align: 'right', responsive: ['md'] },
          { title: 'Coverage', key: 'cov', width: 130, render: (_: unknown, a) => (a.coverage ? <Tag color={a.coverage.pct === 100 ? 'green' : 'orange'}>{a.coverage.covered}/{a.coverage.operations} ops</Tag> : <Tag>request incomplete</Tag>) },
          { title: 'Missing examples', dataIndex: 'missingExamples', width: 120, responsive: ['lg'], render: (n: number) => (n ? <Tag color="orange">{n} skipped</Tag> : '–') },
          { title: 'Latest runs', dataIndex: 'latestRuns', responsive: ['sm'], render: (r: TestingApi['latestRuns']) => (r.length ? <Space wrap>{r.map((x) => <span key={x.environment}>{x.environment} <ResultTag r={x.result} /></span>)}</Space> : <Typography.Text type="secondary">none recorded</Typography.Text>) },
          { title: 'Open defects', dataIndex: 'openDefects', width: 100, responsive: ['md'], render: (n: number, a) => (n ? <a onClick={() => update({ tab: 'defects', proxy: a.proxy })}>{n}</a> : '–') },
          { title: '', key: 'a', render: (_: unknown, a) => (
            <Space wrap size={4}>
              <Button size="small" disabled={!a.coverage} onClick={() => update({ suite: a.proxy })}>Tests</Button>
              {hasRole(...SYNCERS) && <Button size="small" loading={syncing === a.proxy} onClick={() => sync(a.proxy)}>Sync runs</Button>}
            </Space>
          ) },
        ]} />
      <SuiteDrawer proxy={params.get('suite')} onClose={() => update({ suite: null })} />
    </>
  );
}

// ---------------------------------------------------------------- runs
function RunsTab() {
  const { params, update } = useParamsState();
  const apis = useApis();
  const proxy = params.get('proxy') ?? '';
  const result = params.get('result') ?? '';
  const runs = useQuery({ queryKey: ['testing-runs', proxy, result], queryFn: () => api.testing.runs({ proxy: proxy || undefined, result: result || undefined }) });
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Select allowClear showSearch placeholder="API" style={{ width: 320 }} value={proxy || undefined} options={apiOptions(apis.data)} onChange={(v) => update({ proxy: v ?? null })} />
        <Select allowClear placeholder="Result" style={{ width: 140 }} value={result || undefined} options={['pass', 'fail', 'none', 'off'].map((r) => ({ value: r, label: r }))} onChange={(v) => update({ result: v ?? null })} />
      </Space>
      <Table<TestRun> size="small" rowKey="id" loading={runs.isLoading} dataSource={runs.data ?? []}
        expandable={{ rowExpandable: (r) => r.failures.length > 0, expandedRowRender: (r) => (
          <List size="small" dataSource={r.failures} renderItem={(f) => (
            <List.Item><Space direction="vertical" size={0}>
              <span><b>{f.id}</b> <Tag>{f.category.toLowerCase()}</Tag> HTTP {f.httpStatus ?? '–'}</span>
              <Typography.Text type="secondary">{f.reason ?? f.violations.map((v) => `${v.path} ${v.rule}`).join('; ')}</Typography.Text>
            </Space></List.Item>
          )} />
        ) }}
        columns={[
          { title: 'When', dataIndex: 'ran_at', width: 150, render: (d: string) => fmtDate(d) },
          { title: 'API', dataIndex: 'proxy_name' },
          { title: 'Environment', dataIndex: 'environment', responsive: ['md'], render: (e: string, r) => <>{e}{r.revision && <> · r{r.revision}</>}{r.profile && <> · <small>{r.profile}</small></>}</> },
          { title: 'Result', dataIndex: 'result', width: 80, render: (x: string) => <ResultTag r={x} /> },
          { title: 'Pass / fail / skip', key: 'n', responsive: ['sm'], render: (_: unknown, r) => `${r.passed} / ${r.failed} / ${r.skipped}` },
          { title: 'Contract', dataIndex: 'contract_violations', width: 80, align: 'right', responsive: ['lg'] },
          { title: 'Security', dataIndex: 'security_failures', width: 80, align: 'right', responsive: ['lg'] },
          { title: 'Coverage', dataIndex: 'coverage_pct', width: 90, responsive: ['md'], render: (c: number | null) => (c === null ? '–' : `${c} %`) },
          { title: '', dataIndex: 'build_url', width: 70, render: (u: string | null) => (u ? <a href={u} target="_blank" rel="noreferrer">build</a> : null) },
        ]} />
    </Space>
  );
}

// ---------------------------------------------------------------- scenarios
function ScenarioDrawer({ id, creating, onClose }: { id: string | null; creating: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { user, hasRole } = useAuth();
  const apis = useApis();
  const s = useQuery({ queryKey: ['testing-scenario', id], queryFn: () => api.testing.scenario(id!), enabled: !!id });
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  useEffect(() => {
    setComment('');
    if (s.data) form.setFieldsValue({ proxyName: s.data.proxy_name, title: s.data.title, steps: s.data.steps, operations: s.data.operations, featurePath: s.data.feature_path ?? undefined });
    else form.resetFields();
  }, [s.data, id, creating, form]);
  const act = async (fn: () => Promise<unknown>, ok: string, close = false) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      qc.invalidateQueries({ queryKey: ['testing-scenarios'] });
      qc.invalidateQueries({ queryKey: ['testing-scenario', id] });
      if (close) onClose();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const x = s.data;
  const canEdit = hasRole(...SCENARIO_AUTHORS) && (!x || (x.status !== 'SUBMITTED' && (x.created_by === user?.id || hasRole('TESTER'))));
  const save = (v: any) => {
    const body = { ...v, operations: v.operations ?? [], featurePath: v.featurePath || undefined };
    return act(() => (x ? api.testing.updateScenario(x.id, body) : api.testing.createScenario(body)), x ? 'Saved – submit it again for acceptance' : 'Scenario created', !x);
  };
  return (
    <Drawer title={x ? x.title : 'New business scenario'} width={680} open={!!id || creating} onClose={onClose} destroyOnHidden>
      {id && !x ? <ListSkeleton /> : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {x && (
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="Status"><Tag color={STATUS_COLOR[x.status]}>{x.status}</Tag></Descriptions.Item>
              <Descriptions.Item label="Written by">{x.created_by_name ?? '–'}, {fmtDate(x.created_at)}</Descriptions.Item>
              {x.decided_at && <Descriptions.Item label="Decision">{x.decided_by_name}, {fmtDate(x.decided_at)}: {x.decision_comment}</Descriptions.Item>}
            </Descriptions>
          )}
          <Form form={form} layout="vertical" onFinish={save} disabled={!canEdit}>
            <Form.Item name="proxyName" label="API" rules={[{ required: true }]}><Select showSearch disabled={!!x || !canEdit} options={apiOptions(apis.data)} /></Form.Item>
            <Form.Item name="title" label="Title" rules={[{ required: true, min: 3 }]}><Input placeholder="Partner opens an account and reads it back" /></Form.Item>
            <Form.Item name="steps" label="Given / When / Then" rules={[{ required: true, min: 20 }]} extra="Business language and test data only – never production data or credentials.">
              <Input.TextArea rows={8} placeholder={'Given a partner app with the accounts.write scope\nWhen it creates an account with a valid body\nThen it gets 201 and a Location header\nAnd reading that location returns the account'} />
            </Form.Item>
            <Form.Item name="operations" label="Operations"><Select mode="tags" placeholder="createAccount, getAccount" /></Form.Item>
            <Form.Item name="featurePath" label="Executable version in the APIM repo" rules={[{ pattern: /^tests\/functional\/[A-Za-z0-9._/-]+$/, message: 'a path under tests/functional/' }]}>
              <Input placeholder="tests/functional/customer-accounts-v1/open-account.feature" />
            </Form.Item>
            {canEdit && <Button htmlType="submit" type={x ? 'default' : 'primary'} loading={busy}>{x ? 'Save' : 'Create'}</Button>}
          </Form>
          {x && canEdit && ['DRAFT', 'REJECTED'].includes(x.status) && (
            <Button type="primary" loading={busy} onClick={() => act(() => api.testing.submitScenario(x.id), 'Sent to the product owner')}>Submit for acceptance</Button>
          )}
          {x && x.status === 'SUBMITTED' && hasRole('PRODUCT_OWNER') && x.created_by !== user?.id && (
            <Card size="small" title="Accept (product owner)">
              <Input.TextArea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (required)" />
              <Space style={{ marginTop: 8 }}>
                <Button type="primary" loading={busy} disabled={comment.trim().length < 3} onClick={() => act(() => api.testing.decideScenario(x.id, { decision: 'ACCEPTED', comment }), 'Accepted')}>Accept</Button>
                <Button danger loading={busy} disabled={comment.trim().length < 3} onClick={() => act(() => api.testing.decideScenario(x.id, { decision: 'REJECTED', comment }), 'Rejected')}>Reject</Button>
              </Space>
            </Card>
          )}
        </Space>
      )}
    </Drawer>
  );
}

function ScenariosTab() {
  const { params, update } = useParamsState();
  const { hasRole } = useAuth();
  const apis = useApis();
  const proxy = params.get('proxy') ?? '';
  const status = params.get('status') ?? '';
  const list = useQuery({ queryKey: ['testing-scenarios', proxy, status], queryFn: () => api.testing.scenarios({ proxy: proxy || undefined, status: status || undefined }) });
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Select allowClear showSearch placeholder="API" style={{ width: 320 }} value={proxy || undefined} options={apiOptions(apis.data)} onChange={(v) => update({ proxy: v ?? null })} />
        <Select allowClear placeholder="Status" style={{ width: 150 }} value={status || undefined} options={['DRAFT', 'SUBMITTED', 'ACCEPTED', 'REJECTED'].map((s) => ({ value: s, label: s }))} onChange={(v) => update({ status: v ?? null })} />
        {hasRole(...SCENARIO_AUTHORS) && <Button type="primary" onClick={() => update({ newScenario: '1' })}>New scenario</Button>}
      </Space>
      <Table<TestScenario> size="small" rowKey="id" loading={list.isLoading} dataSource={list.data ?? []}
        locale={{ emptyText: <EmptyState compact title="No scenarios yet" description="A scenario describes a business flow the product owner accepts; accepted scenarios become tests." /> }}
        onRow={(r) => ({ onClick: () => update({ scenario: r.id }), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Scenario', dataIndex: 'title', render: (t: string, r) => <><b>{t}</b><br /><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.proxy_name}{r.operations.length ? ` · ${r.operations.join(', ')}` : ''}</Typography.Text></> },
          { title: 'Status', dataIndex: 'status', width: 120, render: (s: string) => <Tag color={STATUS_COLOR[s]}>{s}</Tag> },
          { title: 'Executable', dataIndex: 'feature_path', responsive: ['md'], render: (p: string | null) => (p ? <Typography.Text code>{p}</Typography.Text> : <Typography.Text type="secondary">not yet</Typography.Text>) },
          { title: 'Updated', dataIndex: 'updated_at', width: 150, responsive: ['sm'], render: (d: string) => fmtDate(d) },
        ]} />
      <ScenarioDrawer id={params.get('scenario')} creating={params.get('newScenario') === '1'} onClose={() => update({ scenario: null, newScenario: null })} />
    </Space>
  );
}

// ---------------------------------------------------------------- defects
function DefectDrawer({ id, creating, onClose }: { id: string | null; creating: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { user, hasRole } = useAuth();
  const apis = useApis();
  const std = useQuery({ queryKey: ['testing-standard'], queryFn: api.testing.standard });
  const d = useQuery({ queryKey: ['testing-defect', id], queryFn: () => api.testing.defect(id!), enabled: !!id });
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [rev, setRev] = useState('');
  useEffect(() => {
    setText('');
    setRev('');
  }, [id]);
  const act = async (fn: () => Promise<unknown>, ok: string, close = false) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      qc.invalidateQueries({ queryKey: ['testing-defects'] });
      qc.invalidateQueries({ queryKey: ['testing-defect', id] });
      qc.invalidateQueries({ queryKey: ['testing-apis'] });
      if (close) onClose();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const x = d.data;
  return (
    <Drawer title={x ? x.title : 'Report a defect'} width={640} open={!!id || creating} onClose={onClose} destroyOnHidden>
      {!x && !creating ? <ListSkeleton /> : !x ? (
        <Form layout="vertical" initialValues={{ category: 'FUNCTIONAL', severity: 'MEDIUM' }}
          onFinish={(v: DefectBody) => act(() => api.testing.reportDefect({ ...v, revision: v.revision || undefined, testId: v.testId || undefined, link: v.link || undefined, description: v.description || undefined }), 'Defect reported', true)}>
          <Form.Item name="proxyName" label="API" rules={[{ required: true }]}><Select showSearch options={apiOptions(apis.data)} /></Form.Item>
          <Form.Item name="title" label="Title" rules={[{ required: true, min: 5 }]}><Input /></Form.Item>
          <Space wrap>
            <Form.Item name="category" label="Category"><Select style={{ width: 160 }} options={(std.data?.defectCategories ?? []).map((c) => ({ value: c, label: c.toLowerCase() }))} /></Form.Item>
            <Form.Item name="severity" label="Severity"><Select style={{ width: 140 }} options={(std.data?.severities ?? []).map((c) => ({ value: c, label: c.toLowerCase() }))} /></Form.Item>
            <Form.Item name="foundIn" label="Found in" rules={[{ required: true }]}>
              <Select style={{ width: 180 }} options={(std.data?.environments ?? []).map((e) => ({ value: e.name, label: e.production ? `${e.name} (production – escaped)` : e.name }))} />
            </Form.Item>
            <Form.Item name="revision" label="Revision" rules={[{ pattern: /^[0-9]{1,6}$/, message: 'a number' }]}><Input style={{ width: 100 }} /></Form.Item>
          </Space>
          <Form.Item name="description" label="What happened" extra="Steps, expected and actual result. Never paste payloads with personal data, tokens or keys."><Input.TextArea rows={5} /></Form.Item>
          <Form.Item name="testId" label="Test id (if a generated test found it)"><Input placeholder="getAccount.NOT_FOUND" /></Form.Item>
          <Form.Item name="link" label="Link (ticket, build)" rules={[{ type: 'url' }]}><Input placeholder="https://…" /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Report</Button>
        </Form>
      ) : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="Status"><Tag color={STATUS_COLOR[x.status]}>{x.status}</Tag>{x.escaped && <Tag color="magenta">escaped</Tag>}</Descriptions.Item>
            <Descriptions.Item label="API">{x.proxy_name}{x.revision ? ` · revision ${x.revision}` : ''}</Descriptions.Item>
            <Descriptions.Item label="Category / severity">{x.category.toLowerCase()} · <Tag color={SEV_COLOR[x.severity]}>{x.severity.toLowerCase()}</Tag></Descriptions.Item>
            <Descriptions.Item label="Found in">{x.found_in}</Descriptions.Item>
            {x.description && <Descriptions.Item label="Description"><Typography.Paragraph style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{x.description}</Typography.Paragraph></Descriptions.Item>}
            {x.test_id && <Descriptions.Item label="Test">{x.test_id}</Descriptions.Item>}
            {x.link && <Descriptions.Item label="Link"><a href={x.link} target="_blank" rel="noreferrer">{x.link}</a></Descriptions.Item>}
            <Descriptions.Item label="Reported">{x.reported_by_name ?? '–'}, {fmtDate(x.created_at)}</Descriptions.Item>
            {x.fixed_at && <Descriptions.Item label="Fixed">{x.fixed_by_name}, {fmtDate(x.fixed_at)}{x.fixed_revision ? ` (revision ${x.fixed_revision})` : ''}</Descriptions.Item>}
            {x.resolution && <Descriptions.Item label="Resolution">{x.resolution}</Descriptions.Item>}
            {x.closed_at && <Descriptions.Item label="Closed">{x.closed_by_name}, {fmtDate(x.closed_at)}</Descriptions.Item>}
          </Descriptions>
          {x.status === 'OPEN' && hasRole('DEVELOPER', 'TESTER') && (
            <Card size="small" title="Mark fixed">
              <Space direction="vertical" style={{ width: '100%' }}>
                <Input style={{ width: 160 }} value={rev} onChange={(e) => setRev(e.target.value)} placeholder="fixed in revision" />
                <Input.TextArea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="What was changed (required)" />
                <Button type="primary" loading={busy} disabled={text.trim().length < 3} onClick={() => act(() => api.testing.fixDefect(x.id, { fixedRevision: rev || undefined, resolution: text }), 'Marked fixed – the tester verifies it')}>Mark fixed</Button>
              </Space>
            </Card>
          )}
          {hasRole('TESTER') && ((x.status === 'FIXED' && x.fixed_by !== user?.id) || (x.status === 'OPEN' && x.reported_by !== user?.id)) && (
            <Card size="small" title="Verify (tester)">
              <Input.TextArea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Comment (required)" />
              <Space style={{ marginTop: 8 }} wrap>
                {x.status === 'FIXED' && <Button type="primary" loading={busy} disabled={text.trim().length < 3} onClick={() => act(() => api.testing.verifyDefect(x.id, { decision: 'CLOSED', comment: text }), 'Closed')}>Verified – close</Button>}
                {x.status === 'FIXED' && <Button loading={busy} disabled={text.trim().length < 3} onClick={() => act(() => api.testing.verifyDefect(x.id, { decision: 'REOPENED', comment: text }), 'Reopened')}>Reopen</Button>}
                {x.status === 'OPEN' && <Button danger loading={busy} disabled={text.trim().length < 3} onClick={() => act(() => api.testing.verifyDefect(x.id, { decision: 'REJECTED', comment: text }), 'Rejected')}>Not a defect</Button>}
              </Space>
            </Card>
          )}
        </Space>
      )}
    </Drawer>
  );
}

function DefectsTab() {
  const { params, update } = useParamsState();
  const { hasRole } = useAuth();
  const apis = useApis();
  const proxy = params.get('proxy') ?? '';
  const status = params.get('status') ?? '';
  const escaped = params.get('escaped') ?? '';
  const list = useQuery({ queryKey: ['testing-defects', proxy, status, escaped], queryFn: () => api.testing.defects({ proxy: proxy || undefined, status: status || undefined, escaped: escaped || undefined }) });
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Select allowClear showSearch placeholder="API" style={{ width: 320 }} value={proxy || undefined} options={apiOptions(apis.data)} onChange={(v) => update({ proxy: v ?? null })} />
        <Select allowClear placeholder="Status" style={{ width: 140 }} value={status || undefined} options={['OPEN', 'FIXED', 'CLOSED', 'REJECTED'].map((s) => ({ value: s, label: s }))} onChange={(v) => update({ status: v ?? null })} />
        <Select allowClear placeholder="Escaped?" style={{ width: 160 }} value={escaped || undefined} options={[{ value: 'true', label: 'escaped (production)' }, { value: 'false', label: 'before production' }]} onChange={(v) => update({ escaped: v ?? null })} />
        {hasRole(...DEFECT_REPORTERS) && <Button type="primary" onClick={() => update({ newDefect: '1' })}>Report a defect</Button>}
      </Space>
      <Table<Defect> size="small" rowKey="id" loading={list.isLoading} dataSource={list.data ?? []}
        locale={{ emptyText: <EmptyState compact title="No defects reported" description="Defects found in testing or production are tracked here until a tester verifies the fix." /> }}
        onRow={(r) => ({ onClick: () => update({ defect: r.id }), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Defect', dataIndex: 'title', render: (t: string, r) => <><b>{t}</b><br /><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.proxy_name} · {r.category.toLowerCase()}</Typography.Text></> },
          { title: 'Severity', dataIndex: 'severity', width: 100, render: (s: Severity) => <Tag color={SEV_COLOR[s]}>{s.toLowerCase()}</Tag> },
          { title: 'Found in', dataIndex: 'found_in', width: 130, responsive: ['md'], render: (e: string, r) => <>{e}{r.escaped && <Tag color="magenta" style={{ marginLeft: 4 }}>escaped</Tag>}</> },
          { title: 'Status', dataIndex: 'status', width: 100, render: (s: string) => <Tag color={STATUS_COLOR[s]}>{s}</Tag> },
          { title: 'Reported', dataIndex: 'created_at', width: 150, responsive: ['lg'], render: (d: string, r) => <>{fmtDate(d)}<br /><small>{r.reported_by_name}</small></> },
        ]} />
      <DefectDrawer id={params.get('defect')} creating={params.get('newDefect') === '1'} onClose={() => update({ defect: null, newDefect: null })} />
    </Space>
  );
}

export default function TestingPage() {
  const { params, update } = useParamsState();
  const tab = params.get('tab') ?? 'apis';
  return (
    <>
      <PageHeader title="Testing & Quality"
        subtitle={<>F9: tests generated from the approved contract run after every deployment; results, scenarios and defects in one place. Gate and promotion rule: <Link to="/releases/policy">Release Policy</Link>.</>} />
      <Tabs activeKey={tab} onChange={(k) => update({ tab: k, proxy: null, status: null, escaped: null, result: null })}
        items={[
          { key: 'apis', label: 'APIs & generated tests', children: <ApisTab /> },
          { key: 'runs', label: 'Runs', children: <RunsTab /> },
          { key: 'scenarios', label: 'Scenarios', children: <ScenariosTab /> },
          { key: 'defects', label: 'Defects', children: <DefectsTab /> },
          { key: 'overview', label: 'Overview', children: <OverviewTab /> },
        ]} />
    </>
  );
}
