import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Col, Empty, Form, Input, InputNumber, Row, Space, Switch, Table, Tabs, Tag, Typography, Flex } from 'antd';
import { Descriptions, LinkButton } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { CfgApiEnvironment, CfgChange } from '../../types';
import { CFG_EDITORS, CheckTag, KIND_LABEL } from './configCommon';

/** F7: APIs and the configuration they need per environment. */
export default function ApiConfigListPage() {
  const { data, isLoading } = useQuery({ queryKey: ['cfg-apis'], queryFn: api.config.apis });
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const rows = (data ?? []).filter((r) => !term || [r.proxyName, r.targetServer, ...(r.targetServers ?? []), ...r.kvms, ...r.propertySets]
    .some((x) => x?.toLowerCase().includes(term)));
  return (
    <>
      <PageHeader title="API configuration"
        subtitle="What each API needs from every environment (target server, KVMs, property sets), whether it is complete, and the values per environment. The pipeline refuses to deploy a proxy while anything it uses is missing." />
      {isLoading || !data ? <ListSkeleton rows={5} /> : (
        <Card size="small" title={term ? `${rows.length} of ${data.length} APIs` : data.length === 1 ? '1 API' : `${data.length} APIs`}
          extra={<Input.Search allowClear placeholder="Search API, target server or KVM" aria-label="Search APIs" onChange={(e) => setQ(e.target.value)} style={{ width: 'min(280px, 52vw)' }} />}>
          <Table size="small" rowKey="proxyName" dataSource={rows} pagination={{ pageSize: 25 }} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'API proxy', dataIndex: 'proxyName', render: (p: string) => <Link to={`/config/apis/${p}`}><code>{p}</code></Link>, sorter: (a, b) => a.proxyName.localeCompare(b.proxyName) },
              { title: 'Target servers', responsive: ['sm'], render: (_, r) => {
                const list = r.targetServers?.length ? r.targetServers : r.targetServer ? [r.targetServer] : [];
                return list.length ? list.map((t) => <div key={t}><code>{t}</code></div>) : '–';
              } },
              { title: 'KVMs · property sets', responsive: ['lg'], render: (_, r) => (r.kvms.length || r.propertySets.length
                ? <Space size={[4, 4]} wrap>{r.kvms.map((x) => <Tag key={`k${x}`}>KVM {x}</Tag>)}{r.propertySets.map((x) => <Tag key={`p${x}`}>property set {x}</Tag>)}</Space>
                : <Typography.Text type="secondary">none</Typography.Text>) },
              { title: 'Development request', dataIndex: 'devRequestStatus', render: (s: string) => <StatusTag status={s} /> },
              { title: 'Updated', dataIndex: 'updatedAt', responsive: ['md'], render: (d: string) => <span className="nowrap">{fmtDate(d)}</span>, sorter: (a, b) => a.updatedAt.localeCompare(b.updatedAt) },
            ]} />
        </Card>
      )}
    </>
  );
}

