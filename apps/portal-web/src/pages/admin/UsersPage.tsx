import { Alert, App, Avatar, theme, Badge, Button, Card, Empty, Flex, Form, Input, Modal, Segmented, Select, Space, Switch, Table, Tag, Tooltip, Typography } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { CheckCircleOutlined, ClockCircleOutlined, DeleteOutlined, KeyOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, StopOutlined, TeamOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader } from '../../components/common';
import { ALL_ROLES, Role, User } from '../../types';
import { useScreen } from '../../layout/shellTheme';
import { useAuth } from '../../auth/AuthContext';
import { ROLE_LABEL } from '../../components/journey/journeyFormat';

const roleName = (r: string) => ({ ARCHITECT: 'Architect', OPS: 'Operations', ...ROLE_LABEL } as Record<string, string>)[r] ?? r;
/** What each role lets a person do, shown when roles are chosen. */
const ROLE_HINT: Record<Role, string> = {
  ADMIN: 'Full access, including users, rulesets and integrations',
  ARCHITECT: 'Decides design waivers and mediation patterns',
  CONSUMER: 'Partner or app developer: apps, keys and sandbox',
  DATA: 'Data classes, data reviews and masking',
  DESIGNER: 'Writes API designs and submits them for approval',
  APPROVER: 'Approves designs and assigns developers',
  DEVELOPER: 'Builds approved designs through development requests',
  REVIEWER: 'Reviews development requests before provisioning',
  OPS: 'Operations: deployments, configuration and retirement tasks',
  PRODUCT_OWNER: 'Owns APIs: plans them, accepts tests, deprecates',
  PUBLISHER: 'Publishes approved APIs to the catalog',
  SECURITY: 'Security profiles, exceptions and sign-offs',
  TESTER: 'Runs API tests and verifies defects',
};
const ROLE_OPTIONS = ALL_ROLES.map((r) => ({ value: r, label: roleName(r) })).sort((a, b) => a.label.localeCompare(b.label));

/** A strong random password the admin can hand over (16 characters, no look-alike characters). */
function generatePassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%*-_';
  const bytes = crypto.getRandomValues(new Uint32Array(16));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

/** "in 23 h" / "in 40 min" until the user is removed from the portal. */
function timeLeft(until: string) {
  const min = Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 60000));
  return min >= 60 ? `in ${Math.floor(min / 60)} h` : min > 0 ? `in ${min} min` : 'shortly';
}

type Status = 'active' | 'nopassword' | 'disabled' | 'deleting' | 'deleted';
/** One sign-in state per user, the most important first. */
const statusOf = (u: User): Status => (u.deleted_at ? 'deleted' : u.delete_after ? 'deleting' : !u.active ? 'disabled' : u.has_password === false ? 'nopassword' : 'active');

const fmtDate = (d: string) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

// Status as a coloured dot with text; every change is made in the Edit dialog.
function UserStatus({ u }: { u: User }) {
  const st = statusOf(u);
  const dot = (status: 'success' | 'default' | 'warning' | 'error', text: React.ReactNode, tip: string) => (
    <Tooltip title={tip}><Badge status={status} text={text} style={{ whiteSpace: 'nowrap' }} /></Tooltip>
  );
  if (st === 'deleted') return dot('default', <Typography.Text type="secondary">Deleted {fmtDate(u.deleted_at!)}</Typography.Text>,
    `Removed from the portal ${new Date(u.deleted_at!).toLocaleString()}${u.deleted_by_name ? ` (deleted by ${u.deleted_by_name})` : ''}. Shown for the record only.`);
  if (st === 'deleting') return dot('error', `Deleting ${timeLeft(u.delete_after!)}`,
    `Signed out and blocked. Removed from the portal ${new Date(u.delete_after!).toLocaleString()}. Open Edit to undo.`);
  if (st === 'disabled') return dot('default', <Typography.Text type="secondary">Disabled</Typography.Text>, 'This user cannot sign in. Their history is kept.');
  if (st === 'nopassword') return dot('warning', 'No password', "This user can't sign in until a password is set in Edit.");
  return dot('success', 'Active', 'This user can sign in.');
}

