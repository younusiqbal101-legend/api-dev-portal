import {
  Alert, App, Button, Card, Col, Divider, Form, Input, InputNumber, List, Radio, Row, Select, Space, Spin, Switch, Table, Tabs, Tag, Typography,
} from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { ConsumerTypeTag, PageHeader } from '../../components/common';

const TIME_UNITS = ['minute', 'hour', 'day', 'month'].map((v) => ({ value: v, label: v }));
/** F6: credentials each backend authentication mode needs (patterns.standard.ts NEEDED_CREDENTIALS) */
const NEEDED_CREDENTIALS = { OAUTH2_CC: ['clientId', 'clientSecret'], BASIC: ['username', 'password'], API_KEY: ['apiKey'] } as const;
const AUTH_TYPES = [
  { value: 'OAUTH2_CC', label: 'OAuth 2.0 client credentials (external / partner)' },
  { value: 'API_KEY', label: 'API key (internal)' },
  { value: 'JWT', label: 'JWT from corporate IdP (internal)' },
  { value: 'OAUTH2_AUTHCODE_JWT', label: 'OAuth 2.0 auth code + PKCE → JWT (browser / mobile apps)' },
  { value: 'GOOGLE_ID_TOKEN', label: 'Google ID token (GCP workloads – system-gcp profile only)' },
];
/** path parameters of an OpenAPI path template, e.g. /accounts/{accountId} → accountId */
const pathParams = (p?: string) => [...String(p ?? '').matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
/**
 * Policy = the portal generates the policy in the proxy. Framework = the proxy calls the platform shared flow, which reads
 * these settings from a KVM the portal writes. When the framework is not allowed only that option is disabled (Policy stays
 * selectable) and the reason is shown; the server enforces the same rules (devRequest.schema.ts).
 */
function ImplementedBy({ name, sharedFlow, blockedReason }: { name: string; sharedFlow: string; blockedReason?: string }) {
  return (
    <Form.Item name={['frameworks', name]} label="Implemented by" initialValue={false} extra={blockedReason}>
      <Radio.Group optionType="button"
        options={[{ value: false, label: 'Policy' }, { value: true, label: `Framework (${sharedFlow})`, disabled: !!blockedReason }]} />
    </Form.Item>
  );
}

// platform shared flows deployed by `npm run bootstrap:apim`; other names can be typed but must already exist in Apigee
// sf-logging-v1 is no longer offered: F5 applies logging to every proxy through the Post-proxy flow hook
const PLATFORM_SHARED_FLOWS = ['sf-mtls-cert-binding-v1'].map((v) => ({ value: v, label: v }));
const tags = { mode: 'tags' as const, tokenSeparators: [',', ' '], open: false };

const SPIKE_RULE = { pattern: /^[1-9]\d{0,6}(ps|pm)$/, message: 'e.g. 50ps or 600pm' };

/** F4: a quota (limit / interval / unit) and a spike arrest rate under one form path, e.g. ['traffic', 'proxyLimits', 'default'] */
function LimitInput({ name }: { name: (string | number)[] }) {
  return (
    <Space.Compact>
      <Form.Item noStyle name={[...name, 'quota', 'limit']}><InputNumber min={1} placeholder="quota" style={{ width: 110 }} /></Form.Item>
      <Form.Item noStyle name={[...name, 'quota', 'interval']} initialValue={1}><InputNumber min={1} style={{ width: 56 }} /></Form.Item>
      <Form.Item noStyle name={[...name, 'quota', 'timeUnit']} initialValue="minute"><Select options={TIME_UNITS} style={{ width: 96 }} /></Form.Item>
      <Form.Item noStyle name={[...name, 'spike']} rules={[SPIKE_RULE]}><Input placeholder="spike e.g. 20ps" style={{ width: 120 }} /></Form.Item>
    </Space.Compact>
  );
}

/**
 * Development request form: everything the developer must provide on top of the approved YAML.
 * Resources come from the spec; security defaults derive from the consumer type; server re-validates on submit.
 */
export default function DevRequestFormPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [issues, setIssues] = useState<{ path: string; message: string }[]>([]);
  const [hints, setHints] = useState<string[]>([]);
  const [busy, setBusy] = useState<string>();
  const req = useQuery({ queryKey: ['dev-request', id], queryFn: () => api.devRequests.get(id!) });
  const prefill = useQuery({ queryKey: ['dev-request-prefill', id], queryFn: () => api.devRequests.prefill(id!) });
  const consumerType = Form.useWatch('consumerType', form);
  const authType = Form.useWatch(['security', 'authType'], form);
  const backendAuth = Form.useWatch(['target', 'backendAuth'], form);
  const authFramework = Form.useWatch(['frameworks', 'auth'], form);
  const corsFramework = Form.useWatch(['frameworks', 'cors'], form);
  const corsEnabled = Form.useWatch(['cors', 'enabled'], form);
  const trafficFramework = Form.useWatch(['frameworks', 'traffic'], form);
  const spikeFramework = Form.useWatch(['frameworks', 'spikeArrest'], form);
  const quotaFramework = Form.useWatch(['frameworks', 'quota'], form);
  const tiers = useQuery({ queryKey: ['traffic-tiers', false], queryFn: () => api.traffic.tiers() });
  // target endpoint per resource: the default target and the additional target servers a resource can choose
  const defaultTarget: { serverName?: string; host?: string; port?: number; basePath?: string; connectTimeoutMs?: number; ioTimeoutMs?: number } | undefined = Form.useWatch('target', form);
  const extraServers: { serverName?: string; host?: string; port?: number }[] | undefined = Form.useWatch('targetServers', form);
  const allServers = [defaultTarget ?? {}, ...(extraServers ?? [])].filter((t) => t?.serverName) as { serverName: string; host?: string; port?: number }[];
  const serverOptions = allServers.map((t, i) => ({ value: t.serverName, label: `${t.serverName}${i === 0 ? ' (default)' : ''}` }));
  const backendPreview = (serverName?: string, path?: string, resourcePath?: string) => {
    const t = allServers.find((x) => x.serverName === serverName);
    return t?.host ? `https://${t.host}${t.port && t.port !== 443 ? `:${t.port}` : ''}${(path ?? '/').replace(/\/$/, '')}${resourcePath ?? ''}` : '';
  };
  // renaming a target server keeps the resources that point at it
  const serverNames = useRef<string[]>([]);
  useEffect(() => {
    const now = [defaultTarget?.serverName ?? '', ...(extraServers ?? []).map((t) => t?.serverName ?? '')];
    const before = serverNames.current;
    serverNames.current = now;
    if (before.length !== now.length) return;
    const renamed = new Map(before.map((b, i) => [b, now[i]]).filter(([b, n]) => b && n && b !== n) as [string, string][]);
    if (!renamed.size) return;
    const list: any[] = form.getFieldValue('resources') ?? [];
    form.setFieldValue('resources', list.map((r) => (r?.target?.serverName && renamed.has(r.target.serverName) ? { ...r, target: { ...r.target, serverName: renamed.get(r.target.serverName) } } : r)));
  }, [defaultTarget?.serverName, extraServers, form]);
  const mtlsRequired = Form.useWatch(['security', 'mtlsRequired'], form);
  // F6: catalogue patterns
  const resources: { operationId: string; verb: string; enabled?: boolean }[] | undefined = Form.useWatch('resources', form);
  // preserve: the pattern's value even while its fields are not on screen (switch off) – otherwise the switch showed "Off"
  // while the form still held a backend authentication and sent it on submit
  const targetAuth: { mode?: string } | undefined = Form.useWatch(['patterns', 'targetAuth'], { form, preserve: true });
  const taMode: 'OAUTH2_CC' | 'BASIC' | 'API_KEY' | undefined = Form.useWatch(['patterns', 'targetAuth', 'mode'], { form, preserve: true });
  const targetAuthOn = !!targetAuth?.mode;
  const opsOf = (verb: string) => (resources ?? []).filter((r) => r.enabled !== false && r.verb?.toUpperCase() === verb).map((r) => ({ value: r.operationId, label: r.operationId }));
  /** one credential row per key the mode needs; an existing Secret Manager reference is kept */
  const setTargetAuthMode = (mode?: 'OAUTH2_CC' | 'BASIC' | 'API_KEY') => {
    if (!mode) return form.setFieldValue(['patterns', 'targetAuth'], undefined);
    const old: { key: string; secretRef?: string }[] = form.getFieldValue(['patterns', 'targetAuth', 'credentials']) ?? [];
    form.setFieldValue(['patterns', 'targetAuth'], {
      ...(form.getFieldValue(['patterns', 'targetAuth']) ?? {}),
      mode,
      credentials: NEEDED_CREDENTIALS[mode].map((key) => ({ key, value: '', ...(old.find((o) => o.key === key)?.secretRef ? { secretRef: old.find((o) => o.key === key)!.secretRef } : {}) })),
    });
  };
  const scopes: string[] | undefined = Form.useWatch(['security', 'scopes'], form);
  // F2: security profiles (the baseline authenticates; the profile fixes mechanism, mTLS and CORS rule)
  const profile: string | undefined = Form.useWatch(['security', 'profile'], form);
  const secOptions = useQuery({ queryKey: ['sec-options', consumerType], queryFn: () => api.security.options(consumerType), enabled: !!consumerType });
  const profileOpt = secOptions.data?.profiles.find((p) => p.name === profile);
  const applyProfile = (name?: string) => {
    const o = secOptions.data?.profiles.find((p) => p.name === name);
    if (!o) return;
    form.setFieldValue(['security', 'authType'], o.authType);
    form.setFieldValue(['security', 'mtlsRequired'], o.mtls);
    form.setFieldValue(['security', 'certBinding'], o.certBinding);
    form.setFieldValue(['frameworks', 'auth'], false);
    if (o.cors === 'forbidden') form.setFieldValue(['cors', 'enabled'], false);
    if (o.cors === 'required') form.setFieldValue(['cors', 'enabled'], true);
    if (!o.scopes) form.setFieldValue(['security', 'scopes'], []);
    if (o.audience === 'none') form.setFieldValue(['security', 'audience'], undefined);
    if (!o.serviceAccounts) form.setFieldValue(['security', 'serviceAccounts'], []);
  };

  // same rules as the server; a framework that becomes not allowed falls back to Policy
  const keyOrOAuth = ['API_KEY', 'OAUTH2_CC'].includes(authType);
  const authBlocked =
    profile ? 'With a security profile the baseline authenticates (sf-security-baseline-v1).'
    : consumerType === 'EXTERNAL' || consumerType === 'PARTNER' ? 'External/partner APIs must use the portal policy (mTLS certificate binding).'
    : !keyOrOAuth ? 'SF-AUTH supports API key and OAuth client credentials only.'
    : mtlsRequired ? 'mTLS APIs must use the portal policy (certificate binding).'
    : authType === 'OAUTH2_CC' && scopes?.length ? 'SF-AUTH does not check OAuth scopes; remove the scopes to use it.'
    : undefined;
  // F4: the traffic framework counts per client_id and replaces the proxy-level spike arrest / quota (frameworks too)
  const trafficBlocked = !keyOrOAuth ? 'sf-traffic-policy-v1 counts per consumer: it needs API key or OAuth client credentials.' : undefined;
  const replacedByTraffic = trafficFramework ? 'Replaced by the traffic framework (sf-traffic-policy-v1).' : undefined;
  const corsBlocked = !corsEnabled ? 'Enable CORS first.' : !keyOrOAuth ? 'SF-CORS needs API key or OAuth client credentials (it looks up the calling app).' : undefined;
  useEffect(() => {
    if (authBlocked && authFramework) form.setFieldValue(['frameworks', 'auth'], false);
    if (corsBlocked && corsFramework) form.setFieldValue(['frameworks', 'cors'], false);
    if (trafficBlocked && trafficFramework) form.setFieldValue(['frameworks', 'traffic'], false);
    if (trafficFramework && spikeFramework) form.setFieldValue(['frameworks', 'spikeArrest'], false);
    if (trafficFramework && quotaFramework) form.setFieldValue(['frameworks', 'quota'], false);
  }, [authBlocked, corsBlocked, trafficBlocked, authFramework, corsFramework, trafficFramework, spikeFramework, quotaFramework, form]);

  /** picking a tier copies its allowance into the product quota and the product spike rate */
  const applyTier = (code?: string) => {
    const t = tiers.data?.find((x) => x.code === code);
    if (!t) return;
    form.setFieldValue(['traffic', 'quota'], { limit: t.quota_limit, interval: t.quota_interval, timeUnit: t.quota_unit });
    if (t.spike) form.setFieldValue(['traffic', 'productSpike'], t.spike);
  };

  useEffect(() => {
    if (!prefill.data) return;
    form.setFieldsValue(prefill.data);
    // every resource asks for its target endpoint: requests saved before start on the default target
    const t = form.getFieldValue('target');
    const list: any[] = form.getFieldValue('resources') ?? [];
    if (t?.serverName && list.some((r) => !r?.target?.serverName))
      form.setFieldValue('resources', list.map((r) => (r?.target?.serverName ? r : { ...r, target: { serverName: t.serverName, path: t.basePath ?? '/' } })));
  }, [prefill.data, form]);

  // F2: a new request gets the default profile of its consumer type, when the baseline is live in dev
  useEffect(() => {
    const o = secOptions.data;
    if (!o || req.data?.config || form.getFieldValue(['security', 'profile']) || !o.defaultProfile) return;
    if (o.profiles.find((p) => p.name === o.defaultProfile)?.available) {
      form.setFieldValue(['security', 'profile'], o.defaultProfile);
      applyProfile(o.defaultProfile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secOptions.data, req.data, form]);

  if (req.isLoading || prefill.isLoading) return <Spin />;
  const external = consumerType === 'EXTERNAL' || consumerType === 'PARTNER';

  const action = async (kind: 'save' | 'validate' | 'submit') => {
    const cfg = structuredClone(form.getFieldsValue(true)); // a copy: getFieldsValue(true) is the form's own store
    // backend authentication pattern switched off: the request uses Target & KVM → Backend authentication only
    if (cfg.patterns && !cfg.patterns.targetAuth?.mode) delete cfg.patterns.targetAuth;
    setBusy(kind);
    try {
      if (kind === 'save') {
        await api.devRequests.save(id!, cfg);
        message.success('Draft saved');
      } else if (kind === 'validate') {
        const r = await api.devRequests.validate(id!, cfg);
        setIssues(r.issues);
        setHints(r.hints ?? []);
        r.valid ? message.success('All checks passed – ready to submit') : message.warning(`${r.issues.length} issue(s) found`);
      } else {
        await form.validateFields();
        await api.devRequests.submit(id!, cfg);
        message.success('Submitted to the development reviewer');
        nav(`/dev-requests/${id}`);
      }
    } catch (e: any) {
      if (e?.errorFields) return message.error('Please complete the highlighted fields');
      const b = errorBody(e);
      if (Array.isArray(b.details)) setIssues(b.details);
      message.error(b.message);
    } finally {
      setBusy(undefined);
    }
  };

  const tabs = [
    {
      key: 'general', label: 'General', children: (
        <Row gutter={16}>
          <Col span={12}><Form.Item name="proxyName" label="Proxy name" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'kebab-case' }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="basePath" label="Base path" rules={[{ required: true, pattern: /^\/[a-z0-9\-/]+\/v\d+$/, message: 'e.g. /customer-accounts/v1' }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="consumerType" label="Consumer type (from approved design)"><Select disabled options={['INTERNAL', 'EXTERNAL', 'PARTNER', 'BROWSER_APP'].map((v) => ({ value: v, label: v }))} /></Form.Item></Col>
          <Col span={24}><Form.Item name="description" label="Description"><Input.TextArea rows={2} /></Form.Item></Col>
        </Row>
      ),
    },
    {
      key: 'resources', label: 'Resources', children: (
        <Form.List name="resources">
          {(fields) => (
            <Table size="small" pagination={false} dataSource={fields} rowKey="key"
              columns={[
                { title: 'Enabled', width: 80, render: (_, f) => <Form.Item noStyle name={[f.name, 'enabled']} valuePropName="checked"><Switch size="small" /></Form.Item> },
                { title: 'Method', render: (_, f) => <Tag>{form.getFieldValue(['resources', f.name, 'verb'])}</Tag> },
                { title: 'Path (from YAML)', render: (_, f) => <code>{form.getFieldValue(['resources', f.name, 'path'])}</code> },
                { title: 'Operation', render: (_, f) => form.getFieldValue(['resources', f.name, 'operationId']) },
                ...(trafficFramework ? [] : [{ title: 'Quota override (Policy mode)', render: (_: unknown, f: { name: number }) => (
                  <Space.Compact>
                    <Form.Item noStyle name={[f.name, 'quotaOverride', 'limit']}><InputNumber min={1} placeholder="limit" /></Form.Item>
                    <Form.Item noStyle name={[f.name, 'quotaOverride', 'interval']} initialValue={1}><InputNumber min={1} style={{ width: 60 }} /></Form.Item>
                    <Form.Item noStyle name={[f.name, 'quotaOverride', 'timeUnit']} initialValue="minute"><Select options={TIME_UNITS} style={{ width: 100 }} /></Form.Item>
                  </Space.Compact>
                ) }]),
                { title: 'Target endpoint', render: (_: unknown, f: { name: number }) => {
                  const t = form.getFieldValue(['resources', f.name, 'target']);
                  return t?.serverName ? <code>{t.serverName}{t.path}</code> : <Typography.Text type="secondary">set in Target & KVM</Typography.Text>;
                } },
                { title: 'Mediation notes', render: (_, f) => <Form.Item noStyle name={[f.name, 'mediationNotes']}><Input placeholder="transformations, mapping…" /></Form.Item> },
                ...(profileOpt?.scopes ? [{
                  title: 'Object check (F2): token claim = path parameter',
                  render: (_: unknown, f: { name: number }) => {
                    const params = pathParams(form.getFieldValue(['resources', f.name, 'path']));
                    return params.length ? (
                      <Space.Compact>
                        <Form.Item noStyle name={[f.name, 'claimMatch', 'claim']}><Input placeholder="claim, e.g. account_id" style={{ width: 160 }} /></Form.Item>
                        <Form.Item noStyle name={[f.name, 'claimMatch', 'param']}><Select allowClear placeholder="parameter" style={{ width: 140 }} options={params.map((x) => ({ value: x, label: `{${x}}` }))} /></Form.Item>
                      </Space.Compact>
                    ) : <Typography.Text type="secondary">no path parameter</Typography.Text>;
                  },
                }] : []),
              ]} />
          )}
        </Form.List>
      ),
    },
    {
      key: 'security', label: 'Security', children: (
        <Row gutter={16}>
          {external && <Col span={24}><Alert showIcon type="info" style={{ marginBottom: 16 }} message="External / partner consumers: mTLS + OAuth 2.0 client credentials are mandatory (security guideline §2.3)." /></Col>}
          {consumerType === 'BROWSER_APP' && <Col span={24}><Alert showIcon type="info" style={{ marginBottom: 16 }} message="Browser / mobile apps: HTTPS + OAuth 2.0 Authorization Code with PKCE; the proxy validates the IdP JWT. CORS with explicit origins is required." /></Col>}
          <Col span={24}>
            <Card size="small" title="Security profile (F2)" style={{ marginBottom: 16 }}>
              {secOptions.data && !secOptions.data.baselineReady && (
                <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={`The security baseline is not deployed to ${secOptions.data.environment} yet: profiles can be chosen once Security / OPS has deployed it (Security → Deployments). Until then the proxy authenticates itself.`} />
              )}
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name={['security', 'profile']} label="Profile" extra={profileOpt ? profileOpt.mechanisms : 'No profile: the proxy contains its own authentication (legacy). New APIs should use a profile.'}>
                    <Select allowClear placeholder="No profile (legacy)" onChange={(v) => applyProfile(v)}
                      options={(secOptions.data?.profiles ?? []).map((p) => ({ value: p.name, disabled: !p.available, label: <>{p.name} – {p.title}{!p.available && <Typography.Text type="secondary"> (not available in {secOptions.data?.environment})</Typography.Text>}{p.name === secOptions.data?.defaultProfile && <Tag style={{ marginLeft: 8 }}>default</Tag>}</> }))} />
                  </Form.Item>
                </Col>
                {profileOpt && profileOpt.audience !== 'none' && (
                  <Col span={12}>
                    <Form.Item name={['security', 'audience']} label="Audience (aud) of this API" rules={[{ required: profileOpt.audience === 'required', message: 'The profile needs the audience' }]}
                      extra="The value the IdP (or Google) puts into the token's aud claim for this API.">
                      <Input placeholder={profileOpt.name === 'system-gcp' ? 'https://orders.example.com' : 'api://orders'} />
                    </Form.Item>
                  </Col>
                )}
                {profileOpt?.serviceAccounts && (
                  <Col span={24}>
                    <Form.Item name={['security', 'serviceAccounts']} label="Service accounts allowed to call" rules={[{ required: true, type: 'array', min: 1 }]}>
                      <Select {...tags} placeholder="orders-job@my-project.iam.gserviceaccount.com" />
                    </Form.Item>
                  </Col>
                )}
              </Row>
              {profileOpt && (
                <Typography.Text type="secondary">
                  Fixed by the profile: {profileOpt.authType}{profileOpt.mtls ? ', mTLS + certificate binding' : ''}, CORS {profileOpt.cors}, payload ≤ {profileOpt.maxPayloadKb} KB.
                  The proxy gets no authentication policy of its own; issuer / JWKS come from the profile per environment.
                </Typography.Text>
              )}
            </Card>
          </Col>
          <Col span={12}><Form.Item name={['security', 'authType']} label="Authentication / authorization" rules={[{ required: true }]}><Select disabled={!!profile} options={AUTH_TYPES.filter((a) => a.value !== 'GOOGLE_ID_TOKEN' || profile === 'system-gcp')} /></Form.Item></Col>
          <Col span={6}><Form.Item name={['security', 'mtlsRequired']} label="Northbound mTLS" valuePropName="checked"><Switch disabled={external || !!profile} /></Form.Item></Col>
          <Col span={6}><Form.Item name={['security', 'certBinding']} label="Bind token to client cert" valuePropName="checked"><Switch disabled={!!profile} /></Form.Item></Col>
          <Col span={12}><ImplementedBy name="auth" sharedFlow="SF-AUTH" blockedReason={authBlocked} /></Col>
          {authFramework && <Col span={12}><Alert showIcon type="info" message="Consumers send the API key in the apikey header (not x-api-key). Allowed methods and paths are written to the AuthorizationProxyConfig KVM. OAuth scopes are not checked by SF-AUTH." /></Col>}
          <Col span={24}>
            <Form.Item name={['security', 'scopes']} label={profile ? 'API-wide scopes (every operation)' : 'Required OAuth scopes'}
              extra={profileOpt?.scopes ? 'Scopes per operation come from the security of each operation in the approved YAML and are checked by sf-authz-claim-match-v1.' : undefined}>
              <Select {...tags} disabled={!!profileOpt && !profileOpt.scopes} />
            </Form.Item>
          </Col>
          {!profile && (authType === 'JWT' || authType === 'OAUTH2_AUTHCODE_JWT') && (
            <>
              <Col span={8}><Form.Item name={['security', 'jwt', 'issuer']} label="JWT issuer" rules={[{ required: true, type: 'url' }]}><Input /></Form.Item></Col>
              <Col span={8}><Form.Item name={['security', 'jwt', 'audience']} label="Audience" rules={[{ required: true }]}><Input /></Form.Item></Col>
              <Col span={8}><Form.Item name={['security', 'jwt', 'jwksUri']} label="JWKS URI" rules={[{ required: true, type: 'url' }]}><Input /></Form.Item></Col>
            </>
          )}
          <Divider orientation="left">IP allowlist</Divider>
          <Col span={4}><Form.Item name={['ipAllowlist', 'enabled']} label="Enabled" valuePropName="checked"><Switch /></Form.Item></Col>
          <Col span={20}><Form.Item name={['ipAllowlist', 'cidrs']} label="Allowed CIDRs"><Select {...tags} placeholder="203.0.113.0/24" /></Form.Item></Col>
          <Divider orientation="left">CORS</Divider>
          <Col span={4}><Form.Item name={['cors', 'enabled']} label="Enabled" valuePropName="checked"><Switch /></Form.Item></Col>
          <Col span={20}><ImplementedBy name="cors" sharedFlow="SF-CORS" blockedReason={corsBlocked} /></Col>
          <Col span={10}><Form.Item name={['cors', 'allowOrigins']} label="Allowed origins (no *)"><Select {...tags} /></Form.Item></Col>
          <Col span={10}><Form.Item name={['cors', 'allowMethods']} label="Allowed methods"><Select {...tags} /></Form.Item></Col>
          <Col span={10}><Form.Item name={['cors', 'allowHeaders']} label="Allowed headers"><Select {...tags} /></Form.Item></Col>
        </Row>
      ),
    },
    {
      key: 'traffic', label: 'Traffic & protection', children: (
        <Row gutter={16}>
          <Col span={24}><Alert showIcon type="info" style={{ marginBottom: 16 }} message="Framework = the proxy calls the platform shared flow instead of a generated policy; the values below are written to the framework's KVM for this API." /></Col>
          <Col span={24}>
            <Form.Item name={['frameworks', 'traffic']} label="Traffic & consumption framework (F4)" initialValue={false}
              extra={trafficBlocked ?? (trafficFramework
                ? 'Each operation calls sf-traffic-policy-v1: product, proxy and operation limits per consumer, managed under Traffic & consumption (proxy defaults need architect approval after G2).'
                : 'Policy = one SpikeArrest and one Quota for the whole proxy, the same for every consumer.')}>
              <Radio.Group optionType="button"
                options={[{ value: false, label: 'Policy (proxy-wide)' }, { value: true, label: 'Framework (sf-traffic-policy-v1)', disabled: !!trafficBlocked }]} />
            </Form.Item>
          </Col>
          <Col span={6}><ImplementedBy name="spikeArrest" sharedFlow="SF-FW-Spike-Arrest" blockedReason={replacedByTraffic} /></Col>
          <Col span={18}><ImplementedBy name="quota" sharedFlow="SF-FW-Quota" blockedReason={replacedByTraffic} /></Col>
          {trafficFramework && (
            <>
              <Col span={8}><Form.Item name={['traffic', 'tier']} label="Tier" extra="Sets the product quota and spike rate below (Traffic & consumption → Tiers)">
                <Select allowClear loading={tiers.isLoading} onChange={applyTier}
                  options={(tiers.data ?? []).map((t) => ({ value: t.code, label: `${t.name} (${t.code}) – ${t.quota_limit.toLocaleString('en-US')} / ${t.quota_unit}${t.spike ? `, ${t.spike}` : ''}` }))} />
              </Form.Item></Col>
              <Col span={6}><Form.Item name={['traffic', 'productSpike']} label="Product spike rate" rules={[{ pattern: /^[1-9]\d{0,6}(ps|pm)$/, message: 'e.g. 50ps' }]}><Input placeholder="e.g. 50ps" /></Form.Item></Col>
              <Col span={10} />
            </>
          )}
          {trafficFramework && (
            <Col span={24}>
              <Card size="small" title="Proxy and resource limits per consumer (F4)" style={{ marginBottom: 16 }}
                extra={<Link to="/traffic" target="_blank">Traffic & consumption</Link>}>
                <Typography.Paragraph type="secondary">
                  Every consumer gets these limits (counter per client_id). All levels apply together – product, proxy, resource – and the first exhausted
                  limit returns 429. The ceiling is the highest value a consumer override may get. At approval (G2) they become this proxy's draft limits;
                  the architect approves them under Traffic & consumption before they are deployed to the traffic-limits KVM. Leave a level empty when it
                  needs no limit of its own. Operations marked <code>x-traffic-class: heavy</code> in the YAML need a resource quota.
                </Typography.Paragraph>
                <Row gutter={16}>
                  <Col span={12}><Form.Item label="Proxy default (quota / interval / unit · spike)"><LimitInput name={['traffic', 'proxyLimits', 'default']} /></Form.Item></Col>
                  <Col span={12}><Form.Item label="Proxy ceiling"><LimitInput name={['traffic', 'proxyLimits', 'ceiling']} /></Form.Item></Col>
                </Row>
                <Form.List name="resources">
                  {(fields) => (
                    <Table size="small" pagination={false} dataSource={fields} rowKey="key"
                      columns={[
                        { title: 'Resource', render: (_, f) => <><Tag>{form.getFieldValue(['resources', f.name, 'verb'])}</Tag><code>{form.getFieldValue(['resources', f.name, 'path'])}</code></> },
                        { title: 'Resource default (quota · spike)', render: (_, f) => <LimitInput name={[f.name, 'limits', 'default']} /> },
                        { title: 'Resource ceiling', render: (_, f) => <LimitInput name={[f.name, 'limits', 'ceiling']} /> },
                      ]} />
                  )}
                </Form.List>
              </Card>
            </Col>
          )}
          <Col span={6}><Form.Item name={['traffic', 'spikeArrest']} label={trafficFramework ? 'Backend protection (all consumers)' : 'Spike arrest'}
            tooltip={trafficFramework ? 'All consumers together: the rate the backend can take (backend.spike of the proxy limits; also the FlowCallout fallback)' : undefined}
            rules={[{ required: true, pattern: /^\d+(ps|pm)$/, message: 'e.g. 30ps' }]}><Input /></Form.Item></Col>
          <Col span={6}><Form.Item name={['traffic', 'quota', 'limit']} label={trafficFramework ? 'Product quota' : 'Quota limit'} rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name={['traffic', 'quota', 'interval']} label="Interval"><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name={['traffic', 'quota', 'timeUnit']} label="Time unit"><Select options={TIME_UNITS} /></Form.Item></Col>
          <Col span={8}><Form.Item name={['threatProtection', 'json']} label="JSON threat protection" valuePropName="checked"><Switch /></Form.Item></Col>
          <Col span={8}><Form.Item name={['threatProtection', 'oasValidation']} label="Validate requests against OAS" valuePropName="checked"><Switch /></Form.Item></Col>
          <Col span={8}><Form.Item name={['threatProtection', 'maxPayloadKb']} label="Max payload (KB)"><InputNumber min={1} /></Form.Item></Col>
        </Row>
      ),
    },
    {
      key: 'target', label: 'Target & KVM', children: (
        <>
          <Alert showIcon type="info" style={{ marginBottom: 16 }}
            message="Every resource gets a dedicated target endpoint in the proxy, and a routing rule (same path and method as the resource) sends its calls there. Declare the backends (target servers) below and choose the target server and path of each resource." />
          <Divider orientation="left">Default target</Divider>
          <Row gutter={16}>
            <Col span={8}><Form.Item name={['target', 'serverName']} label="Target server name" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={4}><Form.Item name={['target', 'isNew']} label="Create new" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col span={8}><Form.Item name={['target', 'host']} label="Host" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={4}><Form.Item name={['target', 'port']} label="Port"><InputNumber min={1} max={65535} /></Form.Item></Col>
            <Col span={8}><Form.Item name={['target', 'basePath']} label="Target base path"><Input /></Form.Item></Col>
            <Col span={4}><Form.Item name={['target', 'sslEnabled']} label="TLS" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col span={6}><Form.Item name={['target', 'connectTimeoutMs']} label="Connect timeout (ms)"><InputNumber min={100} /></Form.Item></Col>
            <Col span={6}><Form.Item name={['target', 'ioTimeoutMs']} label="IO timeout (ms)"><InputNumber min={100} /></Form.Item></Col>
            <Col span={8}><Form.Item name={['target', 'backendAuth']} label="Backend authentication">
              <Select options={['NONE', 'GOOGLE_ID_TOKEN', 'GOOGLE_ACCESS_TOKEN', 'BASIC_FROM_KVM', 'API_KEY_FROM_KVM'].map((v) => ({ value: v, label: v }))} />
            </Form.Item></Col>
            {backendAuth?.endsWith('_FROM_KVM') && <Col span={8}><Form.Item name={['target', 'backendAuthKvm']} label="KVM with backend credentials" rules={[{ required: true }]}><Input /></Form.Item></Col>}
            <Col span={24}><Typography.Text type="secondary">Southbound mTLS (optional – leave keystore empty to disable)</Typography.Text></Col>
            <Col span={8}><Form.Item name={['target', 'mtls', 'keystore']} label="Keystore"><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name={['target', 'mtls', 'keyAlias']} label="Key alias"><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name={['target', 'mtls', 'truststore']} label="Truststore"><Input /></Form.Item></Col>
            <Col span={24}><Typography.Text type="secondary">Backend authentication and the target shared flows apply to every target endpoint of the proxy. The default target is also the fallback route.</Typography.Text></Col>
          </Row>
          <Divider orientation="left">Additional target servers</Divider>
          <Form.List name="targetServers">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f) => (
                  <Card key={f.key} size="small" style={{ marginBottom: 8 }} extra={<Button size="small" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} />}>
                    <Row gutter={16}>
                      <Col span={7}><Form.Item name={[f.name, 'serverName']} label="Target server name" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'kebab-case' }]}><Input /></Form.Item></Col>
                      <Col span={3}><Form.Item name={[f.name, 'isNew']} label="Create new" valuePropName="checked" initialValue><Switch /></Form.Item></Col>
                      <Col span={8}><Form.Item name={[f.name, 'host']} label="Host" rules={[{ required: true }]}><Input /></Form.Item></Col>
                      <Col span={3}><Form.Item name={[f.name, 'port']} label="Port" initialValue={443}><InputNumber min={1} max={65535} /></Form.Item></Col>
                      <Col span={3}><Form.Item name={[f.name, 'sslEnabled']} label="TLS" valuePropName="checked" initialValue><Switch /></Form.Item></Col>
                      <Col span={8}><Form.Item name={[f.name, 'mtls', 'keystore']} label="mTLS keystore (optional)"><Input /></Form.Item></Col>
                      <Col span={8}><Form.Item name={[f.name, 'mtls', 'keyAlias']} label="Key alias"><Input /></Form.Item></Col>
                      <Col span={8}><Form.Item name={[f.name, 'mtls', 'truststore']} label="Truststore"><Input /></Form.Item></Col>
                    </Row>
                  </Card>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ isNew: true, port: 443, sslEnabled: true })}>Add target server</Button>
                <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                  A backend other than the default target. "Create new" = the portal creates the target server in each environment (targetservers/&lt;env&gt;/&lt;name&gt;.json and its pipeline); otherwise it must already exist.
                </Typography.Paragraph>
              </>
            )}
          </Form.List>
          <Divider orientation="left">Target endpoint per resource</Divider>
          <Form.List name="resources">
            {(fields) => (
              <Table size="small" pagination={false} dataSource={fields} rowKey="key"
                columns={[
                  { title: 'Resource', render: (_, f) => <><Tag>{form.getFieldValue(['resources', f.name, 'verb'])}</Tag><code>{form.getFieldValue(['resources', f.name, 'path'])}</code></> },
                  { title: 'Operation', render: (_, f) => form.getFieldValue(['resources', f.name, 'operationId']) },
                  { title: 'Target server', render: (_, f) => (
                    <Form.Item noStyle name={[f.name, 'target', 'serverName']} rules={[{ required: true, message: 'Choose the target server' }]}>
                      <Select options={serverOptions} style={{ width: 220 }} placeholder="target server" />
                    </Form.Item>
                  ) },
                  { title: 'Target path', render: (_, f) => (
                    <Form.Item noStyle name={[f.name, 'target', 'path']} rules={[{ required: true, pattern: /^\/[A-Za-z0-9._~\-/]*$/, message: 'e.g. /crm/api' }]}>
                      <Input placeholder="/crm/api" style={{ width: 160 }} />
                    </Form.Item>
                  ) },
                  { title: 'Timeouts (connect / IO ms, optional)', render: (_, f) => (
                    <Space.Compact>
                      <Form.Item noStyle name={[f.name, 'target', 'connectTimeoutMs']}><InputNumber min={100} placeholder={String(defaultTarget?.connectTimeoutMs ?? 5000)} style={{ width: 90 }} /></Form.Item>
                      <Form.Item noStyle name={[f.name, 'target', 'ioTimeoutMs']}><InputNumber min={100} placeholder={String(defaultTarget?.ioTimeoutMs ?? 30000)} style={{ width: 90 }} /></Form.Item>
                    </Space.Compact>
                  ) },
                  { title: 'Backend call', render: (_, f) => {
                    const t = form.getFieldValue(['resources', f.name, 'target']);
                    const url = backendPreview(t?.serverName, t?.path, form.getFieldValue(['resources', f.name, 'path']));
                    return url ? <Typography.Text code style={{ fontSize: 12 }}>{url}</Typography.Text> : '–';
                  } },
                ]} />
            )}
          </Form.List>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
            Apigee appends the resource path to the target path (e.g. target path <code>/crm/api</code> + <code>/customers/42</code>). Disabled resources get no target endpoint.
          </Typography.Paragraph>
          <Divider orientation="left">Key value maps</Divider>
          <Form.List name="kvms">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f) => (
                  <Card key={f.key} size="small" style={{ marginBottom: 8 }} extra={<Button size="small" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} />}>
                    <Space wrap>
                      <Form.Item name={[f.name, 'name']} label="KVM name" rules={[{ required: true }]}><Input /></Form.Item>
                      <Form.Item name={[f.name, 'isNew']} label="New KVM" valuePropName="checked" initialValue><Switch /></Form.Item>
                      <Form.Item name={[f.name, 'encrypted']} label="Encrypted" valuePropName="checked" initialValue><Switch /></Form.Item>
                    </Space>
                    <Form.List name={[f.name, 'entries']}>
                      {(entries, ops) => (
                        <>
                          {entries.map((e) => (
                            <Space key={e.key} align="baseline">
                              <Form.Item name={[e.name, 'key']} rules={[{ required: true }]}><Input placeholder="key" /></Form.Item>
                              <Form.Item name={[e.name, 'value']}><Input.Password placeholder="value" visibilityToggle /></Form.Item>
                              <Form.Item name={[e.name, 'secret']} valuePropName="checked"><Switch checkedChildren="secret" unCheckedChildren="plain" /></Form.Item>
                              <DeleteOutlined onClick={() => ops.remove(e.name)} />
                            </Space>
                          ))}
                          <Button size="small" icon={<PlusOutlined />} onClick={() => ops.add({ secret: false })}>Add entry</Button>
                        </>
                      )}
                    </Form.List>
                  </Card>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ isNew: true, encrypted: true, entries: [] })}>Add KVM</Button>
                <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>Secret values are moved to Secret Manager on submit and never stored in git or the portal database.</Typography.Paragraph>
              </>
            )}
          </Form.List>
          <Divider orientation="left">Property sets (F7)</Divider>
          <Form.List name="propertySets">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f) => (
                  <Card key={f.key} size="small" style={{ marginBottom: 8 }} extra={<Button size="small" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} />}>
                    <Form.Item name={[f.name, 'name']} label="Property set name" rules={[{ required: true }, { pattern: /^[A-Za-z][A-Za-z0-9_]{1,62}$/, message: 'Letters, digits and _' }]}><Input style={{ maxWidth: 320 }} /></Form.Item>
                    <Form.List name={[f.name, 'entries']}>
                      {(entries, ops) => (
                        <>
                          {entries.map((e) => (
                            <Space key={e.key} align="baseline">
                              <Form.Item name={[e.name, 'key']} rules={[{ required: true }]}><Input placeholder="key, e.g. timeout.ms" /></Form.Item>
                              <Form.Item name={[e.name, 'value']}><Input placeholder="value for dev (no secrets)" /></Form.Item>
                              <DeleteOutlined onClick={() => ops.remove(e.name)} />
                            </Space>
                          ))}
                          <Button size="small" icon={<PlusOutlined />} onClick={() => ops.add({ key: '', value: '' })}>Add key</Button>
                        </>
                      )}
                    </Form.List>
                  </Card>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ name: '', entries: [] })}>Add property set</Button>
                <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
                  Non-secret settings the proxy reads as <code>propertyset.&lt;name&gt;.&lt;key&gt;</code> (timeouts, feature switches). The values are for dev; the other environments get CHANGE-ME placeholders, filled in Configuration → API configuration. Secrets go in an encrypted KVM.
                </Typography.Paragraph>
              </>
            )}
          </Form.List>
        </>
      ),
    },
    {
      key: 'patterns', label: 'Patterns', children: (
        <>
          <Alert showIcon type="info" style={{ marginBottom: 16 }}
            message={<>Reuse approved patterns instead of writing policies: the generator inserts the FlowCallout with its parameters. Details in the <Link to="/patterns" target="_blank">pattern catalogue</Link>.</>} />
          <Card size="small" title="Backend authentication – sf-target-auth-v1" style={{ marginBottom: 16 }}
            extra={<Switch checked={targetAuthOn} onChange={(on) => setTargetAuthMode(on ? 'OAUTH2_CC' : undefined)} />}>
            {!targetAuthOn ? (
              <Typography.Text type="secondary">Off. Turn it on for OAuth client credentials (token cached), HTTP Basic or an API key to the backend. Google ID / access tokens stay under Target & KVM.</Typography.Text>
            ) : (
              <>
                {backendAuth && backendAuth !== 'NONE' && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={`Set Target & KVM → Backend authentication to NONE (now ${backendAuth}) – the pattern replaces it.`} />}
                <Row gutter={16}>
                  <Col span={8}><Form.Item name={['patterns', 'targetAuth', 'mode']} label="Mode">
                    <Select onChange={(m) => setTargetAuthMode(m)} options={[{ value: 'OAUTH2_CC', label: 'OAuth 2.0 client credentials' }, { value: 'BASIC', label: 'HTTP Basic' }, { value: 'API_KEY', label: 'API key header' }]} />
                  </Form.Item></Col>
                  {taMode === 'OAUTH2_CC' && <Col span={10}><Form.Item name={['patterns', 'targetAuth', 'tokenUrl']} label="Token URL" rules={[{ required: true, pattern: /^https:\/\/\S+$/, message: 'https URL' }]}><Input placeholder="https://idp.example.com/oauth/token" /></Form.Item></Col>}
                  {taMode === 'OAUTH2_CC' && <Col span={6}><Form.Item name={['patterns', 'targetAuth', 'scope']} label="Scope (optional)"><Input /></Form.Item></Col>}
                  {taMode === 'API_KEY' && <Col span={8}><Form.Item name={['patterns', 'targetAuth', 'header']} label="Header name" initialValue="x-api-key"><Input /></Form.Item></Col>}
                </Row>
                <Form.List name={['patterns', 'targetAuth', 'credentials']}>
                  {(fields) => (
                    <Row gutter={16}>
                      {fields.map((f) => {
                        const key: string = form.getFieldValue(['patterns', 'targetAuth', 'credentials', f.name, 'key']);
                        const ref: string | undefined = form.getFieldValue(['patterns', 'targetAuth', 'credentials', f.name, 'secretRef']);
                        return (
                          <Col span={12} key={f.key}>
                            <Form.Item name={[f.name, 'value']} label={key}
                              extra={ref ? 'Stored in Secret Manager – leave empty to keep it, or enter a new value' : 'Moved to Secret Manager when you save; never stored in the portal or git'}>
                              <Input.Password autoComplete="new-password" placeholder={ref ? '••••••• (stored)' : ''} />
                            </Form.Item>
                          </Col>
                        );
                      })}
                    </Row>
                  )}
                </Form.List>
              </>
            )}
          </Card>
          <Card size="small" title="Response cache – sf-cache-v1 (GET operations, per consumer)" style={{ marginBottom: 16 }}>
            <Form.List name={['patterns', 'cache', 'operations']}>
              {(fields, { add, remove }) => (
                <>
                  {fields.map((f) => (
                    <Space key={f.key} align="baseline">
                      <Form.Item name={[f.name, 'operationId']} rules={[{ required: true }]}><Select style={{ width: 240 }} placeholder="GET operation" options={opsOf('GET')} /></Form.Item>
                      <Form.Item name={[f.name, 'ttlSec']} rules={[{ required: true }]} initialValue={300}><InputNumber min={1} max={86400} addonAfter="s" /></Form.Item>
                      <DeleteOutlined onClick={() => remove(f.name)} />
                    </Space>
                  ))}
                  <Button icon={<PlusOutlined />} disabled={!opsOf('GET').length} onClick={() => add({ ttlSec: 300 })}>Cache an operation</Button>
                  <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>Only 200 answers, private per consumer; not allowed for RESTRICTED data (F3 class policy).</Typography.Paragraph>
                </>
              )}
            </Form.List>
          </Card>
          <Card size="small" title="Idempotency – sf-idempotency-v1 (POST create operations)">
            <Row gutter={16}>
              <Col span={12}><Form.Item name={['patterns', 'idempotency', 'operations']} label="Operations"><Select mode="multiple" options={opsOf('POST')} placeholder="POST operations with Idempotency-Key" /></Form.Item></Col>
              <Col span={6}><Form.Item name={['patterns', 'idempotency', 'ttlSec']} label="Remember keys for" initialValue={86400}><InputNumber min={60} max={604800} addonAfter="s" /></Form.Item></Col>
              <Col span={6}><Form.Item name={['patterns', 'idempotency', 'required']} label="Header required" valuePropName="checked" initialValue={false}><Switch /></Form.Item></Col>
            </Row>
            <Typography.Text type="secondary">A retry with the same key and payload gets the first answer (Idempotent-Replayed: true); the same key with another payload gets 422.</Typography.Text>
          </Card>
        </>
      ),
    },
    {
      key: 'sharedflows', label: 'Shared flows', children: (
        <Row gutter={16}>
          <Col span={12}><Form.Item name={['sharedFlows', 'preFlow']} label="Proxy PreFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} /></Form.Item></Col>
          <Col span={12}><Form.Item name={['sharedFlows', 'postFlow']} label="Proxy PostFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} /></Form.Item></Col>
          <Col span={12}><Form.Item name={['sharedFlows', 'targetPreFlow']} label="Target PreFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} /></Form.Item></Col>
          <Col span={12}><Form.Item name={['sharedFlows', 'targetPostFlow']} label="Target PostFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} /></Form.Item></Col>
          <Col span={24}>
            <Divider orientation="left">Request new shared flows (scaffolded + own pipeline)</Divider>
            <Form.List name={['sharedFlows', 'newSharedFlows']}>
              {(fields, { add, remove }) => (
                <>
                  {fields.map((f) => (
                    <Space key={f.key} align="baseline">
                      <Form.Item name={[f.name, 'name']} rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/ }]}><Input placeholder="sf-name-v1" /></Form.Item>
                      <Form.Item name={[f.name, 'description']}><Input placeholder="purpose" style={{ width: 320 }} /></Form.Item>
                      <DeleteOutlined onClick={() => remove(f.name)} />
                    </Space>
                  ))}
                  <Button icon={<PlusOutlined />} onClick={() => add()}>Add shared flow</Button>
                </>
              )}
            </Form.List>
          </Col>
        </Row>
      ),
    },
    {
      key: 'consumers', label: 'Consumers', children: (
        <Form.List name="consumers">
          {(fields, { add, remove }) => (
            <>
              {fields.map((f) => (
                <Card key={f.key} size="small" style={{ marginBottom: 8 }} title={`Consumer ${f.name + 1}`} extra={<Button size="small" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} />}>
                  <Row gutter={12}>
                    <Col span={6}><Form.Item name={[f.name, 'kind']} label="App type" initialValue={external ? 'APP_GROUP' : 'DEVELOPER'}>
                      <Select options={[{ value: 'DEVELOPER', label: 'Developer app' }, { value: 'APP_GROUP', label: 'AppGroup (company) app' }]} />
                    </Form.Item></Col>
                    <Col span={6}><Form.Item name={[f.name, 'consumerName']} label="Consumer name" rules={[{ required: true }]}><Input /></Form.Item></Col>
                    <Col span={6}><Form.Item name={[f.name, 'appName']} label="App name" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/ }]}><Input /></Form.Item></Col>
                    <Col span={6}><Form.Item noStyle shouldUpdate>{() => form.getFieldValue(['consumers', f.name, 'kind']) === 'APP_GROUP'
                      ? <Form.Item name={[f.name, 'appGroupName']} label="AppGroup name" rules={[{ required: true }]}><Input /></Form.Item>
                      : <Form.Item name={[f.name, 'developerEmail']} label="Developer email" rules={[{ required: true, type: 'email' }]}><Input /></Form.Item>}
                    </Form.Item></Col>
                    <Col span={6}><Form.Item name={[f.name, 'firstName']} label="First name"><Input /></Form.Item></Col>
                    <Col span={6}><Form.Item name={[f.name, 'lastName']} label="Last name"><Input /></Form.Item></Col>
                    <Col span={6}><Form.Item name={[f.name, 'callbackUrl']} label="Callback URL"><Input /></Form.Item></Col>
                    {external && <Col span={6}><Form.Item name={[f.name, 'certFingerprint']} label="Client cert SHA-256 fingerprint" rules={[{ required: true }]}><Input placeholder="AB:CD:…" /></Form.Item></Col>}
                  </Row>
                </Card>
              ))}
              <Button icon={<PlusOutlined />} onClick={() => add({ kind: external ? 'APP_GROUP' : 'DEVELOPER', attributes: {} })}>Add consumer</Button>
            </>
          )}
        </Form.List>
      ),
    },
    {
      key: 'product', label: 'API product', children: (
        <Row gutter={16}>
          <Col span={8}><Form.Item name={['product', 'name']} label="Product name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={8}><Form.Item name={['product', 'displayName']} label="Display name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={4}><Form.Item name={['product', 'approvalType']} label="Key approval"><Select options={[{ value: 'manual', label: 'manual' }, { value: 'auto', label: 'auto' }]} /></Form.Item></Col>
          <Col span={4}><Form.Item name={['product', 'environments']} label="Environments"><Select mode="tags" /></Form.Item></Col>
        </Row>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={`Develop: ${req.data?.design_title} v${req.data?.design_version}`}
        subtitle={<>Consumer type <ConsumerTypeTag type={req.data?.design.consumer_type ?? ''} /> · resource paths are taken from the approved YAML</>}
        extra={
          <>
            <Button loading={busy === 'save'} onClick={() => action('save')}>Save draft</Button>
            <Button loading={busy === 'validate'} onClick={() => action('validate')}>Validate</Button>
            <Button type="primary" loading={busy === 'submit'} onClick={() => action('submit')}>Submit for review</Button>
          </>
        }
      />
      {issues.length > 0 && (
        <Alert type="error" showIcon style={{ marginBottom: 16 }} message="Validation issues"
          description={<List size="small" dataSource={issues} renderItem={(i) => <List.Item><Typography.Text code>{i.path || '–'}</Typography.Text> {i.message}</List.Item>} />} />
      )}
      {hints.length > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Pattern hints (F6) – the reviewer checks these"
          description={<List size="small" dataSource={hints} renderItem={(h) => <List.Item>{h}</List.Item>} />} />
      )}
      <Card>
        <Form form={form} layout="vertical" preserve>
          <Tabs items={tabs} />
        </Form>
      </Card>
    </>
  );
}
