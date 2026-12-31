import { useEffect, useState } from 'react';
import {
  Alert, App, Button, Card, Checkbox, Col, Drawer, Empty, Form, Input, InputNumber, List, Progress, Radio, Row, Select, Space, Statistic, Table, Tabs, Tag,
  Timeline, Typography, Flex, theme } from 'antd';
import { Descriptions } from '../../components/ui';
import { useScreen } from '../../layout/shellTheme';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, CircleHelp, XCircle } from 'lucide-react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { Lines, PageHeader, ReadBackFacts, StatusTag, Tags, fmtDate, linkLabel } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import { DATA_CLASS_LIST, type DataClass, type DataCoverageApi, type DataDeployment, type DataExposureRow, type DataMask, type DataPolicy, type DataTerm, type Role } from '../../types';

/** Who does what (F3 RACI): DATA accountable (catalogue, class policies, design reviews), DES + DEV responsible, SEC consulted, OPS deploys. ADMIN passes every check. */
export const DATA_STAFF: Role[] = ['DATA', 'SECURITY', 'ARCHITECT', 'OPS', 'DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'];
export const DATA_OWNERS: Role[] = ['DATA'];
export const DATA_DEPLOYERS: Role[] = ['DATA', 'OPS', 'ARCHITECT'];

const CLASS_COLOR: Record<DataClass, string> = { PUBLIC: 'green', INTERNAL: 'blue', CONFIDENTIAL: 'orange', RESTRICTED: 'red' };
export const ClassTag = ({ cls }: { cls: DataClass | null | undefined }) => (cls ? <Tag color={CLASS_COLOR[cls]}>{cls}</Tag> : <Tag>–</Tag>);
const CATEGORIES = ['identity', 'contact', 'financial', 'credential', 'location', 'device', 'business', 'other'];
const CACHE_LABEL = { ALLOWED: 'Shared caches allowed', PRIVATE: 'Private caches only', NEVER: 'Never cached' } as const;

const Ok = ({ ok }: { ok: boolean | null }) =>
  ok === null ? <CircleHelp size={16} color="#8c8c8c" /> : ok ? <CheckCircle2 size={16} color="#389e0d" /> : <XCircle size={16} color="#cf1322" />;

function useEnvironments() {
  const std = useQuery({ queryKey: ['data-standard'], queryFn: api.data.standard });
  const envs = std.data ? [...std.data.environments.nonProduction, std.data.environments.production] : [];
  return { std, envs, prod: std.data?.environments.production };
}

export function MaskView({ mask }: { mask: DataMask }) {
  const groups: [string, string[]][] = [
    ['Request JSON paths', mask.requestJSONPaths],
    ['Response JSON paths', mask.responseJSONPaths],
    ['Fault JSON paths', mask.faultJSONPaths],
    ['Variables', mask.variables],
  ];
  const used = groups.filter(([, v]) => v.length);
  if (!used.length) return <Typography.Text type="secondary">Nothing is masked.</Typography.Text>;
  const empty = groups.filter(([, v]) => !v.length).map(([l]) => l.toLowerCase());
  return (
    <Descriptions size="small" column={1} layout="vertical" className="dg-mask">
      {used.map(([label, v]) => (
        <Descriptions.Item key={label} label={label}>{v.length ? <Tags>{v.map((x) => <Tag key={x} style={{ margin: 0 }}><code>{x}</code></Tag>)}</Tags> : '–'}</Descriptions.Item>
      ))}
      {empty.length > 0 && <Descriptions.Item key="none" label="Nothing masked in">{empty.join(', ')}</Descriptions.Item>}
    </Descriptions>
  );
}

