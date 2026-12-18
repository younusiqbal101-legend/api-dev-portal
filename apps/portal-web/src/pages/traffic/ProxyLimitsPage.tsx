import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Col, Descriptions, Form, Input, Modal, Row, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { ProxyLimitsDetail, ProxyLimitsDoc, TrafficLimitSpec, TrafficProxySummary } from '../../types';
import {
  APIM_TASK_RULES, ARCH, EnvironmentsTable, HistoryTable, KvmPreview, LevelTag, PROXY_AUTHORS, QuotaFields, QuotaText, spikeRule, targetLabel, toQuota,
} from './trafficCommon';

/** Proxies with their traffic defaults: what is approved, what waits for the architect, heavy operations without a default. */
export default function ProxyLimitsListPage() {
  const proxies = useQuery({ queryKey: ['traffic-proxies'], queryFn: api.traffic.proxies });
  return (
    <>
      <PageHeader title="Proxy Limits" subtitle="Defaults per proxy and per operation, the ceilings set by the architects, and the backend protection rate." />
      <Card size="small">
        <Table<TrafficProxySummary> rowKey="proxyName" size="small" loading={proxies.isLoading} dataSource={proxies.data} pagination={{ pageSize: 20 }}
          columns={[
            { title: 'Proxy', dataIndex: 'proxyName', render: (p: string, r) => <><Link to={`/traffic/proxies/${p}`}>{p}</Link>{r.title && <div><Typography.Text type="secondary" className="trf-small">{r.title}</Typography.Text></div>}</> },
            { title: 'Product', render: (_: unknown, r) => r.product ? <>{r.product}{r.tier && <Tag style={{ marginLeft: 6 }}>{r.tier}</Tag>}</> : '–' },
            { title: 'Product quota', render: (_: unknown, r) => <QuotaText quota={r.productQuota} /> },
            { title: 'Framework', dataIndex: 'trafficFramework', render: (on: boolean) => on ? <Tag color="green">sf-traffic-policy-v1</Tag> : <Tooltip title="The proxy still uses its own Quota / SpikeArrest policies; limits here take effect once it is regenerated with the traffic framework"><Tag>not yet</Tag></Tooltip> },
            { title: 'Limits', render: (_: unknown, r) => r.limits ? <Space size={4}><StatusTag status={r.limits.status} />v{r.limits.version}{r.limits.approvedVersion && r.limits.approvedVersion !== r.limits.version && <Tag color="orange">v{r.limits.approvedVersion} live</Tag>}</Space> : <Typography.Text type="secondary">none</Typography.Text> },
            { title: 'Heavy without default', dataIndex: 'heavyWithoutDefault', render: (ops: string[]) => ops.length ? <Tooltip title="x-traffic-class: heavy in the OAS – needs an approved resource default"><Tag color="red">{ops.join(', ')}</Tag></Tooltip> : '–' },
            { title: 'Task', render: (_: unknown, r) => r.limits?.apimTask ?? '–' },
          ]} />
      </Card>
    </>
  );
}

type Spec = { quota?: { limit?: number; interval?: number; unit?: string }; spike?: string };
const fromSpec = (s?: TrafficLimitSpec): Spec => ({ quota: s?.quota ? { ...s.quota } : { interval: 1, unit: 'minute' }, spike: s?.spike });
const toSpec = (s?: Spec): TrafficLimitSpec | undefined => {
  const quota = toQuota(s?.quota);
  const spike = s?.spike?.trim() || undefined;
  return quota || spike ? { ...(quota ? { quota } : {}), ...(spike ? { spike } : {}) } : undefined;
};

