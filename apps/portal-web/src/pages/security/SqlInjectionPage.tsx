import { useEffect, useState } from 'react';
import { Alert, App, Badge, Button, Card, Checkbox, Col, Drawer, Flex, Form, Input, Radio, Row, Select, Space, Switch, Table, Tabs, Tag, Timeline, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, fmtDate, linkLabel } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import { Bullets, CodeBlock, Descriptions, Hint, LinkButton } from '../../components/ui';
import type { SqliDeployment, SqliItem, SqliItemDetail, SqliPreview, SqliTryResult } from '../../types';
import {
  ActionTag, ExcludePatterns, ItemStatus, LiveTags, LOCATION_LABEL, LOCATION_OPTIONS, MODE_LABEL, ModeTag, SettingsFields, settingsText, SQLI_AUTHORS, SQLI_DEPLOYERS, SQLI_PATH, SQLI_REVIEWERS,
  useSqliOverview, useSqliStandard,
} from './sqliCommon';

const locationsText = (i: SqliItem) => (i.body.locations?.length ? i.body.locations.map((l: string) => LOCATION_LABEL[l]).join(', ') : 'Everywhere');
const itemTitle = (i: SqliItem) => (i.kind === 'GENERAL' ? 'General settings' : i.key);
const reviewKind: Record<string, string> = { PATTERN: 'Pattern', GENERAL: 'General settings', PROXY: 'API settings' };

/**
 * SQL injection protection (sf-sqli-protection-v1): the patterns, the general settings and the settings per API. Every
 * change is approved by a second person and reaches the gateway with a deployment. An API is connected to the check in
 * its development request.
 */
