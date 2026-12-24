import { Alert, App, Button, Card, Col, Form, Input, Radio, Row, Select, Steps, Table, Tag, Typography, Upload } from 'antd';
import { Descriptions } from '../../components/ui';
import { InboxOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader, DESC_COLUMNS_WIDE } from '../../components/common';
import type { DocType } from '../../types';

const CONSUMER_TYPES = [
  { value: 'INTERNAL', label: 'Internal', desc: 'Internal systems. OAuth 2.0 client credentials, corporate JWT or API key.' },
  { value: 'PARTNER', label: 'Partner (B2B)', desc: 'Mutual TLS + OAuth 2.0 client credentials (certificate-bound tokens).' },
  { value: 'EXTERNAL', label: 'External third party', desc: 'Mutual TLS + OAuth 2.0 client credentials.' },
  { value: 'BROWSER_APP', label: 'Web / mobile app', desc: 'HTTPS + OAuth 2.0 Authorization Code with PKCE; CORS.' },
];

const DOC_TYPES: { value: DocType; label: string }[] = [
  { value: 'BRD', label: 'Business requirements (BRD)' },
  { value: 'USER_STORIES', label: 'User stories' },
  { value: 'SOLUTION_DESIGN', label: 'Solution design' },
  { value: 'TARGET_DESIGN', label: 'Target design' },
  { value: 'OTHER', label: 'Other' },
];

const guessType = (name: string): DocType => {
  const n = name.toLowerCase();
  if (/brd|business|requirement/.test(n)) return 'BRD';
  if (/stor(y|ies)|backlog|epic/.test(n)) return 'USER_STORIES';
  if (/target|tdd|to-be/.test(n)) return 'TARGET_DESIGN';
  if (/solution|sdd|hld|lld|design|architecture/.test(n)) return 'SOLUTION_DESIGN';
  return 'OTHER';
};

interface PickedFile { file: File; docType: DocType }

