import { Alert, App, Button, Card, Col, Empty, Input, Modal, Row, Select, Space, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader, fmtDate } from '../../components/common';

/** Consumer view: my credentials + sandbox console to test newly onboarded access. */
export default function MyAppsPage() {
  const { message } = App.useApp();
  const creds = useQuery({ queryKey: ['credentials'], queryFn: api.credentials.mine });
  const [selected, setSelected] = useState<string>();
  const [method, setMethod] = useState('GET');
  const [path, setPath] = useState('/');
  const [body, setBody] = useState('');
  const [authType, setAuthType] = useState('OAUTH2_CC');
  const [result, setResult] = useState<any>();
  const [busy, setBusy] = useState(false);

  const reveal = async (id: string) => {
    try {
      const r = await api.credentials.reveal(id);
      Modal.info({ title: 'Client credentials', width: 560, content: (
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

  return (
    <>
      <PageHeader title="My apps & sandbox" subtitle="Your API credentials and a console to test them against the sandbox gateway" />
      <Card title="Credentials">
        <Table size="small" rowKey="id" loading={creds.isLoading} dataSource={creds.data} locale={{ emptyText: <Empty description="No credentials yet – request access from the API Catalog" /> }}
          rowSelection={{ type: 'radio', selectedRowKeys: selected ? [selected] : [], onChange: (k) => setSelected(k[0] as string) }}
          columns={[
            { title: 'App', dataIndex: 'app_name' }, { title: 'Consumer', dataIndex: 'consumer_name' }, { title: 'Environment', dataIndex: 'environment', render: (e) => <Tag>{e}</Tag> },
            { title: 'Client ID', dataIndex: 'client_id', render: (c) => <Typography.Text code copyable>{c}</Typography.Text> },
            { title: 'APIs', dataIndex: 'api_products', render: (p: string[]) => p?.map((x) => <Tag key={x}>{x}</Tag>) },
            { title: 'Created', dataIndex: 'created_at', render: fmtDate },
            { title: '', render: (_, r) => <Button size="small" onClick={() => reveal(r.id)}>Show secret</Button> },
          ]} />
      </Card>
      <Card title="Sandbox console" style={{ marginTop: 16 }}>
        {!selected && <Alert type="info" showIcon message="Select a sandbox credential above" style={{ marginBottom: 12 }} />}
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
