import { Alert, App, Avatar, Badge, Button, Card, Col, Divider, Flex, Form, Grid, Input, InputNumber, Progress, Radio, Row, Select, Space, Switch, Table, Tabs, Tag, theme, Tooltip, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import dayjs from 'dayjs';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { ConsumerTypeTag, PageHeader, StatusTag } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import { Bullets, Hint, NumberWithUnit } from '../../components/ui';
import { DEFAULT_RESPONSE, OwnResponseSwitch, ResponseFields, type TargetResponse } from './targetResponse';
import { DEFAULT_SCOPES, ExcludePatterns, MODE_LABEL, SettingsFields, settingsText, SQLI_PATH, useSqliOverview } from '../security/sqliCommon';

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
function ImplementedBy({ name, sharedFlow, blockedReason, label = 'Implemented by', hidden }: { name: string; sharedFlow: string; blockedReason?: string; label?: string; hidden?: boolean }) {
  return (
    <Form.Item name={['frameworks', name]} label={label} initialValue={false} extra={blockedReason} hidden={hidden}>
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
      <Form.Item noStyle name={[...name, 'quota', 'limit']}><InputNumber min={1} placeholder="quota" style={{ width: 96 }} aria-label="quota" /></Form.Item>
      <Form.Item noStyle name={[...name, 'quota', 'interval']} initialValue={1}><InputNumber min={1} style={{ width: 52 }} aria-label="interval" /></Form.Item>
      <Form.Item noStyle name={[...name, 'quota', 'timeUnit']} initialValue="minute"><Select options={TIME_UNITS} style={{ width: 96 }} aria-label="time unit" /></Form.Item>
      <Form.Item noStyle name={[...name, 'spike']} rules={[SPIKE_RULE]}><Input placeholder="spike 20ps" style={{ width: 104 }} aria-label="spike arrest" /></Form.Item>
    </Space.Compact>
  );
}

/** One titled block of the form: a card with a short line saying what the block is for. */
function Section({ title, description, extra, children }: { title: ReactNode; description?: ReactNode; extra?: ReactNode; children?: ReactNode }) {
  return (
    <Card size="small" title={title} extra={extra} style={{ marginBottom: 16 }} styles={{ title: { whiteSpace: 'normal' } }}>
      {description && <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>}
      {children}
    </Card>
  );
}

/** Small "remove" button for a list row (with a name for screen readers). */
const RemoveButton = ({ onClick, what }: { onClick: () => void; what: string }) => (
  <Tooltip title={`Remove ${what}`}><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${what}`} onClick={onClick} /></Tooltip>
);

/** The steps of the form, in order. A problem reported for a field path belongs to the step returned by stepOf. */
const STEPS = [
  { key: 'general', label: 'General' },
  { key: 'resources', label: 'Resources' },
  { key: 'security', label: 'Security' },
  { key: 'traffic', label: 'Traffic & protection' },
  { key: 'targets', label: 'Targets' },
  { key: 'config', label: 'Configuration' },
  { key: 'patterns', label: 'Patterns' },
  { key: 'sharedflows', label: 'Shared flows' },
  { key: 'consumers', label: 'Consumers' },
  { key: 'product', label: 'API product' },
] as const;
type StepKey = (typeof STEPS)[number]['key'];
const STEP_OF_ROOT: Record<string, StepKey> = {
  proxyName: 'general', basePath: 'general', description: 'general', consumerType: 'general',
  security: 'security', ipAllowlist: 'security', cors: 'security', traffic: 'traffic', threatProtection: 'traffic', sqlInjection: 'traffic',
  target: 'targets', targetServers: 'targets', kvms: 'config', propertySets: 'config', patterns: 'patterns',
  sharedFlows: 'sharedflows', consumers: 'consumers', product: 'product',
};
function stepOf(path: string): StepKey | undefined {
  const p = path.split('.');
  if (p[0] === 'resources') return p[2] === 'target' ? 'targets' : p[2] === 'limits' ? 'traffic' : 'resources';
  if (p[0] === 'frameworks') return p[1] === 'auth' || p[1] === 'cors' ? 'security' : p[1] ? 'traffic' : undefined;
  return STEP_OF_ROOT[p[0]];
}
/** dot paths of the values in a (nested) changed-values object, e.g. { security: { scopes: [] } } → ['security.scopes'] */
function leafPaths(v: unknown, prefix = ''): string[] {
  if (v === null || typeof v !== 'object' || Array.isArray(v) && !v.some((x) => x && typeof x === 'object')) return prefix ? [prefix] : [];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => (x === undefined ? [] : leafPaths(x, prefix ? `${prefix}.${k}` : k)));
}
const toNamePath = (path: string) => path.split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : x));

/**
 * Development request form: everything the developer must provide on top of the approved YAML.
 * Resources come from the spec; security defaults derive from the consumer type; server re-validates on submit.
 */
/** Long paths and URLs wrap at their slashes (a line-break opportunity before each "/", never inside "://"), not in the middle of a word. */
function breakAtSlashes(text: string | undefined): ReactNode {
  if (!text) return text;
  return text.split(/(?<![/:])(?=\/(?!\/))/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>);
}

export default function DevRequestFormPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [issues, setIssues] = useState<{ path: string; message: string }[]>([]);
  const [hints, setHints] = useState<string[]>([]);
  const [busy, setBusy] = useState<string>();
  const [step, setStep] = useState<StepKey>('general');
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  /** The page panel's side padding (AppLayout): the action bar reaches past it to both edges. */
  const edge = screens.lg === false ? 18 : 30;
  const [fieldErrors, setFieldErrors] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<string>();
  const [validatedOk, setValidatedOk] = useState(false);
  const req = useQuery({ queryKey: ['dev-request', id], queryFn: () => api.devRequests.get(id!) });
  const prefill = useQuery({ queryKey: ['dev-request-prefill', id], queryFn: () => api.devRequests.prefill(id!) });
  const consumerType = Form.useWatch('consumerType', form);
  const authType = Form.useWatch(['security', 'authType'], form);
  const backendAuth = Form.useWatch(['target', 'backendAuth'], form);
  const authFramework = Form.useWatch(['frameworks', 'auth'], form);
  const corsFramework = Form.useWatch(['frameworks', 'cors'], form);
  const corsEnabled = Form.useWatch(['cors', 'enabled'], form);
  const ipEnabled = Form.useWatch(['ipAllowlist', 'enabled'], form);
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
  // backend response rules: resource → its target server → default target; own rules of a resource open below its row
  const responseList: { target?: { response?: TargetResponse } }[] | undefined = Form.useWatch('resources', { form, preserve: true });
  const touched = () => { setDirty(true); setValidatedOk(false); };
  const serverResponse = (serverName?: string): TargetResponse | undefined =>
    ((form.getFieldValue('targetServers') ?? []) as { serverName?: string; response?: TargetResponse }[]).find((t) => t?.serverName && t.serverName === serverName)?.response ?? form.getFieldValue(['target', 'response']);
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
  const sqliMode: string | undefined = Form.useWatch(['sqlInjection', 'mode'], form);
  const sqli = useSqliOverview(sqliMode === 'GENERAL');
  /** "specific" starts with the places the general check covers, unless some were chosen before */
  const onSqliMode = (mode: string) => {
    const cur = form.getFieldValue('sqlInjection') ?? {};
    if (mode === 'SPECIFIC' && !(['query', 'path', 'headers', 'payload'] as const).some((k) => cur[k]?.scan)) form.setFieldValue('sqlInjection', { ...cur, ...DEFAULT_SCOPES, mode });
  };
  // F6: catalogue patterns
  const resources: { operationId: string; verb: string; path?: string; enabled?: boolean }[] | undefined = Form.useWatch('resources', form);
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
    if (!t?.response) form.setFieldValue(['target', 'response'], structuredClone(DEFAULT_RESPONSE));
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

  /** shows a step and scrolls to the field of a problem, when it is on screen */
  const goTo = useCallback((s: StepKey, path?: string) => {
    setStep(s);
    if (path) setTimeout(() => { try { form.scrollToField(toNamePath(path), { block: 'center', behavior: 'smooth' }); } catch { /* not a field */ } }, 120);
  }, [form]);
  const refreshFieldErrors = useCallback(() => setFieldErrors(form.getFieldsError().filter((f) => f.errors.length).map((f) => f.name.join('.'))), [form]);

  const action = async (kind: 'save' | 'validate' | 'submit') => {
    const cfg = structuredClone(form.getFieldsValue(true)); // a copy: getFieldsValue(true) is the form's own store
    // backend authentication pattern switched off: the request uses Target & KVM → Backend authentication only
    if (cfg.patterns && !cfg.patterns.targetAuth?.mode) delete cfg.patterns.targetAuth;
    setBusy(kind);
    try {
      if (kind === 'save') {
        await api.devRequests.save(id!, cfg);
        setDirty(false);
        setSavedAt(dayjs().format('HH:mm'));
        message.success('Draft saved');
      } else if (kind === 'validate') {
        const r = await api.devRequests.validate(id!, cfg);
        setIssues(r.issues);
        setHints(r.hints ?? []);
        setValidatedOk(r.valid);
        if (r.valid) message.success('All checks passed – ready to submit');
        else {
          message.warning(`${r.issues.length} issue${r.issues.length === 1 ? '' : 's'} found`);
          const first = r.issues.map((i) => stepOf(i.path)).find(Boolean);
          if (first) goTo(first, r.issues.find((i) => stepOf(i.path) === first)?.path);
        }
      } else {
        await form.validateFields();
        await api.devRequests.submit(id!, cfg);
        setDirty(false);
        message.success('Submitted to the development reviewer');
        nav(`/dev-requests/${id}`);
      }
    } catch (e: any) {
      if (e?.errorFields) {
        refreshFieldErrors();
        const first = (e.errorFields as { name: (string | number)[] }[])[0];
        const path = first?.name.join('.');
        const s = path ? stepOf(path) : undefined;
        if (s) goTo(s, path);
        return message.error('Please complete the highlighted fields');
      }
      const b = errorBody(e);
      if (Array.isArray(b.details)) setIssues(b.details);
      setValidatedOk(false);
      message.error(b.message);
    } finally {
      setBusy(undefined);
    }
  };

  // unsaved changes: the browser asks before the tab is closed or reloaded; Ctrl/Cmd+S saves the draft
  const actionRef = useRef(action);
  actionRef.current = action;
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); actionRef.current('save'); } };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('beforeunload', onUnload); window.removeEventListener('keydown', onKey); };
  }, [dirty]);

  if (req.isLoading || prefill.isLoading) return <ListSkeleton rows={8} />;
  const external = consumerType === 'EXTERNAL' || consumerType === 'PARTNER';

  // problems per step: fields the form marks (required, format) and the server's issues from Validate / Submit
  // (a field the server also reported counts once)
  const extraFieldErrors = fieldErrors.filter((f) => !issues.some((i) => i.path === f));
  const problems = new Map<StepKey, number>();
  for (const p of [...issues.map((i) => i.path), ...extraFieldErrors]) {
    const s = stepOf(p);
    if (s) problems.set(s, (problems.get(s) ?? 0) + 1);
  }
  const stepIndex = STEPS.findIndex((s) => s.key === step);
  const issueCount = issues.length + extraFieldErrors.length;

  /** the resource of a row: method, path and operation id (all from the approved YAML) */
  const resourceCell = (i: number, withOp = true) => (
    <Flex vertical gap={2}>
      <Flex wrap align="center" gap={4} style={{ minWidth: 0 }}>
        <Tag style={{ marginInlineEnd: 0 }}>{form.getFieldValue(['resources', i, 'verb'])}</Tag>
        <Typography.Text code style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{breakAtSlashes(form.getFieldValue(['resources', i, 'path']))}</Typography.Text>
      </Flex>
      {withOp && <Hint>{form.getFieldValue(['resources', i, 'operationId'])}</Hint>}
    </Flex>
  );
  /** A switched-off resource is shown faded (it gets no flow, target or limits). */
  const rowProps = (f: { name: number }) => ({ style: form.getFieldValue(['resources', f.name, 'enabled']) === false ? { opacity: 0.55 } : undefined });

  const panes: Record<StepKey, ReactNode> = {
    general: (
      <>
        <Section title="Proxy" description="The name and base path of the API proxy in Apigee. Consumers call the base path; it ends with the major version.">
          <Row gutter={16}>
            <Col xs={24} lg={12}><Form.Item name="proxyName" label="Proxy name" extra="Lower case, digits and dashes, e.g. customer-accounts-v1." rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'kebab-case' }]}><Input /></Form.Item></Col>
            <Col xs={24} lg={12}><Form.Item name="basePath" label="Base path" extra="e.g. /customer-accounts/v1" rules={[{ required: true, pattern: /^\/[a-z0-9\-/]+\/v\d+$/, message: 'e.g. /customer-accounts/v1' }]}><Input /></Form.Item></Col>
          </Row>
        </Section>
        <Section title="About this API">
          <Form.Item name="consumerType" hidden><Input /></Form.Item>
          <Form.Item label="Consumer type" extra="Set by the approved design; it decides the security that is allowed.">
            <ConsumerTypeTag type={consumerType ?? req.data?.design.consumer_type ?? ''} />
          </Form.Item>
          <Form.Item name="description" label="Description"><Input.TextArea rows={3} placeholder="What the API does, for the reviewer and the catalogue" /></Form.Item>
        </Section>
      </>
    ),
    resources: (
      <Section title="Resources" description={<>Method and path come from the approved YAML. Switch off a resource the proxy should not expose; it then gets no flow and no target endpoint.{!trafficFramework && ' A quota override replaces the proxy quota for that resource (policy mode).'}</>}>
        <Form.List name="resources">
          {(fields) => (
            <Table size="small" pagination={false} dataSource={fields} rowKey="key" onRow={rowProps}
              columns={[
                { title: 'On', width: 56, render: (_, f) => <Form.Item noStyle name={[f.name, 'enabled']} valuePropName="checked"><Switch size="small" aria-label="Resource enabled" /></Form.Item> },
                { title: 'Resource', render: (_, f) => (
                  <>
                    {resourceCell(f.name)}
                    {(() => { const t = form.getFieldValue(['resources', f.name, 'target']); return t?.serverName ? <Hint block style={{ marginTop: 4 }}>→ <Typography.Text code>{t.serverName}{t.path}</Typography.Text></Hint> : null; })()}
                  </>
                ) },
                ...(trafficFramework ? [] : [{ title: 'Quota override', width: 270, render: (_: unknown, f: { name: number }) => (
                  <Space.Compact>
                    <Form.Item noStyle name={[f.name, 'quotaOverride', 'limit']}><InputNumber min={1} placeholder="limit" style={{ width: 96 }} aria-label="quota limit" /></Form.Item>
                    <Form.Item noStyle name={[f.name, 'quotaOverride', 'interval']} initialValue={1}><InputNumber min={1} style={{ width: 56 }} aria-label="interval" /></Form.Item>
                    <Form.Item noStyle name={[f.name, 'quotaOverride', 'timeUnit']} initialValue="minute"><Select options={TIME_UNITS} style={{ width: 100 }} aria-label="time unit" /></Form.Item>
                  </Space.Compact>
                ) }]),
                { title: 'Mediation notes', render: (_, f) => <Form.Item noStyle name={[f.name, 'mediationNotes']}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} placeholder="transformations, mapping…" aria-label="Mediation notes" /></Form.Item> },
                ...(profileOpt?.scopes ? [{
                  title: <Tooltip title="F2 object check: the proxy compares a token claim with a path parameter (sf-authz-claim-match-v1)">Object check</Tooltip>,
                  width: 230,
                  render: (_: unknown, f: { name: number }) => {
                    const params = pathParams(form.getFieldValue(['resources', f.name, 'path']));
                    return params.length ? (
                      <Space direction="vertical" size={4} style={{ width: '100%' }}>
                        <Form.Item noStyle name={[f.name, 'claimMatch', 'claim']}><Input placeholder="token claim, e.g. account_id" aria-label="token claim" /></Form.Item>
                        <Form.Item noStyle name={[f.name, 'claimMatch', 'param']}><Select allowClear placeholder="= path parameter" style={{ width: '100%' }} aria-label="path parameter" options={params.map((x) => ({ value: x, label: `{${x}}` }))} /></Form.Item>
                      </Space>
                    ) : <Typography.Text type="secondary">no path parameter</Typography.Text>;
                  },
                }] : []),
              ]} />
          )}
        </Form.List>
        <Hint block style={{ marginTop: 10 }}>The target endpoint of each resource is chosen on the Targets step.</Hint>
      </Section>
    ),
    security: (
      <>
        {external && <Alert showIcon type="info" style={{ marginBottom: 16 }} message="External / partner consumers: mTLS + OAuth 2.0 client credentials are mandatory (security guideline §2.3)." />}
        {consumerType === 'BROWSER_APP' && <Alert showIcon type="info" style={{ marginBottom: 16 }} message="Browser / mobile apps: HTTPS + OAuth 2.0 Authorization Code with PKCE; the proxy validates the IdP JWT. CORS with explicit origins is required." />}
        <Section title="Security profile (F2)" description="A profile is the approved security for a kind of consumer. The security baseline authenticates every call; the proxy gets no authentication policy of its own.">
          {secOptions.data && !secOptions.data.baselineReady && (
            <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={`The security baseline is not deployed to ${secOptions.data.environment} yet: profiles can be chosen once Security / OPS has deployed it (Security → Deployments). Until then the proxy authenticates itself.`} />
          )}
          <Row gutter={16}>
            <Col xs={24} xl={profileOpt && profileOpt.audience !== 'none' ? 14 : 24}>
              <Form.Item name={['security', 'profile']} label="Profile" extra={profileOpt ? profileOpt.mechanisms : 'No profile: the proxy contains its own authentication (legacy). New APIs should use a profile.'}>
                <Select allowClear placeholder="No profile (legacy)" onChange={(v) => applyProfile(v)} popupMatchSelectWidth={false}
                  options={(secOptions.data?.profiles ?? []).map((p) => ({ value: p.name, disabled: !p.available, label: <>{p.name} – {p.title}{!p.available && <Typography.Text type="secondary"> (not available in {secOptions.data?.environment})</Typography.Text>}{p.name === secOptions.data?.defaultProfile && <Tag style={{ marginLeft: 8 }}>default</Tag>}</> }))} />
              </Form.Item>
            </Col>
            {profileOpt && profileOpt.audience !== 'none' && (
              <Col xs={24} xl={10}>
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
            <Flex wrap align="center" gap="small middle" style={{ padding: '10px 12px', borderRadius: token.borderRadius, background: token.colorFillQuaternary }}>
              <Typography.Text strong>Fixed by the profile</Typography.Text>
              <Space size={[6, 6]} wrap>
                <Tag>{profileOpt.authType}</Tag>{profileOpt.mtls && <Tag>mTLS + certificate binding</Tag>}<Tag>CORS {profileOpt.cors}</Tag><Tag>payload ≤ {profileOpt.maxPayloadKb} KB</Tag>
              </Space>
              <Typography.Text type="secondary">Issuer and JWKS come from the profile per environment.</Typography.Text>
            </Flex>
          )}
        </Section>
        <Section title="Authentication" description={profile ? 'Set by the profile above; shown here for reference.' : 'How consumers prove who they are, and how the proxy checks it.'}>
          <Row gutter={16}>
            <Col xs={24} xl={12}><Form.Item name={['security', 'authType']} label="Authentication / authorization" rules={[{ required: true }]}><Select disabled={!!profile} options={AUTH_TYPES.filter((a) => a.value !== 'GOOGLE_ID_TOKEN' || profile === 'system-gcp')} /></Form.Item></Col>
            <Col xs={12} xl={6}><Form.Item name={['security', 'mtlsRequired']} label="Northbound mTLS" valuePropName="checked"><Switch disabled={external || !!profile} /></Form.Item></Col>
            <Col xs={12} xl={6}><Form.Item name={['security', 'certBinding']} label="Bind token to client cert" valuePropName="checked"><Switch disabled={!!profile} /></Form.Item></Col>
            <Col span={24}><ImplementedBy name="auth" sharedFlow="SF-AUTH" blockedReason={authBlocked} /></Col>
            {authFramework && <Col span={24}><Alert showIcon type="info" style={{ marginBottom: 16 }} message="Consumers send the API key in the apikey header (not x-api-key). Allowed methods and paths are written to the AuthorizationProxyConfig KVM. OAuth scopes are not checked by SF-AUTH." /></Col>}
            <Col span={24}>
              <Form.Item name={['security', 'scopes']} label={profile ? 'API-wide scopes (every operation)' : 'Required OAuth scopes'}
                extra={profileOpt?.scopes ? 'Scopes per operation come from the security of each operation in the approved YAML and are checked by sf-authz-claim-match-v1.' : 'Type a scope and press Enter.'}>
                <Select {...tags} disabled={!!profileOpt && !profileOpt.scopes} placeholder="e.g. orders.read" />
              </Form.Item>
            </Col>
            {!profile && (authType === 'JWT' || authType === 'OAUTH2_AUTHCODE_JWT') && (
              <>
                <Col xs={24} xl={8}><Form.Item name={['security', 'jwt', 'issuer']} label="JWT issuer" rules={[{ required: true, type: 'url' }]}><Input placeholder="https://idp.example.com" /></Form.Item></Col>
                <Col xs={24} xl={8}><Form.Item name={['security', 'jwt', 'audience']} label="Audience" rules={[{ required: true }]}><Input /></Form.Item></Col>
                <Col xs={24} xl={8}><Form.Item name={['security', 'jwt', 'jwksUri']} label="JWKS URI" rules={[{ required: true, type: 'url' }]}><Input placeholder="https://idp.example.com/.well-known/jwks.json" /></Form.Item></Col>
              </>
            )}
          </Row>
        </Section>
        <Section title="IP allowlist" description="Only calls from these address ranges reach the API."
          extra={<Form.Item noStyle name={['ipAllowlist', 'enabled']} valuePropName="checked"><Switch aria-label="IP allowlist enabled" /></Form.Item>}>
          <Form.Item name={['ipAllowlist', 'cidrs']} label="Allowed CIDRs" extra={ipEnabled ? 'Type a range and press Enter.' : 'Switch the allowlist on to use these ranges.'}>
            <Select {...tags} placeholder="203.0.113.0/24" disabled={!ipEnabled} />
          </Form.Item>
        </Section>
        <Section title="CORS" description="Lets browser apps from the listed origins call the API."
          extra={<Form.Item noStyle name={['cors', 'enabled']} valuePropName="checked"><Switch aria-label="CORS enabled" /></Form.Item>}>
          <ImplementedBy name="cors" sharedFlow="SF-CORS" blockedReason={corsBlocked} />
          <Row gutter={16}>
            <Col xs={24} xl={8}><Form.Item name={['cors', 'allowOrigins']} label="Allowed origins (no *)"><Select {...tags} disabled={!corsEnabled} placeholder="https://app.example.com" /></Form.Item></Col>
            <Col xs={24} xl={8}><Form.Item name={['cors', 'allowMethods']} label="Allowed methods"><Select {...tags} disabled={!corsEnabled} /></Form.Item></Col>
            <Col xs={24} xl={8}><Form.Item name={['cors', 'allowHeaders']} label="Allowed headers"><Select {...tags} disabled={!corsEnabled} /></Form.Item></Col>
          </Row>
        </Section>
      </>
    ),
    traffic: (
      <>
        <Section title="How traffic is limited" description="Framework = the proxy calls the platform shared flow instead of a generated policy; the values are written to the framework's KVM for this API.">
          <Form.Item name={['frameworks', 'traffic']} label="Traffic & consumption framework (F4)" initialValue={false}
            extra={trafficBlocked ?? (trafficFramework
              ? 'Each operation calls sf-traffic-policy-v1: product, proxy and operation limits per consumer, managed under Traffic & consumption (proxy defaults need architect approval after G2).'
              : 'Policy = one SpikeArrest and one Quota for the whole proxy, the same for every consumer.')}>
            <Radio.Group optionType="button"
              options={[{ value: false, label: 'Policy (proxy-wide)' }, { value: true, label: 'Framework (sf-traffic-policy-v1)', disabled: !!trafficBlocked }]} />
          </Form.Item>
          <Row gutter={16}>
            <Col xs={24} xl={12}><ImplementedBy name="spikeArrest" sharedFlow="SF-FW-Spike-Arrest" label="Spike arrest implemented by" blockedReason={replacedByTraffic} hidden={!!trafficFramework} /></Col>
            <Col xs={24} xl={12}><ImplementedBy name="quota" sharedFlow="SF-FW-Quota" label="Quota implemented by" blockedReason={replacedByTraffic} hidden={!!trafficFramework} /></Col>
          </Row>
        </Section>
        <Section title={trafficFramework ? 'Product and backend' : 'Spike arrest and quota'}
          description={trafficFramework ? 'The product quota is shared by all operations of a consumer; backend protection caps all consumers together.' : 'One spike arrest and one quota for the whole proxy.'}>
          <Row gutter={16}>
            {trafficFramework && (
              <>
                <Col xs={24} xl={12}><Form.Item name={['traffic', 'tier']} label="Tier" extra="Sets the product quota and spike rate (Traffic & consumption → Tiers).">
                  <Select allowClear loading={tiers.isLoading} onChange={applyTier} placeholder="Choose a tier (optional)"
                    options={(tiers.data ?? []).map((t) => ({ value: t.code, label: `${t.name} (${t.code}) – ${t.quota_limit.toLocaleString('en-US')} / ${t.quota_unit}${t.spike ? `, ${t.spike}` : ''}` }))} />
                </Form.Item></Col>
                <Col xs={24} xl={6}><Form.Item name={['traffic', 'productSpike']} label="Product spike rate" rules={[{ pattern: /^[1-9]\d{0,6}(ps|pm)$/, message: 'e.g. 50ps' }]}><Input placeholder="e.g. 50ps" /></Form.Item></Col>
                <Col xs={0} xl={6} />
              </>
            )}
            <Col xs={24} md={12} xl={6}><Form.Item name={['traffic', 'spikeArrest']} label={trafficFramework ? 'Backend protection' : 'Spike arrest'}
              tooltip={trafficFramework ? 'All consumers together: the rate the backend can take (backend.spike of the proxy limits; also the FlowCallout fallback)' : undefined}
              rules={[{ required: true, pattern: /^\d+(ps|pm)$/, message: 'e.g. 30ps' }]}><Input placeholder="e.g. 30ps" /></Form.Item></Col>
            <Col xs={24} md={12} xl={6}><Form.Item name={['traffic', 'quota', 'limit']} label={trafficFramework ? 'Product quota' : 'Quota limit'} rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={12} xl={6}><Form.Item name={['traffic', 'quota', 'interval']} label="Interval"><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={12} xl={6}><Form.Item name={['traffic', 'quota', 'timeUnit']} label="Time unit"><Select options={TIME_UNITS} /></Form.Item></Col>
          </Row>
        </Section>
        {trafficFramework && (
          <Section title="Limits per consumer (F4)" extra={<Link to="/traffic/proxies" target="_blank">Traffic & consumption</Link>}
            description={<>Every consumer gets these limits (counter per client_id). Product, proxy and resource limits apply together and the first one exhausted returns 429.
              The ceiling is the highest value a consumer override may get. At approval (G2) they become this proxy&apos;s draft limits, which the architect approves before
              they are deployed. Leave a level empty when it needs no limit of its own; operations marked <code>x-traffic-class: heavy</code> need a resource quota.</>}>
            <Hint block style={{ marginBottom: 8 }}>Each row: quota · interval · unit · spike rate</Hint>
            <Row gutter={16}>
              <Col xs={24} xl={12}><Form.Item label="Proxy default"><LimitInput name={['traffic', 'proxyLimits', 'default']} /></Form.Item></Col>
              <Col xs={24} xl={12}><Form.Item label="Proxy ceiling"><LimitInput name={['traffic', 'proxyLimits', 'ceiling']} /></Form.Item></Col>
            </Row>
            <Form.List name="resources">
              {(fields) => (
                <Table size="small" pagination={false} dataSource={fields} rowKey="key" onRow={rowProps}
                  columns={[
                    { title: 'Resource', render: (_, f) => resourceCell(f.name) },
                    { title: 'Resource limits', render: (_, f) => (
                      <Flex vertical gap={6}>
                        <Flex align="center" gap={8}><Hint style={{ width: 52 }}>default</Hint><LimitInput name={[f.name, 'limits', 'default']} /></Flex>
                        <Flex align="center" gap={8}><Hint style={{ width: 52 }}>ceiling</Hint><LimitInput name={[f.name, 'limits', 'ceiling']} /></Flex>
                      </Flex>
                    ) },
                  ]} />
              )}
            </Form.List>
          </Section>
        )}
        <Section title="Threat protection" description="Rejects malformed or oversized requests before they reach the backend.">
          <Row gutter={16}>
            <Col xs={12} xl={8}><Form.Item name={['threatProtection', 'json']} label="JSON threat protection" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col xs={12} xl={8}><Form.Item name={['threatProtection', 'oasValidation']} label="Validate requests against OAS" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col xs={24} xl={8}><Form.Item name={['threatProtection', 'maxPayloadKb']} label="Max payload"><NumberWithUnit unit="KB" min={1} style={{ width: 180 }} /></Form.Item></Col>
          </Row>
        </Section>
        <Section title="SQL injection protection" description="Checks requests for SQL injection after authentication, before they reach the backend (shared flow sf-sqli-protection-v1).">
          <Form.Item name={['sqlInjection', 'mode']} label="Protection" initialValue="OFF">
            <Radio.Group optionType="button" onChange={(e) => onSqliMode(e.target.value)} options={Object.entries(MODE_LABEL).map(([value, label]) => ({ value, label }))} />
          </Form.Item>
          {(!sqliMode || sqliMode === 'OFF') && <Hint>Requests are not checked. Switch it on when a value of the request can reach a database.</Hint>}
          {sqliMode === 'GENERAL' && (
            <Hint>Checks {sqli.data?.general ? <>{settingsText(sqli.data.general.approved_body)} and {sqli.data.general.approved_body?.action === 'MONITOR' ? 'only logs what it finds' : 'blocks what it finds'}</> : 'the whole query string, the path and the payload'}. The settings are kept in <Link to={`${SQLI_PATH}?tab=general`} target="_blank">Security → SQL Injection</Link>.</Hint>
          )}
          {sqliMode === 'SPECIFIC' && (
            <>
              <SettingsFields base={['sqlInjection']} />
              <ExcludePatterns base={['sqlInjection']} />
              <Hint>If nothing is ticked, the general settings are used. After go-live, change these settings in <Link to={SQLI_PATH} target="_blank">Security → SQL Injection</Link>.</Hint>
            </>
          )}
        </Section>
      </>
    ),
    targets: (
      <>
        <Alert showIcon type="info" style={{ marginBottom: 16 }}
          message="Every resource gets its own target endpoint in the proxy, and a routing rule (same path and method as the resource) sends its calls there. Declare the backends (target servers), then choose the target server and path of each resource." />
        <Section title="Default target" description="The main backend. It is also the fallback route; backend authentication and the target shared flows apply to every target endpoint.">
          <Row gutter={16}>
            <Col xs={24} xl={9}><Form.Item name={['target', 'serverName']} label="Target server name" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col xs={24} xl={9}><Form.Item name={['target', 'host']} label="Host" rules={[{ required: true }]}><Input placeholder="backend.internal.example.com" /></Form.Item></Col>
            <Col xs={12} xl={3}><Form.Item name={['target', 'port']} label="Port"><InputNumber min={1} max={65535} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={12} xl={3}><Form.Item name={['target', 'sslEnabled']} label="TLS" valuePropName="checked"><Switch /></Form.Item></Col>
            <Col xs={24} xl={9}><Form.Item name={['target', 'basePath']} label="Target base path"><Input placeholder="/crm/api" /></Form.Item></Col>
            <Col xs={12} xl={5}><Form.Item name={['target', 'connectTimeoutMs']} label="Connect timeout"><NumberWithUnit unit="ms" min={100} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={12} xl={5}><Form.Item name={['target', 'ioTimeoutMs']} label="IO timeout"><NumberWithUnit unit="ms" min={100} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={24} xl={5}><Form.Item name={['target', 'isNew']} label="Create server" valuePropName="checked" tooltip="On: the portal creates the target server in each environment. Off: it must already exist."><Switch /></Form.Item></Col>
            <Col xs={24} xl={9}><Form.Item name={['target', 'backendAuth']} label="Backend authentication">
              <Select options={['NONE', 'GOOGLE_ID_TOKEN', 'GOOGLE_ACCESS_TOKEN', 'BASIC_FROM_KVM', 'API_KEY_FROM_KVM'].map((v) => ({ value: v, label: v }))} />
            </Form.Item></Col>
            {backendAuth?.endsWith('_FROM_KVM') && <Col xs={24} xl={9}><Form.Item name={['target', 'backendAuthKvm']} label="KVM with backend credentials" rules={[{ required: true }]}><Input /></Form.Item></Col>}
          </Row>
          <Flex wrap align="baseline" gap="small" style={{ margin: '4px 0 12px' }}><Typography.Text strong>Southbound mTLS</Typography.Text><Typography.Text type="secondary">optional – leave the keystore empty to disable</Typography.Text></Flex>
          <Row gutter={16}>
            <Col xs={24} xl={8}><Form.Item name={['target', 'mtls', 'keystore']} label="Keystore"><Input /></Form.Item></Col>
            <Col xs={24} xl={8}><Form.Item name={['target', 'mtls', 'keyAlias']} label="Key alias"><Input /></Form.Item></Col>
            <Col xs={24} xl={8}><Form.Item name={['target', 'mtls', 'truststore']} label="Truststore"><Input /></Form.Item></Col>
          </Row>
        </Section>
        <Section title="Backend response" description={<>How the proxy tells a success from an error. A success is returned to the consumer as it is; an error becomes the standard error object with the backend&apos;s code and description (shared flow <code>sf-target-response-v1</code>, on every target endpoint). These rules apply to every target server and resource without own rules.</>}>
          <ResponseFields form={form} name={['target', 'response']} path={['target', 'response']} />
        </Section>
        <Section title="Additional target servers" description={<>A backend other than the default target. &quot;Create&quot; = the portal creates the target server in each environment (<code>targetservers/&lt;env&gt;/&lt;name&gt;.json</code> and its pipeline); otherwise it must already exist.</>}>
          <Form.List name="targetServers">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f, i) => (
                  <Card key={f.key} size="small" type="inner" title={`Target server ${i + 1}`} extra={<RemoveButton what="target server" onClick={() => remove(f.name)} />} style={{ marginBottom: 12 }}>
                    <Row gutter={16}>
                      <Col xs={24} xl={8}><Form.Item name={[f.name, 'serverName']} label="Target server name" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'kebab-case' }]}><Input /></Form.Item></Col>
                      <Col xs={24} xl={8}><Form.Item name={[f.name, 'host']} label="Host" rules={[{ required: true }]}><Input /></Form.Item></Col>
                      <Col xs={8} xl={3}><Form.Item name={[f.name, 'port']} label="Port" initialValue={443}><InputNumber min={1} max={65535} style={{ width: '100%' }} /></Form.Item></Col>
                      <Col xs={8} xl={2}><Form.Item name={[f.name, 'sslEnabled']} label="TLS" valuePropName="checked" initialValue><Switch /></Form.Item></Col>
                      <Col xs={8} xl={3}><Form.Item name={[f.name, 'isNew']} label="Create" valuePropName="checked" initialValue><Switch /></Form.Item></Col>
                      <Col xs={24} xl={8}><Form.Item name={[f.name, 'mtls', 'keystore']} label="mTLS keystore (optional)"><Input /></Form.Item></Col>
                      <Col xs={24} xl={8}><Form.Item name={[f.name, 'mtls', 'keyAlias']} label="Key alias"><Input /></Form.Item></Col>
                      <Col xs={24} xl={8}><Form.Item name={[f.name, 'mtls', 'truststore']} label="Truststore"><Input /></Form.Item></Col>
                    </Row>
                    <Form.Item label="Backend response" style={{ marginBottom: 12 }}>
                      <OwnResponseSwitch form={form} path={['targetServers', f.name, 'response']} inherited={() => form.getFieldValue(['target', 'response'])} inheritedLabel="Same as default target" onChange={touched} />
                    </Form.Item>
                    {form.getFieldValue(['targetServers', f.name, 'response']) && <ResponseFields form={form} name={[f.name, 'response']} path={['targetServers', f.name, 'response']} />}
                  </Card>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ isNew: true, port: 443, sslEnabled: true })}>Add target server</Button>
              </>
            )}
          </Form.List>
        </Section>
        <Section title="Target endpoint per resource" description={<>Apigee appends the resource path to the target path (target path <code>/crm/api</code> + <code>/customers/42</code>). Timeouts are optional; empty = the default target&apos;s. Response: the rules of the target server, or own rules when this resource answers differently.</>}>
          <Form.List name="resources">
            {(fields) => (
              <Table size="small" pagination={false} dataSource={fields} rowKey="key" onRow={rowProps} tableLayout="fixed"
                expandable={{
                  showExpandColumn: false,
                  expandedRowKeys: fields.filter((f) => responseList?.[f.name]?.target?.response).map((f) => f.key),
                  expandedRowRender: (f) => <ResponseFields form={form} name={[f.name, 'target', 'response']} path={['resources', f.name, 'target', 'response']} />,
                }}
                columns={[
                  { title: 'Resource', width: '30%', render: (_, f) => (
                    <Flex vertical gap={6} align="start">
                      {resourceCell(f.name)}
                      <Space size={6} wrap>
                        <Hint>Response</Hint>
                        <OwnResponseSwitch size="small" form={form} path={['resources', f.name, 'target', 'response']} inherited={() => serverResponse(form.getFieldValue(['resources', f.name, 'target', 'serverName']))} inheritedLabel="As target" onChange={touched} />
                      </Space>
                    </Flex>
                  ) },
                  { title: 'Target server · timeouts', width: 250, render: (_, f) => (
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      <Form.Item noStyle name={[f.name, 'target', 'serverName']} rules={[{ required: true, message: 'Choose the target server' }]}>
                        <Select options={serverOptions} style={{ width: '100%' }} placeholder="target server" aria-label="Target server" popupMatchSelectWidth={false} />
                      </Form.Item>
                      <Space.Compact style={{ width: '100%' }}>
                        <Form.Item noStyle name={[f.name, 'target', 'connectTimeoutMs']}><InputNumber min={100} placeholder={`connect ${defaultTarget?.connectTimeoutMs ?? 5000}`} style={{ width: '50%' }} aria-label="Connect timeout (ms)" /></Form.Item>
                        <Form.Item noStyle name={[f.name, 'target', 'ioTimeoutMs']}><InputNumber min={100} placeholder={`IO ${defaultTarget?.ioTimeoutMs ?? 30000}`} style={{ width: '50%' }} aria-label="IO timeout (ms)" /></Form.Item>
                      </Space.Compact>
                    </Space>
                  ) },
                  { title: 'Target path', render: (_, f) => {
                    const t = form.getFieldValue(['resources', f.name, 'target']);
                    const url = backendPreview(t?.serverName, t?.path, form.getFieldValue(['resources', f.name, 'path']));
                    return (
                      <>
                        <Form.Item noStyle name={[f.name, 'target', 'path']} rules={[{ required: true, pattern: /^\/[A-Za-z0-9._~\-/]*$/, message: 'e.g. /crm/api' }]}>
                          <Input placeholder="/crm/api" aria-label="Target path" />
                        </Form.Item>
                        {url && <Hint block style={{ marginTop: 4 }}>Backend call <span style={{ fontFamily: token.fontFamilyCode, overflowWrap: 'anywhere' }}>{breakAtSlashes(url)}</span></Hint>}
                      </>
                    );
                  } },
                ]} />
            )}
          </Form.List>
          <Hint block style={{ marginTop: 10 }}>Timeouts are connect / IO in milliseconds. Disabled resources get no target endpoint.</Hint>
        </Section>
      </>
    ),
    config: (
      <>
        <Section title="Key value maps" description="Values the proxy reads at runtime. Secret values are moved to Secret Manager on submit and never stored in git or the portal database.">
          <Form.List name="kvms">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f, i) => (
                  <Card key={f.key} size="small" type="inner" title={`KVM ${i + 1}`} extra={<RemoveButton what="KVM" onClick={() => remove(f.name)} />} style={{ marginBottom: 12 }}>
                    <Row gutter={16}>
                      <Col xs={24} xl={12}><Form.Item name={[f.name, 'name']} label="KVM name" rules={[{ required: true }]}><Input /></Form.Item></Col>
                      <Col xs={12} xl={6}><Form.Item name={[f.name, 'isNew']} label="New KVM" valuePropName="checked" initialValue><Switch /></Form.Item></Col>
                      <Col xs={12} xl={6}><Form.Item name={[f.name, 'encrypted']} label="Encrypted" valuePropName="checked" initialValue><Switch /></Form.Item></Col>
                    </Row>
                    <Form.List name={[f.name, 'entries']}>
                      {(entries, ops) => (
                        <Flex vertical gap={8} style={{ marginBottom: 12 }}>
                          {entries.length > 0 && <Row gutter={8} wrap={false}><Col flex="1 1 140px"><Hint>Key</Hint></Col><Col flex="1.4 1 160px"><Hint>Value</Hint></Col><Col flex="0 0 110px"><Hint>Kind</Hint></Col><Col flex="0 0 32px"></Col></Row>}
                          {entries.map((e) => (
                            <Row key={e.key} gutter={8} wrap={false} align="top">
                              <Col flex="1 1 140px"><Form.Item style={{ marginBottom: 0 }} name={[e.name, 'key']} rules={[{ required: true }]}><Input placeholder="key" aria-label="Key" /></Form.Item></Col>
                              <Col flex="1.4 1 160px"><Form.Item style={{ marginBottom: 0 }} name={[e.name, 'value']}><Input.Password placeholder="value" visibilityToggle aria-label="Value" autoComplete="new-password" /></Form.Item></Col>
                              <Col flex="0 0 110px"><Form.Item style={{ marginBottom: 0 }} name={[e.name, 'secret']} valuePropName="checked"><Switch checkedChildren="secret" unCheckedChildren="plain" aria-label="Secret" /></Form.Item></Col>
                              <Col flex="0 0 32px"><RemoveButton what="entry" onClick={() => ops.remove(e.name)} /></Col>
                            </Row>
                          ))}
                          <Button size="small" icon={<PlusOutlined />} onClick={() => ops.add({ secret: false })}>Add entry</Button>
                        </Flex>
                      )}
                    </Form.List>
                  </Card>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ isNew: true, encrypted: true, entries: [] })}>Add KVM</Button>
              </>
            )}
          </Form.List>
        </Section>
        <Section title="Property sets (F7)" description={<>Non-secret settings the proxy reads as <code>propertyset.&lt;name&gt;.&lt;key&gt;</code> (timeouts, feature switches). The values are for dev; the other environments get CHANGE-ME placeholders, filled in Configuration → API configuration. Secrets go in an encrypted KVM.</>}>
          <Form.List name="propertySets">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f, i) => (
                  <Card key={f.key} size="small" type="inner" title={`Property set ${i + 1}`} extra={<RemoveButton what="property set" onClick={() => remove(f.name)} />} style={{ marginBottom: 12 }}>
                    <Form.Item name={[f.name, 'name']} label="Property set name" rules={[{ required: true }, { pattern: /^[A-Za-z][A-Za-z0-9_]{1,62}$/, message: 'Letters, digits and _' }]}><Input style={{ maxWidth: 360 }} /></Form.Item>
                    <Form.List name={[f.name, 'entries']}>
                      {(entries, ops) => (
                        <Flex vertical gap={8} style={{ marginBottom: 12 }}>
                          {entries.length > 0 && <Row gutter={8} wrap={false}><Col flex="1 1 160px"><Hint>Key</Hint></Col><Col flex="1.4 1 160px"><Hint>Value for dev</Hint></Col><Col flex="0 0 32px"></Col></Row>}
                          {entries.map((e) => (
                            <Row key={e.key} gutter={8} wrap={false} align="top">
                              <Col flex="1 1 160px"><Form.Item style={{ marginBottom: 0 }} name={[e.name, 'key']} rules={[{ required: true }]}><Input placeholder="e.g. timeout.ms" aria-label="Key" /></Form.Item></Col>
                              <Col flex="1.4 1 160px"><Form.Item style={{ marginBottom: 0 }} name={[e.name, 'value']}><Input placeholder="value for dev (no secrets)" aria-label="Value" /></Form.Item></Col>
                              <Col flex="0 0 32px"><RemoveButton what="key" onClick={() => ops.remove(e.name)} /></Col>
                            </Row>
                          ))}
                          <Button size="small" icon={<PlusOutlined />} onClick={() => ops.add({ key: '', value: '' })}>Add key</Button>
                        </Flex>
                      )}
                    </Form.List>
                  </Card>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ name: '', entries: [] })}>Add property set</Button>
              </>
            )}
          </Form.List>
        </Section>
      </>
    ),
    patterns: (
      <>
        <Alert showIcon type="info" style={{ marginBottom: 16 }}
          message={<>Reuse approved patterns instead of writing policies: the generator inserts the FlowCallout with its parameters. Details in the <Link to="/patterns" target="_blank">pattern catalogue</Link>.</>} />
        <Section title={<>Backend authentication <Typography.Text type="secondary" code style={{ fontWeight: 400 }}>sf-target-auth-v1</Typography.Text></>}
          extra={<Switch checked={targetAuthOn} onChange={(on) => setTargetAuthMode(on ? 'OAUTH2_CC' : undefined)} aria-label="Backend authentication pattern" />}
          description={!targetAuthOn ? 'Off. Turn it on for OAuth client credentials (token cached), HTTP Basic or an API key to the backend. Google ID / access tokens stay under Targets → Backend authentication.' : undefined}>
          {targetAuthOn && (
            <>
              {backendAuth && backendAuth !== 'NONE' && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={`Set Targets → Backend authentication to NONE (now ${backendAuth}) – the pattern replaces it.`} action={<Button size="small" onClick={() => goTo('targets', 'target.backendAuth')}>Go to Targets</Button>} />}
              <Row gutter={16}>
                <Col xs={24} xl={8}><Form.Item name={['patterns', 'targetAuth', 'mode']} label="Mode">
                  <Select onChange={(m) => setTargetAuthMode(m)} options={[{ value: 'OAUTH2_CC', label: 'OAuth 2.0 client credentials' }, { value: 'BASIC', label: 'HTTP Basic' }, { value: 'API_KEY', label: 'API key header' }]} />
                </Form.Item></Col>
                {taMode === 'OAUTH2_CC' && <Col xs={24} xl={10}><Form.Item name={['patterns', 'targetAuth', 'tokenUrl']} label="Token URL" rules={[{ required: true, pattern: /^https:\/\/\S+$/, message: 'https URL' }]}><Input placeholder="https://idp.example.com/oauth/token" /></Form.Item></Col>}
                {taMode === 'OAUTH2_CC' && <Col xs={24} xl={6}><Form.Item name={['patterns', 'targetAuth', 'scope']} label="Scope (optional)"><Input /></Form.Item></Col>}
                {taMode === 'API_KEY' && <Col xs={24} xl={8}><Form.Item name={['patterns', 'targetAuth', 'header']} label="Header name" initialValue="x-api-key"><Input /></Form.Item></Col>}
              </Row>
              <Form.List name={['patterns', 'targetAuth', 'credentials']}>
                {(fields) => (
                  <Row gutter={16}>
                    {fields.map((f) => {
                      const key: string = form.getFieldValue(['patterns', 'targetAuth', 'credentials', f.name, 'key']);
                      const ref: string | undefined = form.getFieldValue(['patterns', 'targetAuth', 'credentials', f.name, 'secretRef']);
                      return (
                        <Col xs={24} xl={12} key={f.key}>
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
        </Section>
        <Section title={<>Response cache <Typography.Text type="secondary" code style={{ fontWeight: 400 }}>sf-cache-v1</Typography.Text></>}
          description="GET operations only. Caches 200 answers, private per consumer; not allowed for RESTRICTED data (F3 class policy).">
          <Form.List name={['patterns', 'cache', 'operations']}>
            {(fields, { add, remove }) => (
              <Flex vertical gap={8} style={{ marginBottom: 12 }}>
                {fields.length > 0 && <Row gutter={8} wrap={false}><Col flex="0 1 360px"><Hint>Operation</Hint></Col><Col flex="0 0 170px"><Hint>Time to live</Hint></Col><Col flex="0 0 32px"></Col></Row>}
                {fields.map((f) => (
                  <Row key={f.key} gutter={8} wrap={false} align="top">
                    <Col flex="0 1 360px"><Form.Item style={{ marginBottom: 0 }} name={[f.name, 'operationId']} rules={[{ required: true }]}><Select placeholder="GET operation" options={opsOf('GET')} aria-label="Operation" /></Form.Item></Col>
                    <Col flex="0 0 170px"><Form.Item style={{ marginBottom: 0 }} name={[f.name, 'ttlSec']} rules={[{ required: true }]} initialValue={300}><NumberWithUnit unit="s" min={1} max={86400} style={{ width: 160 }} aria-label="Time to live" /></Form.Item></Col>
                    <Col flex="0 0 32px"><RemoveButton what="cached operation" onClick={() => remove(f.name)} /></Col>
                  </Row>
                ))}
                <div><Button icon={<PlusOutlined />} disabled={!opsOf('GET').length} onClick={() => add({ ttlSec: 300 })}>Cache an operation</Button></div>
              </Flex>
            )}
          </Form.List>
        </Section>
        <Section title={<>Idempotency <Typography.Text type="secondary" code style={{ fontWeight: 400 }}>sf-idempotency-v1</Typography.Text></>}
          description="POST create operations. A retry with the same Idempotency-Key and payload gets the first answer (Idempotent-Replayed: true); the same key with another payload gets 422.">
          <Row gutter={16}>
            <Col xs={24} xl={12}><Form.Item name={['patterns', 'idempotency', 'operations']} label="Operations"><Select mode="multiple" options={opsOf('POST')} placeholder="POST operations with Idempotency-Key" /></Form.Item></Col>
            <Col xs={12} xl={6}><Form.Item name={['patterns', 'idempotency', 'ttlSec']} label="Remember keys for" initialValue={86400}><NumberWithUnit unit="s" min={60} max={604800} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={12} xl={6}><Form.Item name={['patterns', 'idempotency', 'required']} label="Header required" valuePropName="checked" initialValue={false}><Switch /></Form.Item></Col>
          </Row>
        </Section>
      </>
    ),
    sharedflows: (
      <>
        <Section title="Platform shared flows in this proxy" description="Called from the proxy's flows. Pick a platform shared flow or type the name of one that already exists in Apigee. Logging, tracing and security are added to every proxy by flow hooks – do not list them here.">
          <Row gutter={16}>
            <Col xs={24} xl={12}><Form.Item name={['sharedFlows', 'preFlow']} label="Proxy PreFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} placeholder="none" /></Form.Item></Col>
            <Col xs={24} xl={12}><Form.Item name={['sharedFlows', 'postFlow']} label="Proxy PostFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} placeholder="none" /></Form.Item></Col>
            <Col xs={24} xl={12}><Form.Item name={['sharedFlows', 'targetPreFlow']} label="Target PreFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} placeholder="none" /></Form.Item></Col>
            <Col xs={24} xl={12}><Form.Item name={['sharedFlows', 'targetPostFlow']} label="Target PostFlow"><Select mode="tags" options={PLATFORM_SHARED_FLOWS} placeholder="none" /></Form.Item></Col>
          </Row>
        </Section>
        <Section title="Request new shared flows" description="Each new shared flow is scaffolded in the APIM repository with its own pipeline.">
          <Form.List name={['sharedFlows', 'newSharedFlows']}>
            {(fields, { add, remove }) => (
              <Flex vertical gap={8} style={{ marginBottom: 12 }}>
                {fields.length > 0 && <Row gutter={8} wrap={false}><Col flex="1 1 160px"><Hint>Name</Hint></Col><Col flex="1.4 1 160px"><Hint>Purpose</Hint></Col><Col flex="0 0 32px"></Col></Row>}
                {fields.map((f) => (
                  <Row key={f.key} gutter={8} wrap={false} align="top">
                    <Col flex="1 1 160px"><Form.Item style={{ marginBottom: 0 }} name={[f.name, 'name']} rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'kebab-case, e.g. sf-name-v1' }]}><Input placeholder="sf-name-v1" aria-label="Shared flow name" /></Form.Item></Col>
                    <Col flex="1.4 1 160px"><Form.Item style={{ marginBottom: 0 }} name={[f.name, 'description']}><Input placeholder="purpose" aria-label="Purpose" /></Form.Item></Col>
                    <Col flex="0 0 32px"><RemoveButton what="shared flow" onClick={() => remove(f.name)} /></Col>
                  </Row>
                ))}
                <div><Button icon={<PlusOutlined />} onClick={() => add()}>Add shared flow</Button></div>
              </Flex>
            )}
          </Form.List>
        </Section>
      </>
    ),
    consumers: (
      <Section title="Consumers" description={external ? 'The apps that call this API in dev. Partner and external apps belong to an AppGroup (company) and need the SHA-256 fingerprint of their client certificate.' : 'The apps that call this API in dev; each gets an app and a key for the API product.'}>
        <Form.List name="consumers">
          {(fields, { add, remove }) => (
            <>
              {fields.map((f, i) => (
                <Card key={f.key} size="small" type="inner" title={`Consumer ${i + 1}`} extra={<RemoveButton what="consumer" onClick={() => remove(f.name)} />} style={{ marginBottom: 12 }}>
                  <Row gutter={16}>
                    <Col xs={24} xl={6}><Form.Item name={[f.name, 'kind']} label="App type" initialValue={external ? 'APP_GROUP' : 'DEVELOPER'}>
                      <Select options={[{ value: 'DEVELOPER', label: 'Developer app' }, { value: 'APP_GROUP', label: 'AppGroup app' }]} />
                    </Form.Item></Col>
                    <Col xs={24} xl={6}><Form.Item name={[f.name, 'consumerName']} label="Consumer name" rules={[{ required: true }]}><Input /></Form.Item></Col>
                    <Col xs={24} xl={6}><Form.Item name={[f.name, 'appName']} label="App name" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'kebab-case' }]}><Input /></Form.Item></Col>
                    <Col xs={24} xl={6}><Form.Item noStyle shouldUpdate>{() => form.getFieldValue(['consumers', f.name, 'kind']) === 'APP_GROUP'
                      ? <Form.Item name={[f.name, 'appGroupName']} label="AppGroup name" rules={[{ required: true }]}><Input /></Form.Item>
                      : <Form.Item name={[f.name, 'developerEmail']} label="Developer email" rules={[{ required: true, type: 'email' }]}><Input /></Form.Item>}
                    </Form.Item></Col>
                    <Col xs={24} xl={6}><Form.Item name={[f.name, 'firstName']} label="First name"><Input /></Form.Item></Col>
                    <Col xs={24} xl={6}><Form.Item name={[f.name, 'lastName']} label="Last name"><Input /></Form.Item></Col>
                    <Col xs={24} xl={12}><Form.Item name={[f.name, 'callbackUrl']} label="Callback URL"><Input placeholder="https://" /></Form.Item></Col>
                    {external && <Col span={24}><Form.Item name={[f.name, 'certFingerprint']} label="Client certificate SHA-256 fingerprint" rules={[{ required: true }]}><Input placeholder="AB:CD:…" style={{ fontFamily: token.fontFamilyCode }} /></Form.Item></Col>}
                  </Row>
                </Card>
              ))}
              <Button icon={<PlusOutlined />} onClick={() => add({ kind: external ? 'APP_GROUP' : 'DEVELOPER', attributes: {} })}>Add consumer</Button>
            </>
          )}
        </Form.List>
      </Section>
    ),
    product: (
      <Section title="API product" description="The product bundles the API for consumers. Key approval = whether a new app key needs approval before it works.">
        <Row gutter={16}>
          <Col xs={24} xl={12}><Form.Item name={['product', 'name']} label="Product name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col xs={24} xl={12}><Form.Item name={['product', 'displayName']} label="Display name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col xs={24} xl={12}><Form.Item name={['product', 'approvalType']} label="Key approval"><Radio.Group optionType="button" options={[{ value: 'manual', label: 'Manual' }, { value: 'auto', label: 'Automatic' }]} /></Form.Item></Col>
          <Col xs={24} xl={12}><Form.Item name={['product', 'environments']} label="Environments"><Select mode="tags" placeholder="e.g. eval" /></Form.Item></Col>
        </Row>
      </Section>
    ),
  };

  const issuesByStep = STEPS.map((s) => ({ ...s, list: issues.filter((i) => stepOf(i.path) === s.key) })).filter((s) => s.list.length);
  const unplaced = issues.filter((i) => !stepOf(i.path));
  const r = req.data;

  return (
    <div>
      <PageHeader
        title={<>{r?.design_title} <Typography.Text type="secondary" style={{ fontWeight: 400, fontSize: '0.8em' }}>v{r?.design_version}</Typography.Text> {r?.status && <StatusTag status={r.status} />}</>}
        subtitle={<>Development form · consumer type <ConsumerTypeTag type={r?.design.consumer_type ?? ''} /> · resource paths come from the approved YAML</>}
        extra={<Link to={`/dev-requests/${id}`}>Request details</Link>}
      />
      {issues.length > 0 && (
        <Alert type="error" showIcon style={{ marginBottom: 16 }} message={`${issues.length} issue${issues.length === 1 ? '' : 's'} to fix before submitting`}
          description={
            <Flex vertical gap={4}>
              {issuesByStep.map((s) => (
                <div key={s.key}>
                  <Typography.Link strong onClick={() => goTo(s.key, s.list[0].path)}>{s.label}</Typography.Link>
                  <Bullets items={s.list.map((i) => <><Typography.Link underline onClick={() => goTo(s.key, i.path)}>{i.message}</Typography.Link>{i.path && <Typography.Text type="secondary" code style={{ marginLeft: 8 }}>{i.path}</Typography.Text>}</>)} />
                </div>
              ))}
              {unplaced.length > 0 && <Bullets items={unplaced.map((i) => <>{i.message}{i.path && <Typography.Text type="secondary" code style={{ marginLeft: 8 }}>{i.path}</Typography.Text>}</>)} />}
            </Flex>
          } />
      )}
      {validatedOk && !issues.length && !dirty && <Alert type="success" showIcon style={{ marginBottom: 16 }} message="All checks passed – ready to submit for review." />}
      {hints.length > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Pattern hints (F6) – the reviewer checks these"
          description={<Bullets items={hints} />} />
      )}
      <Card styles={{ body: { paddingTop: 4 } }}>
        <Form form={form} layout="vertical" preserve scrollToFirstError={false}
          onValuesChange={(changed) => {
            setDirty(true);
            setValidatedOk(false);
            // a problem the server reported for a field goes away once that field is edited (Validate checks again)
            const edited = leafPaths(changed);
            setIssues((list) => (list.some((i) => edited.includes(i.path)) ? list.filter((i) => !edited.includes(i.path)) : list));
          }}
          onFieldsChange={refreshFieldErrors}>
          <Tabs activeKey={step} onChange={(k) => setStep(k as StepKey)}
            renderTabBar={() => (
              // All ten steps visible at once (five per row on wide screens), each with its problem count
              <Row gutter={[8, 8]} role="tablist" aria-label="Steps of the development form" style={{ margin: '12px 0 20px' }}>
                {STEPS.map((s, i) => {
                  const n = problems.get(s.key) ?? 0;
                  const active = s.key === step;
                  return (
                    <Col key={s.key} xs={12} md={8} xl={{ flex: '20%' }} style={{ minWidth: 0 }}>
                      <Button block role="tab" aria-selected={active} id={`drf-tab-${s.key}`} onClick={() => setStep(s.key)}
                        color={active ? 'primary' : n ? 'danger' : 'default'} variant={active ? 'filled' : 'outlined'}
                        style={{ justifyContent: 'flex-start', fontWeight: active ? 600 : 400, overflow: 'hidden', paddingInline: 10 }}>
                        <Avatar size={20} style={{ flex: 'none', fontSize: token.fontSizeSM - 1, background: n ? token.colorError : active ? token.colorPrimary : token.colorFillSecondary, color: n || active ? token.colorWhite : token.colorText }}>{i + 1}</Avatar>
                        <Typography.Text ellipsis style={{ flex: 1, textAlign: 'start', color: 'inherit' }}>{s.label}</Typography.Text>
                        {n > 0 && <Badge count={n} size="small" title={`${n} to fix`} />}
                      </Button>
                    </Col>
                  );
                })}
              </Row>
            )}
            items={STEPS.map((s) => ({ key: s.key, forceRender: true, label: s.label, children: panes[s.key] }))} />
        </Form>
      </Card>
      {/* Action bar docked to the bottom edge of the page panel while the form scrolls (no Ant Design component docks
          inside a scroll container edge to edge, so position and edges are set here – colours come from the theme). */}
      <Flex wrap justify="space-between" align="center" gap="small large" role="region" aria-label="Form actions"
        style={{ position: 'sticky', bottom: -48, zIndex: 5, margin: `20px -${edge}px -48px`, padding: `12px ${edge}px 14px`, background: token.colorBgLayout, borderTop: `1px solid ${token.colorBorderSecondary}`, boxShadow: token.boxShadowTertiary }}>
        <Flex vertical gap={2} style={{ minWidth: 200 }}>
          <Typography.Text type="secondary">Step {stepIndex + 1} of {STEPS.length} · <Typography.Text strong>{STEPS[stepIndex]?.label}</Typography.Text></Typography.Text>
          <Progress percent={((stepIndex + 1) / STEPS.length) * 100} showInfo={false} size="small" style={{ width: 180, margin: 0 }} />
          <span aria-live="polite">
            {issueCount > 0 ? <Badge status="error" text={`${issueCount} to fix`} />
              : dirty ? <Badge status="warning" text="Unsaved changes" />
              : savedAt ? <Badge status="success" text={`Draft saved at ${savedAt}`} />
              : <Badge status="default" text="No changes yet" />}
          </span>
        </Flex>
        <Flex wrap align="center" gap="small" style={{ marginLeft: 'auto' }}>
          {stepIndex > 0 && (
            <Button type="text" icon={<ArrowLeft size={14} />} onClick={() => setStep(STEPS[stepIndex - 1].key)}>Back</Button>
          )}
          {stepIndex < STEPS.length - 1 && (
            <Button onClick={() => setStep(STEPS[stepIndex + 1].key)} iconPosition="end" icon={<ArrowRight size={14} />}>
              {screens.xl ? `Next: ${STEPS[stepIndex + 1].label}` : 'Next'}
            </Button>
          )}
          <Divider type="vertical" style={{ height: 24 }} />
          <Tooltip title="Ctrl+S"><Button loading={busy === 'save'} onClick={() => action('save')}>Save draft</Button></Tooltip>
          <Button loading={busy === 'validate'} onClick={() => action('validate')}>Validate</Button>
          <Button type="primary" loading={busy === 'submit'} onClick={() => action('submit')}>Submit for review</Button>
        </Flex>
      </Flex>
    </div>
  );
}