/** Designer-only wizard: API context -> documents -> review & generate. */
export default function SpecGenWizardPage() {
  const nav = useNavigate();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [step, setStep] = useState(0);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const consumerType = Form.useWatch('consumerType', form);

  const next = async () => {
    if (step === 0) await form.validateFields();
    if (step === 1 && !files.length) return message.error('Add at least one document');
    setStep(step + 1);
  };

  const loadSamples = async () => {
    const names = ['01-business-requirements.md', '02-user-stories.md', '03-solution-design.md'];
    const picked = await Promise.all(
      names.map(async (n) => ({ file: new File([await (await fetch(`/samples/spec-generation/${n}`)).blob()], n, { type: 'text/markdown' }), docType: guessType(n) })),
    );
    setFiles(picked);
    form.setFieldsValue({ title: 'Partner Order Fulfilment', domain: 'order', consumerType: 'PARTNER', dataClassification: 'CONFIDENTIAL', ownerTeam: 'partner-channel' });
    message.success('Sample documents loaded');
  };

  const submit = async () => {
    setBusy(true);
    try {
      const v = form.getFieldsValue(true);
      const input = {
        ...v,
        idp: v.consumerType === 'BROWSER_APP' ? { authorizationUrl: v.authorizationUrl, tokenUrl: v.tokenUrl } : undefined,
        authorizationUrl: undefined,
        tokenUrl: undefined,
      };
      const fd = new FormData();
      fd.append('input', JSON.stringify(input));
      fd.append('docTypes', JSON.stringify(files.map((f) => f.docType)));
      files.forEach((f) => fd.append('files', f.file, f.file.name));
      const job = await api.specGen.create(fd);
      message.success('Generation started');
      nav(`/yaml-generator/${job.id}`);
    } catch (e) {
      const b = errorBody(e);
      message.error(b.message);
    } finally {
      setBusy(false);
    }
  };

  // read for the review step only: before the <Form> is on the page the form has no fields (antd warns)
  const v = step === 2 ? form.getFieldsValue(true) : {};
  return (
    <>
      <PageHeader title="Generate YAML from documents" subtitle="API-first: derive governed OpenAPI contracts from requirements"
        extra={<Button onClick={loadSamples}>Load sample documents</Button>} />
      <Card>
        <Steps current={step} items={[{ title: 'API context' }, { title: 'Documents' }, { title: 'Review & generate' }]} style={{ marginBottom: 24 }} />
        <Form form={form} layout="vertical" preserve
          initialValues={{ consumerType: 'INTERNAL', internalAuth: 'OAUTH2_CC', dataClassification: 'INTERNAL', gatewayHost: 'api.company.com', version: '1.0.0',
            authorizationUrl: 'https://idp.company.com/oauth2/authorize', tokenUrl: 'https://idp.company.com/oauth2/token' }}>
          <div style={{ display: step === 0 ? 'block' : 'none' }}>
            <Row gutter={16}>
              <Col xs={24} sm={12}><Form.Item name="title" label="Project / capability title" rules={[{ required: true, min: 3 }]}><Input placeholder="Partner Order Fulfilment" /></Form.Item></Col>
              <Col xs={24} sm={6}><Form.Item name="domain" label="Business domain" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{1,40}$/, message: 'lowercase kebab-case' }]}><Input placeholder="order" /></Form.Item></Col>
              <Col xs={24} sm={6}><Form.Item name="version" label="Version" rules={[{ required: true, pattern: /^\d+\.\d+\.\d+$/, message: 'MAJOR.MINOR.PATCH' }]}><Input /></Form.Item></Col>
            </Row>
            <Form.Item name="consumerType" label="Who will consume the API? (drives all security measures)" rules={[{ required: true }]}>
              <Radio.Group>
                <Row gutter={[12, 12]}>
                  {CONSUMER_TYPES.map((t) => (
                    <Col xs={24} sm={12} key={t.value}><Radio value={t.value}><b>{t.label}</b><div style={{ fontSize: 12, color: 'var(--muted, #5f6368)' }}>{t.desc}</div></Radio></Col>
                  ))}
                </Row>
              </Radio.Group>
            </Form.Item>
            <Row gutter={16}>
              {consumerType === 'INTERNAL' && (
                <Col xs={24} sm={8}><Form.Item name="internalAuth" label="Internal authentication">
                  <Select options={[{ value: 'OAUTH2_CC', label: 'OAuth 2.0 client credentials' }, { value: 'JWT', label: 'Corporate JWT (bearer)' }, { value: 'API_KEY', label: 'API key (header)' }]} />
                </Form.Item></Col>
              )}
              {consumerType === 'BROWSER_APP' && (
                <>
                  <Col xs={24} sm={8}><Form.Item name="authorizationUrl" label="IdP authorization URL" rules={[{ required: true, type: 'url' }]}><Input /></Form.Item></Col>
                  <Col xs={24} sm={8}><Form.Item name="tokenUrl" label="IdP token URL" rules={[{ required: true, type: 'url' }]}><Input /></Form.Item></Col>
                </>
              )}
              <Col xs={24} sm={8}><Form.Item name="dataClassification" label="Data classification" rules={[{ required: true }]}>
                <Select options={['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'].map((c) => ({ value: c, label: c }))} />
              </Form.Item></Col>
            </Row>
            <Row gutter={16}>
              <Col xs={24} sm={6}><Form.Item name="ownerTeam" label="Owner team" rules={[{ required: true, min: 2 }]}><Input /></Form.Item></Col>
              <Col xs={24} sm={6}><Form.Item name="contactName" label="Contact name" rules={[{ required: true, min: 2 }]}><Input /></Form.Item></Col>
              <Col xs={24} sm={6}><Form.Item name="contactEmail" label="Contact email" rules={[{ required: true, type: 'email' }]}><Input /></Form.Item></Col>
              <Col xs={24} sm={6}><Form.Item name="gatewayHost" label="Gateway host" rules={[{ required: true, pattern: /^[a-z0-9.-]+$/i, message: 'host name only' }]}><Input /></Form.Item></Col>
            </Row>
            <Form.Item name="additionalInstructions" label="Additional instructions for the analysis (optional)">
              <Input.TextArea rows={3} placeholder="e.g. Treat order lines as a sub-resource of orders. Do not expose delete operations." />
            </Form.Item>
          </div>
        </Form>

        <div style={{ display: step === 1 ? 'block' : 'none' }}>
          <Alert showIcon type="info" style={{ marginBottom: 12 }}
            message="Upload BRD, user stories, solution design and target design documents (PDF, DOCX, TXT, MD, CSV – max 10 files, 10 MB each). Integration points described in the documents become separate APIs / proxies." />
          <Upload.Dragger multiple showUploadList={false} accept=".pdf,.docx,.txt,.md,.csv"
            beforeUpload={(file) => { setFiles((f) => (f.length >= 10 ? f : [...f, { file, docType: guessType(file.name) }])); return false; }}>
            <p className="ant-upload-drag-icon"><InboxOutlined /></p>
            <p>Click or drag documents here</p>
          </Upload.Dragger>
          <Table style={{ marginTop: 12 }} size="small" rowKey={(r) => r.file.name} pagination={false} dataSource={files}
            columns={[
              { title: 'Document', render: (_, r) => r.file.name },
              { title: 'Size', render: (_, r) => `${(r.file.size / 1024).toFixed(1)} KB` },
              { title: 'Document type', render: (_, r, i) => (
                <Select style={{ width: 240 }} value={r.docType} options={DOC_TYPES}
                  onChange={(t) => setFiles(files.map((f, j) => (j === i ? { ...f, docType: t } : f)))} />
              ) },
              { title: '', render: (_, _r, i) => <Button size="small" danger onClick={() => setFiles(files.filter((_x, j) => j !== i))}>Remove</Button> },
            ]} />
        </div>

        {step === 2 && (
          <>
            <Descriptions bordered size="small" column={DESC_COLUMNS_WIDE}>
              <Descriptions.Item label="Title">{v.title}</Descriptions.Item>
              <Descriptions.Item label="Domain / version">{v.domain} · {v.version}</Descriptions.Item>
              <Descriptions.Item label="Consumer type"><Tag>{v.consumerType}</Tag></Descriptions.Item>
              <Descriptions.Item label="Classification"><Tag>{v.dataClassification}</Tag></Descriptions.Item>
              <Descriptions.Item label="Security applied" span="filled">
                {v.consumerType === 'PARTNER' || v.consumerType === 'EXTERNAL'
                  ? 'mTLS (x-mtls-required) + OAuth 2.0 client credentials, read/write scopes per resource'
                  : v.consumerType === 'BROWSER_APP'
                    ? 'OAuth 2.0 Authorization Code + PKCE, read/write scopes per resource'
                    : v.internalAuth === 'JWT' ? 'Corporate JWT bearer' : v.internalAuth === 'API_KEY' ? 'API key in x-api-key header' : 'OAuth 2.0 client credentials, read/write scopes per resource'}
              </Descriptions.Item>
              <Descriptions.Item label="Owner / contact" span="filled">{v.ownerTeam} · {v.contactName} &lt;{v.contactEmail}&gt;</Descriptions.Item>
              <Descriptions.Item label="Documents" span="filled">{files.map((f) => <Tag key={f.file.name}>{f.docType}: {f.file.name}</Tag>)}</Descriptions.Item>
            </Descriptions>
            <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
              Applied automatically: naming conventions, /v{v.version?.split('.')[0]} server URL, x-api-metadata, standard error responses and Error schema,
              pagination, idempotency keys, examples, field length limits, PII markers, traceability to requirement ids.
            </Typography.Paragraph>
          </>
        )}

        <div style={{ marginTop: 24, display: 'flex', gap: 8 }}>
          {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
          {step < 2 && <Button type="primary" onClick={next}>Next</Button>}
          {step === 2 && <Button type="primary" loading={busy} onClick={submit}>Generate YAML</Button>}
        </div>
      </Card>
    </>
  );
}
