import { useEffect, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Col, DatePicker, Drawer, Empty, Form, Input, List, Row, Select, Space, Statistic, Table, Tabs, Tag, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { Copy, Download } from 'lucide-react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { NOT_WAIVABLE, PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { LibraryComponent, Role, RuleWaiver, WaiverStatus } from '../../types';

/**
 * F1 API design governance (RACI): ARCHITECT accountable for the style guide, the ruleset, the standards library and design-rule
 * waivers; DESIGNER responsible; the design reviewer (APPROVER) checks with the checklist; SECURITY / DATA own their rules and
 * decide their waivers; PRODUCT_OWNER confirms consumer fit. ADMIN passes every check.
 */
export const DG_STAFF: Role[] = ['DESIGNER', 'APPROVER', 'ARCHITECT', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER', 'OPS'];
export const WAIVER_REQUESTERS: Role[] = ['DESIGNER', 'ARCHITECT', 'SECURITY', 'DATA'];
const WAIVER_DECIDERS: Role[] = ['ARCHITECT', 'SECURITY', 'DATA'];

const OWNER_COLOR = { ARCHITECT: 'geekblue', SECURITY: 'volcano', DATA: 'purple' } as const;

function copy(text: string, ok: () => void) {
  navigator.clipboard?.writeText(text).then(ok, () => undefined);
}

// ---------------------------------------------------------------- overview
function OverviewTab() {
  const [days, setDays] = useState(90);
  const k = useQuery({ queryKey: ['design-gov-kpis', days], queryFn: () => api.designGov.kpis(days) });
  if (k.isLoading || !k.data) return <ListSkeleton />;
  const x = k.data;
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space>
        <Typography.Text type="secondary">Period</Typography.Text>
        <Select size="small" value={days} onChange={setDays} style={{ width: 130 }}
          options={[30, 90, 180, 365].map((v) => ({ value: v, label: `last ${v} days` }))} />
      </Space>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="First-time-right" value={x.firstTimeRightPct ?? '–'} suffix={x.firstTimeRightPct === null ? '' : '%'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{x.designsDecided} design(s) decided – approved at the first review</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Review lead time (median)" value={x.reviewLeadTimeHours ?? '–'} suffix={x.reviewLeadTimeHours === null ? '' : 'h'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>submit → decision, {x.reviews} review(s)</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Open findings per spec" value={x.violationsPerSpec} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>latest version of {x.specs} submitted / approved API(s), waived not counted</Typography.Text></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Library use" value={x.libraryUsePct ?? '–'} suffix={x.libraryUsePct === null ? '' : '%'} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>APIs with at least one api-standards component</Typography.Text></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={24} md={10}>
          <Card title="Rule waivers">
            <Descriptions column={1} size="small">
              <Descriptions.Item label="Waiting for a decision"><Link to="/design-governance?tab=waivers&status=REQUESTED">{x.waivers.requested}</Link></Descriptions.Item>
              <Descriptions.Item label="Active">{x.waivers.active}</Descriptions.Item>
              <Descriptions.Item label="Ending in 14 days">{x.waivers.endingIn14Days ? <Tag color="orange">{x.waivers.endingIn14Days}</Tag> : 0}</Descriptions.Item>
              <Descriptions.Item label="Past end date, not expired yet">{x.waivers.pastExpiry ? <Tag color="red">{x.waivers.pastExpiry}</Tag> : 0}</Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>
        <Col xs={24} md={14}>
          <Card title="Most frequent findings" extra={<Link to="/guidelines">Guidelines & rules</Link>}>
            {x.topRules.length ? (
              <Table size="small" rowKey="ruleId" pagination={false} dataSource={x.topRules}
                columns={[
                  { title: 'Rule', dataIndex: 'ruleId', width: 110 },
                  { title: 'Description', dataIndex: 'description', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }) },
                  { title: 'Findings', dataIndex: 'count', width: 90, align: 'right' },
                ]} />
            ) : <Empty description="No open findings" />}
          </Card>
        </Col>
      </Row>
    </Space>
  );
}

