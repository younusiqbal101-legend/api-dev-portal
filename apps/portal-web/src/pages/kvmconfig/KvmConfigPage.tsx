import { useEffect, useMemo, useState } from 'react';
import {
  Alert, App, AutoComplete, Badge, Button, Card, Checkbox, Col, Drawer, Form, Input, Modal, Row, Select, Space, Table, Tabs, Tag, Timeline, Typography, Flex } from 'antd';
import { Descriptions, LinkButton } from '../../components/ui';
import { PlusOutlined } from '@ant-design/icons';
import { POPUP_STYLES } from '../../theme/ThemeMode';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, fmtDate } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import type { KvcEntry, KvcEntryDetail } from '../../types';
import { DeployState, EntryStatus, KVC_AUTHORS, KVC_DEPLOYERS, KVC_REVIEWERS, LiveTag, NAME_RE, TASK_RE, useKvcStandard, ValueCell } from './kvmCommon';

const apimTaskRules = [
  { required: true, message: 'Enter the APIM task (e.g. APIM-1234)' },
  { pattern: TASK_RE, message: 'Letters, digits, . _ - only' },
  { min: 2, max: 40, message: '2–40 characters' },
];

/**
 * Configuration management – the environment KVM entries a proxy reads with sf-config-lookup-v1.
 * A developer adds or changes an entry (environment, APIM task, KVM name, key name, value; "Secret" sends the value to
 * Secret Manager), submits it, another person approves it, then it is deployed on the Deployments page.
 */
