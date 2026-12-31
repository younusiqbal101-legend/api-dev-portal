import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Col, Empty, Flex, Form, Input, InputNumber, List, Radio, Row, Select, Space, Statistic, Switch, Table, Tabs, Tag, Typography, theme } from 'antd';
import { useScreen } from '../../layout/shellTheme';
import { Descriptions, Hint, NumberWithUnit } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, CircleHelp, ExternalLink, XCircle } from 'lucide-react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, Tags, fmtDate, linkLabel } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { ObsDeployment, ObsFindResult, ObsLogField, ObsOperatorSettings, ObsSettings, Role } from '../../types';

/** Who does what (F5 RACI): ARCH accountable, OPS responsible; SECURITY / DATA decide payload logging; the API team reads. ADMIN passes every check. */
export const OBS_OPERATORS: Role[] = ['OPS', 'ARCHITECT'];
export const PAYLOAD_DECIDERS: Role[] = ['SECURITY', 'DATA'];
export const OBS_STAFF: Role[] = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DATA', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'PUBLISHER'];

const Ok = ({ ok }: { ok: boolean | null }) =>
  ok === null ? <CircleHelp size={16} color="#8c8c8c" /> : ok ? <CheckCircle2 size={16} color="#389e0d" /> : <XCircle size={16} color="#cf1322" />;

function useEnvironments() {
  const std = useQuery({ queryKey: ['obs-standard'], queryFn: api.observability.standard });
  const envs = std.data ? [...std.data.environments.nonProduction, std.data.environments.production] : [];
  return { std, envs, prod: std.data?.environments.production };
}

function EnvPicker({ value, onChange, envs, prod }: { value?: string; onChange: (e: string) => void; envs: string[]; prod?: string }) {
  return (
    <Radio.Group value={value} onChange={(e) => onChange(e.target.value)} optionType="button" size="small">
      {envs.map((e) => <Radio.Button key={e} value={e}>{e}{e === prod ? ' (production)' : ''}</Radio.Button>)}
    </Radio.Group>
  );
}

