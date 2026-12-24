import { useState } from 'react';
import { Alert, App, Button, Card, Form, Input, Modal, Space, Table, Tag, Typography, Flex } from 'antd';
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
          <Table size="small" rowKey="id" dataSource={data} pagination={{ pageSize: 20 }}
            columns={[
              { title: 'Started', dataIndex: 'created_at', render: (d: string, r) => <Link to={`/config/drift/${r.id}`}>{fmtDate(d)}</Link> },
              { title: 'Trigger', dataIndex: 'trigger', render: (t: string) => <Tag>{t.toLowerCase()}</Tag> },
              { title: 'Git', dataIndex: 'git_ref', render: (g: string) => <code>{g}</code> },
              { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
              { title: 'Findings', render: (_: unknown, r) => (r.summary ? r.summary.mocked ? <Tag>mocked</Tag> : <>{r.summary.high ? <Tag color="red">{r.summary.high} high</Tag> : null}{r.summary.medium ? <Tag color="orange">{r.summary.medium} medium</Tag> : null}{r.summary.low ? <Tag>{r.summary.low} low</Tag> : null}{!r.summary.total && <Tag color="green">no drift</Tag>}</> : r.error ?? '–') },
              { title: 'By', dataIndex: 'requested_by_name', render: (n: string | null) => n ?? 'scheduler' },
            ]} />
        </Card>
      )}
    </>
  );
}

const ACTION_LABEL = { REVERT: 'Revert (apply git)', TO_GIT: 'Bring into git', ACCEPT: 'Accept' } as const;
/** What the drift check compared, as people read it (keys from the drift summary). */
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
  if (isLoading || !r) return <ListSkeleton rows={6} />;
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
      <Card size="small" style={{ marginBottom: 16 }}>
        <Descriptions size="small" column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }}>
          <Descriptions.Item label="Git">{r.git_ref}</Descriptions.Item>
          <Descriptions.Item label="Started">{fmtDate(r.created_at)} ({r.trigger.toLowerCase()})</Descriptions.Item>
          <Descriptions.Item label="Compared" span="filled">{r.summary?.compared ? <Space size={[6, 4]} wrap>{Object.entries(r.summary.compared).map(([k, v]) => <Tag key={k}>{String(v)} {COMPARED_LABEL[k] ?? k}</Tag>)}</Space> : '–'}</Descriptions.Item>
        </Descriptions>
      </Card>
      <Card size="small" title={r.findings.length === 1 ? '1 finding' : `${r.findings.length} findings`}>
        <Table size="small" rowKey="id" dataSource={r.findings} pagination={false} scroll={{ x: true }}
          columns={[
            { title: 'Severity', dataIndex: 'severity', render: (s: string) => <SeverityTag s={s} /> },
            { title: 'Item', render: (_: unknown, f) => <Space direction="vertical" size={0}><Typography.Text type="secondary" style={{ fontSize: 12 }}>{KIND_LABEL[f.kind]}</Typography.Text><code>{f.name}</code></Space> },
            { title: 'Issue', dataIndex: 'issue', render: (i: string) => <Tag>{i.replace(/_/g, ' ').toLowerCase()}</Tag> },
            { title: 'Detail', dataIndex: 'detail' },
            {
              title: 'Status', render: (_: unknown, f) => <Space direction="vertical" size={0}>
                <StatusTag status={f.status} />
                {f.resolution && <Typography.Text type="secondary">{f.resolution.replace(/_/g, ' ').toLowerCase()}{f.resolved_by_name ? ` by ${f.resolved_by_name}` : ''}</Typography.Text>}
                {f.note && <Typography.Text type="secondary">“{f.note}”</Typography.Text>}
                {f.change_id && <Link to={`/config/changes/${f.change_id}`}>change</Link>}
              </Space>,
            },
            {
              title: '', render: (_: unknown, f) => r.latest && canResolve(f) && <Space size={6} className="nowrap">{f.actions.map((a) => <Button key={a} size="small" danger={a === 'REVERT'} onClick={() => setPending({ f, action: a })}>{ACTION_LABEL[a]}</Button>)}</Space>,
            },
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
