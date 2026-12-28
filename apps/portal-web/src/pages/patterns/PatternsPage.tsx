import { useEffect, useState } from 'react';
import {
  Alert, App, Button, Card, Checkbox, Col, Drawer, Empty, Form, Input, List, Row, Select, Space, Statistic, Table, Tabs, Tag, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import type { MediationPattern, PatternRequest, PatternRequestStatus, Role } from '../../types';

/**
 * F6 reusable mediation & integration patterns (RACI): ARCHITECT owns the library, versioning and compatibility and
 * approves new patterns; DEVELOPER uses patterns and proposes new ones; the development reviewer blocks duplicated
 * logic; SECURITY / DATA sign off patterns touching credentials / classified data. ADMIN passes every check.
 */
export const PATTERN_STAFF: Role[] = ['DEVELOPER', 'REVIEWER', 'ARCHITECT', 'SECURITY', 'DATA', 'OPS', 'DESIGNER', 'APPROVER', 'PRODUCT_OWNER'];
const PATTERN_REQUESTERS: Role[] = ['DEVELOPER', 'REVIEWER', 'ARCHITECT', 'OPS'];

const STATUS_COLOR = { AVAILABLE: 'green', PLATFORM: 'blue', PLANNED: 'default' } as const;
const STATUS_LABEL = { AVAILABLE: 'available – select in the development form', PLATFORM: 'platform – chosen through its framework', PLANNED: 'planned' } as const;
const ATTACH_LABEL: Record<string, string> = {
  TARGET_PREFLOW: 'Target PreFlow', OPERATION_AND_POSTFLOW: 'Operation flow + PostFlow response', OPERATION: 'Operation flow', FAULT_RULES: 'Fault rules',
  FLOW_HOOK: 'Environment flow hook', PROXY_PREFLOW: 'Proxy PreFlow', RESPONSE: 'Response flow',
};

const Sensitive = ({ p }: { p: Pick<MediationPattern, 'sensitive'> }) => (
  <Space size={2}>
    {p.sensitive.credentials && <Tag color="volcano">credentials</Tag>}
    {p.sensitive.data && <Tag color="purple">classified data</Tag>}
  </Space>
);

// ---------------------------------------------------------------- catalogue
function CatalogueTab() {
  const nav = useNavigate();
  const cat = useQuery({ queryKey: ['patterns-catalogue'], queryFn: api.patterns.catalogue });
  const [status, setStatus] = useState<string>('');
  if (cat.isLoading || !cat.data) return <ListSkeleton />;
  const rows = cat.data.filter((p) => !status || p.status === status);
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Select allowClear placeholder="All patterns" style={{ width: 260 }} value={status || undefined} onChange={(v) => setStatus(v ?? '')}
        options={(['AVAILABLE', 'PLATFORM', 'PLANNED'] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
      <Table<MediationPattern> size="small" rowKey="name" dataSource={rows} pagination={false}
        onRow={(p) => ({ onClick: () => nav(`/patterns/${p.name}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Pattern', dataIndex: 'name', render: (n: string, p) => <><Link to={`/patterns/${n}`} onClick={(e) => e.stopPropagation()}><b>{p.title}</b></Link><br /><Typography.Text code>{n}</Typography.Text></> },
          { title: 'Status', dataIndex: 'status', width: 120, render: (s: keyof typeof STATUS_COLOR) => <Tag color={STATUS_COLOR[s]}>{s.toLowerCase()}</Tag> },
          { title: 'Attach point', dataIndex: 'attach', width: 200, responsive: ['lg'], render: (a: string) => ATTACH_LABEL[a] ?? a },
          { title: 'Purpose', dataIndex: 'purpose', responsive: ['sm'], render: (t: string, p) => <>{t} <Sensitive p={p} /></> },
          { title: 'Used by', dataIndex: 'usedBy', width: 90, align: 'right', responsive: ['md'], render: (u: MediationPattern['usedBy']) => u.length },
        ]} />
    </Space>
  );
}

export function PatternDetailPage() {
  const { name } = useParams();
  const p = useQuery({ queryKey: ['pattern', name], queryFn: () => api.patterns.pattern(name!) });
  if (p.isLoading) return <ListSkeleton />;
  if (!p.data) return <Empty description="Pattern not found" />;
  const x = p.data;
  return (
    <>
      <PageHeader title={x.title} subtitle={<><Typography.Text code>{x.name}</Typography.Text> · <Tag color={STATUS_COLOR[x.status]}>{STATUS_LABEL[x.status]}</Tag></>}
        extra={<Link to="/patterns">All patterns</Link>} />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Card title="What it does">
            <Typography.Paragraph>{x.purpose}</Typography.Paragraph>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="How to use">{x.howToUse}</Descriptions.Item>
              <Descriptions.Item label="Attach point">{ATTACH_LABEL[x.attach] ?? x.attach}</Descriptions.Item>
              <Descriptions.Item label="Version">{x.version} – a breaking change is a new shared flow (-v2); proxies keep working on -v1</Descriptions.Item>
              <Descriptions.Item label="Owner">{x.owner}</Descriptions.Item>
              {x.framework && <Descriptions.Item label="Framework">{x.framework}</Descriptions.Item>}
              {x.kvm && <Descriptions.Item label="Configuration">{x.kvm}</Descriptions.Item>}
              {(x.sensitive.credentials || x.sensitive.data) && <Descriptions.Item label="Sign-off">{x.sensitive.credentials && 'SECURITY '}{x.sensitive.data && 'DATA'} reviewed this pattern<span style={{ marginLeft: 8 }}><Sensitive p={x} /></span></Descriptions.Item>}
            </Descriptions>
          </Card>
          {x.inputs.length > 0 && (
            <Card title="Inputs (FlowCallout parameters)" style={{ marginTop: 16 }}>
              <Table size="small" rowKey="name" pagination={false} dataSource={x.inputs}
                columns={[
                  { title: 'Flow variable', dataIndex: 'name', render: (n: string, r: { required?: boolean; example?: string }) => <><Typography.Text code>{n}</Typography.Text><div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.required ? 'required' : 'optional'}</Typography.Text></div></> },
                  { title: 'Description', dataIndex: 'description', render: (d: string, r: { required?: boolean; example?: string }) => <>{d}{r.example && <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>e.g. <code>{r.example}</code></Typography.Text></div>}</> },
                ]} />
            </Card>
          )}
          {x.example && (
            <Card title="Generated FlowCallout (example)" style={{ marginTop: 16 }}>
              <pre style={{ fontSize: 12, margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{x.example}</pre>
            </Card>
          )}
        </Col>
        <Col xs={24} lg={10}>
          <Card title="Outputs and errors">
            <List size="small" header={<b>Outputs</b>} dataSource={x.outputs} locale={{ emptyText: '–' }} renderItem={(o) => <List.Item>{o}</List.Item>} />
            <List size="small" header={<b>Errors</b>} dataSource={x.errors} locale={{ emptyText: '–' }} renderItem={(o) => <List.Item>{o}</List.Item>} />
          </Card>
          <Card title={<span style={{ whiteSpace: 'normal' }}>Replaces <Typography.Text type="secondary" style={{ fontWeight: 400 }}>– the reviewer refuses these in proxies</Typography.Text></span>} style={{ marginTop: 16 }}>
            <List size="small" dataSource={x.replaces} locale={{ emptyText: '–' }} renderItem={(o) => <List.Item>{o}</List.Item>} />
          </Card>
          <Card title={`Used by ${x.usedBy.length} development request${x.usedBy.length === 1 ? '' : 's'}`} style={{ marginTop: 16 }}>
            <List size="small" dataSource={x.usedBy} locale={{ emptyText: 'Not used yet' }}
              renderItem={(u) => <List.Item><Link to={`/dev-requests/${u.id}`}>{u.proxy}</Link> <Typography.Text type="secondary">{u.api}</Typography.Text> <StatusTag status={u.status} /></List.Item>} />
          </Card>
        </Col>
      </Row>
    </>
  );
}

// ---------------------------------------------------------------- overview
function OverviewTab() {
  const k = useQuery({ queryKey: ['patterns-kpis'], queryFn: api.patterns.kpis });
  if (!k.data) return <ListSkeleton />;
  const x = k.data;
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Pattern reuse rate" value={x.reuseRatePct ?? '–'} suffix={x.reuseRatePct === null ? '' : '%'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>of {x.requests} development request{x.requests === 1 ? '' : 's'} use a catalogue pattern</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Hand-written equivalents" value={x.handWrittenEquivalents} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>requests with backend auth in the proxy or a look-alike new shared flow</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Development lead time (median)" value={x.devLeadTimeHours ?? '–'} suffix={x.devLeadTimeHours === null ? '' : 'h'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>assigned → submitted</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Open proposals" value={x.openProposals.requested + x.openProposals.accepted} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{x.openProposals.requested} waiting for ARCHITECT, {x.openProposals.accepted} being built</Typography.Text></Card></Col>
      </Row>
      <Card title="Usage per pattern">
        <Table size="small" rowKey="name" pagination={false} dataSource={x.perPattern}
          columns={[
            { title: 'Pattern', dataIndex: 'name', render: (n: string) => <Link to={`/patterns/${n}`}>{n}</Link> },
            { title: 'Development requests', dataIndex: 'apis', align: 'right' },
          ]} />
        <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>Custom JavaScript per proxy: {x.customJavaScript}.</Typography.Paragraph>
      </Card>
    </Space>
  );
}

// ---------------------------------------------------------------- proposals
function ProposeDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const submit = async (v: any) => {
    setBusy(true);
    try {
      await api.patterns.propose({ ...v, touchesCredentials: !!v.touchesCredentials, touchesData: !!v.touchesData });
      message.success('Proposal sent to the architects');
      qc.invalidateQueries({ queryKey: ['pattern-requests'] });
      onClose();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title="Propose a pattern" width={600} open={open} onClose={onClose} destroyOnHidden>
      <Flex vertical gap={16}><Alert showIcon type="info" message="Check the catalogue first"
        description="A pattern is built once by the architects, with tests, and then used by every API. Propose one when several APIs need the same mediation; for a breaking change of an existing pattern propose its next version (-v2)." />
      <Form layout="vertical" onFinish={submit} initialValues={{ attachPoint: 'TARGET_PREFLOW' }}>
        <Form.Item name="name" label="Shared flow name" rules={[{ required: true, pattern: /^sf-[a-z0-9-]+-v[0-9]+$/, message: 'sf-<purpose>-v1' }]}><Input placeholder="sf-soap-envelope-v1" /></Form.Item>
        <Form.Item name="title" label="Title" rules={[{ required: true, min: 3 }]}><Input /></Form.Item>
        <Form.Item name="problem" label="Integration need" rules={[{ required: true, min: 30, message: 'At least 30 characters' }]}><Input.TextArea rows={4} /></Form.Item>
        <Form.Item name="attachPoint" label="Attach point">
          <Select options={['TARGET_PREFLOW', 'OPERATION_AND_POSTFLOW', 'OPERATION', 'PROXY_PREFLOW', 'RESPONSE', 'FAULT_RULES'].map((a) => ({ value: a, label: ATTACH_LABEL[a] }))} />
        </Form.Item>
        <Form.Item name="inputs" label="Inputs / configuration it needs"><Input.TextArea rows={3} /></Form.Item>
        <Form.Item name="exampleApis" label="APIs that need it"><Input /></Form.Item>
        <Form.Item name="touchesCredentials" valuePropName="checked"><Checkbox>Handles credentials or tokens (SECURITY signs off)</Checkbox></Form.Item>
        <Form.Item name="touchesData" valuePropName="checked"><Checkbox>Handles classified data (DATA signs off)</Checkbox></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>Send proposal</Button>
      </Form></Flex>
    </Drawer>
  );
}

function RequestDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { user, hasRole } = useAuth();
  const r = useQuery({ queryKey: ['pattern-request', id], queryFn: () => api.patterns.request(id!), enabled: !!id });
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  useEffect(() => setComment(''), [id]);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      qc.invalidateQueries({ queryKey: ['pattern-requests'] });
      qc.invalidateQueries({ queryKey: ['pattern-request', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const x = r.data;
  const own = x?.requested_by === user?.id;
  return (
    <Drawer title={x ? `${x.title} (${x.name})` : 'Proposal'} width={620} open={!!id} onClose={onClose} destroyOnHidden>
      {!x ? <ListSkeleton /> : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="Status"><StatusTag status={x.status} /></Descriptions.Item>
            <Descriptions.Item label="Attach point">{ATTACH_LABEL[x.attach_point] ?? x.attach_point}</Descriptions.Item>
            <Descriptions.Item label="Need"><Typography.Paragraph style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{x.problem}</Typography.Paragraph></Descriptions.Item>
            <Descriptions.Item label="Inputs">{x.inputs ?? '–'}</Descriptions.Item>
            <Descriptions.Item label="APIs">{x.example_apis ?? '–'}</Descriptions.Item>
            <Descriptions.Item label="Proposed">{x.requested_by_name ?? '–'}, {fmtDate(x.created_at)}</Descriptions.Item>
            {x.decided_at && <Descriptions.Item label="Decision">{x.decided_by_name}, {fmtDate(x.decided_at)}: {x.decision_comment}</Descriptions.Item>}
            {x.touches_credentials && <Descriptions.Item label="SECURITY sign-off">{x.security_signoff_at ? `${x.security_signoff_by_name}, ${fmtDate(x.security_signoff_at)}` : <Tag color="orange">missing</Tag>}</Descriptions.Item>}
            {x.touches_data && <Descriptions.Item label="DATA sign-off">{x.data_signoff_at ? `${x.data_signoff_by_name}, ${fmtDate(x.data_signoff_at)}` : <Tag color="orange">missing</Tag>}</Descriptions.Item>}
            {x.published_at && <Descriptions.Item label="Published"><Link to={`/patterns/${x.name}`}>{fmtDate(x.published_at)}</Link></Descriptions.Item>}
          </Descriptions>
          {x.status === 'REQUESTED' && hasRole('ARCHITECT') && !own && (
            <Card size="small" title="Decide (ARCHITECT)">
              <Input.TextArea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (required)" />
              <Space style={{ marginTop: 8 }}>
                <Button type="primary" loading={busy} disabled={comment.trim().length < 3} onClick={() => act(() => api.patterns.decide(x.id, { decision: 'ACCEPTED', comment }), 'Accepted – build it with tests')}>Accept</Button>
                <Button danger loading={busy} disabled={comment.trim().length < 3} onClick={() => act(() => api.patterns.decide(x.id, { decision: 'REJECTED', comment }), 'Rejected')}>Reject</Button>
              </Space>
            </Card>
          )}
          {x.status === 'ACCEPTED' && !own && ((x.touches_credentials && !x.security_signoff_at && hasRole('SECURITY')) || (x.touches_data && !x.data_signoff_at && hasRole('DATA'))) && (
            <Card size="small" title="Sign off">
              <Input.TextArea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (optional)" />
              <Space style={{ marginTop: 8 }}>
                {x.touches_credentials && !x.security_signoff_at && hasRole('SECURITY') && (
                  <Button type="primary" loading={busy} onClick={() => act(() => api.patterns.signoff(x.id, { kind: 'SECURITY', comment: comment || undefined }), 'Signed off')}>Security sign-off</Button>
                )}
                {x.touches_data && !x.data_signoff_at && hasRole('DATA') && (
                  <Button type="primary" loading={busy} onClick={() => act(() => api.patterns.signoff(x.id, { kind: 'DATA', comment: comment || undefined }), 'Signed off')}>Data sign-off</Button>
                )}
              </Space>
            </Card>
          )}
          {x.status === 'ACCEPTED' && hasRole('ARCHITECT') && (
            <Card size="small" title="Publish (ARCHITECT)">
              <Typography.Paragraph type="secondary">After the shared flow (with tests) and its catalogue entry are merged and deployed{x.missingSignoffs?.length ? ` – and ${x.missingSignoffs.join(' and ')} signed off` : ''}.</Typography.Paragraph>
              <Button loading={busy} disabled={!!x.missingSignoffs?.length} onClick={() => act(() => api.patterns.publish(x.id), 'Published')}>Mark as available</Button>
            </Card>
          )}
        </Space>
      )}
    </Drawer>
  );
}

function RequestsTab() {
  const [params, setParams] = useSearchParams();
  const { hasRole } = useAuth();
  const status = params.get('status') ?? '';
  const list = useQuery({ queryKey: ['pattern-requests', status], queryFn: () => api.patterns.requests(status || undefined) });
  const update = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Select allowClear placeholder="Status" style={{ width: 160 }} value={status || undefined} onChange={(v) => update({ status: v ?? null })}
          options={(['REQUESTED', 'ACCEPTED', 'REJECTED', 'AVAILABLE'] as PatternRequestStatus[]).map((s) => ({ value: s, label: s }))} />
        {hasRole(...PATTERN_REQUESTERS) && <Button type="primary" onClick={() => update({ propose: '1' })}>Propose a pattern</Button>}
      </Space>
      <Table<PatternRequest> size="small" rowKey="id" loading={list.isLoading} dataSource={list.data ?? []}
        locale={{ emptyText: <EmptyState compact title="No pattern proposals" description="Propose a reusable shared flow; the architect decides, and Security / Data sign off when it touches credentials or classified data." /> }}
        onRow={(r) => ({ onClick: () => update({ request: r.id }), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Shared flow', dataIndex: 'name', render: (n: string, r) => <><b>{r.title}</b><br /><Typography.Text code>{n}</Typography.Text></> },
          { title: 'Status', dataIndex: 'status', width: 120, render: (s: string) => <StatusTag status={s} /> },
          { title: 'Sign-off', key: 'so', width: 200, responsive: ['md'], render: (_: unknown, r) => <Space size={2}>{r.touches_credentials && <Tag color={r.security_signoff_at ? 'green' : 'orange'}>SECURITY</Tag>}{r.touches_data && <Tag color={r.data_signoff_at ? 'green' : 'orange'}>DATA</Tag>}</Space> },
          { title: 'Proposed by', dataIndex: 'requested_by_name', responsive: ['lg'], render: (n: string | null, r) => <>{n ?? '–'}<br /><small>{fmtDate(r.created_at)}</small></> },
        ]} />
      <ProposeDrawer open={params.get('propose') === '1'} onClose={() => update({ propose: null })} />
      <RequestDrawer id={params.get('request')} onClose={() => update({ request: null })} />
    </Space>
  );
}

export default function PatternsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'catalogue';
  return (
    <>
      <PageHeader title="Mediation patterns"
        subtitle="F6: approved, versioned shared flows instead of copied policies – select them in the development form, the generator inserts the FlowCallout with its parameters." />
      <Tabs activeKey={tab} onChange={(k) => setParams(new URLSearchParams({ tab: k }), { replace: true })}
        items={[
          { key: 'catalogue', label: 'Catalogue', children: <CatalogueTab /> },
          { key: 'overview', label: 'Overview', children: <OverviewTab /> },
          { key: 'requests', label: 'Proposals', children: <RequestsTab /> },
        ]} />
    </>
  );
}