// ---------------------------------------------------------------- waivers
function RequestWaiverDrawer({ open, onClose, initial }: { open: boolean; onClose: () => void; initial: { api?: string; rule?: string; path?: string } }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const std = useQuery({ queryKey: ['design-gov-standard'], queryFn: api.designGov.standard, staleTime: 300_000 });
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const rule = Form.useWatch('ruleId', form);
  const owner = std.data?.rules.find((r) => r.id === rule)?.waiverOwner;
  const max = std.data?.maxWaiverDays ?? 180;
  useEffect(() => {
    if (open) form.setFieldsValue({ apiName: initial.api, ruleId: initial.rule, pathPrefix: initial.path, validTo: dayjs().add(90, 'day') });
  }, [open, initial.api, initial.rule, initial.path, form]);
  const submit = async (v: { apiName: string; ruleId: string; pathPrefix?: string; justification: string; compensatingControls?: string; validTo: Dayjs }) => {
    setBusy(true);
    try {
      await api.designGov.requestWaiver({ ...v, pathPrefix: v.pathPrefix || null, compensatingControls: v.compensatingControls || null, validTo: v.validTo.format('YYYY-MM-DD') });
      message.success(`Waiver requested – ${owner ?? 'the rule owner'} decides`);
      qc.invalidateQueries({ queryKey: ['design-gov-waivers'] });
      onClose();
    } catch (e) {
      message.error(errorBody(e)?.message ?? 'Request failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title="Request a rule waiver" width="min(560px, 100vw)" open={open} onClose={onClose} destroyOnHidden>
      <Flex vertical gap={16}><Alert showIcon type="info"
        message="A waiver accepts a lint finding for a limited time"
        description={`It covers one rule on one API (all its versions), optionally only below a path. ARCHITECT decides design rules, SECURITY the security rules, DATA the DATA-* rules – never the person who asks. At most ${max} days; the spec must parse, be valid OpenAPI and resolve every library $ref (not waivable).`} />
      <Form form={form} layout="vertical" onFinish={submit}>
        <Form.Item name="apiName" label="API (x-api-metadata.apiName)" rules={[{ required: true }, { pattern: /^[a-z][a-z0-9-]{1,62}$/, message: 'lower-case apiName' }]}>
          <Input placeholder="customer-accounts" />
        </Form.Item>
        <Form.Item name="ruleId" label="Rule" rules={[{ required: true }]} extra={owner && <>Decided by <Tag color={OWNER_COLOR[owner]}>{owner}</Tag></>}>
          <Select showSearch optionFilterProp="label" loading={std.isLoading}
            options={(std.data?.rules ?? []).filter((r) => std.data!.waivable.includes(r.id)).map((r) => ({ value: r.id, label: `${r.id} – ${r.description}` }))} />
        </Form.Item>
        <Form.Item name="pathPrefix" label="Only findings at or below this location (optional)" extra="As shown in the governance report, for example paths./accounts or paths./accounts.post">
          <Input placeholder="whole API" />
        </Form.Item>
        <Form.Item name="justification" label="Why the rule cannot be met now" rules={[{ required: true, min: 20, message: 'At least 20 characters' }]}>
          <Input.TextArea rows={4} maxLength={2000} showCount />
        </Form.Item>
        <Form.Item name="compensatingControls" label="Compensating controls / plan to fix">
          <Input.TextArea rows={3} maxLength={2000} />
        </Form.Item>
        <Form.Item name="validTo" label="Valid until" rules={[{ required: true }]}>
          <DatePicker disabledDate={(d) => d.isBefore(dayjs().add(1, 'day'), 'day') || d.isAfter(dayjs().add(max, 'day'), 'day')} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>Request waiver</Button>
      </Form></Flex>
    </Drawer>
  );
}

function WaiverDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { user, hasRole } = useAuth();
  const w = useQuery({ queryKey: ['design-gov-waiver', id], queryFn: () => api.designGov.waiver(id!), enabled: !!id });
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      qc.invalidateQueries({ queryKey: ['design-gov-waivers'] });
      qc.invalidateQueries({ queryKey: ['design-gov-waiver', id] });
      return true;
    } catch (e) {
      message.error(errorBody(e)?.message ?? 'Failed');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const x = w.data;
  const canDecide = !!x && x.status === 'REQUESTED' && hasRole(x.owner_role) && x.requested_by !== user?.id;
  const canRevoke = !!x && x.status === 'APPROVED' && hasRole(x.owner_role);
  return (
    <Drawer title={x ? `Waiver: ${x.rule_id} on ${x.api_name}` : 'Waiver'} width="min(600px, 100vw)" open={!!id} onClose={onClose} destroyOnHidden>
      {!x ? <ListSkeleton /> : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="Status"><StatusTag status={x.status} /></Descriptions.Item>
            <Descriptions.Item label="API">{x.api_name}</Descriptions.Item>
            <Descriptions.Item label="Rule">{x.rule_id}</Descriptions.Item>
            <Descriptions.Item label="Scope">{x.path_prefix ? <Typography.Text code>{x.path_prefix}</Typography.Text> : 'whole API'}</Descriptions.Item>
            <Descriptions.Item label="Valid until">{x.valid_to}</Descriptions.Item>
            <Descriptions.Item label="Decided by role"><Tag color={OWNER_COLOR[x.owner_role]}>{x.owner_role}</Tag></Descriptions.Item>
            <Descriptions.Item label="Requested">{x.requested_by_name ?? '–'}, {fmtDate(x.created_at)}</Descriptions.Item>
            <Descriptions.Item label="Justification"><Typography.Paragraph style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{x.justification}</Typography.Paragraph></Descriptions.Item>
            <Descriptions.Item label="Compensating controls">{x.compensating_controls ?? '–'}</Descriptions.Item>
            {x.decided_at && <Descriptions.Item label="Decision">{x.decided_by_name ?? '–'}, {fmtDate(x.decided_at)}</Descriptions.Item>}
            {x.decision_comment && <Descriptions.Item label="Comment">{x.decision_comment}</Descriptions.Item>}
          </Descriptions>
          {x.status === 'REQUESTED' && x.requested_by === user?.id && <Alert showIcon type="info" message={`Waiting for ${x.owner_role}. You cannot decide your own request.`} />}
          {canDecide && (
            <Card size="small" title="Decide">
              <Form layout="vertical" initialValues={{ validTo: dayjs(x.valid_to) }}
                onFinish={async (v: { comment: string; validTo?: Dayjs; decision: 'APPROVED' | 'REJECTED' }) =>
                  (await act(() => api.designGov.decideWaiver(x.id, { decision: v.decision, comment: v.comment, validTo: v.validTo?.format('YYYY-MM-DD') }), `Waiver ${v.decision.toLowerCase()}`)) && onClose()}>
                <Form.Item name="validTo" label="Valid until (you may shorten it)">
                  <DatePicker disabledDate={(d) => d.isBefore(dayjs().add(1, 'day'), 'day') || d.isAfter(dayjs(x.valid_to), 'day')} />
                </Form.Item>
                <Form.Item name="comment" label="Comment" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={3} /></Form.Item>
                <Form.Item name="decision" hidden><Input /></Form.Item>
                <Form.Item noStyle shouldUpdate>
                  {(f) => (
                    <Space>
                      <Button type="primary" loading={busy} onClick={() => { f.setFieldValue('decision', 'APPROVED'); f.submit(); }}>Approve</Button>
                      <Button danger loading={busy} onClick={() => { f.setFieldValue('decision', 'REJECTED'); f.submit(); }}>Reject</Button>
                    </Space>
                  )}
                </Form.Item>
              </Form>
            </Card>
          )}
          {canRevoke && (
            <Card size="small" title="Revoke">
              <Form layout="vertical" onFinish={async (v: { comment: string }) => (await act(() => api.designGov.revokeWaiver(x.id, v.comment), 'Waiver revoked')) && onClose()}>
                <Form.Item name="comment" label="Why" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={2} /></Form.Item>
                <Button danger htmlType="submit" loading={busy}>Revoke waiver</Button>
              </Form>
            </Card>
          )}
        </Space>
      )}
    </Drawer>
  );
}

