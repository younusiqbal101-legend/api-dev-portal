import { useState } from 'react';
import { App, Button, Card, Col, Form, Input, Modal, Popconfirm, Row, Space, Statistic, Switch, Table, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useScreen } from '../../layout/shellTheme';
import { PageHeader, fmtDate } from '../../components/common';
import type { ErrorSystem } from '../../types';
import { AUTHOR_ROLES, ErrorKey } from './errorsCommon';

/** Error systems (first part of the KVM key). Error definitions pick a system from this list. */
export default function ErrorSystemsPage() {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const canEdit = hasRole(...AUTHOR_ROLES);
  const { phone } = useScreen();
  const [editing, setEditing] = useState<ErrorSystem | 'new' | null>(null);
  const [form] = Form.useForm();
  const { data, isLoading } = useQuery({ queryKey: ['error-systems'], queryFn: api.errorSystems.list });
  const refresh = () => qc.invalidateQueries({ queryKey: ['error-systems'] });

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      message.success(ok);
      refresh();
      return true;
    } catch (e) {
      message.error(errorBody(e).message);
      return false;
    }
  };

  const open = (s: ErrorSystem | 'new') => {
    setEditing(s);
    form.setFieldsValue(s === 'new' ? { code: '', name: '', description: '', ownerTeam: '' } : { code: s.code, name: s.name, description: s.description, ownerTeam: s.owner_team });
  };

  return (
    <>
      <PageHeader
        title="Error Systems"
        subtitle="The system part of every error key (SYSTEM.CODE). GLOBAL holds the global default error."
        extra={canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>Add error system</Button>}
      />
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        {[
          { label: 'Error systems', value: data?.length ?? 0 },
          { label: 'Active', value: (data ?? []).filter((x) => x.active).length },
          { label: 'Errors in the catalogue', value: (data ?? []).reduce((n, x) => n + (x.error_count ?? 0), 0) },
        ].map((t) => (
          <Col xs={8} key={t.label}><Card size="small" style={{ height: '100%' }}><Statistic title={t.label} value={t.value} loading={isLoading} /></Card></Col>
        ))}
      </Row>
      <Table<ErrorSystem> rowKey="id" loading={isLoading} dataSource={data} pagination={{ hideOnSinglePage: true, pageSize: 25 }}
        columns={[
          { title: 'Code', dataIndex: 'code', render: (c: string) => <span className="nowrap"><ErrorKey value={c} /></span> },
          { title: 'Name', dataIndex: 'name', responsive: ['sm'], render: (n: string) => <span className="cell-title">{n}</span> },
          { title: 'Description', dataIndex: 'description', responsive: ['lg'], render: (d?: string) => d ?? <Typography.Text type="secondary">–</Typography.Text> },
          { title: 'Owner team', dataIndex: 'owner_team', responsive: ['md'], render: (d?: string) => d ?? <Typography.Text type="secondary">–</Typography.Text> },
          { title: 'Errors', dataIndex: 'error_count', align: 'center', render: (n: number, r: ErrorSystem) => <Link to={`/errors?systems=${r.code}`}>{n}</Link> },
          { title: 'Active', dataIndex: 'active', render: (a: boolean, r: ErrorSystem) => (
            <Switch checked={a} disabled={!canEdit || r.code === 'GLOBAL'} onChange={(v: boolean) => run(() => api.errorSystems.update(r.id, { active: v }), v ? 'Activated' : 'Deactivated')} />
          ) },
          { title: 'Created', dataIndex: 'created_at', responsive: ['xl'], render: (d: string) => <span className="nowrap">{fmtDate(d)}</span> },
          { title: '', align: 'right', render: (_: unknown, r: ErrorSystem) => canEdit && r.code !== 'GLOBAL' && (
            <Space size={6} wrap={phone} style={{ justifyContent: 'flex-end' }}>
              <Button size="small" onClick={() => open(r)}>Edit</Button>
              <Popconfirm title={`Delete ${r.code}?`} description="Only systems without errors can be deleted." onConfirm={() => run(() => api.errorSystems.remove(r.id), 'Deleted')}>
                <Button size="small" danger disabled={(r.error_count ?? 0) > 0}>Delete</Button>
              </Popconfirm>
            </Space>
          ) },
        ]} />
      <Modal open={!!editing} title={editing === 'new' ? 'Add error system' : `Edit ${(editing as ErrorSystem | null)?.code ?? ''}`} destroyOnHidden
        onCancel={() => setEditing(null)}
        onOk={async () => {
          const v = await form.validateFields();
          const ok = editing === 'new'
            ? await run(() => api.errorSystems.create({ code: v.code.trim().toUpperCase(), name: v.name, description: v.description || undefined, ownerTeam: v.ownerTeam || undefined }), `${v.code.toUpperCase()} added`)
            : await run(() => api.errorSystems.update((editing as ErrorSystem).id, { name: v.name, description: v.description || undefined, ownerTeam: v.ownerTeam || undefined }), 'Saved');
          if (ok) setEditing(null);
        }}>
        <Form form={form} layout="vertical">
          <Form.Item name="code" label="Code" normalize={(v: string) => v?.toUpperCase()}
            rules={[{ required: true }, { pattern: /^[A-Z][A-Z0-9_-]{1,29}$/, message: 'Upper case letters, digits, _ or -, starting with a letter' }]}
            extra="Cannot be changed later – it is part of every KVM key">
            <Input disabled={editing !== 'new'} placeholder="PAYMENTS" />
          </Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true, min: 2 }]}><Input placeholder="Payments platform" /></Form.Item>
          <Form.Item name="description" label="Description"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="ownerTeam" label="Owner team"><Input /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
