import { App, Button, Card, Form, Input, Modal, Select, Switch, Table, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader } from '../../components/common';
import { ALL_ROLES, User } from '../../types';

export default function UsersPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => api.users.list() });
  const [editing, setEditing] = useState<Partial<User> | null>(null);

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
      <Card title={isLoading ? 'Users' : `${data?.length ?? 0} users · ${(data ?? []).filter((u) => u.active).length} active`} styles={{ title: { whiteSpace: 'normal' } }}>
      <Table rowKey="id" size="small" loading={isLoading} dataSource={data} pagination={{ pageSize: 25, hideOnSinglePage: true }}
        columns={[
          { title: 'Name', dataIndex: 'name' }, { title: 'Email', dataIndex: 'email', responsive: ['md'] }, { title: 'Team', dataIndex: 'team', responsive: ['lg'] },
          { title: 'Roles', dataIndex: 'roles', responsive: ['sm'], render: (r: string[]) => r.map((x) => <Tag key={x}>{x}</Tag>) },
          { title: 'Active', dataIndex: 'active', responsive: ['sm'], render: (a) => (a ? <Tag color="green">active</Tag> : <Tag>disabled</Tag>) },
          { title: '', render: (_, u) => <Button size="small" onClick={() => setEditing(u)}>Edit</Button> },
        ]} />
      </Card>
      <Modal open={!!editing} title={editing?.id ? 'Edit user' : 'Add user'} onCancel={() => setEditing(null)} footer={null} destroyOnHidden>
        <Form layout="vertical" initialValues={editing ?? {}} onFinish={save}>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}><Input disabled={!!editing?.id} /></Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="team" label="Team"><Input /></Form.Item>
          <Form.Item name="roles" label="Roles" rules={[{ required: true }]}><Select mode="multiple" options={ALL_ROLES.map((r) => ({ value: r, label: r }))} /></Form.Item>
          <Form.Item name="password" label={editing?.id ? 'Reset password (optional)' : 'Password (min 12, omit for SSO-only)'} rules={[{ min: 12 }]}><Input.Password /></Form.Item>
          <Form.Item name="active" label="Active" valuePropName="checked"><Switch /></Form.Item>
          <Button type="primary" htmlType="submit">Save</Button>
        </Form>
      </Modal>
    </>
  );
}