const FILTERS: { value: 'all' | Status; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'nopassword', label: 'No password' },
  { value: 'disabled', label: 'Disabled' }, { value: 'deleting', label: 'Being deleted' }, { value: 'deleted', label: 'Deleted' },
];

/** What an empty list means for each filter, and what to do next. */
const EMPTY: Record<'all' | Status, string> = {
  all: 'No users yet. Add the first one to give someone access to the portal.',
  active: 'No active users. Turn a user on in Edit so they can sign in.',
  nopassword: 'Everyone has a password, so every active user can sign in.',
  disabled: 'No disabled users. Turn a user off in Edit when they should no longer sign in.',
  deleting: 'No deletions waiting. Deleted users stay here for 24 hours so you can undo.',
  deleted: 'No deleted users yet. Users removed from the portal are kept here for the record.',
};

export default function UsersPage() {
  const { token } = theme.useToken();
  const { data, isLoading, isError, refetch, isFetching } = useQuery({ queryKey: ['users'], queryFn: () => api.users.list(undefined, { withDeleted: true }) });
  const [editing, setEditing] = useState<Partial<User> | null>(null);
  const { phone } = useScreen();
  const { user: me } = useAuth();
  // Filters live in the address, so a filtered list can be bookmarked or shared and survives Back.
  const [params, setParams] = useSearchParams();
  const filter = (FILTERS.some((f) => f.value === params.get('status')) ? params.get('status') : 'all') as 'all' | Status;
  const search = params.get('q') ?? '';
  const role = params.get('role') ?? undefined;
  const setParam = (k: string, v?: string) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const setFilter = (v: 'all' | Status) => setParam('status', v === 'all' ? undefined : v);
  // Search and role narrow the list first; the status chips then count within it.
  const users = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data ?? []).filter((u) => (!role || u.roles.includes(role as Role))
      && (!q || [u.name, u.email, u.team ?? ''].some((x) => x.toLowerCase().includes(q))));
  }, [data, search, role]);
  const narrowed = !!search.trim() || !!role;
  const clearFilters = () => setParams(new URLSearchParams(), { replace: true });
  const cannotSignIn = (data ?? []).filter((u) => statusOf(u) === 'nopassword').length;
  // All = everyone still in the portal; deleted users are listed only under their own chip, for the record.
  const inFilter = (u: User, f: 'all' | Status) => (f === 'all' ? statusOf(u) !== 'deleted' : statusOf(u) === f);
  const count = (f: 'all' | Status) => users.filter((u) => inFilter(u, f)).length;
  const shown = users.filter((u) => inFilter(u, filter));
  const addUser = () => setEditing({ roles: [], active: true });

  return (
    <>
      <PageHeader title="Users & roles" subtitle="Who can sign in to the portal, and what each person can do there"
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={addUser}>Add user</Button>} />
      <Card title={isLoading ? 'Users' : `${(data ?? []).filter((u) => statusOf(u) !== 'deleted').length} users`} styles={{ title: { whiteSpace: 'normal' } }}>
      {isError && (
        <Alert type="error" showIcon style={{ marginBottom: 12 }} message="The user list could not be loaded."
          action={<Button size="small" icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()}>Try again</Button>} />
      )}
      {cannotSignIn > 0 && filter !== 'nopassword' && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }}
          message={`${cannotSignIn} ${cannotSignIn === 1 ? 'user has' : 'users have'} no password and cannot sign in.`}
          action={<Button size="small" type="link" onClick={() => setParams(new URLSearchParams({ status: 'nopassword' }), { replace: true })}>Show</Button>} />
      )}
      <Flex gap={8} wrap align="center" style={{ marginBottom: 12 }}>
        <Input.Search allowClear placeholder="Search name, email or team" value={search} onChange={(e) => setParam('q', e.target.value)}
          style={{ width: phone ? '100%' : 280 }} aria-label="Search users" />
        <Select allowClear placeholder="All roles" value={role} onChange={(v) => setParam('role', v)} style={{ width: phone ? '100%' : 200 }}
          aria-label="Filter by role" options={ROLE_OPTIONS} />
        {narrowed && <Button type="link" onClick={clearFilters} style={{ paddingInline: 4 }}>Clear filters</Button>}
      </Flex>
      <Segmented value={filter} onChange={(v) => setFilter(v as 'all' | Status)} style={{ marginBottom: 12, maxWidth: '100%', overflowX: 'auto' }}
        options={FILTERS.map((f) => ({ value: f.value, label: `${f.label} ${count(f.value)}` }))} />
      <Table rowKey="id" size="small" loading={isLoading} dataSource={shown}
        pagination={{ pageSize: 25, hideOnSinglePage: true, showTotal: (t, [a, b]) => `${a}–${b} of ${t}` }}
        onRow={(u) => ({ onClick: () => setEditing(u), style: { cursor: 'pointer' } })}
        locale={{ emptyText: (
          <Empty styles={{ image: { height: 44, marginBottom: 12 } }}
            image={(() => {
              const icon = narrowed ? <SearchOutlined /> : filter === 'nopassword' ? <CheckCircleOutlined style={{ color: token.colorSuccess }} />
                : filter === 'disabled' ? <StopOutlined /> : filter === 'deleting' || filter === 'deleted' ? <ClockCircleOutlined /> : <TeamOutlined />;
              return <span style={{ fontSize: 40, color: token.colorTextQuaternary, lineHeight: 1 }}>{icon}</span>;
            })()}
            description={narrowed
            ? `No ${filter === 'all' ? '' : `${FILTERS.find((f) => f.value === filter)!.label.toLowerCase()} `}users match ${search.trim() ? `"${search.trim()}"` : ''}${search.trim() && role ? ' with ' : ''}${role ? `the ${roleName(role)} role` : ''}.`
            : EMPTY[filter]}>
            {narrowed ? <Button onClick={clearFilters}>Clear filters</Button>
              : filter === 'all' ? <Button type="primary" icon={<PlusOutlined />} onClick={addUser}>Add user</Button>
              : <Button onClick={() => setFilter('all')}>Show all users</Button>}
          </Empty>
        ) }}
        columns={[
          { title: 'Name', dataIndex: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (n: string, u) => {
            const live = statusOf(u) === 'active' || statusOf(u) === 'nopassword';
            return (
              <Flex gap={10} align="center">
                <Avatar size={28} style={{ flex: 'none', fontSize: 12, opacity: live ? 1 : 0.5 }}>{initials(n)}</Avatar>
                <div style={{ minWidth: 0 }}>
                  <Flex gap={6} align="center" wrap={phone} style={{ whiteSpace: phone ? undefined : 'nowrap' }}>
                    {live ? n : <Typography.Text type="secondary">{n}</Typography.Text>}
                    {u.id === me?.id && <Tag color="blue" bordered={false} style={{ marginInlineEnd: 0 }}>You</Tag>}
                  </Flex>
                  {phone && <Typography.Text type="secondary" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{u.email}</Typography.Text>}
                  {phone && <div style={{ marginTop: 2 }}><UserStatus u={u} /></div>}
                </div>
              </Flex>
            );
          } },
          { title: 'Email', dataIndex: 'email', responsive: ['md'], sorter: (a, b) => a.email.localeCompare(b.email), onCell: () => ({ style: { whiteSpace: 'nowrap' } }) },
          { title: 'Team', dataIndex: 'team', responsive: ['lg'], sorter: (a, b) => (a.team ?? '').localeCompare(b.team ?? ''),
            render: (t?: string) => t || <Typography.Text type="secondary">–</Typography.Text> },
          { title: 'Roles', dataIndex: 'roles', responsive: ['sm'], render: (r: string[]) => (
            <Flex gap={4} wrap>{r.map((x) => <Tooltip key={x} title={x}><Tag style={{ marginInlineEnd: 0 }}>{roleName(x)}</Tag></Tooltip>)}</Flex>
          ) },
          { title: 'Status', dataIndex: 'active', responsive: ['sm'], render: (_, u) => <UserStatus u={u} /> },
          { title: '', align: 'right', width: 1, render: (_, u) => <Button size="small" onClick={(e) => { e.stopPropagation(); setEditing(u); }}>{statusOf(u) === 'deleted' ? 'View' : 'Edit'}</Button> },
        ]} />
      </Card>
      {editing && <UserDialog key={editing.id ?? 'new'} user={editing} isMe={!!editing.id && editing.id === me?.id}
        onClose={() => setEditing(null)} onChange={(u) => setEditing(u)} />}
    </>
  );
}