// ---------------------------------------------------------------- Coverage
function CoverageTab() {
  const { prod } = useEnvironments();
  const { data: c, isLoading } = useQuery({ queryKey: ['data-coverage'], queryFn: api.data.coverage });
  const { token } = theme.useToken();
  if (isLoading || !c) return <ListSkeleton rows={6} />;
  const k = c.kpis;
  const pct = (n: number | null | undefined, good = 100) => (
    <Progress percent={n ?? 0} showInfo={false} size="small" status={(n ?? 0) >= good ? 'success' : 'normal'} style={{ margin: '0 0 4px' }} />
  );
  const tone = (n: number | null | undefined, good = 100) => ({ color: (n ?? 0) >= good ? token.colorSuccessText : token.colorWarningText });
  return (
    <Flex vertical gap={16}>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="APIs with a classification" value={k.apisClassifiedPct} suffix="%" valueStyle={tone(k.apisClassifiedPct)} />{pct(k.apisClassifiedPct)}<Typography.Text type="secondary">of {k.apis} approved APIs</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Fields classified explicitly" value={k.fieldsExplicitPct} suffix="%" />{pct(k.fieldsExplicitPct)}<Typography.Text type="secondary">of {k.fields} fields · {k.terms} catalogue terms</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Unmarked personal data (suspected)" value={k.suspectedUnmarked} valueStyle={k.suspectedUnmarked ? { color: token.colorWarningText } : { color: token.colorSuccessText }} /><Typography.Text type="secondary">{k.restrictedWithoutApproval} restricted API{k.restrictedWithoutApproval === 1 ? '' : 's'} without DATA approval</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card size="small" style={{ height: '100%' }}><Statistic title="Debug-mask coverage (lowest env)" value={k.maskingCoveragePct} suffix="%" valueStyle={tone(k.maskingCoveragePct)} />{pct(k.maskingCoveragePct)}<Typography.Text type="secondary">PII in log scans: {k.piiLogFindings ?? 'not measured (DLP scan is Advanced)'}</Typography.Text></Card></Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} xxl={16}>
          <Card size="small" title="Approved APIs" style={{ marginBottom: 16 }}>
            <Table<DataCoverageApi> size="small" rowKey="designId" dataSource={c.apis} pagination={{ pageSize: 15 }}
              columns={[
                { title: 'API', render: (_: unknown, r) => <Link to={`/designs/${r.designId}?tab=data`}>{r.title} v{r.version}</Link>, sorter: (a, b) => a.title.localeCompare(b.title) },
                { title: 'Class', dataIndex: 'apiClass', render: (cl: DataClass | undefined, r) => (r.readable ? <><ClassTag cls={cl} />{!r.classified && <Tag color="orange">default</Tag>}</> : <Tag color="red">spec unreadable</Tag>),
                  filters: DATA_CLASS_LIST.map((x) => ({ text: x, value: x })), onFilter: (v, r) => r.apiClass === v },
                { title: 'Proxies', dataIndex: 'proxies', responsive: ['lg'], render: (p?: string[]) => (p ?? []).map((x) => <Tag key={x}><code>{x}</code></Tag>) },
                { title: 'Fields (explicit / masked)', responsive: ['md'], render: (_: unknown, r) => (r.readable ? `${r.fields} (${r.explicit} / ${r.masked})` : '–') },
                { title: 'Suspected', dataIndex: 'suspects', responsive: ['sm'], render: (n?: number) => (n ? <Tag color="orange">{n}</Tag> : 0), sorter: (a, b) => (a.suspects ?? 0) - (b.suspects ?? 0) },
                { title: 'DATA review', responsive: ['sm'], render: (_: unknown, r) => (!r.reviewRequired ? <Typography.Text type="secondary">not required</Typography.Text> : r.dataApproved ? <Tag color="green">approved</Tag> : <Tag color="red">missing</Tag>) },
              ]} />
          </Card>
        </Col>
        <Col xs={24} xxl={8}>
          <Card size="small" title="Debug masks per environment">
            <List size="small" dataSource={c.masking} renderItem={(m) => (
              <List.Item>
                <Space direction="vertical" size={0}>
                  <Space>
                    <Tag color={m.environment === prod ? 'red' : 'blue'}>{m.environment}</Tag>
                    <b>{m.pct}%</b>
                    {m.deploymentId ? <Link to={`/data/deployments/${m.deploymentId}`}>{fmtDate(m.deployedAt ?? undefined)}</Link> : <Tag color="orange">never deployed</Tag>}
                    {m.status && <StatusTag status={m.status} />}
                  </Space>
                  <Typography.Text type="secondary">{m.covered} of {m.expected} paths / variables in the last deployment</Typography.Text>
                </Space>
              </List.Item>
            )} />
          </Card>
        </Col>
      </Row>
    </Flex>
  );
}