export default function SqlInjectionPage() {
  const { hasRole, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const o = useSqliOverview();
  const [editor, setEditor] = useState<{ kind: SqliItem['kind']; item?: SqliItemDetail } | null>(null);
  const canAuthor = hasRole(...SQLI_AUTHORS);
  const tab = params.get('tab') ?? 'apis';
  const openId = params.get('item');
  const go = (next: { tab?: string; item?: string | null }) => {
    const p = new URLSearchParams(params);
    if (next.tab) p.set('tab', next.tab);
    if (next.item) p.set('item', next.item);
    else p.delete('item');
    setParams(p, { replace: true });
  };
  const refresh = () => ['sqli-overview', 'sqli-item'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const all = [...(o.data?.general ? [o.data.general] : []), ...(o.data?.patterns ?? []), ...(o.data?.proxies ?? [])];
  const queue = all.filter((i) => i.status === 'SUBMITTED');
  const waitingForMe = hasRole(...SQLI_REVIEWERS) ? queue.filter((i) => i.updated_by !== user?.id).length : 0;
  const undeployed = (o.data?.environments ?? []).filter((e) => e.lastDeployment && e.pending > 0);
  const name = (i: SqliItem) => <a className="nowrap" onClick={() => go({ item: i.id })}>{itemTitle(i)}</a>;

  if (o.isError) return <Alert type="error" message={errorBody(o.error).message} />;
  return (
    <>
      <PageHeader title="SQL Injection Protection" subtitle="Checks query parameters, path, headers and payload of the APIs that switched it on – every change is approved by a second person, then deployed"
        extra={canAuthor && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditor({ kind: 'PATTERN' })}>New pattern</Button>} />
      {undeployed.length > 0 && tab !== 'deployments' && (
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`Approved changes are not deployed yet: ${undeployed.map((e) => `${e.name} (${e.pending})`).join(', ')}`}
          action={<Button size="small" onClick={() => go({ tab: 'deployments' })}>Deployments</Button>} />
      )}
      {o.isLoading ? <ListSkeleton rows={6} /> : (
        <Tabs activeKey={tab} onChange={(k) => go({ tab: k })} items={[
          {
            key: 'apis', label: 'APIs',
            children: (
              <Flex vertical gap={16}>
                <Table size="small" rowKey="id" pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={(o.data?.proxies ?? []).filter((p) => p.wired)} scroll={{ x: 'max-content' }}
                  title={() => <Typography.Text strong>Protected APIs</Typography.Text>}
                  columns={[
                    { title: 'API', key: 'api', render: (_: unknown, i: SqliItem) => name(i) },
                    { title: 'Settings', key: 'mode', render: (_: unknown, i: SqliItem) => <ModeTag mode={i.body.mode} /> },
                    { title: 'Checks', key: 'where', responsive: ['md'], render: (_: unknown, i: SqliItem) => (i.body.mode === 'SPECIFIC' ? settingsText(i.body) : i.body.mode === 'GENERAL' ? <Hint>as in the general settings</Hint> : <Hint>nothing</Hint>) },
                    { title: 'When found', key: 'action', responsive: ['lg'], render: (_: unknown, i: SqliItem) => (i.body.mode === 'OFF' ? '–' : <ActionTag action={i.body.mode === 'GENERAL' ? o.data?.general?.approved_body?.action : i.body.action} />) },
                    { title: 'Status', key: 'status', render: (_: unknown, i: SqliItem) => <ItemStatus i={i} /> },
                    { title: 'Deployed', key: 'live', responsive: ['sm'], render: (_: unknown, i: SqliItem) => <LiveTags i={i} /> },
                  ]}
                  locale={{ emptyText: <EmptyState compact title="No protected API yet" description="A developer switches the protection on in the development request: Traffic & protection → SQL injection protection." /> }} />
                {(o.data?.unprotected.length ?? 0) > 0 && (
                  <Table size="small" rowKey="proxy_name" pagination={{ pageSize: 10, hideOnSinglePage: true }} dataSource={o.data!.unprotected}
                    title={() => <Space direction="vertical" size={0}><Typography.Text strong>APIs without the protection</Typography.Text><Hint>These proxies do not call the check. Switch it on in a development request of the API.</Hint></Space>}
                    columns={[
                      { title: 'API', dataIndex: 'proxy_name' },
                      { title: 'Deployed in', dataIndex: 'environments', render: (e: string[]) => e.map((x) => <Tag key={x}>{x}</Tag>) },
                      { title: '', key: 'open', align: 'right', render: (_: unknown, u) => u.dev_request_id && hasRole('DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER') && <LinkButton size="small" to={`/dev-requests/${u.dev_request_id}`}>Development request</LinkButton> },
                    ]} />
                )}
              </Flex>
            ),
          },
          {
            key: 'patterns', label: 'Patterns',
            children: (
              <Table size="small" rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} dataSource={o.data?.patterns} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Pattern', key: 'key', render: (_: unknown, i: SqliItem) => name(i) },
                  { title: 'What it finds', dataIndex: 'title', responsive: ['sm'] },
                  { title: 'Where', key: 'where', responsive: ['lg'], render: (_: unknown, i: SqliItem) => locationsText(i) },
                  { title: 'Used', key: 'on', render: (_: unknown, i: SqliItem) => (i.body.enabled ? <Tag color="green">On</Tag> : <Tag>Off</Tag>) },
                  { title: 'Origin', key: 'origin', responsive: ['xl'], render: (_: unknown, i: SqliItem) => (i.built_in ? <Hint>built in</Hint> : <Hint>added here</Hint>) },
                  { title: 'Status', key: 'status', render: (_: unknown, i: SqliItem) => <ItemStatus i={i} /> },
                  { title: 'Deployed', key: 'live', responsive: ['md'], render: (_: unknown, i: SqliItem) => <LiveTags i={i} /> },
                ]} />
            ),
          },
          { key: 'general', label: 'General settings', children: <General item={o.data?.general ?? null} canAuthor={canAuthor} onOpen={(id) => go({ item: id })} /> },
          { key: 'try', label: 'Try a request', children: <TryRequest proxies={(o.data?.proxies ?? []).filter((p) => p.wired).map((p) => p.key)} /> },
          {
            key: 'review', label: <Badge count={waitingForMe} size="small" offset={[8, 0]}>Review queue</Badge>,
            children: (
              <Table size="small" rowKey="id" pagination={false} dataSource={queue} columns={[
                { title: 'Change', key: 'kind', render: (_: unknown, i: SqliItem) => reviewKind[i.kind] },
                { title: 'Name', key: 'key', render: (_: unknown, i: SqliItem) => itemTitle(i) },
                { title: 'Version', key: 'v', responsive: ['sm'], render: (_: unknown, i: SqliItem) => (i.approved_version ? `v${i.approved_version} → v${i.version}` : <Tag color="blue">new</Tag>) },
                { title: 'Submitted by', key: 'by', render: (_: unknown, i: SqliItem) => <>{i.updated_by_name ?? '–'}{i.updated_by === user?.id && <Tag style={{ marginInlineStart: 6 }}>yours</Tag>}</> },
                { title: '', key: 'open', align: 'right', render: (_: unknown, i: SqliItem) => <Button size="small" onClick={() => go({ item: i.id })}>{hasRole(...SQLI_REVIEWERS) && i.updated_by !== user?.id ? 'Review' : 'Open'}</Button> },
              ]} locale={{ emptyText: <EmptyState compact title="Nothing waiting for review" description="Changes submitted by others appear here for your approval." /> }} />
            ),
          },
          { key: 'deployments', label: 'Deployments', children: <Deployments environments={o.data?.environments ?? []} /> },
        ]} />
      )}
      {openId && <ItemDrawer id={openId} onClose={() => go({ item: null })} onChanged={refresh} onEdit={(item) => setEditor({ kind: item.kind, item })} />}
      {editor && <Editor kind={editor.kind} item={editor.item} onClose={() => setEditor(null)} onSaved={(i) => { setEditor(null); refresh(); go({ tab: i.kind === 'PATTERN' ? 'patterns' : i.kind === 'GENERAL' ? 'general' : 'apis', item: i.id }); }} />}
    </>
  );
}