function SpecRow({ label, name, ceiling, hint, canEdit, isArch }: { label: React.ReactNode; name: string[]; ceiling?: boolean; hint?: string; canEdit: boolean; isArch: boolean }) {
  const off = !canEdit || (ceiling && !isArch);
  return (
    <Row gutter={12} align="middle" className="trf-op">
      <Col xs={24} md={6}>{label}{hint && <div><Typography.Text type="secondary" className="trf-small">{hint}</Typography.Text></div>}</Col>
      <Col xs={16} md={12}><QuotaFields name={[...name, 'quota']} disabled={off} /></Col>
      <Col xs={8} md={6}>
        <Form.Item name={[...name, 'spike']} noStyle rules={[spikeRule]}><Input placeholder="spike e.g. 20ps" disabled={off} /></Form.Item>
      </Col>
    </Row>
  );
}

/** One proxy: edit defaults (developer) and ceilings (architect), submit, approve / reject (architect). */
export function ProxyLimitsDetailPage() {
  const { proxy } = useParams();
  const { hasRole, user } = useAuth();
  const qc = useQueryClient();
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const { data: d, isLoading } = useQuery({ queryKey: ['traffic-proxy', proxy], queryFn: () => api.traffic.proxy(proxy!) });
  const [rejecting, setRejecting] = useState(false);
  const [rejectComment, setRejectComment] = useState('');

  useEffect(() => {
    if (!d) return;
    const doc = d.limits?.limits ?? {};
    form.setFieldsValue({
      backendSpike: doc.backend?.spike,
      proxyDefault: fromSpec(doc.proxy?.default),
      proxyCeiling: fromSpec(doc.proxy?.ceiling),
      res: Object.fromEntries((d.info?.operations ?? []).map((o) => [o.operationId, { default: fromSpec(doc.resources?.[o.operationId]?.default), ceiling: fromSpec(doc.resources?.[o.operationId]?.ceiling) }])),
      apimTask: d.limits?.apim_task,
      notes: d.limits?.notes,
    });
  }, [d]);

  if (isLoading || !d) return <ListSkeleton rows={6} />;
  const status = d.limits?.status;
  const isArch = hasRole(ARCH);
  const canEdit = hasRole(...PROXY_AUTHORS) && status !== 'SUBMITTED' && !!d.info;
  const ownChange = d.limits?.updated_by === user?.id;
  const canDecide = isArch && status === 'SUBMITTED' && !ownChange;
  const refresh = (x: ProxyLimitsDetail) => { qc.setQueryData(['traffic-proxy', proxy], x); qc.invalidateQueries({ queryKey: ['traffic-proxies'] }); };
  const call = async (f: () => Promise<ProxyLimitsDetail>, ok: string) => {
    setBusy(true);
    try {
      refresh(await f());
      message.success(ok);
    } catch (e) {
      const b = errorBody(e);
      message.error(b.details && Array.isArray(b.details) ? `${b.message}: ${b.details.join('; ')}` : b.message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const v = await form.validateFields();
    const resources: ProxyLimitsDoc['resources'] = {};
    for (const [op, r] of Object.entries<any>(v.res ?? {})) {
      const def = toSpec(r?.default);
      const ceil = toSpec(r?.ceiling);
      if (def || ceil) resources[op] = { ...(def ? { default: def } : {}), ...(ceil ? { ceiling: ceil } : {}) };
    }
    const limits: ProxyLimitsDoc = {
      ...(v.backendSpike?.trim() ? { backend: { spike: v.backendSpike.trim() } } : {}),
      proxy: { ...(toSpec(v.proxyDefault) ? { default: toSpec(v.proxyDefault) } : {}), ...(toSpec(v.proxyCeiling) ? { ceiling: toSpec(v.proxyCeiling) } : {}) },
      resources,
    };
    await call(() => api.traffic.saveProxy(proxy!, { limits, apimTask: v.apimTask, notes: v.notes || undefined }), 'Saved as draft');
  };

  return (
    <>
      <PageHeader title={<Space size={10} wrap>Proxy limits <code className="err-key is-large">{proxy}</code></Space>}
        subtitle={d.info ? `${d.info.title} · product ${d.info.product ?? '–'}${d.info.tier ? ` (tier ${d.info.tier})` : ''}` : undefined}
        extra={
          <Space wrap>
            {status && <StatusTag status={status} />}
            {d.limits && <Tag>v{d.limits.version}{d.limits.approved_version ? ` · approved v${d.limits.approved_version}` : ''}</Tag>}
            {canEdit && <Button loading={busy} onClick={save}>Save draft</Button>}
            {canEdit && d.limits && ['DRAFT', 'REJECTED'].includes(status!) && (
              <Button type="primary" loading={busy} disabled={d.checks.errors.length > 0} onClick={() => call(() => api.traffic.submitProxy(proxy!), 'Submitted to the architects')}>Submit for approval</Button>
            )}
            {canDecide && <Button type="primary" loading={busy} onClick={() => modal.confirm({ title: `Approve the limits of ${proxy} v${d.limits!.version}?`, onOk: () => call(() => api.traffic.approveProxy(proxy!), 'Approved') })}>Approve</Button>}
            {canDecide && <Button danger onClick={() => setRejecting(true)}>Reject</Button>}
            {d.limits?.approved_version && <Link to={`/traffic/deployments?proxies=${proxy}`}><Button>Deploy…</Button></Link>}
          </Space>
        } />

      {!d.info && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="This proxy has no development request any more – the limits can be read but not changed." />}
      {d.info && !d.info.trafficFramework && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="The proxy does not use the traffic framework yet"
          description="These limits take effect once the proxy is regenerated with Frameworks → Traffic (sf-traffic-policy-v1) in its development request." />
      )}
      {status === 'SUBMITTED' && <Alert type="info" showIcon style={{ marginBottom: 16 }} message={ownChange && isArch ? 'Waiting for another architect (you made this change)' : 'Waiting for an architect to approve'} />}
      {status === 'REJECTED' && d.limits?.review_comment && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={`Changes requested by ${d.limits.reviewed_by_name ?? 'the architect'}`} description={d.limits.review_comment} />}
      {d.checks.errors.length > 0 && <Alert type="error" showIcon style={{ marginBottom: 16 }} message="Fix before submitting" description={<ul className="trf-list">{d.checks.errors.map((e) => <li key={e}>{e}</li>)}</ul>} />}
      {d.checks.warnings.length > 0 && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Consistency warnings" description={<ul className="trf-list">{d.checks.warnings.map((e) => <li key={e}>{e}</li>)}</ul>} />}

      <Form form={form} layout="vertical" disabled={!canEdit}>
        <Row gutter={16}>
          <Col xs={24} xxl={16}>
            <Card size="small" title="Defaults and ceilings" style={{ marginBottom: 16 }}
              extra={<Typography.Text type="secondary" className="trf-small">Empty = no limit at that level. Ceilings: architects only.</Typography.Text>}>
              <Row gutter={12} className="trf-grid-head"><Col xs={24} md={6}>Level</Col><Col xs={16} md={12}>Quota (limit · interval · unit)</Col><Col xs={8} md={6}>Spike arrest</Col></Row>
              <Row gutter={12} align="middle" className="trf-op">
                <Col xs={24} md={6}>Backend protection<div><Typography.Text type="secondary" className="trf-small">all consumers together</Typography.Text></div></Col>
                <Col xs={16} md={12}><Typography.Text type="secondary" className="trf-small">spike arrest only, keyed on the proxy</Typography.Text></Col>
                <Col xs={8} md={6}><Form.Item name="backendSpike" noStyle rules={[spikeRule]}><Input placeholder="e.g. 300ps" /></Form.Item></Col>
              </Row>
              <SpecRow canEdit={canEdit} isArch={isArch} label={<LevelTag level="PROXY" />} hint="default per consumer" name={['proxyDefault']} />
              <SpecRow canEdit={canEdit} isArch={isArch} label={<><LevelTag level="PROXY" /> ceiling</>} hint="max a consumer limit may reach without architect approval" name={['proxyCeiling']} ceiling />
              {(d.info?.operations ?? []).map((o) => (
                <div key={o.operationId}>
                  <SpecRow canEdit={canEdit} isArch={isArch} label={<><LevelTag level="RESOURCE" /><code className="err-key is-small">{o.operationId}</code>{o.heavy && <Tag color="red" style={{ marginLeft: 6 }}>heavy</Tag>}</>}
                    hint={`${o.verb} ${o.path} · default`} name={['res', o.operationId, 'default']} />
                  <SpecRow canEdit={canEdit} isArch={isArch} label={<Typography.Text type="secondary" className="trf-small">{o.operationId} ceiling</Typography.Text>} name={['res', o.operationId, 'ceiling']} ceiling />
                </div>
              ))}
            </Card>
          </Col>
          <Col xs={24} xxl={8}>
            <Card size="small" title="Change" style={{ marginBottom: 16 }}>
              <Form.Item name="apimTask" label="APIM task" rules={APIM_TASK_RULES}><Input placeholder="APIM-1234" /></Form.Item>
              <Form.Item name="notes" label="Notes (capacity source, reasoning)"><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
              {d.limits && <Descriptions size="small" column={1}>
                <Descriptions.Item label="Last change">{d.limits.updated_by_name ?? '–'}</Descriptions.Item>
                {d.limits.reviewed_by_name && <Descriptions.Item label="Reviewed by">{d.limits.reviewed_by_name}</Descriptions.Item>}
                {d.info?.productQuota && <Descriptions.Item label="Product quota"><QuotaText quota={d.info.productQuota} spike={d.info.productSpike} /></Descriptions.Item>}
              </Descriptions>}
            </Card>
            {d.limits?.kvm && <Card size="small" title={<>Approved KVM entry <code className="err-key is-small">{d.limits.kvm.key}</code></>} style={{ marginBottom: 16 }}><KvmPreview value={d.limits.kvm.value} /></Card>}
          </Col>
        </Row>
      </Form>

      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Card size="small" title="Live in environments" style={{ marginBottom: 16 }}>
            <EnvironmentsTable rows={d.environments} expected={(d.limits?.kvm?.value as any)?.version} />
          </Card>
          <Card size="small" title={`Consumer limits on this proxy (${d.consumers.length})`} style={{ marginBottom: 16 }}>
            <Table size="small" rowKey="id" pagination={{ pageSize: 8 }} dataSource={d.consumers}
              columns={[
                { title: 'App', dataIndex: 'app_name', render: (a: string, r) => <Link to={`/traffic/consumers/${r.id}`}>{a}</Link> },
                { title: 'Target', render: (_: unknown, r) => <Space size={4}><LevelTag level={r.level} />{r.level === 'RESOURCE' ? r.operation_id : targetLabel({ ...r, proxy_name: proxy })}</Space> },
                { title: 'Limit', render: (_: unknown, r) => <QuotaText quota={r.quota} spike={r.spike} /> },
                { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
                { title: 'Until', dataIndex: 'valid_to', render: (v: string | null) => (v ? <span className="nowrap">{fmtDate(v)}</span> : '–') },
              ]} />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="History" style={{ marginBottom: 16 }}><HistoryTable rows={d.history} /></Card>
        </Col>
      </Row>

      <Modal open={rejecting} title={`Reject the limits of ${proxy}`} okText="Reject" okButtonProps={{ danger: true, disabled: rejectComment.trim().length < 3 }}
        onCancel={() => setRejecting(false)}
        onOk={async () => { await call(() => api.traffic.rejectProxy(proxy!, rejectComment.trim()), 'Rejected'); setRejecting(false); setRejectComment(''); }}>
        <Input.TextArea rows={4} value={rejectComment} onChange={(e) => setRejectComment(e.target.value)} placeholder="What must change (e.g. backend capacity is 200 tps, lower the ceiling)" />
      </Modal>
    </>
  );
}
