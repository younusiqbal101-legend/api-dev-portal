import { Alert, App, Button, Card, Col, Dropdown, Empty, Form, Input, InputNumber, Modal, Row, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';

type Dialog = { kind: 'QUOTA' | 'CERT'; cred: any } | null;
const appKey = (c: any) => `${c.app_name}|${c.environment}`;
const KIND_LABEL: Record<string, string> = { QUOTA: 'quota', CERT_RENEWAL: 'certificate' };

function CertExpiry({ cert }: { cert?: { notAfter: string; subject: string; fingerprint: string } | null }) {
  if (!cert) return <>–</>;
  const days = dayjs(cert.notAfter).diff(dayjs(), 'day');
  const color = days < 0 ? 'red' : days <= 30 ? 'orange' : days <= 60 ? 'gold' : 'green';
  return (
    <Tooltip title={<>{cert.subject}<br />{cert.fingerprint}</>}>
      <Tag color={color}>{days < 0 ? 'expired' : `${days} days`}</Tag>
    </Tooltip>
  );
}

/** Consumer view: my credentials, self-service (rotate, revoke, delete, quota, certificate) and a sandbox console. */
export default function MyAppsPage() {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const creds = useQuery({ queryKey: ['credentials'], queryFn: api.credentials.mine });
  const [selected, setSelected] = useState<string>();
  const [method, setMethod] = useState('GET');
  const [path, setPath] = useState('/');
  const [body, setBody] = useState('');
  const [authType, setAuthType] = useState('OAUTH2_CC');
  const [result, setResult] = useState<any>();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const activePerApp = new Map<string, number>();
  creds.data?.filter((c) => c.status === 'ACTIVE').forEach((c) => activePerApp.set(appKey(c), (activePerApp.get(appKey(c)) ?? 0) + 1));
  const refresh = () => qc.invalidateQueries({ queryKey: ['credentials'] });

  const reveal = async (id: string, title = 'Client credentials') => {
    try {
      const r = await api.credentials.reveal(id);
      Modal.info({ title, width: 560, content: (
        <>
          <Alert type="warning" showIcon message="Store the secret in your own secret manager. This action is audited." style={{ marginBottom: 12 }} />
          <p>Client ID: <Typography.Text code copyable>{r.clientId}</Typography.Text></p>
          <p>Client secret: <Typography.Text code copyable>{r.clientSecret}</Typography.Text></p>
        </>
      ) });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  const rotate = (c: any) =>
    modal.confirm({
      title: `Rotate the secret of ${c.app_name}?`,
      content: 'A new client ID and secret are created on the same app. The current one keeps working until you revoke it, so you can switch without downtime.',
      okText: 'Create new credential',
      onOk: async () => {
        try {
          const n = await api.credentials.rotate(c.id);
          refresh();
          await reveal(n.id, 'New credential – switch your app, then revoke the old one');
        } catch (e) {
          message.error(errorBody(e).message);
        }
      },
    });

  const revoke = (c: any) =>
    modal.confirm({
      title: `Revoke client ID ${c.client_id}?`,
      content: 'Calls with this credential stop working immediately. This cannot be undone.',
      okText: 'Revoke',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.credentials.revoke(c.id);
          message.success('Credential revoked');
          refresh();
        } catch (e) {
          message.error(errorBody(e).message);
        }
      },
    });

  const deleteApp = (c: any) =>
    modal.confirm({
      title: `Delete app ${c.app_name} (${c.environment})?`,
      content: 'The app and all its credentials are deleted in the gateway. Every call from this app stops working. This cannot be undone.',
      okText: 'Delete app',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.credentials.deleteApp(c.id);
          message.success('App deleted');
          if (selected === c.id) setSelected(undefined);
          refresh();
        } catch (e) {
          message.error(errorBody(e).message);
        }
      },
    });

  const submitDialog = async () => {
    if (!dialog) return;
    const v = await form.validateFields();
    setSaving(true);
    try {
      if (dialog.kind === 'QUOTA') await api.consumerRequests.createQuota({ credentialId: dialog.cred.id, ...v });
      else await api.consumerRequests.createRenewal({ credentialId: dialog.cred.id, certPem: v.certPem });
      message.success(dialog.kind === 'QUOTA' ? 'Quota request sent to the product owner' : 'New certificate sent to Security for approval');
      setDialog(null);
      form.resetFields();
      refresh();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setSaving(false);
    }
  };

  const invoke = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      let parsed: unknown;
      if (body.trim()) parsed = JSON.parse(body);
      setResult(await api.credentials.invoke(selected, { method, path, body: parsed, authType, headers: { 'Content-Type': 'application/json' } }));
    } catch (e: any) {
      message.error(e instanceof SyntaxError ? 'Body is not valid JSON' : errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  const actions = (c: any) => {
    const active = activePerApp.get(appKey(c)) ?? 0;
    return [
      { key: 'rotate', label: 'Rotate secret', disabled: active >= 2, onClick: () => rotate(c) },
      { key: 'revoke', label: active < 2 ? 'Revoke (rotate first)' : 'Revoke this credential', disabled: active < 2, onClick: () => revoke(c) },
      { type: 'divider' as const },
      { key: 'quota', label: 'Request higher quota', onClick: () => { form.resetFields(); setDialog({ kind: 'QUOTA', cred: c }); } },
      ...(c.certificate ? [{ key: 'cert', label: 'Renew client certificate', onClick: () => { form.resetFields(); setDialog({ kind: 'CERT', cred: c }); } }] : []),
      { type: 'divider' as const },
      { key: 'delete', label: 'Delete app', danger: true, onClick: () => deleteApp(c) },
    ];
  };

  return (
    <>
      <PageHeader title="My apps & sandbox" subtitle="Your API credentials, self-service (rotate, revoke, quota, certificate) and a console to test against the sandbox gateway"
        extra={<Link to="/consumer-requests">My quota & certificate requests</Link>} />
      <Card title="Credentials">
        <Table size="small" rowKey="id" loading={creds.isLoading} dataSource={creds.data} locale={{ emptyText: <Empty description="No credentials yet – request access from the API Catalog" /> }}
          rowSelection={{ type: 'radio', selectedRowKeys: selected ? [selected] : [], onChange: (k) => setSelected(k[0] as string), getCheckboxProps: (r) => ({ disabled: r.status !== 'ACTIVE' }) }}
          columns={[
            { title: 'App', dataIndex: 'app_name', render: (a, r: any) => <>{a}{r.rotated_from && r.status === 'ACTIVE' && <Tag color="blue" style={{ marginLeft: 6 }}>rotated</Tag>}</> },
            { title: 'Consumer', dataIndex: 'consumer_name' },
            { title: 'Environment', dataIndex: 'environment', render: (e) => <Tag>{e}</Tag> },
            { title: 'Client ID', dataIndex: 'client_id', render: (c, r: any) => <Typography.Text code copyable={r.status === 'ACTIVE'} delete={r.status !== 'ACTIVE'}>{c}</Typography.Text> },
            { title: 'APIs', dataIndex: 'api_products', render: (p: string[]) => p?.map((x) => <Tag key={x}>{x}</Tag>) },
            { title: 'Status', dataIndex: 'status', render: (s, r: any) => <Tooltip title={r.revoked_at ? `revoked ${fmtDate(r.revoked_at)}` : undefined}><StatusTag status={s} /></Tooltip> },
            { title: 'Certificate', dataIndex: 'certificate', render: (cert) => <CertExpiry cert={cert} /> },
            { title: 'Open requests', dataIndex: 'openRequests', render: (o: any[]) => o?.map((x) => <Link key={x.id} to={`/consumer-requests/${x.id}`}><Tag color="processing">{KIND_LABEL[x.kind]}: {x.status.toLowerCase()}</Tag></Link>) },
            { title: 'Created', dataIndex: 'created_at', render: fmtDate },
            { title: '', render: (_, r: any) => r.status === 'ACTIVE' && (
              <Space size={4}>
                <Button size="small" onClick={() => reveal(r.id)}>Show secret</Button>
                <Dropdown menu={{ items: actions(r) }} trigger={['click']}><Button size="small">Manage <DownOutlined /></Button></Dropdown>
              </Space>
            ) },
          ]} />
      </Card>

      <Modal open={!!dialog} confirmLoading={saving} onOk={submitDialog} onCancel={() => setDialog(null)} width={620} destroyOnClose
        title={dialog?.kind === 'QUOTA' ? `Request a higher quota: ${dialog.cred.app_name}` : `Renew client certificate: ${dialog?.cred.app_name}`}
        okText={dialog?.kind === 'QUOTA' ? 'Send to product owner' : 'Send to Security'}>
        {dialog?.kind === 'QUOTA' && (
          <Form form={form} layout="vertical" initialValues={{ apiProduct: dialog.cred.api_products?.[0], timeUnit: 'minute' }}>
            <Alert showIcon type="info" style={{ marginBottom: 12 }} message="The API's product owner decides. After approval the API team applies the new limit and you are notified." />
            <Form.Item name="apiProduct" label="API product" rules={[{ required: true }]}>
              <Select options={dialog.cred.api_products?.map((p: string) => ({ value: p, label: p }))} />
            </Form.Item>
            <Space.Compact block>
              <Form.Item name="requestedLimit" label="Requested limit (requests)" rules={[{ required: true }]} style={{ width: '60%' }}>
                <InputNumber min={1} max={100000000} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="timeUnit" label="per" rules={[{ required: true }]} style={{ width: '40%' }}>
                <Select options={['minute', 'hour', 'day', 'month'].map((u) => ({ value: u, label: u }))} />
              </Form.Item>
            </Space.Compact>
            <Form.Item name="expectedVolume" label="Expected volume and peak" rules={[{ required: true, min: 3 }]}>
              <Input placeholder="e.g. 40k calls/day, peaks of 300/min at month end" />
            </Form.Item>
            <Form.Item name="justification" label="Justification" rules={[{ required: true, min: 10 }]}>
              <Input.TextArea rows={3} placeholder="Why the current quota is not enough (new market, batch job, ...)" />
            </Form.Item>
          </Form>
        )}
        {dialog?.kind === 'CERT' && (
          <Form form={form} layout="vertical">
            <Alert showIcon type="info" style={{ marginBottom: 12 }}
              message="Security checks the new certificate. After approval both certificates work for a while: switch your app to the new one, then click Finish renewal on the request to remove the old one." />
            <p>Current certificate: {dialog.cred.certificate.subject}, expires {fmtDate(dialog.cred.certificate.notAfter)}</p>
            <Form.Item name="certPem" label="New client certificate (PEM, leaf only, no private key)" rules={[{ required: true }, { pattern: /-----BEGIN CERTIFICATE-----/, message: 'Paste a PEM certificate' }]}>
              <Input.TextArea rows={10} style={{ fontFamily: 'monospace', fontSize: 12 }} placeholder="-----BEGIN CERTIFICATE-----" />
            </Form.Item>
          </Form>
        )}
      </Modal>

      <Card title="Sandbox console" style={{ marginTop: 16 }}>
        {!selected && <Alert type="info" showIcon message="Select an active sandbox credential above" style={{ marginBottom: 12 }} />}
        <Space.Compact style={{ width: '100%' }}>
          <Select value={method} onChange={setMethod} style={{ width: 110 }} options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m }))} />
          <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/customer-accounts/v1/accounts" />
          <Select value={authType} onChange={setAuthType} style={{ width: 200 }} options={[{ value: 'OAUTH2_CC', label: 'OAuth2 client credentials' }, { value: 'API_KEY', label: 'API key' }]} />
          <Button type="primary" loading={busy} disabled={!selected} onClick={invoke}>Send</Button>
        </Space.Compact>
        <Row gutter={16} style={{ marginTop: 12 }}>
          <Col span={12}>
            <Typography.Text strong>Request body (JSON)</Typography.Text>
            <Input.TextArea rows={12} value={body} onChange={(e) => setBody(e.target.value)} style={{ fontFamily: 'monospace' }} />
          </Col>
          <Col span={12}>
            <Typography.Text strong>Response {result && <Tag color={result.status < 400 ? 'green' : 'red'}>{result.status} · {result.durationMs} ms</Tag>}</Typography.Text>
            <pre style={{ background: '#fafafa', border: '1px solid #eee', padding: 8, height: 270, overflow: 'auto', fontSize: 12 }}>{result ? JSON.stringify(result.body, null, 2) : ''}</pre>
          </Col>
        </Row>
      </Card>
    </>
  );
}