// ---------------------------------------------------------------- Field catalogue
function TermEditor({ term, onClose }: { term: DataTerm | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    form.setFieldsValue(
      term
        ? { ...term, comment: '' }
        : { name: '', title: '', description: '', class: 'CONFIDENTIAL', pii: true, category: 'contact', purposes: ['service-delivery'], retentionDays: null, ownerTeam: 'Data Governance', aliases: [], status: 'ACTIVE', comment: '' },
    );
  }, [term, form]);
  const save = async () => {
    const v = await form.validateFields();
    const body = {
      title: v.title, description: v.description, class: v.class, pii: !!v.pii, category: v.category, purposes: v.purposes ?? [], retentionDays: v.retentionDays ?? null,
      ownerTeam: v.ownerTeam, aliases: v.aliases ?? [], status: v.status, comment: v.comment,
    };
    setBusy(true);
    try {
      if (term) await api.data.saveTerm(term.name, { ...body, version: term.version });
      else await api.data.createTerm({ ...body, name: v.name });
      message.success(`${term?.name ?? v.name} saved. APIs using the term get its class at the next lint, data deployment and DATA review.`);
      qc.invalidateQueries({ queryKey: ['data-terms'] });
      qc.invalidateQueries({ queryKey: ['data-term'] });
      onClose();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Form form={form} layout="vertical">
      {!term && (
        <Form.Item name="name" label="Name" extra="Lower-case dotted, e.g. customer.email" rules={[{ required: true, pattern: /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,3}$/, message: 'e.g. customer.email' }]}>
          <Input />
        </Form.Item>
      )}
      <Form.Item name="title" label="Title" rules={[{ required: true, min: 2 }]}><Input /></Form.Item>
      <Form.Item name="description" label="Description" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={2} /></Form.Item>
      <Row gutter={12}>
        <Col xs={24} sm={8}><Form.Item name="class" label="Class" rules={[{ required: true }]}><Select options={DATA_CLASS_LIST.map((c) => ({ value: c, label: c }))} /></Form.Item></Col>
        <Col xs={24} sm={8}><Form.Item name="category" label="Category" rules={[{ required: true }]}><Select options={CATEGORIES.map((c) => ({ value: c, label: c }))} /></Form.Item></Col>
        <Col xs={24} sm={8}><Form.Item name="status" label="Status"><Select options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'DEPRECATED', label: 'Deprecated' }]} /></Form.Item></Col>
      </Row>
      <Form.Item name="pii" valuePropName="checked"><Checkbox>Personal data (masked in debug sessions; at least CONFIDENTIAL)</Checkbox></Form.Item>
      <Form.Item name="purposes" label="Purposes" rules={[{ required: true, type: 'array', min: 1 }]}><Select mode="tags" tokenSeparators={[',', ' ']} /></Form.Item>
      <Form.Item name="aliases" label="Aliases (property names the portal suggests this term for)"><Select mode="tags" tokenSeparators={[',', ' ']} /></Form.Item>
      <Row gutter={12}>
        <Col xs={24} sm={12}><Form.Item name="retentionDays" label="Record retention (days)" extra="Empty = as long as the business relationship"><InputNumber min={0} max={36500} style={{ width: '100%' }} /></Form.Item></Col>
        <Col xs={24} sm={12}><Form.Item name="ownerTeam" label="Owner team" rules={[{ required: true, min: 2 }]}><Input /></Form.Item></Col>
      </Row>
      <Form.Item name="comment" label="Why (kept in the history)" rules={[{ required: true, min: 3 }]}><Input /></Form.Item>
      <Button type="primary" loading={busy} onClick={save}>{term ? 'Save term' : 'Add term'}</Button>
    </Form>
  );
}

function ExposureTable({ rows, showTerm }: { rows: DataExposureRow[]; showTerm?: boolean }) {
  return (
    <Table<DataExposureRow> size="small" rowKey={(r) => `${r.designId}:${r.operationId}:${r.direction}:${r.location}:${r.jsonPath ?? r.name}`} dataSource={rows} pagination={{ pageSize: 10 }} locale={{ emptyText: <EmptyState compact title="Not found in any API yet" /> }}
      columns={[
        { title: 'API', render: (_: unknown, r) => <Link className="nowrap" to={`/designs/${r.designId}?tab=data`}>{r.title} v{r.version}</Link> },
        { title: 'Proxies', dataIndex: 'proxies', responsive: ['xl'], render: (p: string[]) => p.map((x) => <Tag key={x}><code>{x}</code></Tag>) },
        { title: 'Operation', dataIndex: 'operationId', responsive: ['lg'] },
        { title: 'Field', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }), render: (_: unknown, r) => <><Tag>{r.direction} {r.location}</Tag><code>{r.jsonPath ?? r.name}</code></> },
        ...(showTerm ? [{ title: 'Term', dataIndex: 'term', responsive: ['md'] as ('md')[], render: (t: string | null) => (t ? <code>{t}</code> : '–') }] : []),
        { title: 'Match', dataIndex: 'match', responsive: ['md'], render: (m: string) => <Tag color={m === 'alias' ? 'orange' : undefined}>{m === 'alias' ? 'name only – not marked' : m}</Tag> },
        { title: 'Class', dataIndex: 'effectiveClass', render: (c: DataClass) => <ClassTag cls={c} /> },
        { title: 'Masked', dataIndex: 'masked', responsive: ['sm'], render: (m: boolean) => <Ok ok={m} /> },
      ]} />
  );
}