function WaiversTab() {
  const [params, setParams] = useSearchParams();
  const { hasRole } = useAuth();
  const status = params.get('status') ?? '';
  const apiFilter = params.get('apiFilter') ?? '';
  const list = useQuery({ queryKey: ['design-gov-waivers', status, apiFilter], queryFn: () => api.designGov.waivers({ status: status || undefined, api: apiFilter || undefined }) });
  const update = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };
  const requestOpen = params.get('request') === '1';
  const initial = { api: params.get('api') ?? undefined, rule: params.get('rule') ?? undefined, path: params.get('path') ?? undefined };
  const canRequest = hasRole(...WAIVER_REQUESTERS);
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Select allowClear placeholder="Status" style={{ width: 170 }} value={status || undefined} onChange={(v) => update({ status: v ?? null })}
          options={(['REQUESTED', 'APPROVED', 'REJECTED', 'REVOKED', 'EXPIRED'] as WaiverStatus[]).map((s) => ({ value: s, label: s }))} />
        <Input.Search allowClear placeholder="apiName" style={{ width: 220 }} defaultValue={apiFilter} onSearch={(v) => update({ apiFilter: v.trim() || null })} />
        {canRequest && <Button type="primary" onClick={() => update({ request: '1' })}>Request waiver</Button>}
        {hasRole(...WAIVER_DECIDERS) && <Typography.Text type="secondary">You decide the waivers of the rules your role owns.</Typography.Text>}
      </Space>
      <Table<RuleWaiver> size="small" rowKey="id" loading={list.isLoading} dataSource={list.data ?? []}
        onRow={(r) => ({ onClick: () => update({ waiver: r.id }), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'API', dataIndex: 'api_name' },
          { title: 'Rule', dataIndex: 'rule_id', width: 110 },
          { title: 'Scope', dataIndex: 'path_prefix', responsive: ['md'], render: (p: string | null) => (p ? <Typography.Text code style={{ fontSize: 11 }}>{p}</Typography.Text> : 'whole API') },
          { title: 'Status', dataIndex: 'status', width: 120, render: (s: string) => <StatusTag status={s} /> },
          { title: 'Decided by', dataIndex: 'owner_role', width: 120, responsive: ['lg'], render: (o: RuleWaiver['owner_role']) => <Tag color={OWNER_COLOR[o]}>{o}</Tag> },
          { title: 'Valid until', dataIndex: 'valid_to', width: 120, responsive: ['sm'],
            render: (v: string, r) => (r.status === 'APPROVED' && dayjs(v).diff(dayjs(), 'day') <= 14 ? <Tag color="orange">{v}</Tag> : v) },
          { title: 'Requested by', dataIndex: 'requested_by_name', responsive: ['lg'], render: (n: string | null, r) => <>{n ?? '–'}<br /><small>{fmtDate(r.created_at)}</small></> },
        ]} />
      <RequestWaiverDrawer open={requestOpen && canRequest} initial={initial} onClose={() => update({ request: null, api: null, rule: null, path: null })} />
      <WaiverDrawer id={params.get('waiver')} onClose={() => update({ waiver: null })} />
    </Space>
  );
}

