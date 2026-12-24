import { useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Grid, Input, Modal, Row, Space, Table, Tag, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { CfgFinding } from '../../types';
import { CFG_DRIFT_RUNNERS, CFG_OPERATORS, CFG_SECRET_OWNERS, CfgEnvPicker, KIND_LABEL, SeverityTag, useCfgStandard } from './configCommon';

/** F7: drift checks (git vs live) per environment. */
export default function DriftPage() {
  const [params, setParams] = useSearchParams();
  const { data: std } = useCfgStandard();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const env = params.get('env') ?? std?.environments.find((e) => e.readable)?.name;
  const { data, isLoading } = useQuery({ queryKey: ['cfg-drift', env], queryFn: () => api.config.driftRuns(env), enabled: !!env, refetchInterval: (q: any) => (q.state?.data?.some((r: any) => r.status === 'RUNNING') ? 3000 : false) });
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      const r = await api.config.startDrift({ environment: env! });
      navigate(`/config/drift/${r.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Drift check"
        subtitle={<>Compares the environment with git ({std?.baseBranch ?? 'base branch'}): target servers, KVMs (keys; plain values), property sets, flow hooks and the age of the secrets. Runs daily; console changes show up here.</>}
        extra={hasRole(...CFG_DRIFT_RUNNERS) && env ? <Button type="primary" loading={busy} onClick={start}>Run drift check</Button> : null} />
      <Space style={{ marginBottom: 12 }}><CfgEnvPicker readableOnly value={env} onChange={(e) => setParams({ env: e }, { replace: true })} /></Space>
      {isLoading || !data ? <ListSkeleton rows={4} /> : (
        <Card size="small">
          <Table size="small" rowKey="id" dataSource={data} pagination={{ pageSize: 20 }} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Started', dataIndex: 'created_at', render: (d: string, r) => <Link to={`/config/drift/${r.id}`} className="nowrap">{fmtDate(d)}</Link> },
              { title: 'Trigger', dataIndex: 'trigger', responsive: ['md'], render: (t: string) => <Tag>{t.toLowerCase()}</Tag> },
              { title: 'Git', dataIndex: 'git_ref', responsive: ['lg'], render: (g: string) => <code>{g}</code> },
              { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
              { title: 'Findings', render: (_: unknown, r) => (r.summary ? r.summary.mocked ? <Tag>mocked</Tag> : <>{r.summary.high ? <Tag color="red">{r.summary.high} high</Tag> : null}{r.summary.medium ? <Tag color="orange">{r.summary.medium} medium</Tag> : null}{r.summary.low ? <Tag>{r.summary.low} low</Tag> : null}{!r.summary.total && <Tag color="green">no drift</Tag>}</> : r.error ?? '–') },
              { title: 'By', dataIndex: 'requested_by_name', responsive: ['md'], render: (n: string | null) => n ?? 'scheduler' },
            ]} />
        </Card>
      )}
    </>
  );
}

const ACTION_LABEL = { REVERT: 'Revert (apply git)', TO_GIT: 'Bring into git', ACCEPT: 'Accept' } as const;
/** What the drift check compared, as people read it (keys from the drift summary). */
const COMPARED_ROWS: { label: string; git?: string; live?: string }[] = [
  { label: 'Target servers', git: 'targetServers', live: 'liveTargetServers' },
  { label: 'KVMs', git: 'kvms', live: 'liveKvms' },
  { label: 'Property sets', git: 'propertySets', live: 'liveProperties' },
  { label: 'Secret references', git: 'secrets' },
  { label: 'Flow hooks', git: 'flowHooks' },
];
const COMPARED_LABEL: Record<string, string> = {
  kvms: 'KVMs in git', liveKvms: 'live KVMs', secrets: 'secret references', propertySets: 'property sets in git',
  liveProperties: 'live property sets', targetServers: 'target servers in git', liveTargetServers: 'live target servers', flowHooks: 'flow hooks',
};

export function DriftDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: r, isLoading } = useQuery({
    queryKey: ['cfg-drift-run', id],
    queryFn: () => api.config.driftRun(id!),
    refetchInterval: (q: any) => (q.state?.data?.status === 'RUNNING' || q.state?.data?.findings?.some((f: CfgFinding) => f.status === 'RESOLVING') ? 3000 : false),
  });
  const [pending, setPending] = useState<{ f: CfgFinding; action: keyof typeof ACTION_LABEL } | null>(null);
  const [form] = Form.useForm();
  const screens = Grid.useBreakpoint();
  /** lg and up: every column; below lg the item cell also shows issue, detail, status and actions; below sm the severity. */
  const wide = screens.lg !== false;
  const sm = screens.sm !== false;
  if (isLoading || !r) return <ListSkeleton rows={6} />;
  const counts = { HIGH: 0, MEDIUM: 0, LOW: 0 } as Record<CfgFinding['severity'], number>;
  r.findings.forEach((f) => { counts[f.severity] += 1; });
  const open = r.findings.filter((f) => f.status === 'OPEN').length;
  const compared = r.summary?.compared;
  const comparedRows = compared ? COMPARED_ROWS.filter((c) => (c.git && c.git in compared) || (c.live && c.live in compared))
    .map((c) => ({ label: c.label, git: c.git ? compared[c.git] ?? null : null, live: c.live ? compared[c.live] ?? null : null })) : [];
  const known = new Set(COMPARED_ROWS.flatMap((c) => [c.git, c.live]));
  const otherCompared = compared ? Object.entries(compared).filter(([k]) => !known.has(k)) : [];
  const statusCell = (f: CfgFinding) => (
    <Space direction="vertical" size={0}>
      <StatusTag status={f.status} />
      {f.resolution && <Typography.Text type="secondary">{f.resolution.replace(/_/g, ' ').toLowerCase()}{f.resolved_by_name ? ` by ${f.resolved_by_name}` : ''}</Typography.Text>}
      {f.note && <Typography.Text type="secondary">“{f.note}”</Typography.Text>}
      {f.change_id && <Link to={`/config/changes/${f.change_id}`}>change</Link>}
    </Space>
  );
  const actionsCell = (f: CfgFinding) => r.latest && canResolve(f) && f.actions.length > 0 && (
    <Space size={6} wrap={!wide}>{f.actions.map((a) => <Button key={a} size="small" danger={a === 'REVERT'} onClick={() => setPending({ f, action: a })}>{ACTION_LABEL[a]}</Button>)}</Space>
  );
  /** Column filter choices from the values present in this run. */
  const filterOf = (pick: (f: CfgFinding) => string, label: (v: string) => string = (v) => v) =>
    [...new Set(r.findings.map(pick))].map((v) => ({ text: label(v), value: v }));
  const canResolve = (f: CfgFinding) => (f.kind === 'SECRET' ? hasRole(...CFG_OPERATORS, ...CFG_SECRET_OWNERS) : hasRole(...CFG_OPERATORS));
  const resolve = async () => {
    const v = await form.validateFields();
    try {
      await api.config.resolve(pending!.f.id, { action: pending!.action, note: v.note?.trim() || undefined, taskRef: v.taskRef?.trim() || undefined });
      message.success(pending!.action === 'ACCEPT' ? 'Accepted' : 'Change started');
      setPending(null);
      form.resetFields();
      qc.invalidateQueries({ queryKey: ['cfg-drift-run', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  return (
    <>
      <PageHeader title={<>Drift check → {r.environment}</>} extra={<StatusTag status={r.status} />} />
      {r.error && <Alert type="error" showIcon style={{ marginBottom: 16 }} message="Drift check failed" description={r.error} />}
      {r.summary?.mocked && <Alert type="info" showIcon style={{ marginBottom: 16 }} message="GitHub or Apigee is mocked: nothing was compared." />}
      {!r.latest && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="A newer drift check exists for this environment; findings are resolved there." />}
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={24} lg={10}>
          <Card size="small" title="Run" style={{ height: '100%' }}>
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Git">{r.git_ref}</Descriptions.Item>
              <Descriptions.Item label="Started"><span className="nowrap">{fmtDate(r.created_at)}</span>&nbsp;({r.trigger.toLowerCase()})</Descriptions.Item>
              <Descriptions.Item label="Findings">
                {r.findings.length ? (
                  <Space size={[6, 4]} wrap>
                    {(['HIGH', 'MEDIUM', 'LOW'] as const).map((s) => counts[s] ? <SeverityTag key={s} s={s} n={counts[s]} /> : null)}
                    <Typography.Text type="secondary">{open === r.findings.length ? 'all open' : `${open} open`}</Typography.Text>
                  </Space>
                ) : <Tag color="green">no drift</Tag>}
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>
        <Col xs={24} lg={14}>
          <Card size="small" title="Compared" style={{ height: '100%' }}>
            {compared ? (
              <Flex vertical gap={8}>
                <Table size="small" pagination={false} dataSource={comparedRows} rowKey="label"
                  columns={[
                    { title: 'Item', dataIndex: 'label' },
                    { title: 'In git', dataIndex: 'git', align: 'right', render: (v: number | null) => v ?? '–' },
                    { title: 'Live', dataIndex: 'live', align: 'right', render: (v: number | null) => v ?? '–' },
                  ]} />
                {otherCompared.length > 0 && <Space size={[6, 4]} wrap>{otherCompared.map(([k, v]) => <Tag key={k}>{String(v)} {COMPARED_LABEL[k] ?? k}</Tag>)}</Space>}
              </Flex>
            ) : <Typography.Text type="secondary">–</Typography.Text>}
          </Card>
        </Col>
      </Row>
      <Card size="small" title={r.findings.length === 1 ? '1 finding' : `${r.findings.length} findings`}>
        <Table size="small" rowKey="id" dataSource={r.findings} pagination={false} scroll={{ x: true }}
          columns={[
            { title: 'Severity', dataIndex: 'severity', responsive: ['sm'], render: (s: string) => <SeverityTag s={s} />,
              filters: filterOf((f) => f.severity), onFilter: (v, f) => f.severity === v },
            { title: 'Item', filters: filterOf((f) => f.kind, (k) => KIND_LABEL[k] ?? k), onFilter: (v, f) => f.kind === v,
              render: (_: unknown, f) => (
                <Space direction="vertical" size={0} style={wide ? undefined : { maxWidth: 300 }}>
                  <Space size={6}>{!sm && <SeverityTag s={f.severity} />}<Typography.Text type="secondary" style={{ fontSize: 12 }}>{KIND_LABEL[f.kind]}</Typography.Text></Space>
                  <code style={{ overflowWrap: 'anywhere' }}>{f.name}</code>
                  {/* Phones and tablets: issue, detail, status and actions under the item instead of four more columns */}
                  {!wide && <Flex vertical gap={6} style={{ marginTop: 4 }}>
                    <span><Tag>{f.issue.replace(/_/g, ' ').toLowerCase()}</Tag></span>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>{f.detail}</Typography.Text>
                    {statusCell(f)}
                    {actionsCell(f)}
                  </Flex>}
                </Space>
              ) },
            { title: 'Issue', dataIndex: 'issue', responsive: ['lg'], render: (i: string) => <Tag>{i.replace(/_/g, ' ').toLowerCase()}</Tag>,
              filters: filterOf((f) => f.issue, (i) => i.replace(/_/g, ' ').toLowerCase()), onFilter: (v, f) => f.issue === v },
            { title: 'Detail', dataIndex: 'detail', responsive: ['lg'], render: (d: string) => <div style={{ minWidth: 200, maxWidth: 320 }}>{d}</div> },
            { title: 'Status', responsive: ['lg'], filters: filterOf((f) => f.status, (s) => s.toLowerCase()), onFilter: (v, f) => f.status === v, render: (_: unknown, f) => statusCell(f) },
            { title: '', responsive: ['lg'], render: (_: unknown, f) => <div className="nowrap">{actionsCell(f)}</div> },
          ]} />
      </Card>
      <Modal open={!!pending} title={pending ? `${ACTION_LABEL[pending.action]}: ${KIND_LABEL[pending.f.kind]} ${pending.f.name}` : ''} onCancel={() => setPending(null)} onOk={resolve} okText={pending ? ACTION_LABEL[pending.action] : 'OK'}>
        <Flex vertical gap={12}>{pending?.action === 'REVERT' && <Alert type="warning" showIcon message={`The file from git is applied to ${r.environment} again; the live change is overwritten${pending.f.kind === 'KVM_ENTRY' && pending.f.issue === 'EXTRA_LIVE' ? ' and the extra entries are deleted' : ''}.`} />}
        {pending?.action === 'TO_GIT' && <Alert type="info" showIcon message="The live definition is committed to a branch with a pull request; merge it so git matches the environment." />}
        <Form form={form} layout="vertical">
          <Form.Item name="note" label="Reason" rules={pending?.action === 'ACCEPT' ? [{ required: true, message: 'Why is the difference acceptable?' }] : []}><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="taskRef" label="APIM task / ticket"><Input /></Form.Item>
        </Form></Flex>
      </Modal>
    </>
  );
}