function TermDrawer({ name, onClose, onEdit }: { name: string; onClose: () => void; onEdit: (t: DataTerm) => void }) {
  const { hasRole } = useAuth();
  const { data: t } = useQuery({ queryKey: ['data-term', name], queryFn: () => api.data.term(name) });
  return (
    <Drawer open width="min(900px, 100vw)" title={<code>{name}</code>} onClose={onClose} extra={t && hasRole(...DATA_OWNERS) && <Button onClick={() => onEdit(t)}>Edit</Button>}>
      {!t ? <ListSkeleton rows={4} /> : (
        <>
          <Descriptions size="small" column={2} bordered style={{ marginBottom: 16 }}>
            <Descriptions.Item label="Title">{t.title}</Descriptions.Item>
            <Descriptions.Item label="Class"><ClassTag cls={t.class} />{t.pii && <Tag color="purple">personal data</Tag>}</Descriptions.Item>
            <Descriptions.Item label="Description" span="filled">{t.description}</Descriptions.Item>
            <Descriptions.Item label="Category">{t.category}</Descriptions.Item>
            <Descriptions.Item label="Status">{t.status}</Descriptions.Item>
            <Descriptions.Item label="Purposes">{t.purposes.map((p) => <Tag key={p}>{p}</Tag>)}</Descriptions.Item>
            <Descriptions.Item label="Record retention">{t.retentionDays === null ? 'business relationship' : `${t.retentionDays} days`}</Descriptions.Item>
            <Descriptions.Item label="Aliases" span="filled">{t.aliases.length ? t.aliases.map((a) => <Tag key={a}><code>{a}</code></Tag>) : '–'}</Descriptions.Item>
            <Descriptions.Item label="Owner team">{t.ownerTeam}</Descriptions.Item>
            <Descriptions.Item label="Version">v{t.version} · {t.updatedBy ?? 'seed'} · {fmtDate(t.updatedAt)}</Descriptions.Item>
          </Descriptions>
          <Typography.Title level={5}>Where it is exposed ({t.exposures.fields} fields in {t.exposures.apis} APIs)</Typography.Title>
          <ExposureTable rows={t.exposures.rows} />
          <Typography.Title level={5} style={{ marginTop: 16 }}>History</Typography.Title>
          <Timeline items={t.history.map((h) => ({ children: <><b>v{h.version}</b> · {fmtDate(h.created_at)} · {h.actor_name ?? 'seed'} – {h.comment ?? ''} <Typography.Text type="secondary">({h.content?.class}{h.content?.pii ? ', personal data' : ''})</Typography.Text></> }))} />
        </>
      )}
    </Drawer>
  );
}

