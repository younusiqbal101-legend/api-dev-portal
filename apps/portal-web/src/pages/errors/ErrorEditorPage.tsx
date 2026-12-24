import { useEffect, useState } from 'react';
import { Alert, App, AutoComplete, Button, Card, Col, Divider, Form, Input, List, Row, Select, Space, Switch, Tag, Typography, Flex } from 'antd';
import { POPUP_STYLES } from '../../theme/ThemeMode';
import { CodeBlock } from '../../components/ui';
import { ListSkeleton } from '../../components/feedback';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader, StatusTag } from '../../components/common';
import { ErrorKey, HTTP_STATUSES, LANGUAGES } from './errorsCommon';

interface FormValues {
  systemCode: string;
  errorCode: string;
  httpStatus: number;
  defaultLanguage: string;
  messages: { lang: string; reason: string; message: string }[];
  returnActualCode: boolean;
  returnActualMessage: boolean;
  proxies: string[];
  tags: string[];
  apimTask: string;
  notes?: string;
}

const MAX_BYTES = 8 * 1024;

/** Create or edit an error definition. System + code (the KVM key) are fixed after creation. */
export default function ErrorEditorPage() {
  const { id } = useParams();
  const editing = !!id;
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [check, setCheck] = useState<any>({});
  const [serverErrors, setServerErrors] = useState<string[]>([]);

  const systems = useQuery({ queryKey: ['error-systems'], queryFn: api.errorSystems.list });
  const facets = useQuery({ queryKey: ['error-facets'], queryFn: api.errors.facets });
  const existing = useQuery({ queryKey: ['error', id], queryFn: () => api.errors.get(id!), enabled: editing });

  useEffect(() => {
    const e = existing.data;
    if (!e) return;
    form.setFieldsValue({
      systemCode: e.system_code, errorCode: e.error_code, httpStatus: e.http_status, defaultLanguage: e.default_language,
      messages: Object.entries(e.messages as Record<string, { reason: string; message: string }>).map(([lang, m]) => ({ lang, ...m })), proxies: e.proxies, tags: e.tags,
      returnActualCode: !!e.return_actual_code, returnActualMessage: !!e.return_actual_message,
      apimTask: '', notes: e.notes ?? undefined,
    });
  }, [existing.data]);

  const systemCode = Form.useWatch('systemCode', form);
  const errorCode = Form.useWatch('errorCode', form);
  const messages = Form.useWatch('messages', form) as FormValues['messages'] | undefined;
  const httpStatus = Form.useWatch('httpStatus', form);
  const defaultLanguage = Form.useWatch('defaultLanguage', form);
  const returnActualCode = !!Form.useWatch('returnActualCode', form);
  const returnActualMessage = !!Form.useWatch('returnActualMessage', form);
  const text = (messages ?? []).map((m) => m?.message ?? '').join(' ').trim();
  const reasons = (messages ?? []).map((m) => (m?.reason ?? '').trim().toUpperCase()).filter(Boolean);

  // live checks: key already used, same reason in this system, similar texts (debounced)
  useEffect(() => {
    const t = setTimeout(() => {
      if (!systemCode && !text) return setCheck({});
      api.errors
        .check({ systemCode, errorCode: editing ? undefined : errorCode, text: text || undefined, reasons: reasons.join(',') || undefined, excludeId: id })
        .then(setCheck)
        .catch(() => setCheck({}));
    }, 400);
    return () => clearTimeout(t);
  }, [systemCode, errorCode, text, reasons.join(',')]);

  const key = systemCode && errorCode ? `${String(systemCode).toUpperCase()}.${String(errorCode).trim().toUpperCase()}` : '';
  const kvmPreview = key
    ? {
        errorSystem: String(systemCode).toUpperCase(), errorCode: String(errorCode).trim().toUpperCase(), httpStatusCode: httpStatus, defaultLanguage,
        messages: Object.fromEntries((messages ?? []).filter((m) => m?.lang).map((m) => [m.lang, { reason: (m.reason ?? '').toUpperCase(), message: m.message ?? '' }])),
        returnActualCode,
        returnActualMessage,
        version: existing.data ? (existing.data.approved_version === existing.data.version ? existing.data.version + 1 : existing.data.version) : 1,
      }
    : null;
  const bytes = kvmPreview ? new TextEncoder().encode(JSON.stringify(kvmPreview)).length : 0;

  const save = async (andSubmit: boolean) => {
    const v: FormValues = await form.validateFields();
    const body = {
      ...(editing ? {} : { systemCode: v.systemCode, errorCode: v.errorCode }),
      httpStatus: v.httpStatus,
      defaultLanguage: v.defaultLanguage,
      messages: Object.fromEntries(v.messages.map((m) => [m.lang, { reason: m.reason.trim().toUpperCase(), message: m.message.trim() }])),
      returnActualCode: !!v.returnActualCode,
      returnActualMessage: !!v.returnActualMessage,
      proxies: v.proxies ?? [],
      tags: v.tags ?? [],
      apimTask: v.apimTask.trim(),
      notes: v.notes?.trim() || undefined,
    };
    setSaving(true);
    setServerErrors([]);
    try {
      let saved = editing ? await api.errors.update(id!, body) : await api.errors.create(body);
      if (andSubmit) saved = await api.errors.submit(saved.id);
      message.success(andSubmit ? `${saved.error_key} submitted for review` : `${saved.error_key} saved as draft`);
      qc.invalidateQueries({ queryKey: ['errors'] });
      qc.invalidateQueries({ queryKey: ['error', saved.id] });
      qc.invalidateQueries({ queryKey: ['error-facets'] });
      nav(`/errors/${saved.id}`);
    } catch (e) {
      const b = errorBody(e);
      const fieldErrors = b.details?.fieldErrors ? Object.entries(b.details.fieldErrors).map(([f, msgs]) => `${f}: ${(msgs as string[]).join(', ')}`) : [];
      setServerErrors([b.message, ...fieldErrors]);
    } finally {
      setSaving(false);
    }
  };

  if (editing && existing.isLoading) return <ListSkeleton rows={5} />;
  const locked = existing.data && ['SUBMITTED', 'DEPRECATED'].includes(existing.data.status);
  const activeSystems = (systems.data ?? []).filter((s) => s.active);

  return (
    <>
      <PageHeader
        title={editing ? <Space size={10} wrap>Edit error <ErrorKey value={existing.data?.error_key} size="large" /></Space> : 'New error'}
        subtitle="Every change belongs to an APIM task, which is how the portal tracks what each task introduced or modified."
        extra={existing.data && <StatusTag status={existing.data.status} />}
      />
      <Flex vertical gap={16}>{locked && <Alert type="warning" showIcon message={`This error is ${existing.data!.status} and cannot be edited.`} />}
      {existing.data?.status === 'APPROVED' && (
        <Alert type="info" showIcon
          message={`Saving creates version ${existing.data.version + 1} as a draft. Approved version ${existing.data.approved_version} stays deployable until the new version is approved.`} />
      )}
      {serverErrors.length > 0 && <Alert type="error" showIcon message={serverErrors[0]} description={serverErrors.slice(1).map((s) => <div key={s}>{s}</div>)} />}
      <Row gutter={16}>
        <Col xs={24} xl={15}>
          <Form form={form} layout="vertical" disabled={!!locked}
            initialValues={{ defaultLanguage: 'en', httpStatus: 400, messages: [{ lang: 'en', reason: '', message: '' }], returnActualCode: false, returnActualMessage: false, proxies: [], tags: [] }}>
            <Card size="small" title="Key" style={{ marginBottom: 16 }}>
              <Row gutter={12}>
                <Col xs={24} sm={10}>
                  <Form.Item name="systemCode" label="Error system" rules={[{ required: true }]}
                    extra={!editing && <Link to="/error-systems">Manage error systems</Link>}>
                    <Select disabled={editing} showSearch placeholder="Select a system"
                      options={activeSystems.map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` }))} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={8}>
                  <Form.Item name="errorCode" label="Error code" rules={[{ required: true }, { pattern: /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, message: 'Letters, digits, _ or -' }]}
                    extra="Use DEFAULT for the system's default error" normalize={(v: string) => v?.toUpperCase()}>
                    <Input disabled={editing} placeholder="E1001" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={6}>
                  <Form.Item label="KVM key">
                    <Space direction="vertical" size={0}>
                      {key ? <ErrorKey value={key} /> : <Typography.Text type="secondary">Pick a system and a code</Typography.Text>}
                      {!editing && check.keyExists && <Typography.Text type="danger">Already exists</Typography.Text>}
                      {!editing && key && check.key === key && !check.keyExists && <Typography.Text type="success">Available</Typography.Text>}
                    </Space>
                  </Form.Item>
                </Col>
              </Row>
              {!editing && check.keyExists && (
                <Alert type="error" showIcon message={<>Key {check.key} already exists ({check.existing?.status}). <Link to={`/errors/${check.existing?.id}`}>Open it</Link> – duplicates are not allowed.</>} />
              )}
            </Card>

            <Card size="small" title="Response" style={{ marginBottom: 16 }}>
              <Row gutter={12}>
                <Col xs={24} sm={10}>
                  <Form.Item name="httpStatus" label="HTTP status code" rules={[{ required: true }]}>
                    <Select showSearch options={HTTP_STATUSES} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={8}>
                  <Form.Item name="defaultLanguage" label="Default language" rules={[{ required: true }]} extra="Used when the caller's language is not available">
                    <Select options={(messages ?? []).filter((m) => m?.lang).map((m) => ({ value: m.lang, label: m.lang }))} />
                  </Form.Item>
                </Col>
              </Row>
              <Form.List name="messages" rules={[{ validator: async (_: unknown, v: unknown[]) => { if (!v?.length) throw new Error('Add at least one language'); } }]}>
                {(fields: any[], { add, remove }: any) => (
                  <>
                    {fields.map(({ key, ...f }: any) => ( // key goes on the Row; React refuses a spread "key"
                      <Row gutter={8} key={key} align="top">
                        <Col xs={24} sm={5}>
                          <Form.Item {...f} name={[f.name, 'lang']} label={f.name === 0 ? 'Language' : undefined} rules={[{ required: true, message: 'Language' }]}>
                            <AutoComplete styles={POPUP_STYLES} options={LANGUAGES} placeholder="en" filterOption={(i: string, o: any) => o.value.startsWith(i.toLowerCase())} />
                          </Form.Item>
                        </Col>
                        <Col xs={24} sm={7}>
                          <Form.Item {...f} name={[f.name, 'reason']} label={f.name === 0 ? 'Error reason' : undefined}
                            rules={[{ required: true, message: 'Reason' }, { pattern: /^[A-Za-z0-9_]+$/, message: 'UPPER_SNAKE_CASE' }]} normalize={(v: string) => v?.toUpperCase()}>
                            <Input placeholder="PAYMENT_NOT_FOUND" />
                          </Form.Item>
                        </Col>
                        <Col xs={24} sm={11}>
                          <Form.Item {...f} name={[f.name, 'message']} label={f.name === 0 ? 'Error message (description)' : undefined} rules={[{ required: true, min: 3, max: 500 }]}>
                            <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} placeholder="The payment does not exist." />
                          </Form.Item>
                        </Col>
                        <Col xs={24} sm={1} style={{ paddingTop: f.name === 0 ? 30 : 0 }}>
                          {fields.length > 1 && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} />}
                        </Col>
                      </Row>
                    ))}
                    <Button icon={<PlusOutlined />} onClick={() => add({ lang: '', reason: reasons[0] ?? '', message: '' })}>Add language</Button>
                  </>
                )}
              </Form.List>

              <Divider orientation="left" orientationMargin={0} plain style={{ marginTop: 20, whiteSpace: 'normal' }}>Backend error details for the API consumer</Divider>
              <Row gutter={12}>
                <Col xs={24} sm={12}>
                  <Form.Item name="returnActualCode" label="Return actual error code" valuePropName="checked"
                    extra="On: the response's code is the error code the proxy passed to the shared flow (e.g. the backend's code), not the catalogue code.">
                    <Switch checkedChildren="Yes" unCheckedChildren="No" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="returnActualMessage" label="Return actual error description" valuePropName="checked"
                    extra="On: the response's message is the description the proxy passed (e.g. the backend's text) instead of the messages above. Without one, the messages above are used.">
                    <Switch checkedChildren="Yes" unCheckedChildren="No" />
                  </Form.Item>
                </Col>
              </Row>
              {returnActualMessage && (
                <Alert type="warning" showIcon
                  message="Backend descriptions are returned to API consumers as they are (up to 1000 characters). Only enable this when the backend's text is safe to show – no internal hosts, stack traces or personal data." />
              )}
            </Card>

            <Card size="small" title="Traceability" style={{ marginBottom: 16 }}>
              <Row gutter={12}>
                <Col xs={24} sm={8}>
                  <Form.Item name="apimTask" label="APIM task" rules={[{ required: true, message: 'Every change needs an APIM task' }, { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/, message: 'Task id such as APIM-1234' }]}
                    extra={editing ? 'Task for THIS change' : undefined}>
                    <AutoComplete styles={POPUP_STYLES} options={(facets.data?.tasks ?? []).map((t) => ({ value: t }))} placeholder="APIM-1234" filterOption />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={8}>
                  <Form.Item name="proxies" label="Proxies raising this error">
                    <Select mode="tags" tokenSeparators={[',', ' ']} options={(facets.data?.proxies ?? []).map((p) => ({ value: p }))} placeholder="payment-v1" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={8}>
                  <Form.Item name="tags" label="Tags">
                    <Select mode="tags" tokenSeparators={[',', ' ']} options={(facets.data?.tags ?? []).map((t) => ({ value: t }))} placeholder="payments" />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="notes" label="Notes (when is this error raised?)"><Input.TextArea rows={2} maxLength={1000} showCount /></Form.Item>
            </Card>
          </Form>
          <Space wrap style={{ marginBottom: 16 }}>
            <Button onClick={() => nav(-1)}>Cancel</Button>
            <Button loading={saving} disabled={!!locked || (!editing && check.keyExists) || bytes > MAX_BYTES} onClick={() => save(false)}>Save draft</Button>
            <Button type="primary" loading={saving} disabled={!!locked || (!editing && check.keyExists) || bytes > MAX_BYTES} onClick={() => save(true)}>Save & submit for review</Button>
          </Space>
        </Col>

        <Col xs={24} xl={9}>
          <Flex vertical gap={16}><Card size="small" title="Possible duplicates">
            {check.sameReason?.length > 0 && (
              <Alert type="warning" showIcon style={{ marginBottom: 8 }}
                message={`Same reason already used in ${systemCode}: ${check.sameReason.map((r: any) => `${r.error_key} (${r.reason})`).join(', ')}`} />
            )}
            {check.similar?.length ? (
              <List size="small" dataSource={check.similar}
                renderItem={(s: any) => (
                  <List.Item>
                    <List.Item.Meta
                      title={<Space size={6} wrap><Link to={`/errors/${s.id}`}><ErrorKey value={s.key} /></Link><Tag>{s.httpStatus}</Tag><StatusTag status={s.status} /></Space>}
                      description={<>{s.message} <Typography.Text type="secondary">({s.score}/{s.terms} words match)</Typography.Text></>} />
                  </List.Item>
                )} />
            ) : (
              <Typography.Text type="secondary">Type the error message – similar existing errors appear here.</Typography.Text>
            )}
          </Card>
          <Card size="small" title="KVM entry preview">
            {kvmPreview ? (
              <>
                <Typography.Text type="secondary">Key</Typography.Text> <ErrorKey value={key} />
                <CodeBlock>{JSON.stringify(kvmPreview, null, 2)}</CodeBlock>
                <Typography.Text type={bytes > MAX_BYTES ? 'danger' : 'secondary'}>{bytes} / {MAX_BYTES} bytes</Typography.Text>
              </>
            ) : (
              <Typography.Text type="secondary">Select a system and enter a code.</Typography.Text>
            )}
          </Card></Flex>
        </Col>
      </Row></Flex>
    </>
  );
}