// ---------------------------------------------------------------- general settings
function SettingsView({ body }: { body: SqliItem['body'] }) {
  return (
    <Descriptions size="small" bordered column={1}>
      {body.mode && <Descriptions.Item label="Settings">{MODE_LABEL[body.mode]}</Descriptions.Item>}
      {(!body.mode || body.mode === 'SPECIFIC') && <Descriptions.Item label="When found"><ActionTag action={body.action} /></Descriptions.Item>}
      {(!body.mode || body.mode === 'SPECIFIC') && <Descriptions.Item label="Checks">{settingsText(body)}</Descriptions.Item>}
      {body.mode === 'SPECIFIC' && !!body.excludePatterns?.length && <Descriptions.Item label="Patterns left out">{body.excludePatterns.join(', ')}</Descriptions.Item>}
      {body.mode && body.mode !== 'OFF' && body.maxScanKb && <Descriptions.Item label="Largest payload">{body.maxScanKb} KB</Descriptions.Item>}
    </Descriptions>
  );
}

function General({ item, canAuthor, onOpen }: { item: SqliItem | null; canAuthor: boolean; onOpen: (id: string) => void }) {
  const std = useSqliStandard();
  if (!item) return <EmptyState compact title="No general settings" />;
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={12}>
        <Card size="small" title={<Space wrap>General settings<ItemStatus i={item} /></Space>} extra={<Button size="small" onClick={() => onOpen(item.id)}>{canAuthor ? 'Open and change' : 'Open'}</Button>}>
          <Typography.Paragraph type="secondary">Used by every API that switched the protection on without settings of its own.</Typography.Paragraph>
          <SettingsView body={item.approved_body ?? item.body} />
          <div style={{ marginTop: 12 }}><LiveTags i={item} /></div>
        </Card>
      </Col>
      <Col xs={24} xl={12}>
        <Card size="small" title="How an API uses it">
          <Bullets items={[
            <>New and regenerated APIs: development request → Traffic &amp; protection → SQL injection protection.</>,
            <>A proxy that is not generated here: add this FlowCallout to the request PreFlow, after authentication. It then uses the general settings.</>,
          ]} />
          {std.data && <Typography.Paragraph copyable={{ text: std.data.flowCallout }} style={{ marginTop: 12 }}><CodeBlock>{std.data.flowCallout}</CodeBlock></Typography.Paragraph>}
          <Table size="small" rowKey="code" pagination={false} dataSource={std.data?.errors} columns={[
            { title: 'Answer', key: 'code', render: (_: unknown, e) => <Typography.Text code>{e.status} {e.code}</Typography.Text> },
            { title: 'When', dataIndex: 'description' },
          ]} />
        </Card>
      </Col>
    </Row>
  );
}

