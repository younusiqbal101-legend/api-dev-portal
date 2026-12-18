import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, Radio, Row, Select, Space, Switch, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { TrafficLevel } from '../../types';
import { APIM_TASK_RULES, LevelTag, QuotaFields, QuotaText, spikeRule, targetLabel, toQuota } from './trafficCommon';

const MAX_DAYS = 90;
type Preview = { invalid?: any; aboveCeiling: string[]; warnings: string[]; windowProblems: string[]; approvals: string[] };

/**
 * Create or change a consumer limit; with ?emergency=1 (SECURITY) suspend a consumer at once.
 * Preview while typing: ceilings, unreachable limits, the validity window and who must approve.
 */
export default function ConsumerLimitEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const emergency = !id && params.get('emergency') === '1';
  const nav = useNavigate();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const apps = useQuery({ queryKey: ['traffic-apps'], queryFn: api.traffic.apps, enabled: !id });
  const existing = useQuery({ queryKey: ['traffic-limit', id], queryFn: () => api.traffic.limit(id!), enabled: !!id });
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const appName = Form.useWatch('appName', form) as string | undefined;
  const level = (Form.useWatch('level', form) ?? 'PRODUCT') as TrafficLevel;
  const proxyName = Form.useWatch('proxyName', form) as string | undefined;
  const suspend = Form.useWatch('suspend', form) as boolean | undefined;
  const temporary = Form.useWatch('temporary', form) as boolean | undefined;
  const app = useMemo(() => apps.data?.find((a) => a.app === appName), [apps.data, appName]);
  const ops = app?.proxies.find((p) => p.proxy === proxyName)?.operations ?? [];

  useEffect(() => {
    if (id && existing.data) {
      const r = existing.data;
      form.setFieldsValue({
        appName: r.app_name, level: r.level, productName: r.product_name, proxyName: r.proxy_name, operationId: r.operation_id,
        suspend: r.suspended, quota: r.suspended ? { interval: 1, unit: 'day' } : r.quota ?? { interval: 1, unit: 'day' }, spike: r.spike,
        temporary: r.temporary, validFrom: r.valid_from ? dayjs(r.valid_from) : null, validTo: r.valid_to ? dayjs(r.valid_to) : null,
        reason: r.reason, apimTask: r.apim_task,
      });
      onChange();
    } else if (!id) {
      form.setFieldsValue({
        level: params.get('level') ?? 'PRODUCT', appName: params.get('app') ?? undefined, productName: params.get('product') ?? undefined,
        proxyName: params.get('proxy') ?? undefined, operationId: params.get('op') ?? undefined, quota: { interval: 1, unit: 'day' }, suspend: false, temporary: false,
      });
    }
  }, [existing.data]);

  const body = () => {
    const v = form.getFieldsValue(true);
    const date = (d?: Dayjs | null, end?: boolean) => (d ? (end ? d.endOf('day') : d.startOf('day')).toISOString() : undefined);
    return {
      appName: v.appName, level: v.level, productName: v.level === 'PRODUCT' ? v.productName : undefined, proxyName: v.level !== 'PRODUCT' ? v.proxyName : undefined,
      operationId: v.level === 'RESOURCE' ? v.operationId : undefined,
      suspend: !!v.suspend, quota: v.suspend ? undefined : toQuota(v.quota), spike: v.suspend ? undefined : v.spike?.trim() || undefined,
      temporary: !!v.temporary, validFrom: date(v.validFrom), validTo: date(v.validTo, true), reason: v.reason?.trim(), apimTask: v.apimTask?.trim(),
    };
  };

  function onChange() {
    if (emergency) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const b = body();
      if (!b.appName || (!b.quota && !b.spike && !b.suspend)) return setPreview(null);
      try {
        setPreview(await api.traffic.previewLimit({ ...b, reason: b.reason && b.reason.length >= 10 ? b.reason : 'preview only – no reason yet', apimTask: b.apimTask || 'PREVIEW' }, id));
      } catch {
        setPreview(null);
      }
    }, 400);
  }

  const save = async (andSubmit: boolean) => {
    await form.validateFields();
    const b = body();
    setBusy(true);
    try {
      if (emergency) {
        const r = await api.traffic.suspend({ appName: b.appName, level: b.level, productName: b.productName, proxyName: b.proxyName, operationId: b.operationId, reason: b.reason, apimTask: b.apimTask });
        message.success('Suspended – deploy the consumer set to make it live');
        return nav(`/traffic/consumers/${r.id}`);
      }
      const r = id
        ? await api.traffic.updateLimit(id, { quota: b.quota ?? null, spike: b.spike ?? null, suspend: b.suspend, temporary: b.temporary, validFrom: b.validFrom ?? null, validTo: b.validTo ?? null, reason: b.reason, apimTask: b.apimTask })
        : await api.traffic.createLimit(b);
      if (andSubmit) await api.traffic.submitLimit(r.id);
      message.success(andSubmit ? 'Submitted for approval' : 'Saved as draft');
      nav(`/traffic/consumers/${r.id}`);
    } catch (e) {
      const eb = errorBody(e);
      message.error(eb.code === 'DUPLICATE_TRAFFIC_LIMIT' ? `${eb.message}` : eb.message);
    } finally {
      setBusy(false);
    }
  };

  if (id && existing.isLoading) return <ListSkeleton rows={6} />;
  const r = existing.data;
  const fixedTarget = !!id;
  const disabledDate = (d: Dayjs) => d.isBefore(dayjs().startOf('day'));
  const maxEnd = (d: Dayjs) => {
    const from = form.getFieldValue('validFrom') as Dayjs | null;
    const start = from && from.isAfter(dayjs()) ? from : dayjs();
    return disabledDate(d) || (!!temporary && d.isAfter(start.add(MAX_DAYS, 'day')));
  };

  return (
    <>
      <PageHeader
        title={emergency ? 'Emergency suspension' : id ? `Change limit – ${r?.app_name}` : 'New consumer limit'}
        subtitle={emergency
          ? 'Security: the consumer gets 403 TRAFFIC.SUSPENDED once the consumer set is deployed. Approved at once; the product owner is informed and ends it after the incident.'
          : 'Raise, lower or suspend the limits of one consumer app. Only the approved version is ever deployed.'} />
      {id && r && <Alert type="info" showIcon style={{ marginBottom: 16 }} message={<Space wrap><LevelTag level={r.level} />{targetLabel(r)} · status {r.status}{r.approved_version ? ` · v${r.approved_version} approved (stays live until the new version is approved and deployed)` : ''}</Space>} />}
      <Form form={form} layout="vertical" onValuesChange={onChange}>
        <Row gutter={16}>
          <Col xs={24} xl={14}>
            <Card size="small" title="1. Consumer and target" style={{ marginBottom: 16 }}>
              <Form.Item name="appName" label="Consumer app" rules={[{ required: true }]}>
                <Select showSearch disabled={fixedTarget} loading={apps.isLoading} placeholder="Search an app"
                  options={(apps.data ?? []).map((a) => ({ value: a.app, label: `${a.app} – ${a.consumerName} (${a.activeKeys} key${a.activeKeys === 1 ? '' : 's'})` }))}
                  onChange={() => form.setFieldsValue({ productName: undefined, proxyName: undefined, operationId: undefined })} />
              </Form.Item>
              <Form.Item name="level" label="Level" rules={[{ required: true }]}>
                <Radio.Group disabled={fixedTarget} optionType="button"
                  options={[{ value: 'PRODUCT', label: 'API product' }, { value: 'PROXY', label: 'Proxy' }, { value: 'RESOURCE', label: 'Operation' }]} />
              </Form.Item>
              <Row gutter={12}>
                {level === 'PRODUCT' && (
                  <Col xs={24} md={12}><Form.Item name="productName" label="API product" rules={[{ required: true }]}>
                    <Select disabled={fixedTarget} options={(app?.products ?? []).map((p) => ({ value: p, label: p }))} placeholder={app ? 'Product' : 'Choose the app first'} />
                  </Form.Item></Col>
                )}
                {level !== 'PRODUCT' && (
                  <Col xs={24} md={12}><Form.Item name="proxyName" label="Proxy" rules={[{ required: true }]}>
                    <Select disabled={fixedTarget} options={(app?.proxies ?? []).map((p) => ({ value: p.proxy, label: `${p.proxy} (${p.product})` }))} placeholder={app ? 'Proxy' : 'Choose the app first'}
                      onChange={() => form.setFieldsValue({ operationId: undefined })} />
                  </Form.Item></Col>
                )}
                {level === 'RESOURCE' && (
                  <Col xs={24} md={12}><Form.Item name="operationId" label="Operation" rules={[{ required: true }]}>
                    <Select disabled={fixedTarget} showSearch options={ops.map((o) => ({ value: o.operationId, label: `${o.operationId} – ${o.verb} ${o.path}${o.heavy ? ' (heavy)' : ''}` }))} />
                  </Form.Item></Col>
                )}
              </Row>
            </Card>

            {!emergency && (
              <Card size="small" title="2. Limit" style={{ marginBottom: 16 }}>
                <Form.Item name="suspend" label="Suspend" valuePropName="checked" extra="Quota 0: every call gets 403 TRAFFIC.SUSPENDED at this level.">
                  <Switch />
                </Form.Item>
                {!suspend && (
                  <Row gutter={12}>
                    <Col xs={24} md={16}><Form.Item label="Quota (limit · interval · unit)"><QuotaFields name={['quota']} /></Form.Item></Col>
                    <Col xs={24} md={8}><Form.Item name="spike" label="Spike arrest" rules={[spikeRule]}><Input placeholder="e.g. 20ps" /></Form.Item></Col>
                  </Row>
                )}
                <Typography.Text type="secondary" className="trf-small">A quota or spike left empty keeps the default for that part.</Typography.Text>
              </Card>
            )}

            {!emergency && (
              <Card size="small" title="3. Validity" style={{ marginBottom: 16 }}>
                <Form.Item name="temporary" label="Temporary" valuePropName="checked" extra={`Needs an end date, at most ${MAX_DAYS} days; renew it before it ends. You are reminded 7 days before.`}>
                  <Switch />
                </Form.Item>
                <Row gutter={12}>
                  <Col xs={24} md={12}><Form.Item name="validFrom" label="Valid from (optional)"><DatePicker style={{ width: '100%' }} disabledDate={disabledDate} /></Form.Item></Col>
                  <Col xs={24} md={12}><Form.Item name="validTo" label="Valid to" rules={temporary ? [{ required: true, message: 'A temporary limit needs an end date' }] : []}>
                    <DatePicker style={{ width: '100%' }} disabledDate={maxEnd} />
                  </Form.Item></Col>
                </Row>
              </Card>
            )}

            <Card size="small" title={emergency ? '2. Incident' : '4. Reason'} style={{ marginBottom: 16 }}>
              <Form.Item name="reason" label={emergency ? 'What happened' : 'Business reason'} rules={[{ required: true }, { min: 10, message: 'At least 10 characters' }]}>
                <Input.TextArea rows={3} maxLength={1000} placeholder={emergency ? 'INC-4711: credential abuse from unknown IPs' : 'Partner migration needs 3× the normal search volume until end of March'} />
              </Form.Item>
              <Form.Item name="apimTask" label={emergency ? 'Incident / task id' : 'APIM task'} rules={APIM_TASK_RULES}><Input placeholder={emergency ? 'INC-4711' : 'APIM-1234'} /></Form.Item>
            </Card>
          </Col>

          <Col xs={24} xl={10}>
            {!emergency && (
              <Card size="small" title="Checks and approvals" style={{ marginBottom: 16 }}>
                {!preview && <Typography.Text type="secondary">Choose the app, target and limit to see the checks.</Typography.Text>}
                {preview && (
                  <Space direction="vertical" style={{ width: '100%' }}>
                    {preview.windowProblems.map((w) => <Alert key={w} type="error" showIcon message={w} />)}
                    {preview.aboveCeiling.length > 0
                      ? <Alert type="warning" showIcon message="Above the ceiling – an architect must approve too" description={<ul className="trf-list">{preview.aboveCeiling.map((x) => <li key={x}>{x}</li>)}</ul>} />
                      : <Alert type="success" showIcon message="Within the ceilings" />}
                    {preview.warnings.map((w) => <Alert key={w} type="warning" showIcon message={w} />)}
                    <Descriptions size="small" column={1} bordered>
                      <Descriptions.Item label="Approvals">{preview.approvals.map((a) => <Tag key={a}>{a === 'ARCHITECT' ? 'architect' : "API's product owner"}</Tag>)}</Descriptions.Item>
                      <Descriptions.Item label="Then">deploy the set <code className="err-key is-small">consumer-{appName}</code></Descriptions.Item>
                    </Descriptions>
                  </Space>
                )}
              </Card>
            )}
            {id && r?.approved_snapshot && (
              <Card size="small" title={`Approved v${r.approved_snapshot.version} (stays deployable until the change is approved)`} style={{ marginBottom: 16 }}>
                <QuotaText quota={r.approved_snapshot.quota} spike={r.approved_snapshot.spike} />
                {r.approved_snapshot.validTo && <div className="trf-small">until {dayjs(r.approved_snapshot.validTo).format('DD MMM YYYY')}</div>}
              </Card>
            )}
            <Space wrap>
              {emergency
                ? <Button type="primary" danger loading={busy} disabled={!hasRole('SECURITY')} onClick={() => save(false)}>Suspend now</Button>
                : <>
                    <Button loading={busy} onClick={() => save(false)}>Save draft</Button>
                    <Button type="primary" loading={busy} disabled={!!preview?.windowProblems.length} onClick={() => save(true)}>Save and submit</Button>
                  </>}
              <Button onClick={() => nav(-1)}>Cancel</Button>
            </Space>
          </Col>
        </Row>
      </Form>
    </>
  );
}
