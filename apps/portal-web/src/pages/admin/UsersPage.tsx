import { Alert, App, Badge, Button, Card, Flex, Form, Input, Modal, Select, Switch, Table, Tag, Tooltip, Typography } from 'antd';
import { PlusOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader } from '../../components/common';
import { ALL_ROLES, User } from '../../types';
import { useScreen } from '../../layout/shellTheme';

// Sign-in state of a user: a status dot for active / disabled, plus a warning tag when no password is set.
function UserStatus({ u }: { u: User }) {
  return (
    <Flex gap={8} align="center" wrap>
      {u.active ? <Badge status="success" text="Active" /> : <Badge status="default" text={<Typography.Text type="secondary">Disabled</Typography.Text>} />}
      {u.has_password === false && (
        <Tooltip title="This user cannot sign in until a password is set. Open Edit to set one.">
          <Tag color="warning" icon={<WarningOutlined />} bordered={false} style={{ marginInlineEnd: 0 }}>No password</Tag>
        </Tooltip>
      )}
    </Flex>
  );
}

export default function UsersPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => api.users.list() });
  const [editing, setEditing] = useState<Partial<User> | null>(null);
  // A new user, or one saved earlier without a password, needs one: sign-in is by password only (SSO is not built yet).
  const needsPassword = !editing?.id || editing.has_password === false;
  const missingPassword = !!editing?.id && editing.has_password === false;
  const { phone } = useScreen();
  const noPassword = (data ?? []).filter((u) => u.has_password === false).length;

  const save = async (v: any) => {
    try {
      if (editing?.id) await api.users.update(editing.id, v);
      else await api.users.create(v);
      message.success('Saved');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['users'] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  return (
    <>
      <PageHeader title="Users & roles" subtitle="Role-based access: designer, developer, reviewer, approver (design governance), security, admin, consumer"
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ roles: [], active: true })}>Add user</Button>} />
      <Card title={isLoading ? 'Users' : `${data?.length ?? 0} users · ${(data ?? []).filter((u) => u.active).length} active${noPassword ? ` · ${noPassword} without password` : ''}`} styles={{ title: { whiteSpace: 'normal' } }}>
      <Table rowKey="id" size="small" loading={isLoading} dataSource={data} pagination={{ pageSize: 25, hideOnSinglePage: true }}
        columns={[
          { title: 'Name', dataIndex: 'name', render: (n: string, u) => (
            <>
              {u.active ? n : <Typography.Text type="secondary">{n}</Typography.Text>}
              {phone && <div style={{ marginTop: 4 }}><UserStatus u={u} /></div>}
            </>
          ) }, { title: 'Email', dataIndex: 'email', responsive: ['md'] }, { title: 'Team', dataIndex: 'team', responsive: ['lg'] },
          { title: 'Roles', dataIndex: 'roles', responsive: ['sm'], render: (r: string[]) => r.map((x) => <Tag key={x}>{x}</Tag>) },
          { title: 'Status', dataIndex: 'active', responsive: ['sm'], render: (_, u) => <UserStatus u={u} /> },
          { title: '', render: (_, u) => <Button size="small" onClick={() => setEditing(u)}>Edit</Button> },
        ]} />
      </Card>
      <Modal open={!!editing} title={editing?.id ? 'Edit user' : 'Add user'} onCancel={() => setEditing(null)} footer={null} destroyOnHidden>
        <Form layout="vertical" initialValues={editing ?? {}} onFinish={save}>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}><Input disabled={!!editing?.id} /></Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="team" label="Team"><Input /></Form.Item>
          <Form.Item name="roles" label="Roles" rules={[{ required: true }]}><Select mode="multiple" options={ALL_ROLES.map((r) => ({ value: r, label: r }))} /></Form.Item>
          {missingPassword && (
            <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="No password set"
              description="This user cannot sign in until you set a password below." />
          )}
          <Form.Item name="password"
            label={!editing?.id ? 'Password' : missingPassword ? 'Set a password' : 'Reset password (optional)'}
            extra="At least 12 characters."
            rules={[{ required: needsPassword, message: 'A password is needed to sign in' }, { min: 12, message: 'At least 12 characters' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="active" label="Status" valuePropName="checked" extra="A disabled user cannot sign in; their history is kept.">
            <Switch checkedChildren="Active" unCheckedChildren="Disabled" />
          </Form.Item>
          <Button type="primary" htmlType="submit">Save</Button>
        </Form>
      </Modal>
    </>
  );
}