/** Add / edit / view one user. Changes are kept until saved; closing with unsaved changes asks first. */
function UserDialog({ user, isMe, onClose, onChange }: {
  user: Partial<User>; isMe: boolean; onClose: () => void; onChange: (u: Partial<User>) => void;
}) {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const isNew = !user.id;
  const state = isNew ? null : statusOf(user as User);
  const deleted = state === 'deleted';
  const locked = state === 'deleting' || deleted; // read only
  // A new user, or one saved earlier without a password, needs one: sign-in is by password only (SSO is not built yet).
  const missingPassword = !isNew && user.has_password === false && !locked;
  const needsPassword = isNew || missingPassword;
  const active = Form.useWatch('active', form);
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });

  const close = () => {
    if (!locked && form.isFieldsTouched()) {
      modal.confirm({ title: 'Discard your changes?', content: 'The changes you made to this user are not saved.', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose });
    } else onClose();
  };

  const save = async (v: any) => {
    if (!v.password) delete v.password; // empty = keep the current password
    setSaving(true);
    try {
      if (isNew) await api.users.create(v);
      else await api.users.update(user.id!, v);
      const name = v.name ?? user.name;
      message.success(isNew ? `Added ${name}` : user.active && v.active === false ? `${name} is disabled and signed out` : `Saved changes to ${name}`);
      refresh();
      onClose();
    } catch (e) {
      const err = errorBody(e);
      // Show the problem next to the field it belongs to when we can tell which one.
      if (/email/i.test(err.message)) form.setFields([{ name: 'email', errors: [err.message] }]);
      else message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => modal.confirm({
    title: `Delete ${user.name}?`, okText: 'Delete', okButtonProps: { danger: true },
    content: 'They are signed out and blocked now, and removed from the portal in 24 hours. You can undo until then. Their history is kept.',
    onOk: async () => {
      try {
        await api.users.remove(user.id!);
        message.success(`${user.name} is signed out and blocked, and will be removed in 24 hours. You'll get a notification then.`);
        refresh();
        onClose();
      } catch (e) {
        message.error(errorBody(e).message);
      }
    },
  });

  const restore = async () => {
    try {
      const r = await api.users.restore(user.id!);
      message.success(`Deletion undone: ${user.name} is ${r.active ? 'active' : 'disabled'} again`);
      onChange({ ...user, ...r, delete_after: null, delete_requested_at: null });
      refresh();
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  const fillPassword = async () => {
    const pw = generatePassword();
    form.setFields([{ name: 'password', value: pw, touched: true, errors: [] }]);
    try {
      await navigator.clipboard.writeText(pw);
      message.success('Strong password generated and copied. Share it with the user in a safe way.');
    } catch {
      message.info('Strong password generated. Use the eye icon to see it and share it with the user in a safe way.');
    }
  };

  return (
    <Modal open title={isNew ? 'Add user' : deleted ? 'Deleted user' : locked ? 'User being deleted' : 'Edit user'} onCancel={close} footer={null} maskClosable={false}>
      {deleted && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }} message={`Deleted ${fmtDate(user.deleted_at!)}`}
          description={`${user.deleted_by_name ? `Deleted by ${user.deleted_by_name}. ` : ''}Shown for the record only: it can't be changed or undone. Their history in the portal is kept.`} />
      )}
      {state === 'deleting' && (
        <Alert type="error" showIcon style={{ marginBottom: 16 }} message={`Being deleted ${timeLeft(user.delete_after!)}`}
          description="This user is signed out and blocked. Undo the deletion to bring them back and edit them."
          action={<Button size="small" onClick={restore}>Undo delete</Button>} />
      )}
      <Form form={form} layout="vertical" initialValues={user} onFinish={save} disabled={locked}>
        <Form.Item name="email" label="Email" normalize={(v: string) => v?.trim()}
          rules={[{ required: true, message: 'Enter an email address' }, { type: 'email', message: 'Enter a valid email address, like name@example.com' }]}
          extra={isNew ? 'They sign in with this address. It cannot be changed later.' : undefined}>
          <Input disabled={!isNew} autoFocus={isNew} autoComplete="off" />
        </Form.Item>
        <Form.Item name="name" label="Name" normalize={(v: string) => v?.replace(/^\s+/, '')}
          rules={[{ required: true, whitespace: true, message: "Enter the person's name" }]}>
          <Input autoFocus={!isNew && !locked} />
        </Form.Item>
        <Form.Item name="team" label="Team"><Input placeholder="For example: API Platform" /></Form.Item>
        <Form.Item name="roles" label="Roles"
          rules={[{ required: true, message: 'Choose at least one role' },
            ...(isMe ? [{ validator: (_: unknown, v: string[]) => (v ?? []).includes('ADMIN') ? Promise.resolve() : Promise.reject(new Error("Keep Administrator: you can't remove your own admin access")) }] : [])]}>
          <Select mode="multiple" placeholder="Choose one or more roles" optionFilterProp="label" options={ROLE_OPTIONS}
            optionRender={(o) => (
              <div>
                <div>{o.label}</div>
                <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: 'normal' }}>{ROLE_HINT[o.value as Role]}</Typography.Text>
              </div>
            )} />
        </Form.Item>
        {missingPassword && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="No password set"
            description="This user cannot sign in until you set a password below." />
        )}
        {!locked && (
          <Form.Item label={isNew ? 'Password' : missingPassword ? 'Set a password' : 'Reset password'} required={needsPassword}
            extra={<Flex justify="space-between" gap={8} wrap>
              <span>{needsPassword ? 'At least 12 characters.' : 'Leave empty to keep the current password. At least 12 characters.'}</span>
              <Button type="link" size="small" icon={<KeyOutlined />} onClick={fillPassword} style={{ padding: 0, height: 'auto' }}>Generate</Button>
            </Flex>}>
            <Form.Item name="password" noStyle
              rules={[{ required: needsPassword, message: 'Enter a password, or generate one' }, { min: 12, message: 'Use at least 12 characters' }]}>
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </Form.Item>
        )}
        {!deleted && (
          <Form.Item name="active" label="Status" valuePropName="checked"
            extra={isMe ? "You can't disable your own account."
              : !isNew && user.active && active === false ? 'Saving signs them out at once. Their history is kept.'
              : 'A disabled user cannot sign in; their history is kept.'}>
            <Switch checkedChildren="Active" unCheckedChildren="Disabled" disabled={isMe || locked} />
          </Form.Item>
        )}
        <Flex justify="space-between" align="center" gap={8} wrap>
          {!isNew && !isMe && !locked
            ? <Button danger icon={<DeleteOutlined />} onClick={confirmDelete}>Delete user</Button>
            : <Typography.Text type="secondary" style={{ fontSize: 12 }}>{!isNew && user.created_at ? `Added ${fmtDate(user.created_at)}` : ''}</Typography.Text>}
          <Space>
            <Button onClick={close} disabled={false}>{locked ? 'Close' : 'Cancel'}</Button>
            {!locked && <Button type="primary" htmlType="submit" loading={saving}>{isNew ? 'Add user' : 'Save'}</Button>}
          </Space>
        </Flex>
        {!isNew && !isMe && !locked && user.created_at && (
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 12 }}>Added {fmtDate(user.created_at)}</Typography.Text>
        )}
      </Form>
    </Modal>
  );
}
