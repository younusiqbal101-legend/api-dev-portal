import { useState } from 'react';
import { Alert, App, Button, Card, Col, Empty, Flex, Form, Input, Modal, Row, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { Descriptions, LinkButton } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { RelApiEnvironment } from '../../types';
import { GateTag, Hash, REL_REQUESTERS, SourceTag, roleName } from './releaseCommon';

type Action = { type: 'promote'; env: RelApiEnvironment } | { type: 'rollback'; env: RelApiEnvironment };

/** F8: one API – what is live in each environment of the path, promotion, rollback, release history. */
export default function ApiReleasesPage() {
  const { proxy } = useParams();
  const { hasRole } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['rel-api', proxy], queryFn: () => api.releases.api(proxy!) });
  const [action, setAction] = useState<Action | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  if (isLoading || !data) return <ListSkeleton rows={6} />;
  const canRequest = hasRole(...REL_REQUESTERS);
  const envs = data.environments.filter((e) => e.inPath || e.current);

  const sync = async () => {
    setSyncing(true);
    try {
      const r = await api.releases.sync(proxy!);
      message.success(`${r.records} new record(s)${r.outside ? `, ${r.outside} deployment(s) outside the pipelines` : ''}${r.notes.length ? ` – ${r.notes.join('; ')}` : ''}`);
      qc.invalidateQueries({ queryKey: ['rel-api', proxy] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setSyncing(false);
    }
  };
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const r =
        action!.type === 'promote'
          ? await api.releases.promote({
              proxyName: proxy!, targetEnv: action!.env.name, changeTicket: v.changeTicket || undefined, notes: v.notes || undefined,
              evidence: v.evidenceUrl ? [{ label: v.evidenceLabel || 'Test report', url: v.evidenceUrl }] : [],
            })
          : await api.releases.rollback({ proxyName: proxy!, environment: action!.env.name, revision: v.revision, changeTicket: v.changeTicket || undefined, notes: v.notes || undefined });
      setAction(null);
      form.resetFields();
      navigate(`/releases/requests/${r.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={<>Releases → {proxy}</>}
        subtitle={<>{data.api.title ?? ''}{data.api.specVersion ? ` · spec ${data.api.specVersion}` : ''}{data.api.sensitive ? ' · sensitive (Security approves production)' : ''}</>}
        extra={<Space>{canRequest && <Button loading={syncing} onClick={sync}>Check what is live</Button>}<LinkButton to="/releases">All APIs</LinkButton></Space>} />
      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        {envs.map((e) => {
          const c = e.current;
          const prev = data.environments.find((x) => x.name === e.previous);
          return (
            <Col key={e.name} xs={24} md={12} xl={Math.max(6, Math.floor(24 / Math.max(envs.length, 1)))}>
              <Card size="small" style={{ height: '100%', display: 'flex', flexDirection: 'column' }} styles={{ body: { flex: 1, display: 'flex', flexDirection: 'column', gap: 8 } }} title={<Space>{e.name}{e.production && <Tag color="red">production</Tag>}</Space>}
                extra={e.inStep === false ? <Tag color="red">Apigee: r{e.liveInApigee?.join(', r') || 'none'}</Tag> : null}>
                {c ? (
                  <Descriptions size="small" column={1}>
                    <Descriptions.Item label="Revision"><Space size={6} wrap><b>r{c.revision}</b><SourceTag source={c.source} /></Space></Descriptions.Item>
                    <Descriptions.Item label="Release"><Space size={6} wrap><Hash h={c.bundle_hash} />{c.spec_version && <Tag>spec {c.spec_version}</Tag>}<GateTag g={c.gates} /></Space></Descriptions.Item>
                    <Descriptions.Item label="Since"><Space size={6} wrap><span className="nowrap">{fmtDate(c.deployed_at)}</span>{c.build_url && <a href={c.build_url} target="_blank" rel="noreferrer">build</a>}</Space></Descriptions.Item>
                  </Descriptions>
                ) : <Typography.Text type="secondary">Nothing deployed here yet{e.liveInApigee?.length ? ` (Apigee: r${e.liveInApigee.join(', r')})` : ''}</Typography.Text>}
                {e.liveError && <Alert type="warning" showIcon style={{ marginTop: 8 }} message={`Cannot read Apigee: ${e.liveError}`} />}
                <Flex vertical gap={8} style={{ marginTop: 'auto' }}>
                {canRequest && (
                  <Space wrap>
                    {e.previous && prev?.current && (
                      <Button size="small" type="primary" onClick={() => { form.resetFields(); setAction({ type: 'promote', env: e }); }}>
                        Promote from {e.previous}{!e.production && prev.current ? ` (r${prev.current.revision})` : ''}
                      </Button>
                    )}
                    {c && e.rollbackCandidates.length > 0 && <Button size="small" danger onClick={() => { form.resetFields(); setAction({ type: 'rollback', env: e }); }}>Roll back</Button>}
                  </Space>
                )}
                {e.previous && (
                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      Promotion needs: {e.requiredApprovals.length ? e.requiredApprovals.map(roleName).join(' + ') : 'no approval'}
                      {e.rule?.changeTicket ? ' · change ticket' : ''}{e.rule?.evidence ? ' · test evidence' : ''}{e.rule?.tests ? ' · passing API tests' : ''}
                    </Typography.Text>
                  </div>
                )}
                </Flex>
              </Card>
            </Col>
          );
        })}
      </Row>

      <Card size="small">
        <Tabs items={[
          {
            key: 'deployments', label: 'Deployments',
            children: (
              <Table size="small" rowKey="id" dataSource={data.deployments} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                columns={[
                  { title: 'When', dataIndex: 'deployed_at', render: (d: string) => <span className="nowrap">{fmtDate(d)}</span> },
                  { title: 'Environment', dataIndex: 'environment' },
                  { title: 'Revision', dataIndex: 'revision', responsive: ['sm'], render: (r: string) => `r${r}` },
                  { title: 'Release', dataIndex: 'bundle_hash', responsive: ['md'], render: (h: string | null) => <Hash h={h} /> },
                  { title: 'Source', dataIndex: 'source', responsive: ['md'], render: (s: string) => <SourceTag source={s} /> },
                  { title: 'Gates', dataIndex: 'gates', responsive: ['lg'], render: (g: string | null) => <GateTag g={g} /> },
                  { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
                  { title: '', responsive: ['sm'], render: (_: unknown, d) => <Space>{d.build_url && <a href={d.build_url} target="_blank" rel="noreferrer">build</a>}{d.request_id && <Link to={`/releases/requests/${d.request_id}`}>request</Link>}</Space> },
                ]} />
            ),
          },
          {
            key: 'releases', label: `Releases (${data.releases.length})`,
            children: data.releases.length === 0 ? <Empty description="No release recorded yet" /> : (
              <Table size="small" rowKey="id" dataSource={data.releases} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                expandable={{ rowExpandable: (r) => !!r.gates?.gates?.length, expandedRowRender: (r) => (
                  <Table size="small" rowKey="name" pagination={false} dataSource={r.gates?.gates ?? []}
                    columns={[{ title: 'Gate', dataIndex: 'name' }, { title: 'Result', dataIndex: 'status', render: (s: string) => <GateTag g={s} /> }, { title: 'Detail', dataIndex: 'detail' }]} />
                ) }}
                columns={[
                  { title: 'First seen', dataIndex: 'created_at', render: (d: string) => fmtDate(d) },
                  { title: 'Bundle', dataIndex: 'bundle_hash', responsive: ['sm'], render: (h: string) => <Hash h={h} /> },
                  { title: 'Spec', dataIndex: 'spec_version', responsive: ['md'] },
                  { title: 'Commit', dataIndex: 'git_commit', responsive: ['lg'], render: (c: string | null) => (c ? <Typography.Text code>{c.slice(0, 12)}</Typography.Text> : '–') },
                  { title: 'Gates', dataIndex: 'gates', responsive: ['md'], render: (g: any) => <GateTag g={g?.result} /> },
                  { title: 'Live in', render: (_: unknown, r) => data.deployments.filter((d) => d.release_id === r.id && d.status === 'LIVE').map((d) => <Tag key={d.id}>{d.environment}</Tag>) },
                ]} />
            ),
          },
          {
            key: 'requests', label: `Requests (${data.requests.length})`,
            children: (
              <Table size="small" rowKey="id" dataSource={data.requests} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                columns={[
                  { title: 'Requested', dataIndex: 'created_at', render: (d: string, r) => <Link to={`/releases/requests/${r.id}`}>{fmtDate(d)}</Link> },
                  { title: 'Type', dataIndex: 'type', responsive: ['sm'], render: (t: string) => <Tag color={t === 'ROLLBACK' ? 'volcano' : 'green'}>{t.toLowerCase()}</Tag> },
                  { title: 'Environment', render: (_: unknown, r) => (r.source_env ? `${r.source_env} → ${r.target_env}` : r.target_env) },
                  { title: 'Revision', dataIndex: 'revision', responsive: ['md'], render: (v: string | null) => (v ? `r${v}` : '–') },
                  { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
                  { title: 'By', dataIndex: 'requested_by_name', responsive: ['md'] },
                ]} />
            ),
          },
        ]} />
      </Card>

      <Modal open={!!action} onCancel={() => setAction(null)} onOk={submit} confirmLoading={busy}
        okText={action?.type === 'promote' ? 'Request promotion' : 'Request rollback'} okButtonProps={{ danger: action?.type === 'rollback' }}
        title={action?.type === 'promote' ? `Promote ${proxy} from ${action.env.previous} to ${action.env.name}` : `Roll back ${proxy} in ${action?.env.name}`}>
        <Flex vertical gap={12}>{action?.type === 'promote' && (
          <Alert type="info" showIcon
            message={action.env.production ? 'Production is built by the release-prod job from the default branch; the portal checks that it is the bundle tested before.' : 'The same revision is deployed – nothing is rebuilt.'}
            description={<>Needs: {action.env.requiredApprovals.length ? action.env.requiredApprovals.join(' + ') : 'no approval'}{action.env.rule?.changeTicket ? ' · change ticket' : ''}{action.env.rule?.evidence ? ' · test evidence' : ''}{action.env.rule?.tests ? ' · passing API tests in the previous environment (F9)' : ''}. The configuration of {action.env.name} must be complete (F7).</>} />
        )}
        <Form form={form} layout="vertical">
          {action?.type === 'rollback' && (
            <Form.Item name="revision" label={`Revision (now r${action.env.current?.revision})`} rules={[{ required: true }]}>
              <Select options={action.env.rollbackCandidates.map((r) => {
                const d = data.deployments.find((x) => x.environment === action.env.name && x.revision === r);
                return { value: r, label: `r${r}${d ? ` – ${d.status.toLowerCase().replace('_', ' ')} ${fmtDate(d.replaced_at ?? d.deployed_at)}` : ''}` };
              })} />
            </Form.Item>
          )}
          <Form.Item name="changeTicket" label="Change / incident ticket"
            rules={[{ required: action?.type === 'promote' ? !!action.env.rule?.changeTicket : !!action?.env.production, message: 'Required for this environment' }]}>
            <Input placeholder="CHG0012345" />
          </Form.Item>
          {action?.type === 'promote' && (
            <>
              <Form.Item name="evidenceLabel" label="Test evidence (more can be added on the request)"><Input placeholder="Functional test report, uat" /></Form.Item>
              <Form.Item name="evidenceUrl" rules={[{ type: 'url', message: 'A link (https://…)' }]}><Input placeholder="https://… (test report, Jenkins / Newman run)" /></Form.Item>
            </>
          )}
          <Form.Item name="notes" label={action?.type === 'rollback' ? 'Why' : 'Notes'}><Input.TextArea rows={3} /></Form.Item>
        </Form></Flex>
      </Modal>
    </>
  );
}
