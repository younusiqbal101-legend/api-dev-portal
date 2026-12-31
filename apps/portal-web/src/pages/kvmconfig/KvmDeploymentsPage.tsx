import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Input, Row, Select, Space, Table, Tag, Typography, Flex } from 'antd';
import { Descriptions, LinkButton } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';

/** A pull request or build link people can read: "apigee-apim #35" instead of the whole URL. */
const prLabel = (u: string) => { const m = u.match(/([^/]+)\/pull\/(\d+)/); return m ? `${m[1]} #${m[2]}` : u; };
const buildLabel = (u: string) => { const m = u.match(/\/job\/([^/]+)\/(\d+)\/?$/); return m ? `${m[1]} #${m[2]}` : 'open build'; };
import type { KvcDeployment, KvcPreview, KvcSelection } from '../../types';
import { KVC_DEPLOYERS, useKvcStandard } from './kvmCommon';

/**
 * Deploy approved KVM entries to an environment: choose the environment and a selection (KVMs, APIM tasks, entries),
 * preview the approved versions, deploy. The portal merges them key by key into kvms/<env>/<kvm>.json, opens a pull
 * request and runs apigee-config-platform; production waits for the release-prod/apigee-kvm-<kvm> job.
 */
export default function KvmDeploymentsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [params] = useSearchParams();
  const [form] = Form.useForm();
  const std = useKvcStandard();
  const env = Form.useWatch('environment', form) as string | undefined;
  const [preview, setPreview] = useState<KvcPreview | null>(null);
  const [selection, setSelection] = useState<KvcSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const facets = useQuery({ queryKey: ['kvc-facets'], queryFn: api.kvmConfig.facets });
  const entries = useQuery({ queryKey: ['kvc-entries', { environment: env }], queryFn: () => api.kvmConfig.entries({ environment: env }), enabled: !!env });
  const list = useQuery({ queryKey: ['kvc-deployments'], queryFn: () => api.kvmConfig.deployments(), refetchInterval: 5000 });
  const canDeploy = hasRole(...KVC_DEPLOYERS);

  // deep links: /kvm-config/deployments?environment=dev&ids=a,b or &kvms=backend-config or &tasks=APIM-1
  useEffect(() => {
    const init: Record<string, any> = {};
    for (const k of ['environment']) if (params.get(k)) init[k] = params.get(k);
    for (const k of ['kvms', 'tasks', 'ids']) if (params.get(k)) init[k] = params.get(k)!.split(',');
    form.setFieldsValue(init);
    if (init.environment && (init.kvms || init.tasks || init.ids)) doPreview();
  }, []);

  const current = (): { environment: string; selection: KvcSelection } => {
    const v = form.getFieldsValue();
    return { environment: v.environment, selection: { kvms: v.kvms ?? [], tasks: v.tasks ?? [], ids: v.ids ?? [] } };
  };
  async function doPreview() {
    const c = current();
    if (!c.environment) return message.warning('Choose the environment');
    if (!c.selection.kvms!.length && !c.selection.tasks!.length && !c.selection.ids!.length) return message.warning('Choose KVMs, APIM tasks or entries');
    setBusy(true);
    try {
      setPreview(await api.kvmConfig.preview(c.environment, c.selection));
      setSelection(c.selection);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  }
  const deploy = async () => {
    setBusy(true);
    try {
      const d = await api.kvmConfig.deploy({ environment: preview!.environment, selection: selection!, comment: form.getFieldValue('comment') || undefined });
      message.success(`Deployment to ${d.environment} started`);
      qc.invalidateQueries({ queryKey: ['kvc-deployments'] });
      nav(`/kvm-config/deployments/${d.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  const envKvms = [...new Set((facets.data?.kvms ?? []).filter((k) => !env || k.environment === env).map((k) => k.kvm_name))].sort();

  return (
    <>
      <PageHeader title="KVM Deployments" subtitle="Deploy approved KVM entries to an environment – through git, a pull request and the configuration pipeline"
        extra={<LinkButton to="/kvm-config">KVM entries</LinkButton>} />
      <Flex vertical gap={16}>{canDeploy && (
        <Card size="small" title="New deployment" extra={<Typography.Text type="secondary">Pick KVMs, APIM tasks or single entries – they are combined</Typography.Text>}>
          <Form form={form} layout="vertical" onValuesChange={() => setPreview(null)}>
            <Row gutter={16}>
              <Col xs={24} md={6}>
                <Form.Item name="environment" label="Environment" rules={[{ required: true }]}>
                  <Select placeholder="Choose an environment" options={(std.data?.environments ?? []).map((e) => ({ value: e.name, label: `${e.name}${e.production ? ' (production)' : ''}` }))} />
                </Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="kvms" label="KVMs" tooltip="Every approved entry of the KVMs you pick"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Whole KVMs" options={envKvms.map((k) => ({ value: k, label: k }))} /></Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="tasks" label="APIM tasks"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Entries of these tasks" options={(facets.data?.tasks ?? []).map((t) => ({ value: t, label: t }))} /></Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="ids" label="Entries">
                  <Select mode="multiple" allowClear disabled={!env} optionFilterProp="label" maxTagCount="responsive" placeholder={env ? 'Single entries' : 'Choose an environment first'}
                    options={(entries.data ?? []).map((e) => ({ value: e.id, label: `${e.kvm_name} / ${e.key_name}` }))} />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="comment" label="Comment"><Input maxLength={1000} placeholder="Why (goes into the pull request)" /></Form.Item>
            <Button type="primary" ghost loading={busy} onClick={doPreview}>Preview</Button>
          </Form>
          {preview && (
            <div style={{ marginTop: 16 }}>
              {preview.production && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="Production" description={<>The portal commits the files and opens the pull request; after the merge an operator runs {preview.jobs.map((j) => <Typography.Text code key={j}>{j}</Typography.Text>)} in Jenkins.</>} />}
              {preview.pruneWarning && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={preview.pruneWarning} />}
              <Descriptions size="small" column={1} style={{ marginBottom: 12 }}>
                <Descriptions.Item label="Files">{preview.files.map((f) => <Tag key={f}>{f}</Tag>)}</Descriptions.Item>
                <Descriptions.Item label="Branch"><Typography.Text code>{preview.branch}</Typography.Text></Descriptions.Item>
                <Descriptions.Item label="Pipeline">{preview.jobs.join(', ')}</Descriptions.Item>
              </Descriptions>
              <Table size="small" rowKey="id" pagination={false} style={{ marginBottom: 12 }}
                dataSource={[...preview.upserts.map((u) => ({ ...u, action: 'write' })), ...preview.removals.map((r) => ({ ...r, action: 'remove', secret: false, value: null, pendingChange: false }))]}
                columns={[
                  { title: 'KVM', dataIndex: 'kvm' },
                  { title: 'Key', dataIndex: 'key' },
                  { title: 'Approved version', dataIndex: 'version', render: (v: number, r: any) => <>v{v}{r.pendingChange && <Tag style={{ marginLeft: 6 }} color="gold">newer version in review</Tag>}</> },
                  { title: 'Value', key: 'value', render: (_: unknown, r: any) => (r.action === 'remove' ? <Tag color="red">remove</Tag> : r.secret ? <Tag color="purple">secret (reference)</Tag> : <Typography.Text code>{String(r.value ?? '').slice(0, 60)}</Typography.Text>) },
                ]}
                locale={{ emptyText: <EmptyState compact title="No approved entries in this selection" /> }} />
              {preview.skipped.length > 0 && <Alert type="info" style={{ marginBottom: 12 }} message="Not deployed (never approved)" description={preview.skipped.map((s) => `${s.kvm} / ${s.key} (${s.status.toLowerCase()})`).join(', ')} />}
              <Button type="primary" loading={busy} disabled={!preview.upserts.length && !preview.removals.length} onClick={deploy}>Deploy to {preview.environment}</Button>
            </div>
          )}
        </Card>
      )}
      <Card size="small" title="Deployments">
        {list.isLoading ? <ListSkeleton rows={4} /> : (
          <Table size="small" rowKey="id" dataSource={list.data} pagination={{ pageSize: 20 }}
            columns={[
              { title: 'When', dataIndex: 'created_at', render: (v: string, d: KvcDeployment) => <Link className="nowrap" to={`/kvm-config/deployments/${d.id}`}>{fmtDate(v)}</Link> },
              { title: 'Environment', dataIndex: 'environment', render: (v: string) => <Tag>{v}</Tag> },
              { title: 'KVMs', dataIndex: 'kvms', render: (k: string[]) => k.join(', ') },
              { title: 'Entries', dataIndex: 'entry_count' },
              { title: 'By', dataIndex: 'requested_by_name' },
              { title: 'Status', dataIndex: 'status', render: (s: string | null) => <StatusTag status={s ?? 'PENDING'} /> },
              { title: 'Pull request', dataIndex: 'pr_url', render: (u: string | null) => (u ? <a className="nowrap" href={u} target="_blank" rel="noreferrer">{prLabel(u)}</a> : '–') },
            ]} />
        )}
      </Card></Flex>
    </>
  );
}

export function KvmDeploymentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: d, isLoading, isError, error } = useQuery({
    queryKey: ['kvc-deployment', id],
    queryFn: () => api.kvmConfig.deployment(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isError) return <Alert type="error" message={errorBody(error).message} />;
  if (isLoading || !d) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.kvmConfig.retry(d.id);
      qc.invalidateQueries({ queryKey: ['kvc-deployment', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  const c = d.change;
  const sel = Object.entries(d.selection).filter(([, v]) => Array.isArray(v) && v.length);
  return (
    <>
      <PageHeader title={<Space wrap>KVM deployment → {d.environment}</Space>}
        extra={<Space><StatusTag status={d.status ?? 'PENDING'} />{d.status === 'FAILED' && hasRole(...KVC_DEPLOYERS) && <Button type="primary" onClick={retry}>Retry</Button>}</Space>} />
      <Flex vertical gap={16}>{d.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon message="Waiting for the production run"
          description={<>1. Merge {c?.pr_url ? <a href={c.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'}. 2. In Jenkins run {(c?.manual_jobs ?? []).map((j) => <Typography.Text code key={j}>{j}</Typography.Text>)} and approve.</>} />
      )}
      {c?.error && <Alert type="error" showIcon message="Deployment failed" description={c.error} />}
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Deployment">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Selection"><Space size={[4, 4]} wrap>{sel.map(([k, v]) => { const n = (v as string[]).length; return <Tag key={k}>{k === 'ids' ? `${n} ${n === 1 ? 'entry' : 'entries'} picked` : `${k === 'kvms' ? 'KVMs' : 'APIM tasks'}: ${(v as string[]).join(', ')}`}</Tag>; })}</Space></Descriptions.Item>
              <Descriptions.Item label="KVMs">{d.kvms.join(', ')}</Descriptions.Item>
              <Descriptions.Item label="Branch"><Typography.Text code>{c?.branch ?? '–'}</Typography.Text></Descriptions.Item>
              <Descriptions.Item label="Commit">{c?.commit_sha ? <Typography.Text code>{c.commit_sha.slice(0, 10)}</Typography.Text> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pull request">{c?.pr_url ? <a href={c.pr_url} target="_blank" rel="noreferrer" title={c.pr_url}>{prLabel(c.pr_url)}</a> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pipeline">{c?.job_name ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Build">{c?.build_url ? <a href={c.build_url} target="_blank" rel="noreferrer" title={c.build_url}>{buildLabel(c.build_url)}</a> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Requested">{fmtDate(d.created_at)} by {d.requested_by_name ?? '–'}</Descriptions.Item>
              {d.comment && <Descriptions.Item label="Comment">{d.comment}</Descriptions.Item>}
              {c && <Descriptions.Item label="Configuration change"><Link to={`/config/changes/${c.id}`}>{c.id.slice(0, 8)}</Link></Descriptions.Item>}
            </Descriptions>
          </Card>
          <Card size="small" title={`Entries (${d.entries.length})`}>
            <Table size="small" rowKey="id" pagination={{ pageSize: 20 }} dataSource={d.entries} columns={[
              { title: 'KVM', dataIndex: 'kvm' },
              { title: 'Key', dataIndex: 'key', render: (k: string, e: any) => <Link to={`/kvm-config?entry=${e.id}`}>{k}</Link> },
              { title: 'Version', dataIndex: 'version', render: (v: number) => `v${v}` },
              { title: '', key: 'kind', render: (_: unknown, e: any) => (e.removed ? <Tag color="red">removed</Tag> : e.secret ? <Tag color="purple">secret</Tag> : null) },
            ]} />
          </Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="Steps" style={{ marginBottom: 16 }}><ProvisioningTimeline run={d.run} /></Card>
        </Col>
      </Row></Flex>
    </>
  );
}