// ---------------------------------------------------------------- What is live
function StatusTab({ env }: { env: string }) {
  const { data: s, isLoading, refetch, isFetching } = useQuery({ queryKey: ['obs-status', env], queryFn: () => api.observability.status(env), enabled: !!env });
  const { token } = theme.useToken();
  if (isLoading || !s) return <ListSkeleton rows={4} />;
  if (s.production) return <Alert type="info" showIcon message="Production" description={s.note} />;
  /* Summary at a glance (as on the console's overview pages): x of y, green when complete, orange otherwise */
  const checks = s.checks ?? [];
  const flows = s.sharedFlows ?? [];
  const hooks = s.flowHooks?.items ?? [];
  const tone = (ok: number, all: number) => (all && ok === all ? { color: token.colorSuccessText } : all ? { color: token.colorWarningText } : undefined);
  const summary = [
    { title: 'Checks passing', ok: checks.filter((c) => c.ok).length, all: checks.length },
    { title: 'F5 shared flows deployed', ok: flows.filter((f) => f.revisions?.length).length, all: flows.length },
    { title: 'Flow hooks as wanted', ok: hooks.filter((h) => h.ok).length, all: hooks.length },
  ];
  return (
    <>
      {s.mocked && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Apigee is mocked: nothing can be read back. Live values appear with INTEGRATIONS_MODE=live." />}
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        {summary.map((x) => (
          <Col key={x.title} xs={12} md={6}><Card size="small" style={{ height: '100%' }}>
            <Statistic title={x.title} value={x.all ? `${x.ok} / ${x.all}` : '–'} valueStyle={tone(x.ok, x.all)} />
          </Card></Col>
        ))}
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}>
          <Statistic title="Last deployment" value={s.lastDeployment ? fmtDate(s.lastDeployment.created_at) : 'none yet'} valueStyle={{ fontSize: token.fontSizeLG }} />
          {s.lastDeployment && <Link to={`/observability/deployments/${s.lastDeployment.id}`}><StatusTag status={s.lastDeployment.status} /></Link>}
        </Card></Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Checks" extra={<Button size="small" loading={isFetching} onClick={() => refetch()}>Check again</Button>}>
            <List size="small" dataSource={s.checks} renderItem={(c) => <List.Item><div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><span style={{ display: 'inline-flex', flex: 'none', paddingTop: 3 }}><Ok ok={c.ok} /></span><span style={{ minWidth: 0 }}>{c.text}</span></div></List.Item>} />
          </Card>
          <Card size="small" title="Data collectors and Cloud Trace">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Data collectors">
                {s.dataCollectors?.error ?? (s.dataCollectors?.missing === null ? '–' : s.dataCollectors?.missing?.length ? <>Missing: {s.dataCollectors.missing.map((m) => <Tag key={m} color="red">{m}</Tag>)}</> : <Tag color="green">all present</Tag>)}
              </Descriptions.Item>
              <Descriptions.Item label="Trace config (live)">{s.trace?.error ?? (s.trace?.live ? (Object.keys(s.trace.live).length ? <code>{JSON.stringify(s.trace.live)}</code> : 'Apigee default') : '–')}</Descriptions.Item>
              <Descriptions.Item label="Trace sampling (settings)">{s.trace?.wanted === null || s.trace?.wanted === undefined ? 'not managed' : `${s.trace.wanted * 100} %`}</Descriptions.Item>
              <Descriptions.Item label="Last deployment">
                {s.lastDeployment ? <Link to={`/observability/deployments/${s.lastDeployment.id}`}>{fmtDate(s.lastDeployment.created_at)} – {s.lastDeployment.status}</Link> : 'none yet'}
              </Descriptions.Item>
            </Descriptions>
          </Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="F5 shared flows (deployed revisions)" style={{ marginBottom: 16 }}>
            <Table size="small" rowKey="name" pagination={false} dataSource={s.sharedFlows}
              columns={[
                { title: 'Shared flow', dataIndex: 'name', render: (n: string) => <code>{n}</code> },
                { title: 'Revisions', render: (_: unknown, r) => (r.error ? <Tag color="orange">{r.error}</Tag> : r.revisions === null ? '–' : r.revisions.length ? r.revisions.join(', ') : <Tag color="red">not deployed</Tag>) },
              ]} />
          </Card>
        </Col>
      </Row>
      <Card size="small" title="Flow hooks" style={{ marginBottom: 16 }}>
            <Flex vertical gap={8}>{s.flowHooks?.error && <Alert type="warning" showIcon message={s.flowHooks.error} />}
            <Table size="small" rowKey="hook" pagination={false} dataSource={s.flowHooks?.items}
              columns={[
                { title: 'Hook', dataIndex: 'hook', render: (h: string) => <span className="nowrap">{h}</span> },
                { title: 'Live', dataIndex: 'live', render: (v: string | null) => (v === null ? '–' : v ? <code>{v}</code> : <Tag>empty</Tag>) },
                { title: `Wanted (${s.settings.flowHookMode.toLowerCase()})`, dataIndex: 'expected', render: (v: string) => (s.settings.flowHookMode === 'LEAVE' ? 'not managed' : v ? <code>{v}</code> : <Tag>empty</Tag>) },
                { title: '', dataIndex: 'ok', width: 40, render: (ok: boolean | null) => <Ok ok={ok} /> },
              ]} /></Flex>
          </Card>
    </>
  );
}