function ChangesTable({ changes }: { changes: CfgChange[] }) {
  return (
    <Table size="small" rowKey="id" pagination={false} dataSource={changes}
      columns={[
        { title: 'Requested', dataIndex: 'created_at', render: (d: string, c) => <Link to={`/config/changes/${c.id}`}>{fmtDate(d)}</Link> },
        { title: 'Environment', dataIndex: 'environment' },
        { title: 'Source', dataIndex: 'source', render: (s: string) => <Tag>{s.replace(/_/g, ' ').toLowerCase()}</Tag> },
        { title: 'Items', dataIndex: 'items', render: (i: CfgChange['items']) => i.map((x) => <Tag key={`${x.kind}${x.name}`}>{KIND_LABEL[x.kind]} {x.name}</Tag>) },
        { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
        { title: 'By', dataIndex: 'requested_by_name' },
      ]} />
  );
}

/** Values of one environment: committed as one change (PR), applied in non-production, release-prod jobs in production. */
function EnvEditor({ proxy, env }: { proxy: string; env: CfgApiEnvironment }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const [busy, setBusy] = useState(false);
  const canEdit = hasRole(...CFG_EDITORS);
  useEffect(() => {
    if (env.values) form.setFieldsValue({ ...env.values, kvms: env.values.kvms.map((k) => ({ ...k, entries: k.entries.map((e) => ({ ...e, secret: !!e.secret })) })) });
  }, [env, form]);
  if (!env.values) return <Empty description="GitHub is mocked: no values to show" />;

  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const c = await api.config.createChange({
        environment: env.name,
        proxyName: proxy,
        comment: v.comment?.trim() || undefined,
        taskRef: v.taskRef?.trim() || undefined,
        targetServers: (v.targetServers ?? []).map((t: any) => ({ name: t.name, host: t.host.trim(), port: t.port, sslEnabled: t.sslEnabled, mtls: t.mtls?.keystore ? t.mtls : null })),
        kvms: (v.kvms ?? []).map((k: any) => ({
          name: k.name, encrypted: k.encrypted,
          entries: (k.entries ?? []).map((e: any) => (e.secret ? { key: e.key, secret: true, secretRef: e.secretRef?.trim() } : { key: e.key, value: e.value ?? '' })),
        })),
        propertySets: (v.propertySets ?? []).map((p: any) => ({ name: p.name, entries: (p.entries ?? []).map((e: any) => ({ key: e.key, value: e.value ?? '' })) })),
      });
      message.success(env.production ? 'Committed. Merge the pull request, then run the release-prod jobs.' : `Committed; applying to ${env.name}.`);
      qc.invalidateQueries({ queryKey: ['cfg-api', proxy] });
      navigate(`/config/changes/${c.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Form form={form} layout="vertical" disabled={!canEdit}>
      {env.production && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="Production: the values are committed with a pull request. After the merge run the release-prod/apigee-<kind>-<name> jobs (approval in Jenkins)." />}
      <Form.List name="targetServers">
        {(fields) => fields.map((f) => (
          <Card key={f.key} size="small" title={<>Target server <code>{form.getFieldValue(['targetServers', f.name, 'name'])}</code></>} style={{ marginBottom: 12 }}>
            <Form.Item name={[f.name, 'name']} hidden><Input /></Form.Item>
            <Row gutter={12}>
              <Col xs={24} md={12}><Form.Item name={[f.name, 'host']} label="Host" rules={[{ required: true }]} extra="Host name only, no https:// or path"><Input /></Form.Item></Col>
              <Col xs={12} md={4}><Form.Item name={[f.name, 'port']} label="Port" rules={[{ required: true }]}><InputNumber min={1} max={65535} style={{ width: '100%' }} /></Form.Item></Col>
              <Col xs={12} md={4}><Form.Item name={[f.name, 'sslEnabled']} label="TLS" valuePropName="checked"><Switch /></Form.Item></Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} md={8}><Form.Item name={[f.name, 'mtls', 'keystore']} label="mTLS keystore"><Input placeholder="optional" /></Form.Item></Col>
              <Col xs={12} md={8}><Form.Item name={[f.name, 'mtls', 'keyAlias']} label="Key alias"><Input /></Form.Item></Col>
              <Col xs={12} md={8}><Form.Item name={[f.name, 'mtls', 'truststore']} label="Truststore"><Input /></Form.Item></Col>
            </Row>
          </Card>
        ))}
      </Form.List>
      <Form.List name="kvms">
        {(fields) => fields.map((f) => (
          <Card key={f.key} size="small" title={<>KVM <code>{form.getFieldValue(['kvms', f.name, 'name'])}</code></>} style={{ marginBottom: 12 }}
            extra={<Form.Item name={[f.name, 'encrypted']} valuePropName="checked" noStyle><Switch checkedChildren="encrypted" unCheckedChildren="plain" /></Form.Item>}>
            <Form.Item name={[f.name, 'name']} hidden><Input /></Form.Item>
            <Form.List name={[f.name, 'entries']}>
              {(entries, ops) => (
                <>
                  {entries.map((e) => {
                    const secret = form.getFieldValue(['kvms', f.name, 'entries', e.name, 'secret']);
                    return (
                      <Space key={e.key} align="baseline" wrap>
                        <Form.Item name={[e.name, 'key']} rules={[{ required: true }]}><Input placeholder="key" style={{ width: 180 }} /></Form.Item>
                        <Form.Item name={[e.name, 'secret']} valuePropName="checked"><Switch checkedChildren="secret" unCheckedChildren="plain" onChange={() => form.setFieldsValue({})} /></Form.Item>
                        {secret
                          ? <Form.Item name={[e.name, 'secretRef']} rules={[{ required: true, message: 'Secret Manager reference' }]}><Input placeholder="projects/<p>/secrets/<name>/versions/<n>" style={{ width: 420 }} /></Form.Item>
                          : <Form.Item name={[e.name, 'value']}><Input placeholder="value" style={{ width: 420 }} /></Form.Item>}
                        <Button size="small" danger onClick={() => ops.remove(e.name)}>Remove</Button>
                      </Space>
                    );
                  })}
                  <Button size="small" onClick={() => ops.add({ secret: false })}>Add entry</Button>
                </>
              )}
            </Form.List>
          </Card>
        ))}
      </Form.List>
      <Form.List name="propertySets">
        {(fields) => fields.map((f) => (
          <Card key={f.key} size="small" title={<>Property set <code>{form.getFieldValue(['propertySets', f.name, 'name'])}</code></>} style={{ marginBottom: 12 }}>
            <Form.Item name={[f.name, 'name']} hidden><Input /></Form.Item>
            <Form.List name={[f.name, 'entries']}>
              {(entries, ops) => (
                <>
                  {entries.map((e) => (
                    <Space key={e.key} align="baseline">
                      <Form.Item name={[e.name, 'key']} rules={[{ required: true }]}><Input placeholder="key" style={{ width: 200 }} /></Form.Item>
                      <Form.Item name={[e.name, 'value']}><Input placeholder="value (no secrets)" style={{ width: 420 }} /></Form.Item>
                      <Button size="small" danger onClick={() => ops.remove(e.name)}>Remove</Button>
                    </Space>
                  ))}
                  <Button size="small" onClick={() => ops.add({ key: '', value: '' })}>Add key</Button>
                </>
              )}
            </Form.List>
          </Card>
        ))}
      </Form.List>
      <Row gutter={12}>
        <Col xs={24} md={8}><Form.Item name="taskRef" label="APIM task / ticket"><Input /></Form.Item></Col>
        <Col xs={24} md={16}><Form.Item name="comment" label="Comment"><Input /></Form.Item></Col>
      </Row>
      {canEdit && <Button type="primary" loading={busy} onClick={submit}>{env.production ? 'Commit for production' : `Commit and apply to ${env.name}`}</Button>}
      <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
        Secrets: enter only the Secret Manager reference. The owning team creates the secret; the portal checks that it exists and informs Security.
      </Typography.Paragraph>
    </Form>
  );
}

export function ApiConfigPage() {
  const { proxy } = useParams();
  const { data, isLoading, refetch, isFetching } = useQuery({ queryKey: ['cfg-api', proxy], queryFn: () => api.config.api(proxy!) });
  if (isLoading || !data) return <ListSkeleton rows={6} />;
  return (
    <>
      <PageHeader title={<>API configuration → {data.proxyName}</>}
        subtitle={<>Needs: {data.references.targetServers.map((t) => <Tag key={t}>target server {t}</Tag>)}{data.references.kvms.map((k) => <Tag key={k.name}>KVM {k.name} ({k.keys.join(', ') || 'no fixed keys'})</Tag>)}{data.references.propertySets.map((p) => <Tag key={p.name}>property set {p.name}</Tag>)}</>}
        extra={<Space wrap><Button onClick={() => refetch()} loading={isFetching}>Check again</Button><LinkButton to={`/dev-requests/${data.devRequestId}`}>Development request</LinkButton></Space>} />
      {data.mocked && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="GitHub is mocked: completeness and values appear with a live repository." />}
      <Tabs items={data.environments.map((e) => ({
        key: e.name,
        label: <Space size={4}>{e.name}{e.complete === null ? null : e.complete ? <Tag color="green">complete</Tag> : <Tag color="red">incomplete</Tag>}</Space>,
        children: (
          <Row gutter={16}>
            <Col xs={24} xl={10}>
              <Card size="small" title="Completeness (same check as the pipeline)" style={{ marginBottom: 16 }}>
                <Flex vertical gap={8}>{!e.liveChecked && <Alert type="info" showIcon message={e.liveError ? `Live check failed: ${e.liveError}` : e.readable ? 'Live check not available (Apigee mocked)' : 'Files only: the portal cannot read this environment; the release-prod pipeline checks it live before deploying.'} />}
                <Table size="small" rowKey={(i) => `${i.kind}:${i.name}`} pagination={false} dataSource={e.items}
                  columns={[
                    { title: 'Item', render: (_: unknown, i) => <>{KIND_LABEL[i.kind]} <code>{i.name}</code></> },
                    { title: 'Status', dataIndex: 'status', render: (s: string) => <CheckTag status={s} /> },
                    ...(e.items.some((i) => i.detail) ? [{ title: 'Detail', dataIndex: 'detail' }] : []),
                  ]} /></Flex>
              </Card>
            </Col>
            <Col xs={24} xl={14}><Card size="small" title={`Values for ${e.name}`} style={{ marginBottom: 16 }}><EnvEditor proxy={data.proxyName} env={e} /></Card></Col>
          </Row>
        ),
      }))} />
      <Card size="small" title="Configuration changes"><ChangesTable changes={data.changes} /></Card>
    </>
  );
}

export function ConfigChangeDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: c, isLoading } = useQuery({
    queryKey: ['cfg-change', id],
    queryFn: () => api.config.change(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isLoading || !c) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.config.retryChange(c.id);
      qc.invalidateQueries({ queryKey: ['cfg-change', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  return (
    <>
      <PageHeader title={<>Configuration change → {c.proxy_name ?? c.items.map((i) => i.name).join(', ')} in {c.environment}</>}
        extra={<Space><StatusTag status={c.status} />{c.status === 'FAILED' && hasRole(...CFG_EDITORS) && <Button type="primary" onClick={retry}>Retry</Button>}</Space>} />
      <Flex vertical gap={16}>{c.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon message="Waiting for the production run"
          description={<>1. Merge {c.pr_url ? <a href={c.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'}. 2. In Jenkins run, in this order: {c.manual_jobs.map((j) => <Typography.Text key={j} code>{j}</Typography.Text>)}. 3. Run a drift check or the proxy's release-prod job (it checks the configuration first).</>} />
      )}
      {c.error && <Alert type="error" showIcon message="Change failed" description={c.error} />}
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Change">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Source">{c.source.replace(/_/g, ' ').toLowerCase()}{c.apply ? '' : ' (commit only)'}</Descriptions.Item>
              <Descriptions.Item label="Items">{c.items.map((i) => <Tag key={`${i.kind}${i.name}`}>{KIND_LABEL[i.kind]} {i.name}</Tag>)}{c.prune && <Tag color="orange">prune extra entries</Tag>}</Descriptions.Item>
              <Descriptions.Item label="Branch"><Typography.Text code>{c.branch ?? '–'}</Typography.Text></Descriptions.Item>
              <Descriptions.Item label="Pull request">{c.pr_url ? <a href={c.pr_url} target="_blank" rel="noreferrer">{c.pr_url}</a> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pipeline"><Space size={8} wrap><span>{c.job_name ?? '–'}</span>{c.build_url && <a href={c.build_url} target="_blank" rel="noreferrer">build</a>}</Space></Descriptions.Item>
              {c.secret_refs.length > 0 && <Descriptions.Item label="Secret references">{c.secret_refs.map((r) => <div key={r}><code>{r}</code></div>)}</Descriptions.Item>}
              {c.task_ref && <Descriptions.Item label="Task">{c.task_ref}</Descriptions.Item>}
              {c.comment && <Descriptions.Item label="Comment">{c.comment}</Descriptions.Item>}
              <Descriptions.Item label="Requested"><span className="nowrap">{fmtDate(c.created_at)}</span>&nbsp;by {c.requested_by_name}</Descriptions.Item>
            </Descriptions>
          </Card>
          <Card size="small" title="Steps"><ProvisioningTimeline run={c.run ?? null} /></Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          {c.files.map((f) => (
            <Card key={f.path} size="small" title={<code>{f.path}</code>} style={{ marginBottom: 16 }}><pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{f.content}</pre></Card>
          ))}
          {c.readback != null && <Card size="small" title="Read back from Apigee"><pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{JSON.stringify(c.readback, null, 2)}</pre></Card>}
        </Col>
      </Row></Flex>
    </>
  );
}