function CatalogueTab() {
  const { hasRole } = useAuth();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<DataTerm | null | 'new'>(null);
  const { data, isLoading } = useQuery({ queryKey: ['data-terms', q], queryFn: () => api.data.terms(q) });
  const { phone } = useScreen();
  // On phones the search and "Add term" sit in the card body: a card header does not wrap
  const tools = <Space wrap><Input.Search allowClear placeholder="Name, title, alias…" onSearch={setQ} style={{ width: 260, maxWidth: '100%' }} />{hasRole(...DATA_OWNERS) && <Button type="primary" onClick={() => setEditing('new')}>Add term</Button>}</Space>;
  return (
    <Card size="small" title="Field catalogue (business terms)" extra={phone ? undefined : tools}>
      {phone && <div style={{ marginBottom: 12 }}>{tools}</div>}
      <Typography.Paragraph type="secondary">
        Designers mark a property or parameter with <code>x-data-term: customer.email</code>; the term gives its class and whether it is personal data (masked in debug sessions).
        Aliases let the portal suggest the term for unmarked fields with that name.
      </Typography.Paragraph>
      <Table<DataTerm> size="small" rowKey="name" loading={isLoading} dataSource={data} pagination={{ pageSize: 20 }}
        onRow={(r) => ({ onClick: () => setOpen(r.name), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Term', dataIndex: 'name', render: (n: string, r) => <><code>{n}</code>{r.status === 'DEPRECATED' && <Tag style={{ marginLeft: 6 }}>deprecated</Tag>}</> },
          { title: 'Title', dataIndex: 'title', responsive: ['sm'] },
          { title: 'Class', dataIndex: 'class', render: (c: DataClass, r) => <Space size={[0, 4]} wrap><ClassTag cls={c} />{r.pii && <Tag color="purple">PII</Tag>}</Space>, filters: DATA_CLASS_LIST.map((x) => ({ text: x, value: x })), onFilter: (v, r) => r.class === v },
          { title: 'Category', dataIndex: 'category', responsive: ['md'], filters: CATEGORIES.map((x) => ({ text: x, value: x })), onFilter: (v, r) => r.category === v },
          { title: 'Aliases', dataIndex: 'aliases', responsive: ['lg'], render: (a: string[]) => a.slice(0, 4).join(', ') + (a.length > 4 ? ` +${a.length - 4}` : '') },
          { title: 'Owner', dataIndex: 'ownerTeam', responsive: ['xxl' as const] },
          { title: 'Version', dataIndex: 'version', responsive: ['md'], render: (v: number) => `v${v}` },
        ]} />
      {open && <TermDrawer name={open} onClose={() => setOpen(null)} onEdit={(t) => { setOpen(null); setEditing(t); }} />}
      <Drawer open={editing !== null} width="min(640px, 100vw)" title={editing === 'new' ? 'Add term' : editing ? `Edit ${editing.name}` : ''} onClose={() => setEditing(null)} destroyOnHidden>
        {editing !== null && <TermEditor term={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      </Drawer>
    </Card>
  );
}

// ---------------------------------------------------------------- Classes & retention
function PolicyEditor({ p, onClose }: { p: DataPolicy; onClose: () => void }) {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  return (
    <Form layout="vertical" initialValues={{ description: p.description, logRetentionDays: p.logRetentionDays, dataReview: p.dataReview, cache: p.cache, comment: '' }}
      onFinish={async (v) => {
        setBusy(true);
        try {
          await api.data.savePolicy(p.class, { ...v, version: p.version });
          message.success(`${p.class} saved. Log retention reaches the gateway with the next data deployment; OPS applies the log buckets from data/logging/retention.json.`);
          qc.invalidateQueries({ queryKey: ['data-policies'] });
          onClose();
        } catch (e) {
          message.error(errorBody(e).message);
        } finally {
          setBusy(false);
        }
      }}>
      <Form.Item name="description" label="Description" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={2} /></Form.Item>
      <Form.Item name="logRetentionDays" label="Log retention (days)" rules={[{ required: true }]}><InputNumber min={1} max={3650} /></Form.Item>
      <Form.Item name="dataReview" valuePropName="checked"><Checkbox disabled={p.class === 'RESTRICTED'}>Designs of this class need the DATA review before approval</Checkbox></Form.Item>
      <Form.Item name="cache" label="Caching">
        <Radio.Group options={(['ALLOWED', 'PRIVATE', 'NEVER'] as const).map((c) => ({ value: c, label: CACHE_LABEL[c], disabled: (p.class === 'RESTRICTED' && c !== 'NEVER') || (p.class === 'CONFIDENTIAL' && c === 'ALLOWED') }))} />
      </Form.Item>
      <Form.Item name="comment" label="Why (kept in the history)" rules={[{ required: true, min: 3 }]}><Input /></Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>Save {p.class}</Button>
    </Form>
  );
}

function PoliciesTab() {
  const { hasRole } = useAuth();
  const [edit, setEdit] = useState<DataPolicy | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['data-policies'], queryFn: api.data.policies });
  return (
    <Card size="small" title="Data classes and their policies">
      <Typography.Paragraph type="secondary">
        The class of an API is the most sensitive data it exposes (<code>x-api-metadata.dataClassification</code>). Its policy decides the DATA review, the log retention
        (the structured log carries <code>dataClass</code>) and whether a response-cache shared flow is allowed.
      </Typography.Paragraph>
      <Table<DataPolicy> size="small" rowKey="class" loading={isLoading} dataSource={data} pagination={false}
        columns={[
          { title: 'Class', dataIndex: 'class', render: (c: DataClass) => <ClassTag cls={c} /> },
          { title: 'Description', dataIndex: 'description' },
          { title: 'Log retention', dataIndex: 'logRetentionDays', responsive: ['sm'], render: (n: number) => `${n} days` },
          { title: 'DATA review', dataIndex: 'dataReview', responsive: ['md'], render: (b: boolean) => (b ? <Tag color="purple">required</Tag> : 'no') },
          { title: 'Caching', dataIndex: 'cache', responsive: ['md'], render: (c: DataPolicy['cache']) => CACHE_LABEL[c] },
          { title: 'Version', responsive: ['lg'], render: (_: unknown, r) => <><span className="nowrap">v{r.version} · {r.updatedBy ?? 'seed'}</span><div><Typography.Text type="secondary" className="nowrap">{fmtDate(r.updatedAt).split(' ')[0]}</Typography.Text></div></> },
          ...(hasRole(...DATA_OWNERS) ? [{ title: '', render: (_: unknown, r: DataPolicy) => <Button size="small" onClick={() => setEdit(r)}>Edit</Button> }] : []),
        ]} />
      <Drawer open={!!edit} width="min(560px, 100vw)" title={edit ? `Edit ${edit.class}` : ''} onClose={() => setEdit(null)} destroyOnHidden>
        {edit && <PolicyEditor p={edit} onClose={() => setEdit(null)} />}
      </Drawer>
    </Card>
  );
}

// ---------------------------------------------------------------- Exposures (data flow register, light)
function ExposuresTab() {
  const [params, setParams] = useSearchParams();
  const term = params.get('term') ?? '';
  const cls = params.get('class') ?? '';
  const terms = useQuery({ queryKey: ['data-terms', ''], queryFn: () => api.data.terms() });
  const { data, isFetching } = useQuery({ queryKey: ['data-exposures', term, cls], queryFn: () => api.data.exposures({ term: term || undefined, class: cls || undefined }), enabled: !!(term || cls) });
  const { phone } = useScreen();
  const set = (k: string, v?: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };
  const filters = (
        <Space wrap>
          <Select allowClear showSearch placeholder="Term" style={{ width: phone ? 180 : 240 }} value={term || undefined} onChange={(v) => set('term', v)}
            options={terms.data?.map((t) => ({ value: t.name, label: t.name }))} />
          <Select allowClear placeholder="Class" style={{ width: 160 }} value={cls || undefined} onChange={(v) => set('class', v)} options={DATA_CLASS_LIST.map((c) => ({ value: c, label: c }))} />
        </Space>
  );
  return (
    <Card size="small" title="Where data is exposed" extra={!phone && filters}>
      {phone && <div style={{ marginBottom: 12 }}>{filters}</div>}
      <Typography.Paragraph type="secondary">
        Fields of submitted, approved and deprecated APIs. A term matches fields marked with it and unmarked fields named like one of its aliases (shown as <i>name only</i>: mark them).
        A class matches fields that are classified explicitly or masked. Consumers per field are part of the full data flow register (Advanced).
      </Typography.Paragraph>
      {!term && !cls ? <EmptyState compact title="Choose a term or a class" description="The fields that carry it are listed here, API by API." /> : !data ? <ListSkeleton rows={4} /> : (
        <>
          <Typography.Text>{data.fields} field{data.fields === 1 ? '' : 's'} in {data.apis} API{data.apis === 1 ? '' : 's'}{isFetching ? ' …' : ''}</Typography.Text>
          <ExposureTable rows={data.rows} showTerm />
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Deployments
function EnvironmentStatus({ env }: { env: string }) {
  const { data: s } = useQuery({ queryKey: ['data-status', env], queryFn: () => api.data.status(env) });
  if (!s) return <ListSkeleton rows={2} />;
  return (
    <Card size="small" title={`What is live in ${env}`} style={{ marginBottom: 16 }}>
      {s.note && <Alert type="info" showIcon message={s.note} style={{ marginBottom: 8 }} />}
      <List size="small" dataSource={s.checks} renderItem={(c) => <List.Item><div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><span style={{ display: 'inline-flex', flex: 'none', paddingTop: 3 }}><Ok ok={c.ok} /></span><span style={{ minWidth: 0 }}>{c.text}</span></div></List.Item>} />
      <Typography.Text type="secondary">Expected: {s.expected.apis.length} APIs, {s.expected.masked} masked paths / variables.</Typography.Text>
    </Card>
  );
}

function DeploymentsTab({ env, prod }: { env: string; prod?: string }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = useQuery({ queryKey: ['data-preview', env], queryFn: () => api.data.preview(env), enabled: !!env });
  const list = useQuery({ queryKey: ['data-deployments'], queryFn: () => api.data.deployments(), refetchInterval: 5000 });
  const can = hasRole(...DATA_DEPLOYERS);
  const deploy = async () => {
    setBusy(true);
    try {
      const d = await api.data.deploy({ environment: env, comment: comment || undefined });
      qc.invalidateQueries({ queryKey: ['data-deployments'] });
      nav(`/data/deployments/${d.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const p = preview.data;
  return (
    <>
      <Row gutter={16}>
        <Col xs={24} xl={14}>
          <Card size="small" title={`Deploy data governance to ${env}`} style={{ marginBottom: 16 }}>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              Commits the debug mask of {env} (the baseline plus the masked fields of {p?.apis.length ?? '…'} APIs, {p?.masked ?? '…'} paths / variables – it replaces the live mask),
              the KVM entries <code>A.&lt;proxy&gt;</code> (data-governance; entries of APIs no longer registered are deleted) and data/logging/retention.json to the APIM repo, then
              {env === prod ? ' prepares the manual production job.' : ` runs ${p?.job ?? 'the pipeline'} and reads the mask and the KVM back.`}
            </Typography.Paragraph>
            {p && (
              <Descriptions size="small" column={1}>
                <Descriptions.Item label="Files"><Lines items={p.files} /></Descriptions.Item>
                <Descriptions.Item label="APIs">{p.content.apis.length ? <Tags>{p.content.apis.map((a) => <Tag key={a.proxy} color={CLASS_COLOR[a.class]} style={{ margin: 0 }} title={`${a.masked} masked fields`}>{a.proxy} · {a.masked} masked</Tag>)}</Tags> : '–'}</Descriptions.Item>
                <Descriptions.Item label="Log retention"><Tags>{p.retention.classes.map((c) => <Tag key={c.class} style={{ margin: 0 }} title={c.bucket}>{c.class}: {c.retentionDays} days</Tag>)}</Tags></Descriptions.Item>
              </Descriptions>
            )}
            <Input.TextArea rows={2} maxLength={500} placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} style={{ margin: '12px 0' }} />
            {env === prod && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Production: merge the pull request, then run the release-prod job in Jenkins (it asks for approval)." />}
            <Button type="primary" loading={busy} disabled={!can} onClick={deploy}>{env === prod ? 'Prepare production deployment' : `Deploy to ${env}`}</Button>
            {!can && <div><Typography.Text type="secondary">Deploying needs the DATA, OPS or architect role.</Typography.Text></div>}
          </Card>
        </Col>
        <Col xs={24} xl={10}>
          <EnvironmentStatus env={env} />
          {p && <Card size="small" title="Debug mask to deploy" style={{ marginBottom: 16 }}><MaskView mask={p.content.debugMask} /></Card>}
        </Col>
      </Row>
      <Card size="small" title="Deployments and registrations">
        <Table<DataDeployment> rowKey="id" size="small" loading={list.isLoading} dataSource={list.data}
          columns={[
            { title: 'Requested', dataIndex: 'created_at', render: (v: string, r) => <Link className="nowrap" to={`/data/deployments/${r.id}`}>{fmtDate(v)}</Link> },
            { title: 'Environment', dataIndex: 'environment', responsive: ['sm'], render: (e: string) => <Tag color={e === prod ? 'red' : 'blue'}>{e}</Tag> },
            { title: 'Scope', dataIndex: 'scope', responsive: ['md'], render: (s: string) => (s === 'all' ? 'environment' : <code>{s}</code>) },
            { title: 'APIs', responsive: ['lg'], render: (_: unknown, r) => r.apis.length },
            { title: 'Masked', dataIndex: 'masked', responsive: ['md'] },
            { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
            { title: 'Requested by', dataIndex: 'requested_by_name', responsive: ['lg'] },
          ]} />
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Standard
function StandardTab() {
  const { std } = useEnvironments();
  const s = std.data;
  if (!s) return <ListSkeleton rows={6} />;
  return (
    <Flex vertical gap={16}>
      <Card size="small" title="Markers in the OpenAPI document">
        <Table size="small" rowKey="name" pagination={false} dataSource={s.markers}
          columns={[{ title: 'Marker', dataIndex: 'name', render: (n: string, r: { where: string }) => <><code>{n}</code><div><Typography.Text type="secondary">on {r.where}</Typography.Text></div></> }, { title: 'Meaning', dataIndex: 'meaning', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }) }]} />
        <Typography.Paragraph style={{ marginTop: 12, marginBottom: 0 }}>
          <pre style={{ margin: 0, fontSize: 12 }}>{`email:
  type: string
  format: email
  maxLength: 254
  x-pii: true
  x-data-term: customer.email   # gives CONFIDENTIAL, masked`}</pre>
        </Typography.Paragraph>
      </Card>
      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Governance rules (errors block the upload)">
            <Table size="small" rowKey="id" pagination={false} dataSource={s.rules}
              columns={[{ title: '', dataIndex: 'id', width: 90 }, { title: 'Severity', dataIndex: 'severity', width: 90, render: (v: string) => <Tag color={v === 'error' ? 'red' : 'gold'}>{v}</Tag> }, { title: 'Rule', dataIndex: 'text' }]} />
          </Card>
          <Card size="small" title="Masked in every environment (baseline)"><MaskView mask={s.baselineMask} /></Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Runtime">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="KVM"><span><code>{s.runtime.kvm}</code>: {s.runtime.keys}</span></Descriptions.Item>
              <Descriptions.Item label="Log">{s.runtime.logField}</Descriptions.Item>
              <Descriptions.Item label="Debug mask">{s.runtime.debugMask}</Descriptions.Item>
              <Descriptions.Item label="Caching">{s.runtime.cache}</Descriptions.Item>
              <Descriptions.Item label="Files"><Lines items={Object.values(s.files)} /></Descriptions.Item>
              <Descriptions.Item label="Jenkins"><Lines items={[s.jenkins.job, s.jenkins.prod]} /></Descriptions.Item>
              <Descriptions.Item label="Owners"><span>{s.roles.owners.join(', ')} · deploy: {s.roles.deployers.join(', ')}</span></Descriptions.Item>
            </Descriptions>
          </Card>
          <Card size="small" title="Default class policies">
            <Table size="small" rowKey="class" pagination={false} dataSource={s.defaults}
              columns={[{ title: 'Class', dataIndex: 'class', render: (c: DataClass) => <ClassTag cls={c} /> }, { title: 'Logs', dataIndex: 'logRetentionDays', render: (n: number) => `${n} d` },
                { title: 'Review', dataIndex: 'dataReview', render: (b: boolean) => (b ? 'DATA' : '–') }, { title: 'Cache', dataIndex: 'cache', responsive: ['sm'] }]} />
          </Card></Flex>
        </Col>
      </Row>
    </Flex>
  );
}

/** F3 Data Governance & Privacy: coverage, field catalogue, class policies, exposures, deployments and the standard. */
export default function DataGovernancePage({ defaultTab = 'coverage' }: { defaultTab?: string }) {
  const [params, setParams] = useSearchParams();
  const { envs, prod } = useEnvironments();
  const tab = params.get('tab') ?? defaultTab;
  const env = params.get('env') ?? envs[0];
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    p.set(k, v);
    setParams(p, { replace: true });
  };
  const envBar = envs.length ? (
    <Radio.Group value={env} onChange={(e) => set('env', e.target.value)} optionType="button" size="small">
      {envs.map((e) => <Radio.Button key={e} value={e}>{e}{e === prod ? ' (production)' : ''}</Radio.Button>)}
    </Radio.Group>
  ) : null;
  return (
    <>
      <PageHeader title="Data governance"
        subtitle="F3: every API and field carries a data class; personal and restricted data is masked in debug sessions, logged with its class for retention, never cached when restricted, and reviewed by Data Governance." />
      <Tabs activeKey={tab} onChange={(k) => set('tab', k)} tabBarExtraContent={tab === 'deployments' ? envBar : null}
        items={[
          { key: 'coverage', label: 'Coverage', children: <CoverageTab /> },
          { key: 'catalogue', label: 'Field catalogue', children: <CatalogueTab /> },
          { key: 'policies', label: 'Classes & retention', children: <PoliciesTab /> },
          { key: 'exposures', label: 'Exposures', children: <ExposuresTab /> },
          { key: 'deployments', label: 'Deployments', children: env ? <DeploymentsTab env={env} prod={prod} /> : <Empty /> },
          { key: 'standard', label: 'Standard', children: <StandardTab /> },
        ]} />
    </>
  );
}

export function DataDeploymentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: d, isLoading } = useQuery({
    queryKey: ['data-deployment', id],
    queryFn: () => api.data.deployment(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isLoading || !d) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.data.retry(d.id);
      qc.invalidateQueries({ queryKey: ['data-deployment', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  return (
    <>
      <PageHeader title={<>Data governance → {d.environment}{d.scope !== 'all' ? ` (${d.scope})` : ''}</>}
        extra={<Space><StatusTag status={d.status} />{d.status === 'FAILED' && d.scope === 'all' && hasRole(...DATA_DEPLOYERS) && <Button type="primary" onClick={retry}>Retry</Button>}</Space>} />
      <Flex vertical gap={16}>{d.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon message="Waiting for the production run"
          description={<>1. Merge {d.pr_url ? <a href={d.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'}. 2. In Jenkins run <Typography.Text code>{d.manual_job}</Typography.Text> and approve. 3. Check the job log: it prints the mask it set and every KVM entry it wrote and deleted. 4. OPS applies data/logging/retention.json (log buckets and sinks).</>} />
      )}
      {d.scope !== 'all' && <Alert type="info" showIcon message="Registration by a development request" description={<>Written by the provisioning of <Link to={`/dev-requests/${d.dev_request_id}`}>the development request</Link> (added to the live mask, nothing removed); retry it there.</>} />}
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
          {d.run && <Card size="small" title="Steps"><ProvisioningTimeline run={d.run} /></Card>}
          <Card size="small" title={`Debug mask (${d.masked} paths / variables${d.content.prune ? ', replaces the live mask' : ', added to the live mask'})`}>
            <MaskView mask={d.content.debugMask} />
          </Card></Flex>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title={`KVM entries (${d.content.entries.length}${d.content.prune ? ', other A.* keys deleted' : ''})`} style={{ marginBottom: 16 }}>
            <Table size="small" rowKey="key" pagination={{ pageSize: 10 }} dataSource={d.content.entries}
              columns={[
                { title: 'Key', dataIndex: 'key', render: (k: string, r: any) => <><code>{k}</code><div><Typography.Text type="secondary">API v{r.value.version}</Typography.Text></div></> },
                { title: 'Class', dataIndex: 'value', render: (v: any) => <ClassTag cls={v.class} /> },
                { title: 'Logs kept', dataIndex: 'value', responsive: ['sm'], render: (v: any) => <span className="nowrap">{v.retentionDays} days</span> },
                { title: 'Masked', dataIndex: 'value', responsive: ['sm'], render: (v: any) => v.masked },
              ]} />
          </Card>
          {d.readback && <ReadBackFacts r={d.readback} labels={{ masked: 'Masked paths / variables', entries: 'KVM entries' }} />}
        </Col>
      </Row></Flex>
    </>
  );
}