// ---------------------------------------------------------------- Settings
function SettingsTab({ env, prod }: { env: string; prod?: string }) {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const all = useQuery({ queryKey: ['obs-settings'], queryFn: api.observability.settings });
  const s = all.data?.find((x) => x.environment === env);
  const canEdit = hasRole(...OBS_OPERATORS);

  useEffect(() => {
    if (s) form.setFieldsValue({ ...s, traceSamplingPct: s.traceSamplingRate === null ? null : Math.round(s.traceSamplingRate * 1000) / 10, notificationChannels: s.notificationChannels });
  }, [s, form]);
  if (!s) return <ListSkeleton rows={4} />;

  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const body: ObsOperatorSettings = {
        flowHookMode: v.flowHookMode,
        traceSamplingRate: v.traceSamplingPct === null || v.traceSamplingPct === undefined ? null : v.traceSamplingPct / 100,
        ipSaltSecret: v.ipSaltSecret?.trim() || null,
        monitoringProject: v.monitoringProject?.trim() || null,
        notificationChannels: v.notificationChannels ?? [],
        errorRatePct: v.errorRatePct,
        latencyP95Ms: v.latencyP95Ms,
        authFailuresPerMin: v.authFailuresPerMin,
        traffic429PerMin: v.traffic429PerMin,
        version: s.version,
      };
      await api.observability.saveSettings(env, body);
      message.success(`Settings of ${env} saved. Deploy them on the Deployments tab.`);
      qc.invalidateQueries({ queryKey: ['obs-settings'] });
      qc.invalidateQueries({ queryKey: ['obs-status', env] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <Form form={form} layout="vertical" disabled={!canEdit}>
      {!s.saved && <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`No settings saved for ${env} yet: these are the defaults. Save them before the first deployment.`} />}
      {env === prod && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="Production: saved settings are applied by the manual release-prod Jenkins job after the pull request is merged." />}
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Card size="small" title="Runtime (Apigee)" style={{ marginBottom: 16 }}>
            <Form.Item name="flowHookMode" label="Flow hooks" rules={[{ required: true }]}
              extra="Attach: every proxy in the environment gets trace context, logging and dimensions. Detach: rollback (only removes the F5 shared flows). Leave: do not touch the hooks.">
              <Radio.Group optionType="button" options={['ATTACH', 'DETACH', 'LEAVE'].map((x) => ({ value: x, label: x[0] + x.slice(1).toLowerCase() }))} />
            </Form.Item>
            <Form.Item name="traceSamplingPct" label="Cloud Trace sampling (%)" extra="Empty = leave the environment's trace configuration unchanged; 0 = off. Typical: 10 % in non-production, 1 % in production (max 20 %).">
              <InputNumber min={0} max={100} step={1} style={{ width: 160 }} />
            </Form.Item>
            <Form.Item name="ipSaltSecret" label="Client IP hash salt – Secret Manager reference"
              extra={<span style={{ overflowWrap: 'anywhere' }}>{"projects/<project>/secrets/<name>/versions/<n|latest>. The pipeline copies the secret into the encrypted KVM observability-config. Without it, client IPs are not logged at all."}</span>}
              rules={[{ pattern: /^projects\/[a-z0-9-]+\/secrets\/[A-Za-z0-9_-]+\/versions\/([0-9]+|latest)$/, message: 'A Secret Manager reference, never the salt itself' }]}>
              <Input allowClear placeholder="projects/my-project/secrets/apim-obs-ip-salt/versions/latest" />
            </Form.Item>
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="Monitoring (dashboards and alerts)" style={{ marginBottom: 16 }}>
            <Form.Item name="monitoringProject" label="Monitoring project" extra="Empty = the Apigee project. Dashboards, alerts and log metrics are created here." rules={[{ pattern: /^[a-z][a-z0-9-]{4,29}$/, message: 'GCP project id' }]}>
              <Input allowClear />
            </Form.Item>
            <Form.Item name="notificationChannels" label="Notification channels" extra="projects/<project>/notificationChannels/<id> – created by OPS in Cloud Monitoring (e-mail, chat, paging). Empty = alerts show in the console only.">
              <Select mode="tags" tokenSeparators={[',', ' ']} placeholder="projects/my-project/notificationChannels/123" />
            </Form.Item>
            <Typography.Text strong style={{ display: "block", margin: "4px 0 14px" }}>Alert thresholds</Typography.Text>
            <Row gutter={12}>
              <Col xs={24} sm={12}><Form.Item name="errorRatePct" label="5xx error rate (%)" rules={[{ required: true }]}><InputNumber min={0.1} max={100} step={0.5} style={{ width: '100%' }} /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="latencyP95Ms" label="p95 latency (ms)" rules={[{ required: true }]}><InputNumber min={50} max={120000} step={100} style={{ width: '100%' }} /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="authFailuresPerMin" label="AUTH failures per min" rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="traffic429PerMin" label="429 rejections per min" rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            </Row>
          </Card>
        </Col>
      </Row>
      <Space>
        <Button type="primary" loading={busy} onClick={save}>Save settings</Button>
        {s.saved && <Typography.Text type="secondary">Version {s.version}, saved {fmtDate(s.updatedAt)} by {s.updatedBy ?? '–'}</Typography.Text>}
        {!canEdit && <Typography.Text type="secondary">Changing settings needs the OPS or architect role.</Typography.Text>}
      </Space>
    </Form>
    {/* outside the form: its disabled state (OPS / ARCHITECT) must not apply to the SECURITY / DATA decision */}
    <PayloadLoggingCard env={env} s={s} production={env === prod} />
    </>
  );
}