// ---------------------------------------------------------------- detail + review
function ItemDrawer({ id, onClose, onChanged, onEdit }: { id: string; onClose: () => void; onChanged: () => void; onEdit: (i: SqliItemDetail) => void }) {
  const { hasRole, user } = useAuth();
  const { message, modal } = App.useApp();
  const q = useQuery({ queryKey: ['sqli-item', id], queryFn: () => api.sqli.item(id), retry: false });
  const [busy, setBusy] = useState(false);
  const i = q.data;
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      const r = await fn();
      message.success(ok);
      if ((r as { deleted?: boolean })?.deleted) onClose();
      onChanged();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const ask = (title: string, label: string, required: boolean, run: (text: string) => Promise<unknown>, ok: string) => {
    let text = '';
    modal.confirm({
      title,
      content: <Input.TextArea rows={3} placeholder={label} aria-label={label} onChange={(e) => (text = e.target.value)} />,
      onOk: async () => {
        if (required && text.trim().length < 3) {
          message.error(`${label} (at least 3 characters)`);
          throw new Error('missing');
        }
        await act(() => run(text.trim()), ok);
      },
    });
  };
  if (q.isError) return <Drawer open onClose={onClose} title="SQL injection protection"><Alert type="error" message={errorBody(q.error).message} /></Drawer>;
  const own = !!i && i.updated_by === user?.id;
  const canAuthor = hasRole(...SQLI_AUTHORS);
  const canReview = hasRole(...SQLI_REVIEWERS) && !own;
  const open = !!i && i.status !== 'APPROVED';
  return (
    <Drawer open width={720} onClose={onClose} title={i ? <Space wrap>{itemTitle(i)}<ItemStatus i={i} /></Space> : 'Loading'}
      extra={i && <Space wrap>
        {canAuthor && i.status !== 'SUBMITTED' && (i.kind !== 'PROXY' || i.wired) && <Button onClick={() => onEdit(i)}>Change</Button>}
        {canAuthor && ['DRAFT', 'REJECTED'].includes(i.status) && <Button type="primary" loading={busy} onClick={() => act(() => api.sqli.submit(i.id), 'Submitted for review')}>Submit for review</Button>}
        {i.status === 'SUBMITTED' && canReview && <Button danger loading={busy} onClick={() => ask('Reject', 'What has to change', true, (c) => api.sqli.reject(i.id, c), 'Rejected – the author was notified')}>Reject</Button>}
        {i.status === 'SUBMITTED' && canReview && <Button type="primary" loading={busy} onClick={() => ask(`Approve v${i.version}`, 'Comment (optional)', false, (c) => api.sqli.approve(i.id, i.version, c || undefined), 'Approved – deploy it to make it effective')}>Approve</Button>}
      </Space>}>
      {!i ? <ListSkeleton rows={6} /> : (
        <Flex vertical gap={16}>
          {i.kind === 'PROXY' && !i.wired && <Alert type="warning" showIcon message="This API does not call the check any more" description="It was switched off in its last development request. Switch it on there to use these settings again." />}
          {i.status === 'SUBMITTED' && own && <Alert type="info" showIcon message="Waiting for review – somebody else has to approve your change." />}
          {i.status === 'REJECTED' && i.review_comment && <Alert type="warning" showIcon message={`Rejected by ${i.reviewed_by_name ?? 'a reviewer'}`} description={i.review_comment} />}
          {open && i.approved_version !== null && <Alert type="info" showIcon message={`Deployments use v${i.approved_version} until v${i.version} is approved.`} />}
          {i.kind === 'PATTERN' ? <PatternView i={i} body={i.body} /> : <SettingsView body={i.body} />}
          {open && i.approved_body && (
            <Card size="small" title={`Approved now (v${i.approved_version})`}>{i.kind === 'PATTERN' ? <PatternView i={i} body={i.approved_body} /> : <SettingsView body={i.approved_body} />}</Card>
          )}
          {i.kind === 'PATTERN' && <TryPattern re={i.body.re} />}
          <Descriptions size="small" column={1}>
            <Descriptions.Item label="Deployed"><LiveTags i={i} /></Descriptions.Item>
            <Descriptions.Item label="Last change">{fmtDate(i.updated_at)}{i.updated_by_name ? ` by ${i.updated_by_name}` : ''}</Descriptions.Item>
            {i.reviewed_at && <Descriptions.Item label="Reviewed">{fmtDate(i.reviewed_at)} by {i.reviewed_by_name ?? '–'}</Descriptions.Item>}
          </Descriptions>
          <Card size="small" title="Value in the KVM"><CodeBlock maxHeight={240}>{JSON.stringify(i.kvmValue, null, 2)}</CodeBlock></Card>
          <Card size="small" title="History">
            <Timeline items={i.history.map((h) => ({
              children: <><Typography.Text strong>{h.action.replace(/_/g, ' ').toLowerCase()}</Typography.Text> v{h.version} · {h.user_name ?? 'portal'} · {fmtDate(h.created_at)}{h.comment && <div><Typography.Text type="secondary">{h.comment}</Typography.Text></div>}</>,
            }))} />
          </Card>
          {open && canAuthor && (i.status !== 'SUBMITTED' || own) && (
            <div><Button danger loading={busy} onClick={() => modal.confirm({
              title: i.approved_version ? `Discard v${i.version}?` : 'Delete this draft?',
              content: i.approved_version ? `The approved version v${i.approved_version} stays as it is.` : 'The pattern was never approved, so it is deleted.',
              okButtonProps: { danger: true }, okText: i.approved_version ? 'Discard' : 'Delete',
              onOk: () => act(() => api.sqli.discard(i.id), i.approved_version ? 'Change discarded' : 'Draft deleted'),
            })}>{i.status === 'SUBMITTED' ? 'Withdraw the change' : i.approved_version ? 'Discard the change' : 'Delete the draft'}</Button></div>
          )}
        </Flex>
      )}
    </Drawer>
  );
}

function PatternView({ i, body }: { i: SqliItem; body: SqliItem['body'] }) {
  return (
    <Descriptions size="small" bordered column={1}>
      <Descriptions.Item label="Finds">{i.title}{i.description && <Hint block>{i.description}</Hint>}</Descriptions.Item>
      <Descriptions.Item label="Expression"><Typography.Text code copyable style={{ overflowWrap: 'anywhere' }}>{body.re}</Typography.Text></Descriptions.Item>
      <Descriptions.Item label="Where">{locationsText({ ...i, body })}</Descriptions.Item>
      <Descriptions.Item label="Used">{body.enabled ? <Tag color="green">On</Tag> : <Tag>Off</Tag>}</Descriptions.Item>
    </Descriptions>
  );
}

