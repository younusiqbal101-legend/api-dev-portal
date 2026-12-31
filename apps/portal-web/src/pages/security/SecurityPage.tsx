import { useEffect, useState } from 'react';
import {
  Alert, App, Button, Card, Checkbox, Col, DatePicker, Drawer, Empty, Form, Input, InputNumber, List, Modal, Progress, Radio, Row, Select, Space, Statistic,
  Switch, Table, Tabs, Tag, Timeline, Typography, Flex, theme } from 'antd';
import { useScreen } from '../../layout/shellTheme';
import { Descriptions } from '../../components/ui';
import dayjs from 'dayjs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, CircleHelp, XCircle } from 'lucide-react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { ConsumerTypeTag, Lines, PageHeader, ReadBackFacts, StatusTag, Tags, fmtDate, linkLabel } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import type { Role, SecCoverageRow, SecDeployment, SecException, SecProfile } from '../../types';

/** Who does what (F2 RACI): SECURITY accountable (profiles, settings, exceptions), ARCH + DEV responsible. ADMIN passes every check. */
export const SEC_STAFF: Role[] = ['SECURITY', 'ARCHITECT', 'OPS', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER'];
export const SEC_OWNERS: Role[] = ['SECURITY'];
export const SEC_DEPLOYERS: Role[] = ['SECURITY', 'OPS', 'ARCHITECT'];
export const EXCEPTION_REQUESTERS: Role[] = ['DEVELOPER', 'ARCHITECT', 'OPS', 'SECURITY'];

const Ok = ({ ok }: { ok: boolean | null }) =>
  ok === null ? <CircleHelp size={16} color="#8c8c8c" /> : ok ? <CheckCircle2 size={16} color="#389e0d" /> : <XCircle size={16} color="#cf1322" />;
const ProfileTag = ({ name }: { name: string | null }) => (name ? <Tag color="geekblue">{name}</Tag> : <Tag color="orange">no profile</Tag>);
const RULE_LABEL: Record<string, string> = { NO_PROFILE: 'No profile', OWN_AUTH: 'Own authentication', OTHER: 'Other' };

function useEnvironments() {
  const std = useQuery({ queryKey: ['sec-standard'], queryFn: api.security.standard });
  const envs = std.data ? [...std.data.environments.nonProduction, std.data.environments.production] : [];
  return { std, envs, prod: std.data?.environments.production };
}

function EnvPicker({ value, onChange, envs, prod }: { value?: string; onChange: (e: string) => void; envs: string[]; prod?: string }) {
  return (
    <Radio.Group value={value} onChange={(e) => onChange(e.target.value)} optionType="button" size="small">
      {envs.map((e) => <Radio.Button key={e} value={e}>{e}{e === prod ? ' (production)' : ''}</Radio.Button>)}
    </Radio.Group>
  );
}

// ---------------------------------------------------------------- Coverage
function CoverageTab() {
  const { prod } = useEnvironments();
  const { data: c, isLoading } = useQuery({ queryKey: ['sec-coverage'], queryFn: api.security.coverage });
  const { token } = theme.useToken();
  if (isLoading || !c) return <ListSkeleton rows={6} />;
  const k = c.kpis;
  const warn = { color: token.colorWarningText };
  return (
    <Flex vertical gap={16}>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}>
          <Statistic title="Proxies with a profile" value={k.enforcedPct} suffix="%" valueStyle={k.enforcedPct < 100 ? warn : undefined} />
          {/* Coverage at a glance: the bar fills as proxies move to a profile */}
          <Progress percent={k.enforcedPct} showInfo={false} size="small" status={k.enforcedPct === 100 ? 'success' : 'normal'} style={{ margin: '4px 0 0' }} />
          <Typography.Text type="secondary">{k.withProfile} of {k.proxies}</Typography.Text>
        </Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Legacy (own authentication)" value={k.legacy} valueStyle={k.legacy ? warn : undefined} />{k.legacy > 0 && <Typography.Text type="secondary">move them to a profile</Typography.Text>}</Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Exceptions open / active" value={`${k.openExceptionRequests} / ${k.activeExceptions}`} /><Typography.Text type="secondary">{k.exceptionsEndingIn14Days} end within 14 days</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Client certificates expiring ≤ 30 days" value={k.certificatesExpiringIn30Days} valueStyle={k.certificatesExpiringIn30Days ? warn : undefined} /></Card></Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} xxl={16}>
          <Card size="small" title="Proxies" style={{ marginBottom: 16 }}>
            <Table<SecCoverageRow> size="small" rowKey="proxyName" dataSource={c.proxies} pagination={{ pageSize: 15, hideOnSinglePage: true }}
              columns={[
                { title: 'Proxy', dataIndex: 'proxyName', render: (p: string, r) => (r.devRequestId ? <Link to={`/dev-requests/${r.devRequestId}`}><code>{p}</code></Link> : <code>{p}</code>), sorter: (a, b) => a.proxyName.localeCompare(b.proxyName) },
                { title: 'Profile', dataIndex: 'profile', render: (p: string | null, r) => <><ProfileTag name={p} />{r.profileVersion ? <Typography.Text type="secondary"> v{r.profileVersion}</Typography.Text> : null}</>,
                  filters: [{ text: 'no profile', value: '' }, ...['internal-apikey', 'internal-jwt', 'partner-mtls-oauth', 'public-pkce', 'system-gcp'].map((x) => ({ text: x, value: x }))], onFilter: (v, r) => (r.profile ?? '') === v },
                { title: 'Consumer', dataIndex: 'consumerType', responsive: ['md'], render: (t: string | null) => (t ? <ConsumerTypeTag type={t} /> : '–') },
                { title: 'Live in', dataIndex: 'environments', responsive: ['sm'], render: (e: string[]) => e.map((x) => <Tag key={x} color={x === prod ? 'red' : undefined}>{x}</Tag>) },
                { title: 'Registered', responsive: ['lg'], render: (_: unknown, r) => (r.profile ? (r.registeredIn.length ? r.registeredIn.map((x) => <Tag key={x} color="green">{x}</Tag>) : <Tag color="red">nowhere – deploy security</Tag>) : '–') },
                { title: 'Exceptions', responsive: ['lg'], render: (_: unknown, r) => r.exceptions.map((e) => <Tag key={e.id} color="gold">{RULE_LABEL[e.rule]} until {e.validTo}</Tag>) },
              ]} />
          </Card>
        </Col>
        <Col xs={24} xxl={8}>
          {/* Two short cards: side by side under the table, stacked beside it on very wide screens */}
          <Row gutter={[16, 16]}><Col xs={24} md={12} xxl={24}><Card size="small" title="Last deployment per environment" style={{ height: '100%' }}>
            {c.deployments.length ? (
              <List size="small" dataSource={c.deployments} renderItem={(d) => (
                <List.Item>
                  <Space direction="vertical" size={0}>
                    <Space><Tag color={d.environment === prod ? 'red' : 'blue'}>{d.environment}</Tag><Link to={`/security/deployments/${d.id}`}>{fmtDate(d.createdAt)}</Link><StatusTag status={d.status} /></Space>
                    <Typography.Text type="secondary">{d.proxies} proxies registered{d.skipped.length ? `, ${d.skipped.length} skipped (${d.skipped.map((s) => s.proxy).join(', ')})` : ''}</Typography.Text>
                  </Space>
                </List.Item>
              )} />
            ) : <Empty description="No security deployment yet" />}
          </Card></Col>
          <Col xs={24} md={12} xxl={24}><Card size="small" title="Certificates expiring ≤ 30 days" style={{ height: '100%' }}>
            {c.certificates.length ? (
              <Table size="small" rowKey={(r) => `${r.app_name}:${r.environment}`} pagination={false} dataSource={c.certificates}
                columns={[{ title: 'App', dataIndex: 'app_name' }, { title: 'Env', dataIndex: 'environment' }, { title: 'Expires', dataIndex: 'cert_not_after', render: (d: string) => fmtDate(d) }]} />
            ) : <Typography.Text type="secondary">None</Typography.Text>}
          </Card></Col></Row>
        </Col>
      </Row>
    </Flex>
  );
}

