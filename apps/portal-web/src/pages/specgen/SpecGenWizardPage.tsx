import { Alert, App, Button, Card, Col, Flex, Form, Input, Radio, Row, Select, Space, Spin, Steps, Table, Tag, Typography, Upload } from 'antd';
import { Bullets, Descriptions, Hint, KeyText, MethodTag } from '../../components/ui';
import { InboxOutlined } from '@ant-design/icons';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader, DESC_COLUMNS_WIDE } from '../../components/common';
import type { BuildMode, DocType, TargetSummary } from '../../types';
import { AUDIENCES, BUILD_MODES, BuildModeTag, DOC_TYPES, PUBLIC_CLIENTS } from './options';

const MAX_FILES = 10;
const DOC_ACCEPT = '.pdf,.docx,.txt,.md,.csv';
const isSpecFile = (name: string) => /\.(ya?ml|json)$/i.test(name);

const guessType = (name: string): DocType => {
  const n = name.toLowerCase();
  if (isSpecFile(n) || /swagger|openapi|api[-_ ]?spec/.test(n)) return 'TARGET_SPEC';
  if (/brd|business|requirement/.test(n)) return 'BRD';
  if (/stor(y|ies)|backlog|epic/.test(n)) return 'USER_STORIES';
  if (/target|tdd|to-be/.test(n)) return 'TARGET_DESIGN';
  if (/solution|sdd|hld|lld|design|architecture/.test(n)) return 'SOLUTION_DESIGN';
  return 'OTHER';
};

interface PickedFile {
  id: number;
  file: File;
  docType: DocType;
  /** target specifications: what the portal read, or why it cannot be read */
  target?: TargetSummary;
  error?: string;
}

/** The consumer decides the security measures; Public splits into apps (PKCE) and systems (mTLS). */
const consumerTypeOf = (v: { audience?: string; publicClient?: string }) => (v.audience === 'PUBLIC' ? (v.publicClient ?? 'BROWSER_APP') : (v.audience ?? 'INTERNAL'));

const securityOf = (consumerType: string, internalAuth?: string) =>
  consumerType === 'PARTNER' || consumerType === 'EXTERNAL'
    ? 'mTLS (x-mtls-required) + OAuth 2.0 client credentials, read/write scopes per resource'
    : consumerType === 'BROWSER_APP'
      ? 'OAuth 2.0 Authorization Code + PKCE, read/write scopes per resource'
      : internalAuth === 'JWT' ? 'Corporate JWT bearer' : internalAuth === 'API_KEY' ? 'API key in x-api-key header' : 'OAuth 2.0 client credentials, read/write scopes per resource';