export default function KvmConfigPage() {
  const { hasRole, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const std = useKvcStandard();
  const facets = useQuery({ queryKey: ['kvc-facets'], queryFn: api.kvmConfig.facets });
  const [filter, setFilter] = useState<{ environment?: string; kvm?: string; task?: string; status?: string; q?: string }>(() => ({
    environment: params.get('environment') ?? undefined, kvm: params.get('kvm') ?? undefined, task: params.get('task') ?? undefined,
  }));
  const list = useQuery({ queryKey: ['kvc-entries', filter], queryFn: () => api.kvmConfig.entries(filter) });
  const queue = useQuery({ queryKey: ['kvc-queue'], queryFn: api.kvmConfig.reviewQueue });
  const [selected, setSelected] = useState<string[]>([]);
  const [editor, setEditor] = useState<{ entry?: KvcEntryDetail } | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const openId = params.get('entry');
  const canAuthor = hasRole(...KVC_AUTHORS);
  const canDeploy = hasRole(...KVC_DEPLOYERS);

  const refresh = () => ['kvc-entries', 'kvc-facets', 'kvc-queue', 'kvc-entry'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const openEntry = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set('entry', id);
    else p.delete('entry');
    setParams(p, { replace: true });
  };

  const kvmOptions = useMemo(() => [...new Set((facets.data?.kvms ?? []).map((k) => k.kvm_name))].sort(), [facets.data]);
  const awaiting = (queue.data ?? []).filter((e) => !e.own).length;

  const columns = [
    { title: 'Environment', dataIndex: 'environment', width: 110, responsive: ['sm' as const], render: (v: string) => <Tag>{v}</Tag> },
    { title: 'KVM', dataIndex: 'kvm_name', render: (v: string) => <Typography.Text strong className="nowrap">{v}</Typography.Text> },
    { title: 'Key', dataIndex: 'key_name', render: (v: string, e: KvcEntry) => <a className="nowrap" onClick={() => openEntry(e.id)}>{v}</a> },
    { title: 'Value', key: 'value', responsive: ['md' as const], render: (_: unknown, e: KvcEntry) => <ValueCell e={e} /> },
    { title: 'APIM task', dataIndex: 'apim_task', responsive: ['lg' as const], render: (v: string) => <span className="nowrap">{v}</span> },
    { title: 'Version', dataIndex: 'version', width: 80, responsive: ['lg' as const], render: (v: number) => `v${v}` },
    { title: 'Status', key: 'status', width: 150, render: (_: unknown, e: KvcEntry) => <EntryStatus e={e} /> },
    { title: 'Deployed', key: 'live', width: 170, responsive: ['md' as const], render: (_: unknown, e: KvcEntry) => <DeployState e={e} /> },
    { title: 'Changed', dataIndex: 'updated_at', responsive: ['xxl' as const], width: 150, render: (v: string, e: KvcEntry) => <span title={e.updated_by_name ?? ''}>{fmtDate(v)}</span> },
  ];

  const deploySelected = () => {
    const rows = (list.data ?? []).filter((e) => selected.includes(e.id));
    const envs = [...new Set(rows.map((r) => r.environment))];
    if (envs.length !== 1) return message.warning('Select entries of one environment to deploy them together');
    nav(`/kvm-config/deployments?environment=${encodeURIComponent(envs[0])}&ids=${selected.join(',')}`);
  };

  return (
    <>
      <PageHeader title="KVM Configuration" subtitle="Environment KVM entries read by proxies through sf-config-lookup-v1 – every change is approved by a second person, then deployed"
        extra={<Space>
          {canDeploy && <LinkButton to="/kvm-config/deployments">Deployments</LinkButton>}
          {canAuthor && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditor({})}>New entry</Button>}
        </Space>} />
      <Tabs items={[
        {
          key: 'entries', label: 'Entries',
          children: (
            <>
              {/* Filters on Ant Design's grid: one per row on phones, two on tablets, one line on wide screens */}
              <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
                <Col xs={24} sm={12} lg={6} xxl={4}><Select allowClear placeholder="All environments" style={{ width: '100%' }} value={filter.environment} onChange={(v) => setFilter({ ...filter, environment: v })}
                  options={(std.data?.environments ?? []).map((e) => ({ value: e.name, label: e.name }))} /></Col>
                <Col xs={24} sm={12} lg={6} xxl={4}><Select allowClear showSearch placeholder="All KVMs" style={{ width: '100%' }} value={filter.kvm} onChange={(v) => setFilter({ ...filter, kvm: v })}
                  options={kvmOptions.map((k) => ({ value: k, label: k }))} /></Col>
                <Col xs={24} sm={12} lg={6} xxl={4}><Select allowClear showSearch placeholder="All APIM tasks" style={{ width: '100%' }} value={filter.task} onChange={(v) => setFilter({ ...filter, task: v })}
                  options={(facets.data?.tasks ?? []).map((t) => ({ value: t, label: t }))} /></Col>
                <Col xs={24} sm={12} lg={6} xxl={4}><Select allowClear placeholder="Any status" style={{ width: '100%' }} value={filter.status} onChange={(v) => setFilter({ ...filter, status: v })}
                  options={['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'REMOVED'].map((s) => ({ value: s, label: `${s} (${facets.data?.statuses[s] ?? 0})` }))} /></Col>
                <Col xs={24} lg={24} xxl={8}><Input.Search allowClear placeholder="Search key, KVM or description" style={{ width: '100%' }} onSearch={(q) => setFilter({ ...filter, q: q || undefined })} /></Col>
              </Row>
              {selected.length > 0 && (
                <Alert type="info" style={{ marginBottom: 12 }} message={<Space wrap>
                  <span>{selected.length} selected</span>
                  {canAuthor && <Button size="small" onClick={() => setCopyOpen(true)}>Copy to another environment…</Button>}
                  {canDeploy && <Button size="small" onClick={deploySelected}>Deploy approved versions…</Button>}
                  <Button size="small" type="link" onClick={() => setSelected([])}>Clear</Button>
                </Space>} />
              )}
              {list.isLoading ? <ListSkeleton rows={6} /> : (
                <Table size="small" rowKey="id" dataSource={list.data} columns={columns} pagination={{ pageSize: 25 }} scroll={{ x: 'max-content' }}
                  rowSelection={{ selectedRowKeys: selected, onChange: (k) => setSelected(k as string[]) }}
                  locale={{ emptyText: <EmptyState compact title="No entries" description={canAuthor ? 'Add the first with "New entry".' : undefined} /> }} />
              )}
            </>
          ),
        },
        {
          key: 'review', label: <Badge count={awaiting} size="small" offset={[8, 0]}>Review queue</Badge>,
          children: (
            <Table size="small" rowKey="id" dataSource={queue.data} pagination={false}
              columns={[
                ...columns.slice(0, 5),
                { title: 'Change', key: 'change', render: (_: unknown, e: KvcEntry) => (e.change_type === 'REMOVE' ? <Tag color="red">remove</Tag> : e.approved_version ? <Tag>v{e.approved_version} → v{e.version}</Tag> : <Tag color="blue">new</Tag>) },
                { title: 'Submitted by', dataIndex: 'updated_by_name', render: (v: string, e: KvcEntry) => <>{v}{e.own && <Tag style={{ marginLeft: 6 }}>yours</Tag>}</> },
                { title: '', key: 'open', render: (_: unknown, e: KvcEntry) => <Button size="small" onClick={() => openEntry(e.id)}>{!e.own && hasRole(...KVC_REVIEWERS) ? 'Review' : 'Open'}</Button> },
              ]}
              locale={{ emptyText: <EmptyState compact title="Nothing waiting for review" description="Changes submitted by others appear here for your approval." /> }} />
          ),
        },
        { key: 'live', label: 'Live check', children: <LiveCheck kvms={facets.data?.kvms ?? []} /> },
        { key: 'usage', label: 'Use in a proxy', children: <Usage /> },
      ]} />

      {openId && <EntryDrawer id={openId} onClose={() => openEntry(null)} onEdit={(entry) => setEditor({ entry })} onChanged={refresh} userId={user?.id} />}
      {editor && <EntryEditor entry={editor.entry} kvmOptions={kvmOptions} onClose={() => setEditor(null)} onSaved={(id) => { setEditor(null); refresh(); openEntry(id); }} />}
      {copyOpen && <CopyModal ids={selected} onClose={() => setCopyOpen(false)} onDone={() => { setCopyOpen(false); setSelected([]); refresh(); }} />}
    </>
  );
}

// ---------------------------------------------------------------- new / change entry
function EntryEditor({ entry, kvmOptions, onClose, onSaved }: { entry?: KvcEntryDetail; kvmOptions: string[]; onClose: () => void; onSaved: (id: string) => void }) {
  const std = useKvcStandard();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const secret = Form.useWatch('secret', form) as boolean | undefined;
  const reserved = std.data?.reservedKvms ?? [];
  const editing = !!entry;

  useEffect(() => {
    if (entry) form.setFieldsValue({ environment: entry.environment, kvmName: entry.kvm_name, keyName: entry.key_name, secret: entry.secret, value: entry.secret ? '' : entry.value, apimTask: '', description: entry.description });
    else form.setFieldsValue({ secret: false });
  }, [entry]);

  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const value = v.value === undefined || (v.secret && v.value === '') ? undefined : v.value;
      const r = editing
        ? await api.kvmConfig.update(entry!.id, { value, secret: !!v.secret, apimTask: v.apimTask, description: v.description || undefined })
        : await api.kvmConfig.create({ environment: v.environment, kvmName: v.kvmName.trim(), keyName: v.keyName.trim(), value, secret: !!v.secret, apimTask: v.apimTask, description: v.description || undefined });
      message.success(editing ? `Saved v${r.version} as a draft – submit it for review` : 'Saved as a draft – submit it for review');
      onSaved(r.id);
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open width={560} title={editing ? `Change ${entry!.kvm_name} / ${entry!.key_name} (${entry!.environment})` : 'New KVM entry'} onClose={onClose}
      extra={<Space><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={save}>Save draft</Button></Space>}>
      <Flex vertical gap={12}>{editing && entry!.status === 'REMOVED' && <Alert type="info" showIcon message="This entry was removed – saving brings it back as a new version." />}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="environment" label="Environment" rules={[{ required: true, message: 'Choose the environment' }]}
          extra="The environment KVM the value is written to. Use “Copy to another environment” to take values on to test / prod.">
          <Select disabled={editing} options={(std.data?.environments ?? []).map((e) => ({ value: e.name, label: `${e.name}${e.production ? ' (production)' : ''}` }))} />
        </Form.Item>
        <Form.Item name="apimTask" label="APIM task" rules={apimTaskRules} extra="The work item this change belongs to – deployments can select by task.">
          <Input placeholder="APIM-1234" maxLength={40} />
        </Form.Item>
        <Form.Item name="kvmName" label="KVM name" rules={[
          { required: true, message: 'Enter the KVM name' },
          { pattern: NAME_RE, message: 'Letters, digits, . _ - (starts with a letter or digit, up to 100)' },
          { validator: (_, v) => (v && reserved.includes(String(v).trim()) ? Promise.reject(new Error(`${v} is a platform KVM and is managed on its framework page`)) : Promise.resolve()) },
        ]} extra="An environment-scoped KVM; new KVMs are created by the deployment.">
          <AutoComplete styles={POPUP_STYLES} disabled={editing} options={kvmOptions.map((k) => ({ value: k }))} placeholder="backend-config" filterOption={(i, o) => String(o?.value).toLowerCase().includes(i.toLowerCase())} />
        </Form.Item>
        <Form.Item name="keyName" label="Key name" rules={[
          { required: true, message: 'Enter the key name' },
          { pattern: NAME_RE, message: 'Letters, digits, . _ - (starts with a letter or digit, up to 100)' },
          { validator: (_, v) => (v === std.data?.maskedKeysEntry ? Promise.reject(new Error('This key is written by the portal')) : Promise.resolve()) },
        ]}>
          <Input disabled={editing} placeholder="timeoutMs" />
        </Form.Item>
        <Form.Item name="secret" valuePropName="checked" extra="A secret value goes straight to Secret Manager; git and the portal keep only the reference, and the shared flow returns it in private.* variables only.">
          <Checkbox>Secret (password, API key, client secret…)</Checkbox>
        </Form.Item>
        <Form.Item name="value" label={secret ? 'Secret value' : 'Key value'}
          rules={[
            { required: !secret || !editing || !entry?.secret || !entry?.secret_ref, message: secret ? 'Enter the secret value' : 'Enter the value' },
            { max: 10000, message: 'At most 10 000 characters' },
            { validator: (_, v) => (!secret && v && String(v).includes('CHANGE-ME') ? Promise.reject(new Error('Replace CHANGE-ME with the real value')) : Promise.resolve()) },
          ]}
          extra={secret && editing && entry?.secret && entry?.secret_ref ? 'Leave empty to keep the current secret; enter a value to add a new Secret Manager version.' : undefined}>
          {secret ? <Input.Password autoComplete="new-password" placeholder="never shown again after saving" /> : <Input.TextArea autoSize={{ minRows: 1, maxRows: 8 }} placeholder="3000" />}
        </Form.Item>
        <Form.Item name="description" label="Description" rules={[{ max: 500 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} placeholder="What the proxy uses it for" />
        </Form.Item>
      </Form></Flex>
    </Drawer>
  );
}

// ---------------------------------------------------------------- entry detail + review actions
function EntryDrawer({ id, userId, onClose, onEdit, onChanged }: { id: string; userId?: string; onClose: () => void; onEdit: (e: KvcEntryDetail) => void; onChanged: () => void }) {
  const { hasRole } = useAuth();
  const { message, modal } = App.useApp();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['kvc-entry', id], queryFn: () => api.kvmConfig.entry(id), retry: false });
  const [busy, setBusy] = useState(false);
  const e = q.data;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      onChanged();
    } catch (err) {
      message.error(errorBody(err).message);
    } finally {
      setBusy(false);
    }
  };
  const ask = (title: string, label: string, required: boolean, run: (text: string, task?: string) => Promise<unknown>, ok: string, withTask = false) => {
    let text = '';
    let task = '';
    modal.confirm({
      title,
      content: (
        <Space direction="vertical" style={{ width: '100%' }}>
          {withTask && <Input placeholder="APIM task (e.g. APIM-1234)" onChange={(x) => (task = x.target.value)} />}
          <Input.TextArea rows={3} placeholder={label} onChange={(x) => (text = x.target.value)} />
        </Space>
      ),
      onOk: async () => {
        if (required && text.trim().length < 3) {
          message.error(`${label} (at least 3 characters)`);
          throw new Error('missing');
        }
        if (withTask && !(TASK_RE.test(task.trim()) && task.trim().length >= 2)) {
          message.error('Enter the APIM task');
          throw new Error('missing');
        }
        await act(() => run(text.trim(), task.trim()), ok);
      },
    });
  };

  if (q.isError) return <Drawer open onClose={onClose} title="KVM entry"><Alert type="error" message={errorBody(q.error).message} /></Drawer>;
  const own = !!e && e.updated_by === userId;
  const canAuthor = hasRole(...KVC_AUTHORS);
  const canReview = hasRole(...KVC_REVIEWERS) && !own;

  return (
    <Drawer open width={720} onClose={onClose} title={e ? <Space wrap>{e.kvm_name} / {e.key_name}<Tag>{e.environment}</Tag><EntryStatus e={e} /></Space> : 'KVM entry'}
      extra={e && <Space wrap>
        {canAuthor && e.status !== 'SUBMITTED' && <Button onClick={() => onEdit(e)}>{e.status === 'REMOVED' ? 'Bring back…' : 'Change…'}</Button>}
        {canAuthor && ['DRAFT', 'REJECTED'].includes(e.status) && <Button type="primary" loading={busy} onClick={() => act(() => api.kvmConfig.submit(e.id), 'Submitted for review')}>Submit for review</Button>}
        {e.status === 'SUBMITTED' && canReview && <Button type="primary" loading={busy} onClick={() => ask(e.change_type === 'REMOVE' ? 'Approve the removal' : `Approve v${e.version}`, 'Comment (optional)', false, (c) => api.kvmConfig.approve(e.id, c || undefined), 'Approved – it can be deployed now')}>Approve</Button>}
        {e.status === 'SUBMITTED' && canReview && <Button danger loading={busy} onClick={() => ask('Reject', 'What has to change', true, (c) => api.kvmConfig.reject(e.id, c), 'Rejected – the author was notified')}>Reject</Button>}
        {canAuthor && !['SUBMITTED', 'REMOVED'].includes(e.status) && <Button danger type="text" onClick={() => ask(e.approved_snapshot ? 'Remove this entry (needs approval and a deployment)' : 'Discard this draft', 'Reason', true, (c, t) => api.kvmConfig.remove(e.id, t!, c), e.approved_snapshot ? 'Removal submitted for review' : 'Draft discarded', true)}>Remove…</Button>}
      </Space>}>
      {!e ? <ListSkeleton rows={6} /> : (
        <>
          {e.status === 'SUBMITTED' && own && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Waiting for review – somebody else has to approve your change." />}
          {e.status === 'REJECTED' && e.review_comment && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={`Rejected by ${e.reviewed_by_name ?? 'a reviewer'}`} description={e.review_comment} />}
          {e.secret && !e.secret_ref && <Alert type="error" showIcon style={{ marginBottom: 12 }} message="This secret has no value in this environment yet – click Change… and enter it." />}
          {e.pendingChange && <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`v${e.approved_version} is the approved version; v${e.version} is being worked on. Deployments use v${e.approved_version} until v${e.version} is approved.`} />}
          <Descriptions size="small" column={1} bordered style={{ marginBottom: 16 }}>
            <Descriptions.Item label="Value"><ValueCell e={e} /></Descriptions.Item>
            {e.secret && e.secret_ref && <Descriptions.Item label="Secret Manager"><Typography.Text code copyable>{e.secret_ref}</Typography.Text></Descriptions.Item>}
            <Descriptions.Item label="APIM task">{e.apim_task}</Descriptions.Item>
            <Descriptions.Item label="Version">v{e.version}{e.approved_version ? ` (approved v${e.approved_version})` : ''}</Descriptions.Item>
            <Descriptions.Item label="Deployed"><DeployState e={e} />{e.live_at && <Typography.Text type="secondary"> {fmtDate(e.live_at)}</Typography.Text>}</Descriptions.Item>
            {e.description && <Descriptions.Item label="Description">{e.description}</Descriptions.Item>}
            <Descriptions.Item label="Created">{fmtDate(e.created_at)} by {e.created_by_name ?? '–'}</Descriptions.Item>
            <Descriptions.Item label="Last change">{fmtDate(e.updated_at)} by {e.updated_by_name ?? '–'}</Descriptions.Item>
            {e.reviewed_at && <Descriptions.Item label="Reviewed">{fmtDate(e.reviewed_at)} by {e.reviewed_by_name ?? '–'}{e.review_comment ? ` – ${e.review_comment}` : ''}</Descriptions.Item>}
          </Descriptions>
          {e.otherEnvironments.length > 0 && (
            <Card size="small" title="Same key in other environments" style={{ marginBottom: 16 }}>
              <Space wrap>{e.otherEnvironments.map((o) => <Tag key={o.id}>{o.environment}: v{o.approved_version ?? o.version} {o.status.toLowerCase()}</Tag>)}</Space>
            </Card>
          )}
          {e.deployable && hasRole(...KVC_DEPLOYERS) && (
            <LinkButton style={{ marginBottom: 16 }} to={`/kvm-config/deployments?environment=${encodeURIComponent(e.environment)}&ids=${e.id}`}>Deploy the approved version…</LinkButton>
          )}
          <Card size="small" title="Use in a proxy" style={{ marginBottom: 16 }}>
            <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>Add this FlowCallout policy where the proxy needs the value{e.secret ? ' – a secret is returned in private.* only' : ''}:</Typography.Paragraph>
            <Typography.Paragraph copyable={{ text: e.snippet }} style={{ marginBottom: 0 }}><pre style={{ fontSize: 12, margin: 0, whiteSpace: 'pre-wrap' }}>{e.snippet}</pre></Typography.Paragraph>
          </Card>
          <Card size="small" title="History" style={{ marginBottom: 16 }}>
            <Timeline items={e.history.map((h) => ({
              children: <><Typography.Text strong>{h.action.replace(/_/g, ' ').toLowerCase()}</Typography.Text> v{h.version}{h.apim_task ? ` · ${h.apim_task}` : ''} · {h.user_name ?? 'pipeline'} · {fmtDate(h.created_at)}
                {h.snapshot && !h.snapshot.secret && h.snapshot.value !== null && <div><Typography.Text code>{h.snapshot.value.length > 80 ? `${h.snapshot.value.slice(0, 80)}…` : h.snapshot.value}</Typography.Text></div>}
                {h.snapshot?.secret && <div><Tag color="purple">secret</Tag></div>}
                {h.comment && <div><Typography.Text type="secondary">{h.comment}</Typography.Text></div>}</>,
            }))} />
          </Card>
          {e.deployments.length > 0 && (
            <Card size="small" title="Deployments">
              <Table size="small" rowKey="id" pagination={false} dataSource={e.deployments} columns={[
                { title: 'When', dataIndex: 'created_at', render: (v: string, d: any) => <Link to={`/kvm-config/deployments/${d.id}`}>{fmtDate(v)}</Link> },
                { title: 'Environment', dataIndex: 'environment' },
                { title: 'Status', dataIndex: 'status', render: (s: string | null) => <Tag>{(s ?? 'PENDING').replace(/_/g, ' ')}</Tag> },
              ]} />
            </Card>
          )}
        </>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------- copy to another environment
function CopyModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const std = useKvcStandard();
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const ok = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const r = await api.kvmConfig.copy({ ids, toEnvironment: v.toEnvironment, apimTask: v.apimTask });
      modal.info({
        title: `Copied to ${r.toEnvironment}`,
        content: (
          <ul style={{ paddingLeft: 18 }}>
            <li>{r.created.length} new and {r.updated.length} changed drafts – submit them for review in {r.toEnvironment}.</li>
            {r.needValue.length > 0 && <li>{r.needValue.length} secret(s) need their {r.toEnvironment} value – secrets are never copied.</li>}
            {r.skipped.map((s) => <li key={s.key}>{s.key}: skipped ({s.reason})</li>)}
          </ul>
        ),
      });
      onDone();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title={`Copy ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'} to another environment`} onCancel={onClose} onOk={ok} confirmLoading={busy} okText="Copy as drafts">
      <Typography.Paragraph type="secondary">The approved value (or the current one) becomes a draft in the target environment. Secret values are not copied: enter the target environment's value afterwards.</Typography.Paragraph>
      <Form form={form} layout="vertical">
        <Form.Item name="toEnvironment" label="Target environment" rules={[{ required: true }]}>
          <Select options={(std.data?.environments ?? []).map((e) => ({ value: e.name, label: `${e.name}${e.production ? ' (production)' : ''}` }))} />
        </Form.Item>
        <Form.Item name="apimTask" label="APIM task" rules={apimTaskRules}><Input placeholder="APIM-1234" /></Form.Item>
      </Form>
    </Modal>
  );
}

// ---------------------------------------------------------------- live check
function LiveCheck({ kvms }: { kvms: { environment: string; kvm_name: string }[] }) {
  const std = useKvcStandard();
  const [env, setEnv] = useState<string>();
  const [kvm, setKvm] = useState<string>();
  const q = useQuery({ queryKey: ['kvc-live', env, kvm], queryFn: () => api.kvmConfig.live(env!, kvm!), enabled: !!env && !!kvm, retry: false });
  const options = kvms.filter((k) => !env || k.environment === env).map((k) => k.kvm_name);
  return (
    <>
      <Typography.Paragraph type="secondary">Compares the KVM in Apigee with the catalogue: plain values are compared, secrets only for presence (their values are never read). Keys only in Apigee are listed by name.</Typography.Paragraph>
      <Space wrap style={{ marginBottom: 12 }}>
        <Select placeholder="Environment" style={{ width: 160 }} value={env} onChange={(v) => { setEnv(v); setKvm(undefined); }}
          options={(std.data?.environments ?? []).map((e) => ({ value: e.name, label: e.name, disabled: !e.readable }))} />
        <Select placeholder="KVM" style={{ width: 220 }} value={kvm} onChange={setKvm} options={[...new Set(options)].map((k) => ({ value: k, label: k }))} />
        <Button disabled={!env || !kvm} loading={q.isFetching} onClick={() => q.refetch()}>Check again</Button>
      </Space>
      {(!env || !kvm) && <EmptyState compact title="Choose an environment and a KVM" description="The portal then reads that KVM from Apigee and compares it with the catalogue." />}
      {q.isError && <Alert type="error" message={errorBody(q.error).message} />}
      {q.data && !q.data.readable && <Alert type="info" showIcon message={q.data.reason} />}
      {q.data?.readable && (
        <>
          {q.data.kvmExists === false && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={`The KVM ${q.data.kvm} does not exist in ${q.data.environment} yet – deploy it.`} />}
          <Table size="small" rowKey="key" pagination={false} dataSource={q.data.keys}
            columns={[
              { title: 'Key', dataIndex: 'key' },
              { title: 'Approved', dataIndex: 'approvedVersion', render: (v: number | null) => (v ? `v${v}` : '–') },
              { title: 'Secret', dataIndex: 'secret', render: (s: boolean) => (s ? <Tag color="purple">secret</Tag> : null) },
              { title: 'Live', dataIndex: 'state', render: (s: string) => <LiveTag state={s} /> },
            ]} />
          {(q.data.extra?.length ?? 0) > 0 && <Alert type="warning" style={{ marginTop: 12 }} message="In Apigee but not in the catalogue" description={q.data.extra!.join(', ')} />}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- shared flow usage
function Usage() {
  const std = useKvcStandard();
  const l = std.data?.lookup;
  if (!l) return <ListSkeleton rows={4} />;
  return (
    <>
      <Typography.Paragraph>
        Proxies read the values with the shared flow <Typography.Text code>{l.sharedFlow}</Typography.Text>: give it the KVM name and the key name, it returns the
        value of the environment the proxy runs in. Values are cached for {l.cacheSeconds} seconds, so a deployed change is used within {Math.round(l.cacheSeconds / 60)} minutes.
        Platform KVMs ({std.data!.reservedKvms.join(', ')}) cannot be read with it.
      </Typography.Paragraph>
      <Card size="small" title="Inputs" style={{ marginBottom: 16 }}>
        <Table size="small" rowKey="name" pagination={false} dataSource={l.inputs} columns={[
          { title: 'Parameter', dataIndex: 'name', render: (v: string) => <Typography.Text code>{v}</Typography.Text> },
          { title: 'Required', dataIndex: 'required', render: (r: boolean) => (r ? 'yes' : 'no') },
          { title: 'Meaning', dataIndex: 'description' },
        ]} />
      </Card>
      <Card size="small" title="Outputs and errors" style={{ marginBottom: 16 }}>
        <Space wrap style={{ marginBottom: 8 }}>{l.outputs.map((o) => <Tag key={o}>{o}</Tag>)}</Space>
        <ul style={{ margin: 0, paddingLeft: 18 }}>{l.errors.map((x) => <li key={x}>{x}</li>)}</ul>
      </Card>
      <Card size="small" title="Plain value" style={{ marginBottom: 16 }}>
        <Typography.Paragraph copyable={{ text: l.example }} style={{ margin: 0 }}><pre style={{ fontSize: 12, margin: 0, whiteSpace: 'pre-wrap' }}>{l.example}</pre></Typography.Paragraph>
      </Card>
      <Card size="small" title="Secret (private.* only)">
        <Typography.Paragraph copyable={{ text: l.secretExample }} style={{ margin: 0 }}><pre style={{ fontSize: 12, margin: 0, whiteSpace: 'pre-wrap' }}>{l.secretExample}</pre></Typography.Paragraph>
      </Card>
    </>
  );
}