// ---------------------------------------------------------------- library
export function LibraryBrowser({ compact }: { compact?: boolean }) {
  const { message } = App.useApp();
  const lib = useQuery({ queryKey: ['design-gov-library'], queryFn: api.designGov.library });
  const [kind, setKind] = useState<string>('');
  const [open, setOpen] = useState<LibraryComponent | null>(null);
  const comps = useMemo(() => (lib.data?.components ?? []).filter((c) => !kind || c.kind === kind), [lib.data, kind]);
  const download = async (version: string, file: string) => {
    const text = await api.designGov.libraryFile(version, file);
    const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${file}.yaml` });
    a.click();
    URL.revokeObjectURL(url);
  };
  if (lib.isLoading || !lib.data) return <ListSkeleton />;
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      {!compact && (
        <Alert showIcon type="info" message="Reuse, do not copy" style={{ overflowWrap: 'anywhere' }}
          description={<>Refer to a component with <Typography.Text code>$ref: 'api-standards/v1/common.yaml#/components/schemas/Money'</Typography.Text>. The portal copies it into your
            spec at upload, marked <Typography.Text code>x-standard</Typography.Text>; keep the copy unchanged (rule LIB-002). The library is owned by the architects and changed by pull request in <Typography.Text code>templates/api-standards</Typography.Text>.</>} />
      )}
      <Space wrap>
        {lib.data.files.map((f) => (
          <Tag key={f.path} style={{ padding: '4px 8px', whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: '100%' }}>
            <b>{f.path}</b> · release {f.release} · {f.components} components{' '}
            <Button size="small" type="link" icon={<Download size={14} />} onClick={() => download(f.version, f.file)}>Download</Button>
          </Tag>
        ))}
        {!compact && <Typography.Text type="secondary">{lib.data.apisUsingLibrary} of {lib.data.apis} API(s) use the library</Typography.Text>}
      </Space>
      <Select allowClear placeholder="All kinds" style={{ width: 160 }} value={kind || undefined} onChange={(v) => setKind(v ?? '')}
        options={['schemas', 'parameters', 'responses', 'headers'].map((k) => ({ value: k, label: k }))} />
      <Table<LibraryComponent> size="small" rowKey="ref" dataSource={comps} pagination={compact ? { pageSize: 8 } : false}
        columns={[
          { title: 'Component', dataIndex: 'name', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }), render: (n: string, c) => <a onClick={() => setOpen(c)}>{n}</a> },
          { title: 'Kind', dataIndex: 'kind', width: 100, responsive: ['sm'] },
          ...(compact ? [] : [{ title: 'Description', dataIndex: 'description', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }), render: (d: string | null) => d ?? '–' }]),
          ...(compact ? [] : [{ title: 'Used by', dataIndex: 'usedBy', responsive: ['lg'] as ('lg')[], render: (u: string[]) => (u.length ? u.map((a) => <Tag key={a}>{a}</Tag>) : '–') }]),
          { title: '', key: 'copy', width: 84, render: (_: unknown, c: LibraryComponent) => (
              <Button size="small" icon={<Copy size={14} />} onClick={() => copy(`$ref: '${c.ref}'`, () => message.success('$ref copied'))}>$ref</Button>) },
        ]} />
      <Drawer title={open?.name} width="min(560px, 100vw)" open={!!open} onClose={() => setOpen(null)}>
        {open && (
          <>
            <Typography.Paragraph copyable={{ text: `$ref: '${open.ref}'` }}><Typography.Text code>{open.ref}</Typography.Text></Typography.Paragraph>
            {open.description && <Typography.Paragraph>{open.description}</Typography.Paragraph>}
            <pre style={{ fontSize: 12, background: '#fafafa', padding: 12, overflow: 'auto' }}>{JSON.stringify(open.content, null, 2)}</pre>
          </>
        )}
      </Drawer>
    </Space>
  );
}

// ---------------------------------------------------------------- registry
function RegistryTab() {
  const [q, setQ] = useState('');
  const reg = useQuery({ queryKey: ['design-gov-registry', q], queryFn: () => api.designGov.registry(q) });
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Alert showIcon type="info" message="Search before you design"
        description="Every API by domain with its base path and resources. The lint warns when a new API looks like an existing one (NAME-001) or reuses its base path (NAME-002) – extend the existing API or publish a new version of it instead." />
      <Input.Search allowClear placeholder="name, title, base path or resource" style={{ maxWidth: 420 }} onSearch={(v) => setQ(v.trim())} />
      {reg.isLoading ? <ListSkeleton /> : !reg.data?.apis ? <Empty /> : reg.data.domains.map((g) => (
        <Card key={g.domain} size="small" title={<>{g.domain} <Tag>{g.apis.length}</Tag></>}>
          <List size="small" dataSource={g.apis}
            renderItem={(a) => (
              <List.Item>
                <List.Item.Meta
                  title={<><Link to={`/designs/${a.id}`}>{a.title}</Link> <Typography.Text type="secondary">{a.name}</Typography.Text> <StatusTag status={a.status} /></>}
                  description={<>
                    <Typography.Text code>{a.basePath || '(no base path)'}</Typography.Text> · versions {a.versions.join(', ') || a.version}
                    {a.resources.length > 0 && <> · {a.resources.map((r) => <Tag key={r}>/{r}</Tag>)}</>}
                    {a.owner_name && <> · {a.owner_name}</>}
                  </>} />
              </List.Item>
            )} />
        </Card>
      ))}
    </Space>
  );
}

// ---------------------------------------------------------------- standard
function StandardTab() {
  const std = useQuery({ queryKey: ['design-gov-standard'], queryFn: api.designGov.standard, staleTime: 300_000 });
  if (!std.data) return <ListSkeleton />;
  const s = std.data;
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} lg={10}>
        <Card title={`Review checklist v${s.checklist.version}`} extra={<Typography.Text type="secondary">all items to approve</Typography.Text>}>
          <List size="small" dataSource={s.checklist.items} renderItem={(i) => <List.Item><List.Item.Meta title={i.label} description={i.hint} /></List.Item>} />
        </Card>
      </Col>
      <Col xs={24} lg={14}>
        <Card title="Rules and who decides their waivers" extra={<Link to="/guidelines">Guidelines</Link>}>
          <Table size="small" rowKey="id" pagination={{ pageSize: 15 }} dataSource={s.rules}
            columns={[
              { title: 'Rule', dataIndex: 'id', width: 100 },
              { title: 'Description', dataIndex: 'description', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }) },
              { title: 'Default', dataIndex: 'defaultSeverity', width: 80, responsive: ['sm'] },
              { title: 'Waiver', dataIndex: 'waiverOwner', width: 120,
                render: (o: keyof typeof OWNER_COLOR, r) => (NOT_WAIVABLE.includes(r.id) ? <Tag>never</Tag> : <Tag color={OWNER_COLOR[o]}>{o}</Tag>) },
            ]} />
          <Typography.Text type="secondary">Waivers last at most {s.maxWaiverDays} days. The ruleset (severities) is maintained by {s.roles.rulesetOwners.join(', ')} under <Link to="/admin/rulesets">Governance rulesets</Link>.</Typography.Text>
        </Card>
      </Col>
    </Row>
  );
}

export default function DesignGovernancePage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'overview';
  return (
    <>
      <PageHeader title="Design governance"
        subtitle="F1: one style guide enforced by the lint at upload, a shared standards library, a naming registry, time-boxed rule waivers decided by the rule owner and a mandatory review checklist." />
      <Tabs activeKey={tab} onChange={(k) => setParams(new URLSearchParams({ tab: k }), { replace: true })}
        items={[
          { key: 'overview', label: 'Overview', children: <OverviewTab /> },
          { key: 'waivers', label: 'Rule waivers', children: <WaiversTab /> },
          { key: 'library', label: 'Standards library', children: <LibraryBrowser /> },
          { key: 'registry', label: 'Naming registry', children: <RegistryTab /> },
          { key: 'standard', label: 'Standard', children: <StandardTab /> },
        ]} />
    </>
  );
}