/** Designer-only wizard: API context -> documents -> review & generate. */
export default function SpecGenWizardPage() {
  const nav = useNavigate();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [step, setStep] = useState(0);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const audience = Form.useWatch('audience', form);
  const publicClient = Form.useWatch('publicClient', form);
  const buildMode: BuildMode = Form.useWatch('buildMode', form) ?? 'STANDARD';
  const consumerType = consumerTypeOf({ audience, publicClient });
  const targets = files.filter((f) => f.docType === 'TARGET_SPEC');
  const documents = files.filter((f) => f.docType !== 'TARGET_SPEC');

  const inspect = async (p: PickedFile) => {
    const done = (r: Pick<PickedFile, 'target' | 'error'>) => setFiles((all) => all.map((f) => (f.id === p.id ? { ...f, ...r } : f)));
    try {
      done({ target: await api.specGen.inspectTarget(p.file), error: undefined });
    } catch (e) {
      done({ target: undefined, error: errorBody(e).message });
    }
  };
  const pick = (picked: { file: File; docType: DocType }[]) => picked.map((p) => ({ ...p, id: nextId.current++ }));
  const add = (file: File, docType: DocType) => {
    if (files.length >= MAX_FILES) return void message.error(`At most ${MAX_FILES} files`);
    const [p] = pick([{ file, docType: isSpecFile(file.name) ? 'TARGET_SPEC' : docType }]);
    // antd calls beforeUpload once per file: the functional update keeps files that were dropped together
    setFiles((all) => (all.length >= MAX_FILES ? all : [...all, p]));
    if (p.docType === 'TARGET_SPEC') inspect(p);
  };
  const setType = (p: PickedFile, docType: DocType) => {
    setFiles((all) => all.map((f) => (f.id === p.id ? { ...f, docType, target: undefined, error: undefined } : f)));
    if (docType === 'TARGET_SPEC') inspect(p);
  };
  const remove = (p: PickedFile) => setFiles((all) => all.filter((f) => f.id !== p.id));

  const next = async () => {
    if (step === 0) await form.validateFields();
    if (step === 1) {
      if (!files.length) return message.error('Add at least one document or target specification');
      if (buildMode === 'PASS_THROUGH' && !targets.length) return message.error('A pass-through API needs the target specification');
      if (targets.some((t) => t.error)) return message.error('Replace or remove the target specifications that cannot be read');
      if (targets.some((t) => !t.target)) return message.info('The target specifications are still being read');
    }
    setStep(step + 1);
  };

  const loadSamples = async () => {
    const names = ['01-business-requirements.md', '02-user-stories.md', '03-solution-design.md', 'target/order-management-target.yaml', 'target/shipment-tracking-target.yaml'];
    const picked = pick(await Promise.all(
      names.map(async (n) => {
        const name = n.split('/').pop()!;
        return { file: new File([await (await fetch(`/samples/spec-generation/${n}`)).blob()], name, { type: isSpecFile(name) ? 'application/yaml' : 'text/markdown' }), docType: guessType(name) };
      }),
    ));
    setFiles(picked);
    picked.filter((p) => p.docType === 'TARGET_SPEC').forEach(inspect);
    form.setFieldsValue({ title: 'Partner Order Fulfilment', domain: 'order', audience: 'PARTNER', dataClassification: 'CONFIDENTIAL', ownerTeam: 'partner-channel' });
    message.success('Sample documents loaded');
  };

  const submit = async () => {
    setBusy(true);
    try {
      const v = form.getFieldsValue(true);
      const input = {
        ...v,
        consumerType,
        audience: undefined,
        publicClient: undefined,
        idp: consumerType === 'BROWSER_APP' ? { authorizationUrl: v.authorizationUrl, tokenUrl: v.tokenUrl } : undefined,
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
      <PageHeader title="Generate YAML from documents" subtitle="API first: governed OpenAPI contracts from your requirement documents and target specifications"
        extra={<Button onClick={loadSamples}>Load sample documents</Button>} />
      <Card>
        <Steps current={step} items={[{ title: 'API context' }, { title: 'Documents & target' }, { title: 'Review & generate' }]} style={{ marginBottom: 24 }} />
        <Form form={form} layout="vertical" preserve
          initialValues={{ buildMode: 'STANDARD', audience: 'INTERNAL', publicClient: 'BROWSER_APP', internalAuth: 'OAUTH2_CC', dataClassification: 'INTERNAL', gatewayHost: 'api.company.com', version: '1.0.0',
            authorizationUrl: 'https://idp.company.com/oauth2/authorize', tokenUrl: 'https://idp.company.com/oauth2/token' }}>
          <div style={{ display: step === 0 ? 'block' : 'none' }}>
            <Row gutter={16}>
              <Col xs={24} sm={12}><Form.Item name="title" label="Project / capability title" rules={[{ required: true, min: 3 }]}><Input placeholder="Partner Order Fulfilment" /></Form.Item></Col>
              <Col xs={24} sm={6}><Form.Item name="domain" label="Business domain" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{1,40}$/, message: 'lowercase kebab-case' }]}><Input placeholder="order" /></Form.Item></Col>
              <Col xs={24} sm={6}><Form.Item name="version" label="Version" rules={[{ required: true, pattern: /^\d+\.\d+\.\d+$/, message: 'MAJOR.MINOR.PATCH' }]}><Input /></Form.Item></Col>
            </Row>
            <Form.Item name="buildMode" label="What do you want to build?" rules={[{ required: true }]}>
              <Radio.Group>
                <Row gutter={[12, 12]}>
                  {BUILD_MODES.map((t) => (
                    <Col xs={24} sm={12} key={t.value}><Radio value={t.value}><Typography.Text strong>{t.label}</Typography.Text><Hint block>{t.desc}</Hint></Radio></Col>
                  ))}
                </Row>
              </Radio.Group>
            </Form.Item>
            <Form.Item name="audience" label="Who will consume the API? (drives security and data governance)" rules={[{ required: true }]}>
              <Radio.Group>
                <Row gutter={[12, 12]}>
                  {AUDIENCES.map((t) => (
                    <Col xs={24} sm={8} key={t.value}><Radio value={t.value}><Typography.Text strong>{t.label}</Typography.Text><Hint block>{t.desc}</Hint></Radio></Col>
                  ))}
                </Row>
              </Radio.Group>
            </Form.Item>
            {audience === 'PUBLIC' && (
              <Form.Item name="publicClient" label="Which public consumers?" rules={[{ required: true }]}>
                <Radio.Group><Space direction="vertical">{PUBLIC_CLIENTS.map((c) => <Radio key={c.value} value={c.value}>{c.label}</Radio>)}</Space></Radio.Group>
              </Form.Item>
            )}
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
          <Flex vertical gap="large">
            <Flex vertical gap="small">
              <Typography.Title level={5} style={{ margin: 0 }}>Target specification{buildMode === 'PASS_THROUGH' ? '' : ' (recommended)'}</Typography.Title>
              <Typography.Text type="secondary">
                OpenAPI 3 or Swagger 2 (YAML, JSON), or an API specification document (PDF, DOCX, TXT, MD, CSV). It decides which resources are built: one file per target system, one YAML each.
              </Typography.Text>
              <Upload.Dragger multiple showUploadList={false} accept={`.yaml,.yml,.json,${DOC_ACCEPT}`} beforeUpload={(file) => { add(file, 'TARGET_SPEC'); return false; }}>
                <p className="ant-upload-drag-icon"><InboxOutlined /></p>
                <p>Click or drag target specifications here</p>
              </Upload.Dragger>
              {targets.length > 0 && (
                <Table<PickedFile> size="small" rowKey="id" pagination={false} dataSource={targets} scroll={{ x: 'max-content' }}
                  expandable={{
                    rowExpandable: (f) => !!f.target && (f.target.operations.length > 0 || f.target.notes.length > 0),
                    expandedRowRender: (f) => (
                      // as wide as the table, so a long note wraps instead of stretching it
                      <Flex vertical gap="small" style={{ width: 0, minWidth: '100%' }}>
                        {f.target!.operations.map((o) => (
                          <Space key={`${o.method} ${o.path}`} size={0} wrap><MethodTag method={o.method} /><KeyText plain>{o.path}</KeyText>{o.summary && <Hint style={{ marginInlineStart: 8 }}>{o.summary}</Hint>}</Space>
                        ))}
                        {f.target!.notes.length > 0 && <Bullets compact items={f.target!.notes} />}
                      </Flex>
                    ),
                  }}
                  columns={[
                    { title: 'File', render: (_, f) => <>{f.file.name}<Hint block>{(f.file.size / 1024).toFixed(1)} KB</Hint></> },
                    { title: 'Target', render: (_, f) => (f.error ? <Typography.Text type="danger">{f.error}</Typography.Text> : f.target ? <>{f.target.title}<Hint block>{[f.target.format, f.target.host].filter(Boolean).join(' · ')}</Hint></> : <Spin size="small" />) },
                    { title: 'Resources', render: (_, f) => (f.target ? f.target.operations.length || 'read later' : '–') },
                    { title: '', align: 'right', render: (_, f) => <Button size="small" danger onClick={() => remove(f)}>Remove</Button> },
                  ]} />
              )}
              {!targets.length && files.length > 0 && buildMode === 'STANDARD' && (
                <Alert showIcon type="info" message="Without a target specification the portal lists the resources it finds in your documents. You confirm or change that list before the YAML is generated." />
              )}
              {!targets.length && buildMode === 'PASS_THROUGH' && <Alert showIcon type="warning" message="A pass-through API needs the target specification." />}
            </Flex>
            <Flex vertical gap="small">
              <Typography.Title level={5} style={{ margin: 0 }}>Requirement and design documents</Typography.Title>
              <Typography.Text type="secondary">
                Business requirements, user stories, solution design and target design (PDF, DOCX, TXT, MD, CSV). Integration points described in the documents become separate APIs / proxies. At most {MAX_FILES} files in total, 10 MB each.
              </Typography.Text>
              <Upload.Dragger multiple showUploadList={false} accept={DOC_ACCEPT} beforeUpload={(file) => { add(file, guessType(file.name)); return false; }}>
                <p className="ant-upload-drag-icon"><InboxOutlined /></p>
                <p>Click or drag documents here</p>
              </Upload.Dragger>
              {documents.length > 0 && (
                <Table<PickedFile> size="small" rowKey="id" pagination={false} dataSource={documents} scroll={{ x: 'max-content' }}
                  columns={[
                    { title: 'Document', render: (_, f) => <>{f.file.name}<Hint block>{(f.file.size / 1024).toFixed(1)} KB</Hint></> },
                    { title: 'Document type', render: (_, f) => <Select style={{ width: 240 }} value={f.docType} options={DOC_TYPES} onChange={(t) => setType(f, t)} aria-label={`Type of ${f.file.name}`} /> },
                    { title: '', align: 'right', render: (_, f) => <Button size="small" danger onClick={() => remove(f)}>Remove</Button> },
                  ]} />
              )}
            </Flex>
          </Flex>
        </div>

        {step === 2 && (
          <>
            <Descriptions bordered size="small" column={DESC_COLUMNS_WIDE}>
              <Descriptions.Item label="Title">{v.title}</Descriptions.Item>
              <Descriptions.Item label="Domain / version">{v.domain} · {v.version}</Descriptions.Item>
              <Descriptions.Item label="Build type"><BuildModeTag mode={v.buildMode} /></Descriptions.Item>
              <Descriptions.Item label="Consumers">{AUDIENCES.find((a) => a.value === v.audience)?.label}{v.audience === 'PUBLIC' && (consumerType === 'BROWSER_APP' ? ' – web or mobile app' : ' – third-party systems')}</Descriptions.Item>
              <Descriptions.Item label="Classification"><Tag>{v.dataClassification}</Tag></Descriptions.Item>
              <Descriptions.Item label="Security applied" span="filled">
                {securityOf(consumerType, v.internalAuth)}
              </Descriptions.Item>
              <Descriptions.Item label="Data governance" span="filled">
                Fields known to the data catalogue are marked as personal data, and the classification is raised to the most sensitive field.
                {v.audience !== 'INTERNAL' && ' Personal data that leaves the company is listed as an open question for you.'}
              </Descriptions.Item>
              <Descriptions.Item label="Resources" span="filled">
                {targets.length
                  ? targets.map((t) => `${t.target?.title ?? t.file.name}: ${t.target?.operations.length || 'read during the generation'}`).join(' · ')
                  : 'Taken from the documents; you confirm them before the YAML is generated'}
              </Descriptions.Item>
              <Descriptions.Item label="Payloads" span="filled">
                Success: {v.buildMode === 'PASS_THROUGH' ? 'as defined by the target' : 'design guidelines (camelCase, paging, field limits)'} · Failure: APIM standard error
              </Descriptions.Item>
              <Descriptions.Item label="Owner / contact" span="filled">{v.ownerTeam} · {v.contactName} &lt;{v.contactEmail}&gt;</Descriptions.Item>
              <Descriptions.Item label="Documents" span="filled"><Space size={[4, 4]} wrap>{files.map((f) => <Tag key={f.id}>{DOC_TYPES.find((d) => d.value === f.docType)?.label}: {f.file.name}</Tag>)}</Space></Descriptions.Item>
            </Descriptions>
            <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
              {v.buildMode === 'PASS_THROUGH'
                ? <>Applied automatically: /v{v.version?.split('.')[0]} server URL, x-api-metadata, security, standard error responses and Error schema, PII markers. The names of the target are kept; the governance report shows where they differ from the guidelines.</>
                : <>Applied automatically: naming conventions, /v{v.version?.split('.')[0]} server URL, x-api-metadata, standard error responses and Error schema,
                  pagination, idempotency keys, examples, field length limits, PII markers, traceability to requirement ids.</>}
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