/** Payload logging of the target / service callout entries – SECURITY or DATA decide (own endpoint, audited). */
function PayloadLoggingCard({ env, s, production }: { env: string; s: ObsSettings; production: boolean }) {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const canDecide = hasRole(...PAYLOAD_DECIDERS);
  const [enabled, setEnabled] = useState(s.payloadLogging);
  const [maxBytes, setMaxBytes] = useState<number>(s.payloadMaxBytes);
  const [reason, setReason] = useState(s.payloadReason ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setEnabled(s.payloadLogging);
    setMaxBytes(s.payloadMaxBytes);
    setReason(s.payloadReason ?? '');
  }, [s]);
  const changed = enabled !== s.payloadLogging || maxBytes !== s.payloadMaxBytes || reason !== (s.payloadReason ?? '');
  const needsReason = production && enabled;

  const save = async () => {
    setBusy(true);
    try {
      await api.observability.savePayloadLogging(env, { enabled, maxBytes, reason: reason.trim() || null, version: s.version });
      message.success(`Payload logging of ${env} saved. It takes effect with the next observability deployment (Deployments tab, OPS / architect).`);
      qc.invalidateQueries({ queryKey: ['obs-settings'] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card size="small" title="Target and service callout logging – payloads" style={{ marginTop: 16 }}
      extra={<Tag color={s.payloadLogging ? 'orange' : 'default'}>{s.payloadLogging ? 'payloads logged' : 'payloads not logged'}</Tag>}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
        Every backend call and every service callout gets its own log entry with the call's correlation id (endpoint, status, latency, header
        names). With payload logging on, request and response bodies and non-technical header values are added – masked with the credentials
        baseline and the API's data governance mask set, cut at the limit below, and never for RESTRICTED APIs. Authorization, cookies, API keys
        and tokens are always <code>***</code>.
      </Typography.Paragraph>
      <Space wrap align="center">
        <Switch disabled={!canDecide} checked={enabled} onChange={setEnabled} checkedChildren="on" unCheckedChildren="off" />
        <Typography.Text>Limit per body</Typography.Text>
        <NumberWithUnit unit="characters" disabled={!canDecide} min={256} max={32768} step={1024} value={maxBytes} onChange={(v) => setMaxBytes(Number(v ?? 8192))} style={{ width: 200 }} />
      </Space>
      {(needsReason || reason) && (
        <Input.TextArea disabled={!canDecide} style={{ marginTop: 8 }} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={needsReason ? 'Production: why payloads are needed (incident, agreed pilot) – required, audited' : 'Reason (optional)'} />
      )}
      <Space style={{ marginTop: 8 }}>
        <Button disabled={!canDecide || !changed || (needsReason && reason.trim().length < 10)} loading={busy} onClick={save}>Save payload logging</Button>
        {s.payloadUpdatedAt && <Typography.Text type="secondary">Changed {fmtDate(s.payloadUpdatedAt)} by {s.payloadUpdatedBy ?? '–'}</Typography.Text>}
        {!canDecide && <Typography.Text type="secondary">Only Security or Data governance decide payload logging.</Typography.Text>}
      </Space>
    </Card>
  );
}

function SchemaTable({ fields }: { fields: ObsLogField[] }) {
  return (
    <Table size="small" rowKey="name" pagination={false} dataSource={fields}
      columns={[
        { title: 'Field', dataIndex: 'name', render: (n: string) => <code>{n}</code> },
        { title: 'Type', dataIndex: 'type', width: 110, responsive: ['md'] },
        { title: 'Meaning', dataIndex: 'description' },
        { title: 'Source', dataIndex: 'source', responsive: ['lg'], render: (t: string) => <Hint>{t}</Hint> },
        { title: 'Class', dataIndex: 'classification', width: 110, responsive: ['sm'], render: (c: string) => <Tag color={c === 'Confidential' ? 'orange' : c === 'Public' ? 'green' : 'blue'}>{c}</Tag> },
      ]} />
  );
}

// ---------------------------------------------------------------- Deployments
function DeploymentsTab({ env, prod }: { env: string; prod?: string }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = useQuery({ queryKey: ['obs-preview', env], queryFn: () => api.observability.preview(env), enabled: !!env });
  const list = useQuery({ queryKey: ['obs-deployments'], queryFn: () => api.observability.deployments(), refetchInterval: 5000 });
  const deploy = async () => {
    setBusy(true);
    try {
      const d = await api.observability.deploy({ environment: env, comment: comment || undefined });
      qc.invalidateQueries({ queryKey: ['obs-deployments'] });
      nav(`/observability/deployments/${d.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Flex vertical gap={16}>
      <Card size="small" title={`Deploy observability to ${env}`}>
        <Row gutter={16}>
          <Col xs={24} xl={14}>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              Commits the saved settings of {env}, the data collectors, the log metric, the platform alerts and the dashboard and alerts of {preview.data?.proxies.length ?? '…'} provisioned proxies to the APIM repo, then
              {env === prod ? ' prepares the manual production job.' : ` runs ${preview.data?.job ?? 'the pipeline'} and checks what is live.`}
            </Typography.Paragraph>
            <Input.TextArea rows={2} maxLength={500} placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} style={{ marginBottom: 12 }} />
            {env === prod && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Production: merge the pull request, then run the release-prod job in Jenkins (it asks for approval)." />}
            <Button type="primary" loading={busy} disabled={!hasRole(...OBS_OPERATORS)} onClick={deploy}>{env === prod ? 'Prepare production deployment' : `Deploy to ${env}`}</Button>
            {!hasRole(...OBS_OPERATORS) && <div><Typography.Text type="secondary">Deploying needs the OPS or architect role.</Typography.Text></div>}
          </Col>
          <Col xs={24} xl={10}>
            <Typography.Text strong>Files committed ({preview.data?.files.length ?? 0})</Typography.Text>
            <List size="small" split style={{ maxHeight: 320, overflowY: 'auto', marginTop: 8 }} dataSource={preview.data?.files ?? []}
              renderItem={(f) => <List.Item style={{ paddingInline: 0 }}><Typography.Text code>{f.replace(/^observability\//, '')}</Typography.Text></List.Item>} />
          </Col>
        </Row>
      </Card>
      <Card size="small" title="Deployments">
        <Table<ObsDeployment> rowKey="id" size="small" loading={list.isLoading} dataSource={list.data}
          columns={[
            { title: 'Requested', dataIndex: 'created_at', render: (v: string, r) => <Link className="nowrap" to={`/observability/deployments/${r.id}`}>{fmtDate(v)}</Link> },
            { title: 'Environment', dataIndex: 'environment', render: (e: string) => <Tag color={e === prod ? 'red' : 'blue'}>{e}</Tag> },
            { title: 'Flow hooks', render: (_: unknown, r) => r.settings?.flowHookMode },
            { title: 'Dashboards', render: (_: unknown, r) => r.proxies.length },
            { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
            { title: 'Requested by', dataIndex: 'requested_by_name' },
          ]} />
      </Card>
    </Flex>
  );
}

// ---------------------------------------------------------------- Log standard
function StandardTab() {
  const { std } = useEnvironments();
  const s = std.data;
  if (!s) return <ListSkeleton rows={6} />;
  return (
    <Row gutter={16}>
      <Col xs={24} xxl={16}>
        <Flex vertical gap={16}><Card size="small" title={<Space direction="vertical" size={0} style={{ padding: '4px 0' }}><span>Log entries</span><Hint style={{ fontWeight: 400, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{s.logName}</Hint></Space>}>
          <Typography.Paragraph type="secondary">
            One log, three kinds of entries – all with the same <code>correlationId</code>: search Find a call (or <code>jsonPayload.correlationId</code>) to see
            the call, each backend call and each service callout together. Label <code>schema</code>: {Object.values(s.logLabels).map((l) => <Tag key={l}>{l}</Tag>)}
          </Typography.Paragraph>
          <Tabs size="small" items={[
            { key: 'tx', label: `Transaction (apim-log v${s.logSchemaVersion})`, children: <SchemaTable fields={s.logSchema} /> },
            { key: 'target', label: 'Backend call (apim-target v1)', children: <><Typography.Paragraph type="secondary">Written by <code>{s.targetLogFlow}</code> from the Post-target flow hook, the TargetEndpoint fault rules of generated proxies and, for older proxies, the proxy fault path (no messages there).</Typography.Paragraph><SchemaTable fields={s.targetLogSchema} /></> },
            { key: 'callout', label: 'Service callout (apim-callout v1)', children: <SchemaTable fields={s.calloutLogSchema} /> },
          ]} />
        </Card>
        <Card size="small" title="Service callouts – add the log step">
          <Typography.Paragraph>
            Add this FlowCallout <b>right after every ServiceCallout</b>, in the same flow, with the policy's name and its request / response variables.
            The quality gate <code>calloutLogging</code> blocks a bundle without it. Never pass a <code>private.*</code> variable.
          </Typography.Paragraph>
          <Typography.Paragraph copyable={{ text: s.calloutSnippet }}><pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{s.calloutSnippet}</pre></Typography.Paragraph>
        </Card></Flex>
      </Col>
      <Col xs={24} xxl={8}>
        <Flex vertical gap={16}><Card size="small" title="Never logged">
          <List size="small" dataSource={s.neverLogged} renderItem={(x) => <List.Item>{x}</List.Item>} />
        </Card>
        <Card size="small" title="Always redacted (***)">
          <Flex wrap gap={4}>{s.alwaysRedacted.map((x) => <Tag key={x} style={{ marginInlineEnd: 0, whiteSpace: 'normal' }}>{x}</Tag>)}</Flex>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            Payloads (when switched on per environment): masked, cut at {s.payloadMaxBytes.default} characters by default ({s.payloadMaxBytes.min}–{s.payloadMaxBytes.max}), never for RESTRICTED APIs.
          </Typography.Paragraph>
        </Card>
        <Card size="small" title="Analytics dimensions (data collectors)">
          <Table size="small" rowKey="name" pagination={false} dataSource={s.dataCollectors}
            columns={[{ title: 'Collector', dataIndex: 'name', render: (n: string) => <code>{n}</code> }, { title: 'Meaning', dataIndex: 'description' }]} />
        </Card>
        <Card size="small" title="Runtime">
          <Descriptions size="small" column={1}>
            {Object.entries(s.flowHooks).map(([h, sf]) => <Descriptions.Item key={h} label={h}><code>{sf}</code></Descriptions.Item>)}
            <Descriptions.Item label="Shared flows"><Tags>{s.sharedFlows.map((x) => <Tag key={x}>{x}</Tag>)}</Tags></Descriptions.Item>
            <Descriptions.Item label="Latency buckets"><Tags>{s.latencyBuckets.map((b) => <Tag key={b.label}>{b.label}</Tag>)}</Tags></Descriptions.Item>
            <Descriptions.Item label="Runtime service account">{s.proxyServiceAccount ?? <Tag color="red">not set</Tag>}</Descriptions.Item>
            <Descriptions.Item label="Jenkins"><div>{[s.jobs.portal, s.jobs.production, s.jobs.anyBranch].map((j) => <div key={j}><code>{j}</code></div>)}</div></Descriptions.Item>
          </Descriptions>
        </Card></Flex>
      </Col>
    </Row>
  );
}

// ---------------------------------------------------------------- Find a call
function FindTab({ envs }: { envs: string[] }) {
  const { phone } = useScreen();
  const { message } = App.useApp();
  const [params] = useSearchParams();
  const [id, setId] = useState(params.get('id') ?? '');
  const [env, setEnv] = useState<string | undefined>();
  const [res, setRes] = useState<ObsFindResult | null>(null);
  const find = async () => {
    try {
      setRes(await api.observability.find(id.trim(), env));
    } catch (e) {
      setRes(null);
      message.error(errorBody(e).message);
    }
  };
  return (
    <Card size="small" title="Find a call" style={{ maxWidth: 900 }}>
      <Typography.Paragraph type="secondary">
        Paste the <code>APIMsgRefId</code> from the consumer's error body, the <code>X-Correlation-ID</code> from the response header, or a W3C trace id.
        The portal does not read logs itself: it opens Cloud Logging and Cloud Trace with your own Google access.
      </Typography.Paragraph>
      <Space.Compact direction={phone ? 'vertical' : 'horizontal'} style={{ width: '100%', marginBottom: 12 }}>
        <Select allowClear placeholder="Any environment" style={{ width: phone ? '100%' : 200 }} value={env} onChange={setEnv} options={envs.map((e) => ({ value: e, label: e }))} />
        <Input placeholder="APIMsgRefId, correlation id or trace id" value={id} onChange={(e) => setId(e.target.value)} onPressEnter={find} />
        <Button type="primary" onClick={find} disabled={!id.trim()}>Find</Button>
      </Space.Compact>
      {res && (
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="Recognised as">{res.kind === 'TRACE_ID' ? 'Trace id' : 'Correlation id or APIMsgRefId'}</Descriptions.Item>
          <Descriptions.Item label="Logs"><a href={res.logsUrl} target="_blank" rel="noreferrer">Open in Logs Explorer <ExternalLink size={12} /></a></Descriptions.Item>
          {res.traceUrl && <Descriptions.Item label="Trace"><a href={res.traceUrl} target="_blank" rel="noreferrer">Open in Cloud Trace <ExternalLink size={12} /></a></Descriptions.Item>}
          <Descriptions.Item label="Query"><pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{res.logsQuery}</pre></Descriptions.Item>
          <Descriptions.Item label="Next">{res.hint}</Descriptions.Item>
        </Descriptions>
      )}
    </Card>
  );
}

/** F5 Observability & Logging: what is live, settings, deployments, the log standard and Find a call. */
export default function ObservabilityPage() {
  const [params, setParams] = useSearchParams();
  const { envs, prod } = useEnvironments();
  const tab = params.get('tab') ?? 'status';
  const env = params.get('env') ?? envs[0];
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    p.set(k, v);
    setParams(p, { replace: true });
  };
  const envBar = envs.length ? <EnvPicker value={env} onChange={(e) => set('env', e)} envs={envs} prod={prod} /> : null;
  const { phone } = useScreen();
  /** The environment picker: beside the tabs on wider screens, above the tab's content on phones (it would hide the tabs). */
  const withEnv = (node: React.ReactNode) => <>{phone && envBar && <div style={{ marginBottom: 12 }}>{envBar}</div>}{node}</>;
  return (
    <>
      <PageHeader title="Observability"
        subtitle="F5: one correlation id end to end, one structured masked log per call, the same dashboards and alerts on every proxy. Flow hooks apply it to every proxy; no logging code in proxies." />
      <Tabs activeKey={tab} onChange={(k) => set('tab', k)} tabBarExtraContent={!phone && ['status', 'settings', 'deployments'].includes(tab) ? envBar : null}
        items={[
          { key: 'status', label: 'What is live', children: withEnv(env ? <StatusTab env={env} /> : <Empty />) },
          { key: 'settings', label: 'Settings', children: withEnv(env ? <SettingsTab env={env} prod={prod} /> : <Empty />) },
          { key: 'deployments', label: 'Deployments', children: withEnv(env ? <DeploymentsTab env={env} prod={prod} /> : <Empty />) },
          { key: 'standard', label: 'Log standard', children: <StandardTab /> },
          { key: 'find', label: 'Find a call', children: <FindTab envs={envs} /> },
        ]} />
    </>
  );
}

export function ObservabilityDeploymentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: d, isLoading } = useQuery({
    queryKey: ['obs-deployment', id],
    queryFn: () => api.observability.deployment(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isLoading || !d) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.observability.retry(d.id);
      qc.invalidateQueries({ queryKey: ['obs-deployment', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  const s = d.settings;
  return (
    <>
      <PageHeader title={<>Observability → {d.environment}</>}
        extra={<Space><StatusTag status={d.status} />{d.status === 'FAILED' && hasRole(...OBS_OPERATORS) && <Button type="primary" onClick={retry}>Retry</Button>}</Space>} />
      <Flex vertical gap={16}>{d.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon message="Waiting for the production run"
          description={<>1. Merge {d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'}. 2. In Jenkins run <Typography.Text code>{d.manual_job}</Typography.Text> and approve. 3. Check the job log for the flow hooks and data collectors it set.</>} />
      )}
      {d.error && <Alert type="error" showIcon message="Deployment failed" description={d.error} />}
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Deployment">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Branch"><Typography.Text code>{d.branch ?? '–'}</Typography.Text></Descriptions.Item>
              <Descriptions.Item label="Commit">{d.commit_sha?.slice(0, 10) ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Pull request">{d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer" title={d.pr_url}>{linkLabel(d.pr_url)}</a> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pipeline">{d.job_name ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Build">{d.build_url ? <a href={d.build_url} target="_blank" rel="noreferrer" title={d.build_url}>{linkLabel(d.build_url)}</a> : '–'}</Descriptions.Item>
              {d.manual_job && <Descriptions.Item label="Production job">{d.manual_job}</Descriptions.Item>}
              <Descriptions.Item label="Requested"><span className="nowrap">{fmtDate(d.created_at)}</span>&nbsp;by {d.requested_by_name}</Descriptions.Item>
              {d.comment && <Descriptions.Item label="Comment">{d.comment}</Descriptions.Item>}
            </Descriptions>
          </Card>
          <Card size="small" title="Steps"><ProvisioningTimeline run={d.run} /></Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title={`Settings (version ${s.version})`} style={{ marginBottom: 16 }}>
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Flow hooks">{s.flowHookMode}</Descriptions.Item>
              <Descriptions.Item label="Trace sampling">{s.traceSamplingRate === null ? 'unchanged' : `${s.traceSamplingRate * 100} %`}</Descriptions.Item>
              <Descriptions.Item label="IP hash salt">{s.ipSaltSecret ? <code>{s.ipSaltSecret}</code> : 'none (client IPs not logged)'}</Descriptions.Item>
              <Descriptions.Item label="Thresholds">5xx {s.errorRatePct} % · p95 {s.latencyP95Ms} ms · AUTH {s.authFailuresPerMin}/min · 429 {s.traffic429PerMin}/min</Descriptions.Item>
              <Descriptions.Item label="Channels">{s.notificationChannels.length ? s.notificationChannels.map((c) => <div key={c}><code>{c}</code></div>) : 'none'}</Descriptions.Item>
            </Descriptions>
          </Card>
          <Card size="small" title={`Dashboards and alerts (${d.proxies.length} proxies)`} style={{ marginBottom: 16 }}>{d.proxies.map((p) => <Tag key={p}>{p}</Tag>)}</Card>
          {d.readback && <ReadBack r={d.readback} />}
        </Col>
      </Row></Flex>
    </>
  );
}

/** What the pipeline read back from Apigee after the deployment: flow hooks as a table, the rest as facts. */
function ReadBack({ r }: { r: any }) {
  const hooks: any[] = Array.isArray(r?.flowHooks) ? r.flowHooks : [];
  const rest = Object.entries(r ?? {}).filter(([k]) => k !== 'flowHooks');
  return (
    <Card size="small" title="Read back from Apigee" extra={r?.verified === true ? <Tag color="green">verified</Tag> : r?.verified === false ? <Tag color="red">not verified</Tag> : null}>
      <Flex vertical gap={12}>{hooks.length > 0 && (
        <Table size="small" rowKey="hook" pagination={false} dataSource={hooks}
          columns={[
            { title: 'Flow hook', dataIndex: 'hook', render: (h: string) => <span className="nowrap">{h}</span> },
            { title: 'Live', dataIndex: 'live', render: (v: string | null) => (v ? <code>{v}</code> : <Tag>empty</Tag>) },
            { title: 'Continue on error', dataIndex: 'continueOnError', render: (v: boolean) => (v ? 'yes' : 'no') },
            { title: '', dataIndex: 'ok', width: 40, render: (ok: boolean) => <Ok ok={ok} /> },
          ]} />
      )}
      <Descriptions size="small" column={1}>
        {rest.filter(([k]) => k !== 'verified').map(([k, v]) => (
          <Descriptions.Item key={k} label={k === 'dataCollectors' ? 'Data collectors' : k === 'trace' ? 'Trace config' : k}>
            {typeof v === 'object' ? (v && Object.keys(v as object).length ? <code>{JSON.stringify(v)}</code> : 'unchanged') : String(v)}
          </Descriptions.Item>
        ))}
      </Descriptions></Flex>
    </Card>
  );
}