// ---------------------------------------------------------------- Profiles
function ProfileEditor({ profile, envs, onClose }: { profile: SecProfile; envs: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    form.setFieldsValue({
      status: profile.status,
      algorithms: profile.params.jwt.algorithms,
      idp: envs.map((e) => ({ env: e, issuer: profile.params.jwt.issuer[e] ?? '', jwksUri: profile.params.jwt.jwksUri[e] ?? '' })),
      ...profile.params.threat,
      notes: profile.notes ?? '',
      comment: '',
    });
  }, [profile, envs, form]);
  const save = async () => {
    const v = await form.validateFields();
    const issuer: Record<string, string> = {};
    const jwksUri: Record<string, string> = {};
    for (const r of v.idp ?? []) {
      if (r.issuer?.trim()) issuer[r.env] = r.issuer.trim();
      if (r.jwksUri?.trim()) jwksUri[r.env] = r.jwksUri.trim();
    }
    setBusy(true);
    try {
      await api.security.saveProfile(profile.name, {
        status: v.status,
        params: { jwt: { algorithms: v.algorithms, issuer, jwksUri }, threat: { maxPayloadKb: v.maxPayloadKb, json: v.json, xml: v.xml, regex: v.regex } },
        notes: v.notes?.trim() || null,
        comment: v.comment,
        version: profile.version,
      });
      message.success(`${profile.name} saved. It reaches the gateway with the next security deployment of each environment.`);
      qc.invalidateQueries({ queryKey: ['sec-profiles'] });
      qc.invalidateQueries({ queryKey: ['sec-profile', profile.name] });
      onClose();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title={`Edit profile ${profile.name}`} width={820} onCancel={onClose} onOk={save} okText="Save" confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical">
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Form.Item name="status" label="Status" extra="DEPRECATED: no new APIs. RETIRED: only when no proxy uses it.">
              <Radio.Group optionType="button" options={['ACTIVE', 'DEPRECATED', 'RETIRED'].map((x) => ({ value: x, label: x }))} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="maxPayloadKb" label="Payload ceiling (KB)" rules={[{ required: true }]} extra="A proxy may set a lower limit, never a higher one.">
              <InputNumber min={1} max={10240} style={{ width: 160 }} />
            </Form.Item>
          </Col>
        </Row>
        <Space size="large" style={{ marginBottom: 12 }}>
          <Form.Item name="json" valuePropName="checked" noStyle><Checkbox>JSON threat protection</Checkbox></Form.Item>
          <Form.Item name="xml" valuePropName="checked" noStyle><Checkbox>XML threat protection</Checkbox></Form.Item>
          <Form.Item name="regex" valuePropName="checked" noStyle><Checkbox>Injection patterns (path, query)</Checkbox></Form.Item>
        </Space>
        {profile.idpParams && (
          <Card size="small" title="Identity provider per environment" style={{ marginBottom: 12 }}>
            <Form.Item name="algorithms" label="Allowed JWT algorithms" rules={[{ required: true, type: 'array', min: 1 }]}>
              <Checkbox.Group options={['RS256', 'ES256']} />
            </Form.Item>
            <Form.List name="idp">
              {(fields) => fields.map((f) => (
                <Row key={f.key} gutter={8} align="middle">
                  <Col xs={24} sm={4}><Form.Item name={[f.name, 'env']} noStyle><Input disabled /></Form.Item></Col>
                  <Col xs={24} sm={10}><Form.Item name={[f.name, 'issuer']} rules={[{ pattern: /^https:\/\/\S+$/, message: 'https URL' }]} style={{ marginBottom: 8 }}><Input placeholder="Issuer (iss), https://…" /></Form.Item></Col>
                  <Col xs={24} sm={10}><Form.Item name={[f.name, 'jwksUri']} rules={[{ pattern: /^https:\/\/\S+$/, message: 'https URL' }]} style={{ marginBottom: 8 }}><Input placeholder="JWKS URI, https://…/jwks" /></Form.Item></Col>
                </Row>
              ))}
            </Form.List>
            <Typography.Text type="secondary">An environment without issuer and JWKS cannot serve this profile: proxies using it are not registered there and answer 503.</Typography.Text>
          </Card>
        )}
        <Form.Item name="notes" label="Notes"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        <Form.Item name="comment" label="Why this change (kept in the history)" rules={[{ required: true, min: 3 }]}><Input maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

function ProfileHistory({ name, onClose }: { name: string; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['sec-profile', name], queryFn: () => api.security.profile(name) });
  return (
    <Drawer open title={`History – ${name}`} width={560} onClose={onClose}>
      {!data ? <ListSkeleton rows={4} /> : (
        <Timeline items={(data.history ?? []).map((h) => ({
          children: (
            <>
              <Space><b>v{h.version}</b><StatusTag status={h.status} /><Typography.Text type="secondary">{fmtDate(h.created_at)} · {h.actor_name ?? 'migration'}</Typography.Text></Space>
              <div>{h.comment}</div>
              {h.changed.length > 0 && <div>{h.changed.map((c) => <Tag key={c}>{c}</Tag>)}</div>}
            </>
          ),
        }))} />
      )}
    </Drawer>
  );
}

function ProfilesTab() {
  const { hasRole } = useAuth();
  const { envs } = useEnvironments();
  const { data, isLoading } = useQuery({ queryKey: ['sec-profiles'], queryFn: api.security.profiles });
  const [edit, setEdit] = useState<SecProfile | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const owner = hasRole(...SEC_OWNERS);
  if (isLoading || !data) return <ListSkeleton rows={5} />;
  return (
    <>
      {!owner && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Security owns the profile parameters. The structure of each profile (mechanism, mTLS, CORS rule) is fixed by the platform." />}
      <Row gutter={[16, 16]}>
        {data.map((p) => (
          <Col key={p.name} xs={24} xl={12}>
            <Card size="small" styles={{ title: { whiteSpace: 'normal' } }} title={<Space size={[8, 4]} wrap><code>{p.name}</code><StatusTag status={p.status} /><Typography.Text type="secondary">v{p.version}</Typography.Text></Space>}
              extra={<Space><Button size="small" onClick={() => setHistory(p.name)}>History</Button>{owner && <Button size="small" type="primary" onClick={() => setEdit(p)}>Edit</Button>}</Space>}>
              <Typography.Paragraph style={{ marginBottom: 8 }}><b>{p.title}</b> – {p.consumer}</Typography.Paragraph>
              <Descriptions size="small" column={1}>
                <Descriptions.Item label="Mechanism">{p.mechanisms}</Descriptions.Item>
                <Descriptions.Item label="Consumer types">{p.consumerTypes.map((t) => <ConsumerTypeTag key={t} type={t} />)}</Descriptions.Item>
                <Descriptions.Item label="Rules">
                  <Space wrap>
                    {p.mtls && <Tag>mTLS</Tag>}{p.certBinding && <Tag>certificate binding</Tag>}<Tag>CORS {p.cors}</Tag>{p.scopes && <Tag>scopes per operation</Tag>}
                    {p.audience !== 'none' && <Tag>audience {p.audience}</Tag>}{p.serviceAccounts && <Tag>allowed service accounts</Tag>}
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label="Threat protection">
                  ≤ {p.params.threat.maxPayloadKb} KB{p.params.threat.json && ' · JSON'}{p.params.threat.xml && ' · XML'}{p.params.threat.regex && ' · injection patterns'}
                </Descriptions.Item>
                {p.idpParams && (
                  <Descriptions.Item label="IdP">
                    <div>
                      <div>{p.params.jwt.algorithms.join(', ')}</div>
                      {envs.map((e) => <div key={e} style={{ marginTop: 4 }}><Tags><Tag style={{ margin: 0 }}>{e}</Tag>{p.params.jwt.issuer[e] ? <code className="code-wrap">{p.params.jwt.issuer[e]}</code> : <Tag color="red" style={{ margin: 0 }}>issuer not set</Tag>}</Tags></div>)}
                    </div>
                  </Descriptions.Item>
                )}
                <Descriptions.Item label="Used by">{p.proxies.length ? <Tags>{p.proxies.map((x) => <Tag key={x} style={{ margin: 0 }}>{x}</Tag>)}</Tags> : <Typography.Text type="secondary">no proxy yet</Typography.Text>}</Descriptions.Item>
                {p.notes && <Descriptions.Item label="Notes">{p.notes}</Descriptions.Item>}
              </Descriptions>
              {p.missingIdp.length > 0 && <Alert type="warning" showIcon style={{ marginTop: 8 }} message={`Not usable in ${p.missingIdp.join(', ')}: issuer / JWKS missing`} />}
            </Card>
          </Col>
        ))}
      </Row>
      {edit && <ProfileEditor profile={edit} envs={envs} onClose={() => setEdit(null)} />}
      {history && <ProfileHistory name={history} onClose={() => setHistory(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- Environments (settings + what is live)
function EnvironmentTab({ env, prod }: { env: string; prod?: string }) {
  const qc = useQueryClient();
  const { message, modal } = App.useApp();
  const { hasRole } = useAuth();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const all = useQuery({ queryKey: ['sec-settings'], queryFn: api.security.settings });
  const status = useQuery({ queryKey: ['sec-status', env], queryFn: () => api.security.status(env), enabled: !!env });
  const s = all.data?.find((x) => x.environment === env);
  const owner = hasRole(...SEC_OWNERS);
  useEffect(() => {
    if (s) form.setFieldsValue(s);
  }, [s, form]);
  if (!s) return <ListSkeleton rows={4} />;
  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const r = await api.security.saveSettings(env, { requireProfile: v.requireProfile, unregisteredThreat: v.unregisteredThreat, unregisteredMaxPayloadKb: v.unregisteredMaxPayloadKb, version: s.version });
      qc.invalidateQueries({ queryKey: ['sec-settings'] });
      qc.invalidateQueries({ queryKey: ['sec-status', env] });
      if (r.warnings?.length) modal.warning({ title: 'Saved – these proxies will be refused after the next deployment', content: <List size="small" dataSource={r.warnings} renderItem={(w) => <List.Item>{w}</List.Item>} /> });
      else message.success(`Settings of ${env} saved. Apply them on the Deployments tab.`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const st = status.data;
  return (
    <Row gutter={16}>
      <Col xs={24} xl={10}>
        <Card size="small" title={`Settings of ${env}`} style={{ marginBottom: 16 }}>
          {!s.saved && <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`No settings saved for ${env} yet: these are the defaults. Save them before the first deployment.`} />}
          <Form form={form} layout="vertical" disabled={!owner}>
            <Form.Item name="requireProfile" label="Require a security profile" valuePropName="checked"
              extra="On: a proxy without a profile and without a NO_PROFILE exception gets 403 AUTH.PROFILE_MISSING. Turn on after the legacy proxies are migrated.">
              <Switch />
            </Form.Item>
            <Form.Item name="unregisteredThreat" label="Threat protection for proxies without a profile" valuePropName="checked"
              extra="JSON / XML structure, injection patterns and the payload limit below, also for legacy proxies.">
              <Switch />
            </Form.Item>
            <Form.Item name="unregisteredMaxPayloadKb" label="Payload limit for proxies without a profile (KB)" rules={[{ required: true }]}>
              <InputNumber min={1} max={10240} style={{ width: 160 }} />
            </Form.Item>
          </Form>
          <Button type="primary" loading={busy} disabled={!owner} onClick={save}>Save settings</Button>
          {s.saved && <div style={{ marginTop: 8 }}><Typography.Text type="secondary">Version {s.version} · saved {fmtDate(s.updatedAt)} by {s.updatedBy ?? '–'}</Typography.Text></div>}
          {!owner && <div><Typography.Text type="secondary">Changing settings needs the SECURITY role.</Typography.Text></div>}
        </Card>
      </Col>
      <Col xs={24} xl={14}>
        {!st ? <ListSkeleton rows={4} /> : st.production ? <Alert type="info" showIcon message="Production" description={st.note} /> : (
          <>
            {st.mocked && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Apigee is mocked: nothing can be read back. Live values appear with INTEGRATIONS_MODE=live." />}
            <Card size="small" title="What is live" extra={<Button size="small" loading={status.isFetching} onClick={() => status.refetch()}>Check again</Button>} style={{ marginBottom: 16 }}>
              <List size="small" dataSource={st.checks} renderItem={(c) => <List.Item><div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><span style={{ display: 'inline-flex', flex: 'none', paddingTop: 3 }}><Ok ok={c.ok} /></span><span style={{ minWidth: 0 }}>{c.text}</span></div></List.Item>} />
              {st.kvm?.diff && (st.kvm.diff.missing.length + st.kvm.diff.stale.length + st.kvm.diff.extra.length > 0) && (
                <Descriptions size="small" column={1} style={{ marginTop: 8 }}>
                  {st.kvm.diff.missing.length > 0 && <Descriptions.Item label="Missing">{st.kvm.diff.missing.map((k) => <Tag key={k} color="red">{k}</Tag>)}</Descriptions.Item>}
                  {st.kvm.diff.stale.length > 0 && <Descriptions.Item label="Outdated">{st.kvm.diff.stale.map((k) => <Tag key={k} color="orange">{k}</Tag>)}</Descriptions.Item>}
                  {st.kvm.diff.extra.length > 0 && <Descriptions.Item label="Not in the portal">{st.kvm.diff.extra.map((k) => <Tag key={k}>{k}</Tag>)}</Descriptions.Item>}
                </Descriptions>
              )}
            </Card>
            <Card size="small" title="Shared flows (deployed revisions)" style={{ marginBottom: 16 }}>
              <Table size="small" rowKey="name" pagination={false} dataSource={st.sharedFlows}
                columns={[
                  { title: 'Shared flow', dataIndex: 'name', render: (n: string) => <code>{n}</code> },
                  { title: 'Revisions', render: (_: unknown, r) => (r.error ? <Tag color="orange">{r.error}</Tag> : r.revisions === null ? '–' : r.revisions.length ? r.revisions.join(', ') : <Tag color="red">not deployed</Tag>) },
                ]} />
            </Card>
            {st.expected && st.expected.skipped.length > 0 && (
              <Alert type="warning" showIcon message="Not registrable in this environment (they answer 503 until fixed)" description={st.expected.skipped.map((s) => <div key={s.proxy}><code>{s.proxy}</code>: {s.reason}</div>)} />
            )}
          </>
        )}
        {env === prod && <Alert type="warning" showIcon style={{ marginTop: 12 }} message="Production: saved settings are applied by the manual release-prod Jenkins job after the pull request is merged." />}
      </Col>
    </Row>
  );
}

// ---------------------------------------------------------------- Exceptions
function ExceptionRequest({ envs, onClose }: { envs: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const { std } = useEnvironments();
  const max = std.data?.maxExceptionDays ?? 180;
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await api.security.requestException({ ...v, validTo: v.validTo.format('YYYY-MM-DD') });
      message.success('Exception requested. Security decides; you get a notification.');
      qc.invalidateQueries({ queryKey: ['sec-exceptions'] });
      onClose();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title="Request a security exception" width={720} onCancel={onClose} onOk={submit} okText="Request" confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ rule: 'NO_PROFILE', environments: envs.slice(0, 1) }}>
        <Row gutter={16}>
          <Col xs={24} sm={12}><Form.Item name="proxyName" label="Proxy" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'Proxy name' }]}><Input placeholder="orders-v1" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="apimTask" label="APIM task / ticket" rules={[{ required: true }]}><Input placeholder="APIM-1234" /></Form.Item></Col>
        </Row>
        <Form.Item name="rule" label="Deviation" extra={std.data ? std.data.exceptionRules[form.getFieldValue('rule') as 'NO_PROFILE'] : undefined}>
          <Radio.Group optionType="button" options={Object.entries(RULE_LABEL).map(([value, label]) => ({ value, label }))} />
        </Form.Item>
        <Row gutter={16}>
          <Col xs={24} sm={14}><Form.Item name="environments" label="Environments" rules={[{ required: true, type: 'array', min: 1 }]}><Checkbox.Group options={envs} /></Form.Item></Col>
          <Col xs={24} sm={10}>
            <Form.Item name="validTo" label={`Valid until (max ${max} days)`} rules={[{ required: true }]}>
              <DatePicker disabledDate={(d) => d.isBefore(dayjs().add(1, 'day'), 'day') || d.isAfter(dayjs().add(max, 'day'), 'day')} />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="justification" label="Why the standard cannot be met" rules={[{ required: true, min: 20 }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
        <Form.Item name="compensatingControls" label="What reduces the risk meanwhile" rules={[{ required: true, min: 10 }]}><Input.TextArea rows={2} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}

function ExceptionsTab() {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole, user } = useAuth();
  const { envs } = useEnvironments();
  const [status, setStatus] = useState<string | undefined>();
  const [requesting, setRequesting] = useState(false);
  const [deciding, setDeciding] = useState<{ e: SecException; mode: 'decide' | 'revoke' } | null>(null);
  const [form] = Form.useForm();
  const { data, isLoading } = useQuery({ queryKey: ['sec-exceptions', status], queryFn: () => api.security.exceptions({ status }) });
  const owner = hasRole(...SEC_OWNERS);
  const act = async (decision?: 'APPROVED' | 'REJECTED') => {
    if (!deciding) return;
    const v = await form.validateFields();
    try {
      if (deciding.mode === 'revoke') await api.security.revokeException(deciding.e.id, v.comment);
      else await api.security.decideException(deciding.e.id, { decision: decision!, comment: v.comment, validTo: v.validTo ? v.validTo.format('YYYY-MM-DD') : undefined });
      message.success('Saved. It takes effect with the next security deployment and pipeline run.');
      qc.invalidateQueries({ queryKey: ['sec-exceptions'] });
      setDeciding(null);
      form.resetFields();
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  return (
    <>
      <Space wrap style={{ marginBottom: 12 }}>
        <Select allowClear placeholder="All statuses" style={{ width: 200 }} value={status} onChange={setStatus} options={['REQUESTED', 'APPROVED', 'REJECTED', 'REVOKED', 'EXPIRED'].map((s) => ({ value: s, label: s }))} />
        {hasRole(...EXCEPTION_REQUESTERS) && <Button type="primary" onClick={() => setRequesting(true)}>Request exception</Button>}
      </Space>
      <Table<SecException> size="small" rowKey="id" loading={isLoading} dataSource={data}
        locale={{ emptyText: <EmptyState compact title={status ? `No ${status.toLowerCase()} exceptions` : 'No security exceptions'} description="A proxy that cannot meet the standard yet asks Security for a time-limited exception." /> }}
        expandable={{ expandedRowRender: (e) => (
          <Descriptions size="small" column={1}>
            <Descriptions.Item label="Justification">{e.justification}</Descriptions.Item>
            <Descriptions.Item label="Compensating controls">{e.compensating_controls}</Descriptions.Item>
            {e.decision_comment && <Descriptions.Item label="Decision">{e.decision_comment} ({e.decided_by_name}, {fmtDate(e.decided_at ?? undefined)})</Descriptions.Item>}
          </Descriptions>
        ) }}
        columns={[
          { title: 'Proxy', dataIndex: 'proxy_name', render: (p: string) => <code>{p}</code> },
          { title: 'Deviation', dataIndex: 'rule', responsive: ['sm'], render: (r: string) => RULE_LABEL[r] ?? r },
          { title: 'Environments', dataIndex: 'environments', responsive: ['md'], render: (e: string[]) => e.map((x) => <Tag key={x}>{x}</Tag>) },
          { title: 'Until', dataIndex: 'valid_to', responsive: ['sm'], render: (v: string) => <span className="nowrap">{v ? dayjs(v).format('DD MMM YYYY') : '–'}</span> },
          { title: 'Task', dataIndex: 'apim_task', responsive: ['lg'] },
          { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
          { title: 'Requested by', dataIndex: 'requested_by_name', responsive: ['lg'] },
          {
            title: '',
            render: (_: unknown, e) => owner && (
              <Space>
                {e.status === 'REQUESTED' && e.requested_by !== user?.id && <Button size="small" type="primary" onClick={() => setDeciding({ e, mode: 'decide' })}>Decide</Button>}
                {e.status === 'REQUESTED' && e.requested_by === user?.id && <Typography.Text type="secondary">your request</Typography.Text>}
                {['REQUESTED', 'APPROVED'].includes(e.status) && <Button size="small" danger onClick={() => setDeciding({ e, mode: 'revoke' })}>Revoke</Button>}
              </Space>
            ),
          },
        ]} />
      {requesting && <ExceptionRequest envs={envs} onClose={() => setRequesting(false)} />}
      {deciding && (
        <Modal open title={`${deciding.mode === 'revoke' ? 'Revoke' : 'Decide'} – ${deciding.e.proxy_name} (${RULE_LABEL[deciding.e.rule]})`} onCancel={() => setDeciding(null)}
          footer={deciding.mode === 'revoke'
            ? [<Button key="c" onClick={() => setDeciding(null)}>Cancel</Button>, <Button key="r" danger type="primary" onClick={() => act()}>Revoke</Button>]
            : [<Button key="c" onClick={() => setDeciding(null)}>Cancel</Button>, <Button key="n" danger onClick={() => act('REJECTED')}>Reject</Button>, <Button key="y" type="primary" onClick={() => act('APPROVED')}>Approve</Button>]}>
          <Form form={form} layout="vertical">
            {deciding.mode === 'decide' && (
              <Form.Item name="validTo" label={`Valid until (requested: ${deciding.e.valid_to}; you may shorten it)`}>
                <DatePicker disabledDate={(d) => d.isBefore(dayjs().add(1, 'day'), 'day') || d.isAfter(dayjs(deciding.e.valid_to), 'day')} />
              </Form.Item>
            )}
            <Form.Item name="comment" label="Comment" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
          </Form>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Deployments
function DeploymentsTab({ env, prod }: { env: string; prod?: string }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = useQuery({ queryKey: ['sec-preview', env], queryFn: () => api.security.preview(env), enabled: !!env });
  const list = useQuery({ queryKey: ['sec-deployments'], queryFn: () => api.security.deployments(), refetchInterval: 5000 });
  const can = hasRole(...SEC_DEPLOYERS);
  const deploy = async () => {
    setBusy(true);
    try {
      const d = await api.security.deploy({ environment: env, comment: comment || undefined });
      qc.invalidateQueries({ queryKey: ['sec-deployments'] });
      nav(`/security/deployments/${d.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const p = preview.data;
  return (
    <Flex vertical gap={16}>
      <Card size="small" title={`Deploy security profiles to ${env}`}>
        <Row gutter={16}>
          <Col xs={24} xl={14}>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              Commits the settings of {env}, the entries of {p ? `${p.registered.length} prox${p.registered.length === 1 ? 'y' : 'ies'}` : '… proxies'} with a profile and {p ? `${p.excepted.length} NO_PROFILE exception${p.excepted.length === 1 ? '' : 's'}` : '… NO_PROFILE exceptions'}{' '}
              (KVM security-profiles; entries of proxies no longer registered are deleted) and security/exceptions.json to the APIM repo, then
              {env === prod ? ' prepares the manual production job.' : ` runs ${p?.job ?? 'the pipeline'} and reads the KVM back.`}
            </Typography.Paragraph>
            {p && (
              <Descriptions size="small" column={1}>
                <Descriptions.Item label="Files"><Lines items={p.files} /></Descriptions.Item>
                <Descriptions.Item label="Proxies">{p.registered.length ? <Tags>{p.registered.map((x) => <Tag key={x} color="geekblue" style={{ margin: 0 }}>{x}</Tag>)}</Tags> : '–'}</Descriptions.Item>
                {p.excepted.length > 0 && <Descriptions.Item label="Exceptions"><Tags>{p.excepted.map((x) => <Tag key={x} color="gold" style={{ margin: 0 }}>{x}</Tag>)}</Tags></Descriptions.Item>}
                {p.skipped.length > 0 && <Descriptions.Item label="Skipped"><div>{p.skipped.map((s) => <div key={s.proxy}><Tag color="red">{s.proxy}</Tag>{s.reason}</div>)}</div></Descriptions.Item>}
              </Descriptions>
            )}
          </Col>
          <Col xs={24} xl={10}>
            <Input.TextArea rows={2} maxLength={500} placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} style={{ marginBottom: 12 }} />
            {env === prod && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Production: merge the pull request, then run the release-prod job in Jenkins (it asks for approval)." />}
            <Button type="primary" loading={busy} disabled={!can} onClick={deploy}>{env === prod ? 'Prepare production deployment' : `Deploy to ${env}`}</Button>
            {!can && <div><Typography.Text type="secondary">Deploying needs the SECURITY, OPS or architect role.</Typography.Text></div>}
          </Col>
        </Row>
      </Card>
      <Card size="small" title="Deployments and registrations">
        <Table<SecDeployment> rowKey="id" size="small" loading={list.isLoading} dataSource={list.data}
          columns={[
            { title: 'Requested', dataIndex: 'created_at', render: (v: string, r) => <Link className="nowrap" to={`/security/deployments/${r.id}`}>{fmtDate(v)}</Link> },
            { title: 'Environment', dataIndex: 'environment', responsive: ['sm'], render: (e: string) => <Tag color={e === prod ? 'red' : 'blue'}>{e}</Tag> },
            { title: 'Scope', dataIndex: 'scope', responsive: ['md'], render: (s: string) => (s === 'all' ? 'environment' : <code>{s}</code>) },
            { title: 'Proxies', responsive: ['lg'], render: (_: unknown, r) => r.proxies.length },
            { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
            { title: 'Requested by', dataIndex: 'requested_by_name', responsive: ['lg'] },
          ]} />
      </Card>
    </Flex>
  );
}

// ---------------------------------------------------------------- Standard
function StandardTab() {
  const { std } = useEnvironments();
  const { phone } = useScreen();
  const s = std.data;
  if (!s) return <ListSkeleton rows={6} />;
  return (
    <Flex vertical gap={16}>
      <Card size="small" title="OWASP API Security Top 10 (2023) – controls">
        <Table size="small" rowKey="id" pagination={false} dataSource={s.owasp}
          columns={[
            { title: '', dataIndex: 'id', width: 60, responsive: ['sm'] },
            { title: 'Risk', dataIndex: 'risk', width: phone ? 110 : 240 },
            { title: 'Controls', dataIndex: 'controls', render: (c: string[]) => <ul style={{ margin: 0, paddingLeft: 18 }}>{c.map((x) => <li key={x}>{x}</li>)}</ul> },
            { title: 'Owner', dataIndex: 'owner', width: 110, responsive: ['md'] },
          ]} />
      </Card>
      <Row gutter={16}>
        <Col xs={24} xxl={14}>
          <Card size="small" title={`Errors (system ${s.errors.system})`} style={{ marginBottom: 16 }}>
            <Table size="small" rowKey="code" pagination={false} dataSource={s.errors.codes}
              columns={[{ title: 'Code', dataIndex: 'code', render: (c: string) => <code>{c}</code> }, { title: 'HTTP', dataIndex: 'status', width: 70 }, { title: 'Message', dataIndex: 'message' }]} />
          </Card>
        </Col>
        <Col xs={24} xxl={10}>
          <Card size="small" title="Runtime" style={{ marginBottom: 16 }}>
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Shared flows"><Tags>{s.sharedFlows.all.map((x) => <Tag key={x} style={{ margin: 0 }}>{x}</Tag>)}</Tags></Descriptions.Item>
              <Descriptions.Item label="KVM"><span><code>{s.kvm}</code>: <code>{s.kvmKeys.settings}</code>, <code>{s.kvmKeys.proxy}</code></span></Descriptions.Item>
              <Descriptions.Item label="Files"><Lines items={Object.values(s.files)} /></Descriptions.Item>
              <Descriptions.Item label="Jenkins"><Lines items={[s.jobs.portal, s.jobs.production, s.jobs.anyBranch]} /></Descriptions.Item>
              <Descriptions.Item label="Exceptions">at most {s.maxExceptionDays} days, decided by Security</Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>
      </Row>
    </Flex>
  );
}

/** F2 API Security Profiles: coverage, profiles, environment settings, exceptions, deployments and the standard. */
export default function SecurityPage({ defaultTab = 'coverage' }: { defaultTab?: string }) {
  const [params, setParams] = useSearchParams();
  const { envs, prod } = useEnvironments();
  const tab = params.get('tab') ?? defaultTab;
  const env = params.get('env') ?? envs[0];
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    p.set(k, v);
    setParams(p, { replace: true });
  };
  const envBar = envs.length ? <EnvPicker value={env} onChange={(e) => set('env', e)} envs={envs} prod={prod} /> : null;
  const { phone } = useScreen();
  /** The environment picker: beside the tabs on wider screens, above the tab's content on phones (it would hide the tabs). */
  const withEnv = (node: React.ReactNode) => <>{phone && envBar && <div style={{ marginBottom: 12 }}>{envBar}</div>}{node}</>;
  return (
    <>
      <PageHeader title="Security profiles"
        subtitle="F2: every API picks an approved profile instead of building its own security. sf-security-baseline-v1 applies it from the Pre-proxy flow hook; the proxy refuses calls the baseline did not authenticate." />
      <Tabs activeKey={tab} onChange={(k) => set('tab', k)} tabBarExtraContent={!phone && ['environments', 'deployments'].includes(tab) ? envBar : null}
        items={[
          { key: 'coverage', label: 'Coverage', children: <CoverageTab /> },
          { key: 'profiles', label: 'Profiles', children: <ProfilesTab /> },
          { key: 'environments', label: 'Environments', children: withEnv(env ? <EnvironmentTab env={env} prod={prod} /> : <Empty />) },
          { key: 'exceptions', label: 'Exceptions', children: <ExceptionsTab /> },
          { key: 'deployments', label: 'Deployments', children: withEnv(env ? <DeploymentsTab env={env} prod={prod} /> : <Empty />) },
          { key: 'standard', label: 'Standard & OWASP', children: <StandardTab /> },
        ]} />
    </>
  );
}

export function SecurityDeploymentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: d, isLoading } = useQuery({
    queryKey: ['sec-deployment', id],
    queryFn: () => api.security.deployment(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isLoading || !d) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.security.retry(d.id);
      qc.invalidateQueries({ queryKey: ['sec-deployment', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  return (
    <>
      <PageHeader title={<>Security profiles → {d.environment}{d.scope !== 'all' ? ` (${d.scope})` : ''}</>}
        extra={<Space><StatusTag status={d.status} />{d.status === 'FAILED' && d.scope === 'all' && hasRole(...SEC_DEPLOYERS) && <Button type="primary" onClick={retry}>Retry</Button>}</Space>} />
      <Flex vertical gap={16}>{d.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon message="Waiting for the production run"
          description={<>1. Merge {d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'}. 2. In Jenkins run <Typography.Text code>{d.manual_job}</Typography.Text> and approve. 3. Check the job log: it lists every KVM entry it wrote and deleted.</>} />
      )}
      {d.scope !== 'all' && <Alert type="info" showIcon message="Registration by a development request" description={<>Written by the provisioning of <Link to={`/dev-requests/${d.dev_request_id}`}>the development request</Link>; retry it there.</>} />}
      {d.error && <Alert type="error" showIcon message="Deployment failed" description={d.error} />}
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Deployment">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="File"><code>{d.file_path}</code></Descriptions.Item>
              <Descriptions.Item label="Branch"><Typography.Text code>{d.branch ?? '–'}</Typography.Text></Descriptions.Item>
              <Descriptions.Item label="Commit">{d.commit_sha ? <code>{d.commit_sha.slice(0, 10)}</code> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pull request">{d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer" title={d.pr_url}>{linkLabel(d.pr_url)}</a> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Pipeline">{d.job_name ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Build">{d.build_url ? <a href={d.build_url} target="_blank" rel="noreferrer" title={d.build_url}>{linkLabel(d.build_url)}</a> : '–'}</Descriptions.Item>
              {d.manual_job && <Descriptions.Item label="Production job">{d.manual_job}</Descriptions.Item>}
              <Descriptions.Item label="Requested"><span className="nowrap">{fmtDate(d.created_at)}</span>&nbsp;by {d.requested_by_name ?? '–'}</Descriptions.Item>
              {d.comment && <Descriptions.Item label="Comment">{d.comment}</Descriptions.Item>}
            </Descriptions>
          </Card>
          {d.run && <Card size="small" title="Steps"><ProvisioningTimeline run={d.run} /></Card>}</Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title={`KVM entries (${d.content.entries.length}${d.content.prune ? ', other P.* keys deleted' : ''})`} style={{ marginBottom: 16 }}>
            <Table size="small" rowKey="key" pagination={{ pageSize: 10 }} dataSource={d.content.entries}
              columns={[
                { title: 'Key', dataIndex: 'key', render: (k: string) => <code>{k}</code> },
                { title: 'Value', dataIndex: 'value', render: (v: any) => (v.exception ? <Tag color="gold">exception {v.rule} until {String(v.validTo).slice(0, 10)}</Tag> : v.profile ? <Tags><Tag color="geekblue" style={{ margin: 0 }}>{v.profile}</Tag><span>v{v.version}{v.scopes?.length ? ` · ${v.scopes.join(' ')}` : ''}</span></Tags> : <>settings v{v.version}{v.requireProfile ? ' · profile required' : ''}</>) },
              ]} />
          </Card>
          {d.skipped.length > 0 && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Skipped (fail closed: 503 AUTH.BASELINE_NOT_APPLIED)" description={d.skipped.map((s) => <div key={s.proxy}><code>{s.proxy}</code>: {s.reason}</div>)} />}
          {d.readback && <ReadBackFacts r={d.readback} labels={{ entries: 'KVM entries', keys: 'Keys read' }} />}
        </Col>
      </Row></Flex>
    </>
  );
}
