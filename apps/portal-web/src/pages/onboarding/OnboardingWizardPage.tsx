import { Alert, App, Button, Card, Col, Form, Input, Radio, Row, Select, Steps } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader } from '../../components/common';

const TYPES = [
  { value: 'PARTNER', label: 'Partner / B2B', desc: 'Server-to-server. mTLS (client certificate) + OAuth 2.0 client credentials.' },
  { value: 'EXTERNAL', label: 'External third party', desc: 'Server-to-server. mTLS + OAuth 2.0 client credentials.' },
  { value: 'BROWSER_APP', label: 'Web / mobile app', desc: 'HTTPS/TLS + OAuth 2.0 Authorization Code with PKCE; CORS origins & redirect URIs.' },
  { value: 'INTERNAL', label: 'Internal application', desc: 'HTTPS + API key or corporate JWT.' },
];

/** Self-service onboarding wizard: who you are → which APIs → security material → review. */
export default function OnboardingWizardPage() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [step, setStep] = useState(0);
  const [cert, setCert] = useState<{ fingerprint256: string; subject: string; validTo: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const products = useQuery({ queryKey: ['onboarding-products'], queryFn: api.onboarding.products });
  const type = Form.useWatch('consumerType', form);
  const external = type === 'PARTNER' || type === 'EXTERNAL';

  const STEP_FIELDS = [
    ['consumerType', 'orgName', ['contact', 'firstName'], ['contact', 'lastName'], ['contact', 'email'], 'appName'],
    ['requestedProducts', 'justification'],
    ['mtlsCertPem', 'callbackUrls', 'allowedOrigins', 'ipAllowlist'],
  ];

  const next = async () => {
    await form.validateFields(STEP_FIELDS[step] as any);
    if (step === 2 && external) {
      try {
        setCert(await api.onboarding.inspectCert(form.getFieldValue('mtlsCertPem')));
      } catch (e) {
        return message.error(errorBody(e).message);
      }
    }
    setStep(step + 1);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.onboarding.create(form.getFieldsValue(true));
      message.success('Request submitted for security approval');
      nav(`/onboarding/${r.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  // read for the review step only: before the <Form> is on the page the form has no fields (antd warns)
  const v = step === 3 ? form.getFieldsValue(true) : {};
  return (
    <>
      <PageHeader title="Onboard a consumer" subtitle="Credentials are provisioned automatically after security approval" />
      <Card>
        <Steps current={step} items={[{ title: 'Consumer' }, { title: 'APIs' }, { title: 'Security' }, { title: 'Review' }]} style={{ marginBottom: 24 }} />
        <Form form={form} layout="vertical" preserve initialValues={{ environment: 'sandbox', requestedProducts: sp.get('products')?.split(',').filter(Boolean) ?? [] }}>
          <div style={{ display: step === 0 ? 'block' : 'none' }}>
            <Form.Item name="consumerType" label="Consumer type" rules={[{ required: true }]}>
              <Radio.Group>
                <Row gutter={[12, 12]}>
                  {TYPES.map((t) => <Col xs={24} sm={12} key={t.value}><Radio value={t.value}><b>{t.label}</b><div style={{ fontSize: 12, color: 'var(--muted, #5f6368)' }}>{t.desc}</div></Radio></Col>)}
                </Row>
              </Radio.Group>
            </Form.Item>
            <Row gutter={16}>
              <Col xs={24} sm={12}><Form.Item name="orgName" label="Organisation" rules={[{ required: true }]}><Input /></Form.Item></Col>
              <Col xs={24} sm={12}><Form.Item name="appName" label="Application name" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'lowercase kebab-case' }]}><Input placeholder="partner-inc-orders" /></Form.Item></Col>
              <Col xs={24} sm={8}><Form.Item name={['contact', 'firstName']} label="Contact first name" rules={[{ required: true }]}><Input /></Form.Item></Col>
              <Col xs={24} sm={8}><Form.Item name={['contact', 'lastName']} label="Contact last name" rules={[{ required: true }]}><Input /></Form.Item></Col>
              <Col xs={24} sm={8}><Form.Item name={['contact', 'email']} label="Contact email" rules={[{ required: true, type: 'email' }]}><Input /></Form.Item></Col>
            </Row>
          </div>
          <div style={{ display: step === 1 ? 'block' : 'none' }}>
            <Form.Item name="requestedProducts" label="Which APIs do you need access to?" rules={[{ required: true }]}>
              <Select mode="multiple" loading={products.isLoading} options={products.data?.map((p) => ({ value: p.name, label: `${p.title} v${p.version} (${p.name})${p.lifecycle_status === 'DEPRECATED' ? ` – deprecated, switched off ${p.sunset_date}` : ''}` }))} />
            </Form.Item>
            <Form.Item name="environment" label="Environment"><Radio.Group options={[{ value: 'sandbox', label: 'Sandbox (testing)' }, { value: 'dev', label: 'Development' }]} /></Form.Item>
            <Form.Item name="justification" label="Business justification" rules={[{ required: true, min: 10 }]}><Input.TextArea rows={3} /></Form.Item>
          </div>
          <div style={{ display: step === 2 ? 'block' : 'none' }}>
            {external && (
              <>
                <Alert showIcon type="info" style={{ marginBottom: 12 }} message="Paste your client certificate (PEM, public part only – never the private key). It is added to the gateway trust store and bound to your OAuth credentials." />
                <Form.Item name="mtlsCertPem" label="Client certificate (PEM)" rules={[{ required: external, message: 'Required for mTLS' }, { pattern: /BEGIN CERTIFICATE/, message: 'Must be a PEM certificate' }]}>
                  <Input.TextArea rows={8} placeholder="-----BEGIN CERTIFICATE-----" style={{ fontFamily: 'monospace' }} />
                </Form.Item>
              </>
            )}
            {type === 'BROWSER_APP' && (
              <>
                <Form.Item name="callbackUrls" label="Redirect URIs (https)" rules={[{ required: true }]}><Select mode="tags" /></Form.Item>
                <Form.Item name="allowedOrigins" label="Allowed web origins (CORS)" rules={[{ required: true }]}><Select mode="tags" /></Form.Item>
              </>
            )}
            <Form.Item name="ipAllowlist" label="Source IP ranges (optional, CIDR)"><Select mode="tags" /></Form.Item>
          </div>
          {step === 3 && (
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Consumer">{v.orgName} ({v.consumerType})</Descriptions.Item>
              <Descriptions.Item label="Contact">{v.contact?.firstName} {v.contact?.lastName} – {v.contact?.email}</Descriptions.Item>
              <Descriptions.Item label="App">{v.appName}</Descriptions.Item>
              <Descriptions.Item label="APIs">{v.requestedProducts?.join(', ')}</Descriptions.Item>
              <Descriptions.Item label="Environment">{v.environment}</Descriptions.Item>
              <Descriptions.Item label="Security">
                {external ? 'mTLS + OAuth 2.0 client credentials' : type === 'BROWSER_APP' ? 'OAuth 2.0 Authorization Code + PKCE' : 'API key / JWT'}
              </Descriptions.Item>
              {cert && <Descriptions.Item label="Certificate">{cert.subject}<br />SHA-256 {cert.fingerprint256}<br />valid to {cert.validTo}</Descriptions.Item>}
            </Descriptions>
          )}
        </Form>
        <div style={{ marginTop: 24, display: 'flex', gap: 8 }}>
          {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
          {step < 3 && <Button type="primary" onClick={next}>Next</Button>}
          {step === 3 && <Button type="primary" loading={busy} onClick={submit}>Submit request</Button>}
        </div>
      </Card>
    </>
  );
}
