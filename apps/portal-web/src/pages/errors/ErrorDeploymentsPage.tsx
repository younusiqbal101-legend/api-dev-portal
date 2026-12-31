import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Input, Row, Select, Space, Switch, Table, Tag, Tooltip, Typography, Flex } from 'antd';
import { Descriptions, Hint } from '../../components/ui';
import { ListSkeleton } from '../../components/feedback';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, Tags, fmtDate } from '../../components/common';
import type { ErrorDeployment, ErrorSelection, ErrorSetPreview } from '../../types';
import { ErrorKey, AUTHOR_ROLES, HttpTag, REVIEWER_ROLES } from './errorsCommon';

const LIST_KEYS = ['proxies', 'tasks', 'tags', 'systems', 'keys'] as const;

/**
 * Deploy errors to an environment: build a selection (proxy, APIM task, tag, system, error codes, text), preview the
 * approved versions, pick the environment. The pipeline is named after the selection (apigee-errors-<set>).
 */
export default function ErrorDeploymentsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [params] = useSearchParams();
  const [form] = Form.useForm();
  const [preview, setPreview] = useState<ErrorSetPreview | null>(null);
  const [selection, setSelection] = useState<ErrorSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<any>(null);

  const facets = useQuery({ queryKey: ['error-facets'], queryFn: api.errors.facets });
  const systems = useQuery({ queryKey: ['error-systems'], queryFn: api.errorSystems.list });
  const envs = useQuery({ queryKey: ['error-envs'], queryFn: api.errorDeployments.environments });
  const list = useQuery({ queryKey: ['error-deployments'], queryFn: () => api.errorDeployments.list(), refetchInterval: 5000 });

  // deep links such as /error-deployments?tasks=APIM-123 or ?proxies=orders-v1
  useEffect(() => {
    const init: Record<string, any> = { includeDefaults: true };
    for (const k of LIST_KEYS) if (params.get(k)) init[k] = params.get(k)!.split(',');
    form.setFieldsValue(init);
    if (LIST_KEYS.some((k) => params.get(k))) doPreview();
  }, []);

  const currentSelection = (): ErrorSelection => {
    const v = form.getFieldsValue();
    const sel: ErrorSelection = { includeDefaults: v.includeDefaults !== false };
    for (const k of LIST_KEYS) if (v[k]?.length) (sel as any)[k] = v[k];
    if (v.q?.trim()) sel.q = v.q.trim();
    return sel;
  };

  async function doPreview() {
    const sel = currentSelection();
    setBusy(true);
    try {
      const p = await api.errorDeployments.preview(sel);
      setPreview(p);
      setSelection(sel);
      form.setFieldsValue({ setName: p.setName });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  }

  const deploy = async () => {
    const v = await form.validateFields(['environment', 'setName', 'comment']);
    setBusy(true);
    try {
      const d = await api.errorDeployments.create({ selection: selection!, environment: v.environment, setName: v.setName, comment: v.comment || undefined });
      message.success(`Deployment of ${d.set_name} to ${d.environment} started`);
      qc.invalidateQueries({ queryKey: ['error-deployments'] });
      nav(`/error-deployments/${d.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (env: string) => {
    setVerifying(env);
    try {
      setVerifyResult(await api.errorDeployments.verify(env));
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setVerifying(null);
    }
  };

  const opts = (vals?: string[]) => (vals ?? []).map((v) => ({ value: v, label: v }));
  const canDeploy = hasRole(...AUTHOR_ROLES);
  const env = Form.useWatch('environment', form);
  const setName = Form.useWatch('setName', form) || preview?.setName;
  const isProd = env && env === envs.data?.production;
  const allEnvs = [...(envs.data?.nonProduction ?? []), ...(envs.data ? [envs.data.production] : [])];

  return (
    <>
      <PageHeader title="Error Deployments"
        subtitle={`Write approved errors into the "${envs.data?.kvm ?? 'error-catalog'}" KVM of an environment through the pipeline. Non-production runs from here; production runs from Jenkins.`} />
      <Form form={form} layout="vertical" onValuesChange={(changed: Record<string, unknown>) => { if (!('environment' in changed) && !('setName' in changed) && !('comment' in changed)) setPreview(null); }}>
        <Card size="small" title="1. Choose the errors" extra={<Hint>All fields are combined; several values in one field match any of them</Hint>} style={{ marginBottom: 16 }}>
          <Row gutter={12}>
            <Col xs={24} md={12} xl={6}><Form.Item name="proxies" label="Proxy"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any proxy" options={opts(facets.data?.proxies)} /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}><Form.Item name="tasks" label="APIM task"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any task" options={opts(facets.data?.tasks)} /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}><Form.Item name="tags" label="Tag"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any tag" options={opts(facets.data?.tags)} /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}><Form.Item name="systems" label="Error system"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any system" options={(systems.data ?? []).map((s) => ({ value: s.code, label: s.code }))} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={12} xl={10}><Form.Item name="keys" label="Specific error keys"><Select mode="tags" allowClear tokenSeparators={[',', ' ']} placeholder="PAYMENTS.E1001" /></Form.Item></Col>
            <Col xs={24} md={12} xl={8}><Form.Item name="q" label="Text"><Input allowClear placeholder="words in message / reason" /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}>
              <Form.Item name="includeDefaults" label="Include default errors" valuePropName="checked" tooltip="Adds SYSTEM.DEFAULT of every selected system and GLOBAL.DEFAULT">
                <Switch />
              </Form.Item>
            </Col>
          </Row>
          <Space wrap style={{ marginBottom: 12 }}>
            <Button type="primary" loading={busy && !preview} onClick={doPreview}>Preview</Button>
            <Typography.Text type="secondary">Nothing selected = full export of all approved errors (set "all").</Typography.Text>
          </Space>
        </Card>

        {preview && (
          <Card size="small" title="2. Review and deploy" style={{ marginBottom: 16 }}>
            <Row gutter={16}>
              <Col xs={24} xl={14}>
                <Table size="small" rowKey="key" pagination={{ pageSize: 10 }} dataSource={preview.entries}
                  title={() => <><b>{preview.entries.length}</b> error{preview.entries.length === 1 ? '' : 's'} will be written (approved versions)</>}
                  columns={[
                    { title: 'Key', dataIndex: 'key', render: (k: string, r: any) => <Space size={6} wrap><ErrorKey value={k} />{r.isDefault && <Tag>default</Tag>}</Space> },
                    { title: 'Version', dataIndex: 'version', render: (v: number, r: any) => <>v{v} {r.pendingChange && <Tooltip title="A newer version is waiting for approval and is NOT included"><Tag color="orange">newer draft</Tag></Tooltip>}</> },
                    { title: 'HTTP', dataIndex: 'httpStatus', render: (s: number) => <HttpTag status={s} /> },
                  ]} />
                {preview.removals.length > 0 && <Alert type="warning" showIcon style={{ marginTop: 8 }} message={`Removed from the KVM (deprecated): ${preview.removals.join(', ')}`} />}
                {preview.skipped.length > 0 && <Alert type="info" showIcon style={{ marginTop: 8 }} message={`Not included – never approved: ${preview.skipped.map((s) => `${s.key} (${s.status})`).join(', ')}`} />}
              </Col>
              <Col xs={24} xl={10}>
                <Form.Item name="environment" label="Environment" rules={[{ required: true }]}>
                  <Select options={allEnvs.map((e) => ({ value: e, label: e === envs.data?.production ? `${e} (production – manual Jenkins job)` : e }))} />
                </Form.Item>
                <Form.Item name="setName" label="Set / pipeline name" rules={[{ required: true }, { pattern: /^[a-z0-9][a-z0-9-]{1,60}$/, message: 'lower-case letters, digits, -' }]}
                  extra="Derived from the selection, e.g. proxy-orders-v1, task-apim-1234, tag-payments, system-payments, codes-…, all">
                  <Input />
                </Form.Item>
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Repo file"><Typography.Text code>errors/sets/{setName}.json</Typography.Text></Descriptions.Item>
                  <Descriptions.Item label="Pipeline (portal)"><Typography.Text code>apigee-errors-{setName}</Typography.Text></Descriptions.Item>
                  <Descriptions.Item label="Production (manual)"><Typography.Text code>release-prod/apigee-errors-{setName}</Typography.Text></Descriptions.Item>
                  <Descriptions.Item label="Any branch (manual)"><Typography.Text code>release-nonprod/apigee-errors-{setName}</Typography.Text></Descriptions.Item>
                </Descriptions>
                <Form.Item name="comment" label="Comment" style={{ marginTop: 12 }}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
                {isProd && (
                  <Alert type="info" showIcon style={{ marginBottom: 12 }}
                    message="Production: the portal commits the set and creates the job. Merge the pull request into the default branch, then run the release-prod job in Jenkins (it asks for approval)." />
                )}
                <Button type="primary" loading={busy} disabled={!canDeploy || (!preview.entries.length && !preview.removals.length)} onClick={deploy}>
                  {isProd ? 'Prepare production deployment' : 'Deploy'}
                </Button>
              </Col>
            </Row>
          </Card>
        )}
      </Form>

      <Card size="small" title="Deployments"
        extra={
          <Space size={6} wrap>
            <Typography.Text type="secondary">Check what is live:</Typography.Text>
            {allEnvs.map((e) => <Button key={e} size="small" loading={verifying === e} disabled={!hasRole(...AUTHOR_ROLES, ...REVIEWER_ROLES)} onClick={() => verify(e)}>{e}</Button>)}
          </Space>
        }>
        <Flex vertical gap={12}>{verifyResult && (
          <Alert closable onClose={() => setVerifyResult(null)} showIcon
            type={!verifyResult.verified ? 'warning' : verifyResult.outdated.length || verifyResult.notDeployed.length ? 'warning' : 'success'}
            message={verifyResult.verified
              ? `${verifyResult.environment}: ${verifyResult.kvmEntries} KVM entries, ${verifyResult.inSync} in sync with the approved version, ${verifyResult.outdated.length} outdated, ${verifyResult.notDeployed.length} approved but not deployed`
              : `${verifyResult.environment}: ${verifyResult.reason}`}
            description={verifyResult.verified && (verifyResult.outdated.length > 0 || verifyResult.notDeployed.length > 0) && (
              <>
                {verifyResult.outdated.length > 0 && <div>Outdated: {verifyResult.outdated.map((o: any) => `${o.key} (live v${o.live}, approved v${o.approved})`).join(', ')}</div>}
                {verifyResult.notDeployed.length > 0 && <div>Not deployed: {verifyResult.notDeployed.join(', ')}</div>}
              </>
            )} />
        )}
        <Table<ErrorDeployment> rowKey="id" size="small" loading={list.isLoading} dataSource={list.data}
          columns={[
            { title: 'Set', dataIndex: 'set_name', render: (s: string, r: ErrorDeployment) => <Link to={`/error-deployments/${r.id}`}>{s}</Link> },
            { title: 'Environment', dataIndex: 'environment', responsive: ['sm'], render: (e: string) => <Tag color={e === envs.data?.production ? 'red' : 'blue'}>{e}</Tag> },
            { title: 'Errors', responsive: ['md'], render: (_: unknown, r: ErrorDeployment) => <>{r.entryCount} {r.removalCount ? <Tag color="orange">−{r.removalCount}</Tag> : null}</> },
            { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
            { title: 'Requested by', dataIndex: 'requested_by_name', responsive: ['lg'] },
            { title: 'Requested', dataIndex: 'created_at', responsive: ['sm'], render: (v: string) => <span className="nowrap">{fmtDate(v)}</span> },
          ]} /></Flex>
      </Card>
    </>
  );
}

export function ErrorDeploymentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: d, isLoading } = useQuery({
    queryKey: ['error-deployment', id],
    queryFn: () => api.errorDeployments.get(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isLoading || !d) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.errorDeployments.retry(d.id);
      qc.invalidateQueries({ queryKey: ['error-deployment', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  const sel = Object.entries(d.selection).filter(([k, v]) => k !== 'includeDefaults' && (Array.isArray(v) ? v.length : v));
  return (
    <>
      <PageHeader title={<Space size={10} wrap>Error set <ErrorKey value={d.set_name} size="large" /> → {d.environment}</Space>}
        extra={<Space><StatusTag status={d.status} />{d.status === 'FAILED' && hasRole(...AUTHOR_ROLES) && <Button type="primary" onClick={retry}>Retry</Button>}</Space>} />
      <Flex vertical gap={16}>{d.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon message="Waiting for the production run"
          description={<>1. Merge {d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'} into the default branch. 2. In Jenkins run <Typography.Text code>{d.manual_job}</Typography.Text> and approve. 3. Click "Check what is live → prod" on the deployments page.</>} />
      )}
      {d.error && <Alert type="error" showIcon message="Deployment failed" description={d.error} />}
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Deployment">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Selection"><Tags>{sel.length ? sel.map(([k, v]) => <Tag key={k}>{k}: {Array.isArray(v) ? v.join(', ') : String(v)}</Tag>) : <Tag>all approved errors</Tag>}{d.selection.includeDefaults !== false && <Tag color="blue">+ defaults</Tag>}</Tags></Descriptions.Item>
              <Descriptions.Item label="Repo file"><Typography.Text code>errors/sets/{d.set_name}.json</Typography.Text> on <Typography.Text code>{d.branch ?? '–'}</Typography.Text></Descriptions.Item>
              <Descriptions.Item label="Commit">{d.commit_sha?.slice(0, 10) ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Pull request">{d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer">{d.pr_url}</a> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pipeline">{d.job_name ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Build">{d.build_url ? <a href={d.build_url} target="_blank" rel="noreferrer">{d.build_url}</a> : '–'}</Descriptions.Item>
              {d.manual_job && <Descriptions.Item label="Production job">{d.manual_job}</Descriptions.Item>}
              <Descriptions.Item label="Requested"><span><span className="nowrap">{fmtDate(d.created_at)}</span> by {d.requested_by_name}</span></Descriptions.Item>
              {d.comment && <Descriptions.Item label="Comment">{d.comment}</Descriptions.Item>}
            </Descriptions>
          </Card>
          <Card size="small" title="Steps"><ProvisioningTimeline run={d.run} /></Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title={`Errors written (${d.entries?.length ?? 0})`}>
            <Table size="small" rowKey="key" pagination={{ pageSize: 15 }} dataSource={d.entries}
              columns={[{ title: 'Key', dataIndex: 'key', render: (k: string) => <ErrorKey value={k} /> }, { title: 'Version', dataIndex: 'version', width: 90, render: (v: number) => `v${v}` }]} />
          </Card>
          {d.removals.length > 0 && <Card size="small" title={`Removed (${d.removals.length})`}><Tags>{d.removals.map((k) => <ErrorKey key={k} value={k} />)}</Tags></Card>}</Flex>
        </Col>
      </Row></Flex>
    </>
  );
}