/** Checks one expression against a text, with the shared flow's own script. */
function TryPattern({ re }: { re: string }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setResult(null), [re, text]);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.sqli.tryRequest({ re, request: { headers: [], contentType: 'text/plain', body: text } });
      setResult({ ok: !r.detected, message: r.detected ? 'The pattern finds this text.' : 'The pattern does not find this text.' });
    } catch (e) {
      setResult({ ok: false, message: errorBody(e).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card size="small" title="Try the expression">
      <Flex vertical gap={12}>
        <Space.Compact style={{ width: '100%' }}>
          <Input value={text} maxLength={5000} placeholder="Text to check, e.g. 1 OR 1=1" aria-label="Text to check" onChange={(e) => setText(e.target.value)} onPressEnter={(e) => { e.preventDefault(); if (text && re) run(); }} />
          <Button loading={busy} disabled={!text || !re} onClick={run}>Check</Button>
        </Space.Compact>
        {result && <Alert showIcon type={result.ok ? 'success' : 'warning'} message={result.message} />}
      </Flex>
    </Card>
  );
}

// ---------------------------------------------------------------- new / change
function Editor({ kind, item, onClose, onSaved }: { kind: SqliItem['kind']; item?: SqliItemDetail; onClose: () => void; onSaved: (i: SqliItemDetail) => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const mode = Form.useWatch(['body', 'mode'], form) as string | undefined;
  const re = (Form.useWatch(['body', 're'], form) as string | undefined) ?? '';
  useEffect(() => {
    form.setFieldsValue(item ? { title: item.title, description: item.description ?? undefined, body: item.body } : { body: { enabled: true, locations: [] } });
  }, [item, form]);
  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    // values of fields that are not on screen (mode General / Off) stay as they were
    const body = kind === 'PATTERN' ? v.body : { ...item!.body, ...form.getFieldValue('body') };
    setBusy(true);
    try {
      const r = item
        ? await api.sqli.update(item.id, { version: item.version, title: v.title, description: v.description ?? undefined, body, comment: v.comment || undefined })
        : await api.sqli.createPattern({ key: v.key.trim(), title: v.title, description: v.description || undefined, body, comment: v.comment || undefined });
      message.success(`Saved v${r.version} as a draft – submit it for review`);
      onSaved(r);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer open width={640} onClose={onClose} title={item ? `Change ${itemTitle(item)}` : 'New pattern'}
      extra={<Space><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={save}>Save draft</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark={kind === 'PATTERN' ? 'optional' : false}>
        {kind === 'PATTERN' && (
          <>
            {!item && (
              <Form.Item name="key" label="Pattern id" extra="Appears in the log and in the settings of an API." rules={[{ required: true, message: 'Enter an id' }, { pattern: /^[a-z][a-z0-9-]{2,62}$/, message: 'Lower-case letters, digits and "-", 3–63 characters, starting with a letter' }]}>
                <Input placeholder="oracle-dual" maxLength={63} />
              </Form.Item>
            )}
            <Form.Item name="title" label="What it finds" rules={[{ required: true, message: 'Say what the pattern finds' }, { min: 3 }, { max: 120 }]}><Input placeholder="Oracle DUAL table" /></Form.Item>
            <Form.Item name="description" label="Description" rules={[{ max: 1000 }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} placeholder="An example of the attack" /></Form.Item>
            <Form.Item name={['body', 're']} label="Regular expression" validateTrigger="onBlur" extra="Case does not matter; spaces, tabs and SQL comments count as one space."
              rules={[{ required: true, message: 'Enter the expression' }, {
                validator: async (_, v?: string) => {
                  if (!v) return;
                  const r = await api.sqli.checkPattern(v).catch((e) => ({ problems: [errorBody(e).message] }));
                  if (r.problems.length) throw new Error(r.problems.join('; '));
                },
              }]}>
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} placeholder="\bfrom dual\b" spellCheck={false} />
            </Form.Item>
            <Form.Item name={['body', 'locations']} label="Where to use it"><Select mode="multiple" allowClear placeholder="Everywhere" options={LOCATION_OPTIONS} /></Form.Item>
            <Form.Item name={['body', 'enabled']} valuePropName="checked" extra="Off: the pattern stays here but is not sent to the gateway."><Checkbox>Use this pattern</Checkbox></Form.Item>
          </>
        )}
        {kind === 'PROXY' && (
          <Form.Item name={['body', 'mode']} label="Settings" extra={mode === 'OFF' ? 'The proxy still calls the check, but nothing is checked.' : undefined}>
            <Radio.Group optionType="button" options={Object.entries(MODE_LABEL).map(([value, label]) => ({ value, label }))} />
          </Form.Item>
        )}
        {(kind === 'GENERAL' || mode === 'SPECIFIC') && <SettingsFields base={['body']} />}
        {kind === 'PROXY' && mode === 'SPECIFIC' && <ExcludePatterns base={['body']} />}
        <Form.Item name="comment" label="Comment for the reviewer" rules={[{ max: 1000 }]}><Input placeholder="Why the change is needed" /></Form.Item>
      </Form>
      {kind === 'PATTERN' && <TryPattern re={re} />}
    </Drawer>
  );
}

// ---------------------------------------------------------------- try a request
const EXAMPLE = { path: '/customers/42', query: "status=active&name=' OR '1'='1", headers: 'X-Channel: web', contentType: 'application/json', body: '{\n  "customer": { "name": "Jane", "note": "hello" }\n}' };
function TryRequest({ proxies }: { proxies: string[] }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SqliTryResult | null>(null);
  const [error, setError] = useState<string>();
  const run = async (v: any) => {
    setBusy(true);
    setError(undefined);
    setResult(null);
    try {
      const headers = String(v.headers ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => ({ name: l.split(':')[0].trim(), value: l.slice(l.indexOf(':') + 1).trim() }));
      setResult(await api.sqli.tryRequest({ proxy: v.proxy || undefined, drafts: !!v.drafts, request: { path: v.path, query: v.query, headers, contentType: v.contentType, body: v.body } }));
    } catch (e) {
      setError(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={14}>
        <Card size="small" title="Request" extra={<Button size="small" onClick={() => { form.setFieldsValue(EXAMPLE); setResult(null); }}>Fill in an example</Button>}>
          <Typography.Paragraph type="secondary">Runs the script of the shared flow in the portal. Nothing is sent to an API, stored or logged.</Typography.Paragraph>
          <Form form={form} layout="vertical" onFinish={run} onValuesChange={() => setResult(null)} initialValues={{ contentType: 'application/json' }}>
            <Row gutter={16}>
              <Col xs={24} md={14}><Form.Item name="proxy" label="Settings of"><Select allowClear showSearch placeholder="General settings" options={proxies.map((p) => ({ value: p, label: p }))} /></Form.Item></Col>
              <Col xs={24} md={10}><Form.Item name="drafts" label="Include changes not approved yet" valuePropName="checked"><Switch /></Form.Item></Col>
              <Col xs={24} md={10}><Form.Item name="path" label="Path"><Input placeholder="/customers/42" /></Form.Item></Col>
              <Col xs={24} md={14}><Form.Item name="query" label="Query string"><Input placeholder="status=active&sort=name" /></Form.Item></Col>
            </Row>
            <Form.Item name="headers" label="Headers (one per line)"><Input.TextArea autoSize={{ minRows: 1, maxRows: 5 }} placeholder="X-Channel: web" /></Form.Item>
            <Form.Item name="contentType" label="Content type"><Select options={['application/json', 'application/xml', 'application/x-www-form-urlencoded', 'text/plain'].map((v) => ({ value: v, label: v }))} /></Form.Item>
            <Form.Item name="body" label="Payload"><Input.TextArea autoSize={{ minRows: 3, maxRows: 12 }} spellCheck={false} /></Form.Item>
            <Button type="primary" htmlType="submit" loading={busy}>Check the request</Button>
          </Form>
        </Card>
      </Col>
      <Col xs={24} xl={10}>
        <Card size="small" title="Result">
          {error ? <Alert type="error" showIcon message={error} /> : !result ? <EmptyState compact title="No result yet" description="Enter a request and check it." /> : (
            <Flex vertical gap={12}>
              <Alert showIcon type={result.mode === 'OFF' ? 'info' : result.blocked ? 'error' : result.rule ? 'warning' : 'success'}
                message={result.mode === 'OFF' ? 'The check is off for this API' : result.blocked ? `Blocked with ${result.status}` : result.rule ? 'Found, but let through (monitor only)' : 'Nothing found – the request goes to the backend'} />
              {result.rule && (
                <Descriptions size="small" bordered column={1}>
                  <Descriptions.Item label="Pattern">{result.rule}</Descriptions.Item>
                  <Descriptions.Item label="Where">{LOCATION_LABEL[result.location ?? ''] ?? result.location}</Descriptions.Item>
                  {result.field && <Descriptions.Item label="Field">{result.field}</Descriptions.Item>}
                </Descriptions>
              )}
              {result.warning && <Hint>{result.warning}</Hint>}
            </Flex>
          )}
        </Card>
      </Col>
    </Row>
  );
}

// ---------------------------------------------------------------- deployments
type Env = NonNullable<ReturnType<typeof useSqliOverview>['data']>['environments'][number];
function Deployments({ environments }: { environments: Env[] }) {
  const { hasRole } = useAuth();
  const { message } = App.useApp();
  const list = useQuery({ queryKey: ['sqli-deployments'], queryFn: api.sqli.deployments, refetchInterval: 10_000 });
  const [preview, setPreview] = useState<SqliPreview | null>(null);
  const [busy, setBusy] = useState<string>();
  const start = async (env: string) => {
    setBusy(env);
    try {
      setPreview(await api.sqli.preview(env));
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <Flex vertical gap={16}>
      <Table size="small" rowKey="name" pagination={false} dataSource={environments} title={() => <Typography.Text strong>Environments</Typography.Text>} columns={[
        { title: 'Environment', key: 'name', render: (_: unknown, e: Env) => <>{e.name}{e.production && <Tag style={{ marginInlineStart: 6 }}>production</Tag>}</> },
        { title: 'State', key: 'state', render: (_: unknown, e: Env) => (!e.lastDeployment ? <Hint>never deployed – the gateway uses its built-in patterns and settings</Hint> : e.pending ? <Tag color="orange">{e.pending} approved change{e.pending === 1 ? '' : 's'} not deployed</Tag> : <Tag color="green">{e.production ? 'prepared for production' : 'up to date'}</Tag>) },
        { title: 'Last deployment', key: 'last', responsive: ['md'], render: (_: unknown, e: Env) => (e.lastDeployment ? <Space wrap><Link to={`${SQLI_PATH}/deployments/${e.lastDeployment.id}`}>{fmtDate(e.lastDeployment.created_at)}</Link><StatusTag status={e.lastDeployment.status ?? 'PENDING'} /></Space> : '–') },
        { title: '', key: 'go', align: 'right', render: (_: unknown, e: Env) => hasRole(...SQLI_DEPLOYERS) && <Button size="small" loading={busy === e.name} onClick={() => start(e.name)}>Deploy</Button> },
      ]} />
      <Table size="small" rowKey="id" loading={list.isLoading} pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={list.data} title={() => <Typography.Text strong>History</Typography.Text>} columns={[
        { title: 'When', dataIndex: 'created_at', render: (v: string, d: SqliDeployment) => <Link className="nowrap" to={`${SQLI_PATH}/deployments/${d.id}`}>{fmtDate(v)}</Link> },
        { title: 'Environment', dataIndex: 'environment', render: (v: string) => <Tag>{v}</Tag> },
        { title: 'By', dataIndex: 'requested_by_name', responsive: ['md'] },
        { title: 'Status', dataIndex: 'status', render: (s: string | null) => <StatusTag status={s ?? 'PENDING'} /> },
        { title: 'Pull request', dataIndex: 'pr_url', responsive: ['sm'], render: (u: string | null) => (u ? <a className="nowrap" href={u} target="_blank" rel="noreferrer">{linkLabel(u)}</a> : '–') },
      ]} locale={{ emptyText: <EmptyState compact title="No deployment yet" /> }} />
      {preview && <DeployDrawer p={preview} onClose={() => setPreview(null)} />}
    </Flex>
  );
}

const CHANGE: Record<string, { color?: string; text: string }> = { NEW: { color: 'blue', text: 'new' }, CHANGED: { color: 'orange', text: 'changed' }, UNCHANGED: { text: 'unchanged' } };
function DeployDrawer({ p, onClose }: { p: SqliPreview; onClose: () => void }) {
  const nav = useNavigate();
  const { message } = App.useApp();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const changed = p.items.filter((i) => i.change !== 'UNCHANGED');
  const deploy = async () => {
    setBusy(true);
    try {
      const d = await api.sqli.deploy({ environment: p.environment, comment: comment.trim() || undefined });
      message.success(`Deployment to ${d.environment} started`);
      nav(`${SQLI_PATH}/deployments/${d.id}`);
    } catch (e) {
      message.error(errorBody(e).message);
      setBusy(false);
    }
  };
  return (
    <Drawer open width={640} onClose={onClose} title={`Deploy to ${p.environment}`} extra={<Space><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={deploy}>{p.production ? 'Prepare for production' : `Deploy to ${p.environment}`}</Button></Space>}>
      <Flex vertical gap={16}>
        {p.production && <Alert type="warning" showIcon message="Production" description={<>The portal opens the pull request. After the merge an operator runs <Typography.Text code>{p.job}</Typography.Text> in Jenkins.</>} />}
        {p.warnings.map((w) => <Alert key={w} type="warning" showIcon message={w} />)}
        <Typography.Text>All approved patterns and settings are written to the environment: {changed.length ? `${changed.length} of ${p.items.length} change there.` : 'nothing changes there.'}</Typography.Text>
        <Table size="small" rowKey="id" pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={[...changed, ...p.items.filter((i) => i.change === 'UNCHANGED')]} columns={[
          { title: 'Item', key: 'i', render: (_: unknown, i) => <>{i.kind === 'GENERAL' ? 'General settings' : i.key} <Hint>{i.kind === 'GENERAL' ? '' : reviewKind[i.kind].toLowerCase()}</Hint></> },
          { title: 'Version', key: 'v', render: (_: unknown, i) => (i.change === 'CHANGED' ? `v${i.deployedVersion} → v${i.version}` : `v${i.version}`) },
          { title: '', key: 'c', render: (_: unknown, i) => <Tag color={CHANGE[i.change].color}>{CHANGE[i.change].text}</Tag> },
        ]} />
        {p.notIncluded.length > 0 && <Alert type="info" showIcon message="Not included: changes that are not approved" description={p.notIncluded.map((n) => `${n.kind === 'GENERAL' ? 'General settings' : n.key} v${n.version} (${n.status.toLowerCase()})`).join(', ')} />}
        <Descriptions size="small" column={1}>
          <Descriptions.Item label="File"><Typography.Text code>{p.file}</Typography.Text></Descriptions.Item>
          <Descriptions.Item label="Pipeline">{p.job}</Descriptions.Item>
        </Descriptions>
        <Input value={comment} maxLength={1000} placeholder="Comment (goes into the pull request)" aria-label="Comment" onChange={(e) => setComment(e.target.value)} />
      </Flex>
    </Drawer>
  );
}

export function SqliDeploymentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: d, isLoading, isError, error } = useQuery({
    queryKey: ['sqli-deployment', id],
    queryFn: () => api.sqli.deployment(id!),
    refetchInterval: (q: any) => (['PENDING', 'RUNNING'].includes(q.state?.data?.status) ? 3000 : false),
  });
  if (isError) return <Alert type="error" message={errorBody(error).message} />;
  if (isLoading || !d) return <ListSkeleton rows={5} />;
  const retry = async () => {
    try {
      await api.sqli.retry(d.id);
      qc.invalidateQueries({ queryKey: ['sqli-deployment', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };
  const c = d.change;
  return (
    <>
      <PageHeader title={`SQL injection protection → ${d.environment}`}
        extra={<Space wrap><StatusTag status={d.status ?? 'PENDING'} />{d.status === 'FAILED' && hasRole(...SQLI_DEPLOYERS) && <Button type="primary" onClick={retry}>Retry</Button>}<LinkButton to={`${SQLI_PATH}?tab=deployments`}>All deployments</LinkButton></Space>} />
      <Flex vertical gap={16}>
        {d.status === 'AWAITING_MANUAL' && (
          <Alert type="info" showIcon message="Waiting for the production run"
            description={<>1. Merge {c?.pr_url ? <a href={c.pr_url} target="_blank" rel="noreferrer">the pull request</a> : 'the pull request'}. 2. In Jenkins run {(c?.manual_jobs ?? []).map((j) => <Typography.Text code key={j}>{j}</Typography.Text>)} and approve.</>} />
        )}
        {c?.error && <Alert type="error" showIcon message="Deployment failed" description={c.error} />}
        <Row gutter={[16, 16]}>
          <Col xs={24} xl={12}>
            <Flex vertical gap={16}>
              <Card size="small" title="Deployment">
                <Descriptions size="small" column={1}>
                  <Descriptions.Item label="Requested">{fmtDate(d.created_at)} by {d.requested_by_name ?? '–'}</Descriptions.Item>
                  {d.comment && <Descriptions.Item label="Comment">{d.comment}</Descriptions.Item>}
                  <Descriptions.Item label="Pull request">{c?.pr_url ? <a href={c.pr_url} target="_blank" rel="noreferrer">{linkLabel(c.pr_url)}</a> : '–'}</Descriptions.Item>
                  <Descriptions.Item label="Build">{c?.build_url ? <a href={c.build_url} target="_blank" rel="noreferrer">{linkLabel(c.build_url)}</a> : '–'}</Descriptions.Item>
                </Descriptions>
              </Card>
              <Card size="small" title={`Content (${d.items.length})`}>
                <Table size="small" rowKey="id" pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={d.items} columns={[
                  { title: 'Item', key: 'key', render: (_: unknown, i) => <Link to={`${SQLI_PATH}?tab=${i.kind === 'PATTERN' ? 'patterns' : i.kind === 'GENERAL' ? 'general' : 'apis'}&item=${i.id}`}>{i.kind === 'GENERAL' ? 'General settings' : i.key}</Link> },
                  { title: 'Type', key: 'kind', render: (_: unknown, i) => reviewKind[i.kind] },
                  { title: 'Version', dataIndex: 'version', render: (v: number) => `v${v}` },
                ]} />
              </Card>
            </Flex>
          </Col>
          <Col xs={24} xl={12}><Card size="small" title="Steps"><ProvisioningTimeline run={d.run} /></Card></Col>
        </Row>
      </Flex>
    </>
  );
}
