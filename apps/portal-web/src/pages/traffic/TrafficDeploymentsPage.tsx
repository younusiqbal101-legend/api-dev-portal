import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Input, Row, Select, Space, Table, Tag, Typography, Flex } from 'antd';
import { Descriptions, Hint, KeyText } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { TrafficDeployment, TrafficSelection, TrafficSetPreview } from '../../types';
import { useScreen } from '../../layout/shellTheme';
import { DEPLOYERS } from './trafficCommon';

const KEYS = ['apps', 'proxies', 'products', 'tasks'] as const;
/** Tags holding long keys (consumer hashes, app names) wrap on narrow screens instead of running off the page. */
const WRAP_TAG = { whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: '100%' } as const;

/**
 * Deploy approved limits: choose consumer apps, proxies, products or APIM tasks (combined: anything any of them
 * touches), preview the KVM entries, pick the environment. Pipeline apigee-traffic-<set>; production via the release-prod job.
 */
export default function TrafficDeploymentsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [params] = useSearchParams();
  const [form] = Form.useForm();
  const [preview, setPreview] = useState<TrafficSetPreview | null>(null);
  const [selection, setSelection] = useState<TrafficSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<any>(null);

  const apps = useQuery({ queryKey: ['traffic-apps'], queryFn: api.traffic.apps });
  const proxies = useQuery({ queryKey: ['traffic-proxies'], queryFn: api.traffic.proxies });
  const envs = useQuery({ queryKey: ['traffic-envs'], queryFn: api.traffic.environments });
  const list = useQuery({ queryKey: ['traffic-deployments'], queryFn: () => api.traffic.deployments(), refetchInterval: 5000 });

  useEffect(() => {
    const init: Record<string, string[]> = {};
    for (const k of KEYS) if (params.get(k)) init[k] = params.get(k)!.split(',');
    form.setFieldsValue(init);
    if (Object.keys(init).length) doPreview();
  }, []);

  const currentSelection = (): TrafficSelection => {
    const v = form.getFieldsValue();
    const sel: TrafficSelection = {};
    for (const k of KEYS) if (v[k]?.length) sel[k] = v[k];
    return sel;
  };

  async function doPreview() {
    const sel = currentSelection();
    setBusy(true);
    try {
      const p = await api.traffic.previewSet(sel);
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
      const d = await api.traffic.deploy({ selection: selection!, environment: v.environment, setName: v.setName, comment: v.comment || undefined });
      message.success(`Deployment of ${d.set_name} to ${d.environment} started`);
      qc.invalidateQueries({ queryKey: ['traffic-deployments'] });
      nav(`/traffic/deployments/${d.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (env: string) => {
    setVerifying(env);
    try {
      setVerifyResult(await api.traffic.verify(env));
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setVerifying(null);
    }
  };

  const productOptions = [...new Set((proxies.data ?? []).map((p) => p.product).filter((p): p is string => !!p))].map((p) => ({ value: p, label: p }));
  const env = Form.useWatch('environment', form);
  const setName = Form.useWatch('setName', form) || preview?.setName;
  const isProd = env && env === envs.data?.production;
  const allEnvs = [...(envs.data?.nonProduction ?? []), ...(envs.data ? [envs.data.production] : [])];
  const { phone } = useScreen();
  /** The live check: in the card header on wider screens, at the top of the card on phones (the header has no room). */
  const liveCheck = (
    <Space size={6} wrap>
      <Typography.Text type="secondary">Check what is live:</Typography.Text>
      {allEnvs.map((e) => <Button key={e} size="small" loading={verifying === e} disabled={!hasRole(...DEPLOYERS, 'PRODUCT_OWNER')} onClick={() => verify(e)}>{e}</Button>)}
    </Space>
  );
  const nothing = preview && !preview.entries.length && !preview.lookups.length && !preview.removals.length;

  return (
    <>
      <PageHeader title="Traffic Deployments"
        subtitle={`Write approved limits into the "${envs.data?.kvm ?? 'traffic-limits'}" KVM through the pipeline. Live within 5 minutes (KVM cache). Non-production runs from here; production from Jenkins.`} />
      <Form form={form} layout="vertical" onValuesChange={(c: Record<string, unknown>) => { if (KEYS.some((k) => k in c)) setPreview(null); }}>
        <Card size="small" title="1. Choose what to deploy" extra={<Hint>Several fields = everything any of them touches. Nothing = full export (set "all").</Hint>} style={{ marginBottom: 16 }}>
          <Row gutter={12}>
            <Col xs={24} md={12} xl={6}><Form.Item name="apps" label="Consumer apps"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any app" options={(apps.data ?? []).map((a) => ({ value: a.app, label: a.app }))} /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}><Form.Item name="proxies" label="Proxies" tooltip="The proxy's defaults (X.<proxy>) and every consumer with a limit on it"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any proxy" options={(proxies.data ?? []).map((p) => ({ value: p.proxyName, label: p.proxyName }))} /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}><Form.Item name="products" label="API products"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any product" options={productOptions} /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}><Form.Item name="tasks" label="APIM tasks"><Select mode="tags" allowClear tokenSeparators={[',', ' ']} placeholder="APIM-1234" /></Form.Item></Col>
          </Row>
          <Button type="primary" loading={busy && !preview} onClick={doPreview}>Preview</Button>
        </Card>

        {preview && (
          <Card size="small" title="2. Review and deploy" style={{ marginBottom: 16 }}>
            <Row gutter={16}>
              <Col xs={24} xl={14}>
                <Table size="small" rowKey="key" pagination={{ pageSize: 10 }} dataSource={preview.entries}
                  title={() => <><b>{preview.entries.length}</b> KVM entr{preview.entries.length === 1 ? 'y' : 'ies'} (approved versions) · {preview.apps.length} app{preview.apps.length === 1 ? '' : 's'} · {preview.proxies.length} prox{preview.proxies.length === 1 ? 'y' : 'ies'}</>}
                  columns={[
                    { title: 'Key', dataIndex: 'key', render: (k: string) => <KeyText size="small">{k}</KeyText> },
                    { title: 'Kind', dataIndex: 'key', render: (k: string) => k.startsWith('C.') ? <Tag color="gold">consumer</Tag> : <Tag color="blue">proxy defaults</Tag> },
                    { title: 'Version', dataIndex: 'version' },
                  ]} />
                {preview.lookups.length > 0 && <Alert type="info" showIcon style={{ marginTop: 8 }} message={`The pipeline also looks up the keys of ${preview.lookups.map((l) => l.app).join(', ')} in the target org (needed when production is a separate org).`} />}
                {preview.removals.length > 0 && <Alert type="warning" showIcon style={{ marginTop: 8 }} message={`Removed (revoked keys, or no limit left): ${preview.removals.join(', ')}`} />}
                {preview.skipped.length > 0 && <Alert type="info" showIcon style={{ marginTop: 8 }} message={`Not included: ${preview.skipped.map((s) => `${s.key} (${s.reason})`).join('; ')}`} />}
              </Col>
              <Col xs={24} xl={10}>
                <Form.Item name="environment" label="Environment" rules={[{ required: true }]}>
                  <Select options={allEnvs.map((e) => ({ value: e, label: e === envs.data?.production ? `${e} (production – manual Jenkins job)` : e }))} />
                </Form.Item>
                <Form.Item name="setName" label="Set / pipeline name" rules={[{ required: true }, { pattern: /^[a-z0-9][a-z0-9-]{1,60}$/, message: 'lower-case letters, digits, -' }]}
                  extra="Derived from the selection: consumer-<app>, proxy-<proxy>, product-<product>, task-<id>, all">
                  <Input />
                </Form.Item>
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Repo file"><Typography.Text code>traffic/sets/{setName}.json</Typography.Text></Descriptions.Item>
                  <Descriptions.Item label="Pipeline (portal)"><Typography.Text code>apigee-traffic-{setName}</Typography.Text></Descriptions.Item>
                  <Descriptions.Item label="Production (manual)"><Typography.Text code>release-prod/apigee-traffic-{setName}</Typography.Text></Descriptions.Item>
                </Descriptions>
                <Form.Item name="comment" label="Comment" style={{ marginTop: 12 }}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
                {isProd && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Production: the portal commits the set and creates the job. Merge the pull request, then run the release-prod job in Jenkins (it asks for approval)." />}
                <Button type="primary" loading={busy} disabled={!hasRole(...DEPLOYERS) || !!nothing} onClick={deploy}>{isProd ? 'Prepare production deployment' : 'Deploy'}</Button>
                {!hasRole(...DEPLOYERS) && <Hint block>Deploying needs the developer, architect or security role.</Hint>}
              </Col>
            </Row>
          </Card>
        )}
      </Form>

      <Card size="small" title="Deployments" extra={!phone && liveCheck}>
        <Flex vertical gap={12}>{phone && liveCheck}{verifyResult && (
          <Alert closable onClose={() => setVerifyResult(null)} showIcon
            type={!verifyResult.verified || verifyResult.outdated.length || verifyResult.notDeployed.length || verifyResult.shouldBeRemoved.length ? 'warning' : 'success'}
            message={verifyResult.verified
              ? `${verifyResult.environment}: ${verifyResult.kvmEntries} KVM entries, ${verifyResult.inSync} in sync, ${verifyResult.outdated.length} outdated, ${verifyResult.notDeployed.length} approved but not deployed, ${verifyResult.shouldBeRemoved.length} to remove`
              : `${verifyResult.environment}: ${verifyResult.reason}`}
            description={verifyResult.verified && (
              <>
                {verifyResult.outdated.length > 0 && <div>Outdated: {verifyResult.outdated.map((o: any) => o.key).join(', ')}</div>}
                {verifyResult.notDeployed.length > 0 && <div>Not deployed: {verifyResult.notDeployed.join(', ')}</div>}
                {verifyResult.shouldBeRemoved.length > 0 && <div>Still in the KVM, should be removed: {verifyResult.shouldBeRemoved.join(', ')}</div>}
                {verifyResult.unknownInKvm.length > 0 && <div>Unknown to the portal: {verifyResult.unknownInKvm.join(', ')}</div>}
              </>
            )} />
        )}
        <Table<TrafficDeployment> rowKey="id" size="small" loading={list.isLoading} dataSource={list.data}
          columns={[
            { title: 'Set', dataIndex: 'set_name', render: (s: string, r) => <Link to={`/traffic/deployments/${r.id}`}>{s}</Link> },
            { title: 'Environment', dataIndex: 'environment', render: (e: string) => <Tag color={e === envs.data?.production ? 'red' : 'blue'}>{e}</Tag> },
            { title: 'Entries', responsive: ['sm'], render: (_: unknown, r) => <>{r.entryCount} {r.removalCount ? <Tag color="orange">−{r.removalCount}</Tag> : null}</> },
            { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
            { title: 'Requested by', dataIndex: 'requested_by_name', responsive: ['md'] },
            { title: 'Requested', dataIndex: 'created_at', responsive: ['sm'], render: (v: string) => <span className="nowrap">{fmtDate(v)}</span> },
          ]} /></Flex>
      </Card>
    </>
  );
}

export function TrafficDeploymentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: d, isLoading } = useQuery({
    queryKey: ['traffic-deployment', id],
    queryFn: () => api.traffic.deployment(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isLoading || !d) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.traffic.retryDeployment(d.id);
      qc.invalidateQueries({ queryKey: ['traffic-deployment', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  const sel = Object.entries(d.selection).filter(([, v]) => Array.isArray(v) && v.length);
  return (
    <>
      <PageHeader title={<Space size={10} wrap>Traffic set <KeyText size="large">{d.set_name}</KeyText> → {d.environment}</Space>}
        extra={<Space><StatusTag status={d.status} />{d.status === 'FAILED' && hasRole(...DEPLOYERS) && <Button type="primary" onClick={retry}>Retry</Button>}</Space>} />
      <Flex vertical gap={16}>{d.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon message="Waiting for the production run"
          description={<>1. Merge {d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'}. 2. In Jenkins run <Typography.Text code>{d.manual_job}</Typography.Text> and approve. 3. Click "Check what is live → prod" on Traffic Deployments.</>} />
      )}
      {d.error && <Alert type="error" showIcon message="Deployment failed" description={d.error} />}
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Deployment">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Selection">{sel.length ? sel.map(([k, v]) => <Tag key={k} style={WRAP_TAG}>{k}: {(v as string[]).join(', ')}</Tag>) : <Tag>all approved limits</Tag>}</Descriptions.Item>
              <Descriptions.Item label="Repo file"><span style={{ overflowWrap: 'anywhere' }}><Typography.Text code>traffic/sets/{d.set_name}.json</Typography.Text> on <Typography.Text code>{d.branch ?? '–'}</Typography.Text></span></Descriptions.Item>
              <Descriptions.Item label="Commit">{d.commit_sha?.slice(0, 10) ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Pull request">{d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer">{d.pr_url}</a> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pipeline">{d.job_name ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Build">{d.build_url ? <a href={d.build_url} target="_blank" rel="noreferrer">{d.build_url}</a> : '–'}</Descriptions.Item>
              {d.manual_job && <Descriptions.Item label="Production job">{d.manual_job}</Descriptions.Item>}
              <Descriptions.Item label="Requested"><span className="nowrap">{fmtDate(d.created_at)}</span>&nbsp;by {d.requested_by_name}</Descriptions.Item>
              {d.comment && <Descriptions.Item label="Comment">{d.comment}</Descriptions.Item>}
            </Descriptions>
          </Card>
          <Card size="small" title="Steps"><ProvisioningTimeline run={d.run} /></Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title={`Entries written (${d.entries?.length ?? 0})`}>
            <Table size="small" rowKey="key" pagination={{ pageSize: 15 }} dataSource={d.entries}
              columns={[{ title: 'Key', dataIndex: 'key', render: (k: string) => <KeyText size="small">{k}</KeyText> }, { title: 'Version', dataIndex: 'version', width: 140 }]} />
          </Card>
          {!!d.lookups?.length && <Card size="small" title="Apps looked up in the target org">{d.lookups.map((l) => <Tag key={l.app} style={WRAP_TAG}>{l.app}</Tag>)}</Card>}
          {d.removals.length > 0 && <Card size="small" title={`Removed (${d.removals.length})`}>{d.removals.map((k) => <Tag key={k} style={WRAP_TAG}>{k}</Tag>)}</Card>}</Flex>
        </Col>
      </Row></Flex>
    </>
  );
}
