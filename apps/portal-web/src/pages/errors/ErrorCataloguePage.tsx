import { useState } from 'react';
import { Button, Card, Col, Form, Input, Row, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import type { ErrorDefinition } from '../../types';
import { AUTHOR_ROLES, HTTP_STATUSES, HttpTag, LANGUAGES, ListTags, STATUSES, firstMessage } from './errorsCommon';

const FILTERS = ['text', 'systems', 'statuses', 'proxies', 'tasks', 'tags', 'httpStatus', 'language', 'codes'] as const;

/** Error Catalogue: search by text and any combination of criteria (also used to find existing errors before adding one). */
export default function ErrorCataloguePage() {
  const nav = useNavigate();
  const { hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const [form] = Form.useForm();
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const filters: Record<string, string> = {};
  for (const f of FILTERS) {
    const v = params.get(f);
    if (v) filters[f] = v;
  }
  const systems = useQuery({ queryKey: ['error-systems'], queryFn: api.errorSystems.list });
  const facets = useQuery({ queryKey: ['error-facets'], queryFn: api.errors.facets });
  const { data, isLoading } = useQuery({
    queryKey: ['errors', filters, page],
    queryFn: () => api.errors.search({ ...filters, limit: pageSize, offset: (page - 1) * pageSize }),
  });

  const initial = Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, k === 'text' || k === 'language' ? v : v.split(',')]));
  const apply = (values: Record<string, any>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(values)) {
      const s = Array.isArray(v) ? v.join(',') : (v ?? '').toString().trim();
      if (s) next.set(k, s);
    }
    setPage(1);
    setParams(next);
  };
  const opts = (vals?: string[]) => (vals ?? []).map((v) => ({ value: v, label: v }));

  return (
    <>
      <PageHeader
        title="Error Catalogue"
        subtitle="Errors returned by the sf-error-handler-v1 shared flow. KVM key = ERRORSYSTEM.ERRORCODE. Search first to avoid duplicates."
        extra={
          <Space>
            <Button onClick={() => nav('/errors/tasks')}>Task tracking</Button>
            <Button onClick={() => nav('/error-deployments')}>Deploy errors</Button>
            {hasRole(...AUTHOR_ROLES) && <Button type="primary" icon={<PlusOutlined />} onClick={() => nav('/errors/new')}>New error</Button>}
          </Space>
        }
      />
      <Card size="small" style={{ marginBottom: 16 }}>
        <Form form={form} layout="vertical" initialValues={initial} onFinish={apply}>
          <Row gutter={12}>
            <Col span={8}><Form.Item name="text" label="Text (description, reason, key, notes)"><Input allowClear placeholder="e.g. payment not found" /></Form.Item></Col>
            <Col span={4}><Form.Item name="systems" label="Error system"><Select mode="multiple" allowClear options={(systems.data ?? []).map((s) => ({ value: s.code, label: s.code }))} /></Form.Item></Col>
            <Col span={4}><Form.Item name="codes" label="Error code"><Select mode="tags" allowClear tokenSeparators={[',', ' ']} placeholder="E1001" /></Form.Item></Col>
            <Col span={4}><Form.Item name="statuses" label="Status"><Select mode="multiple" allowClear options={opts(STATUSES)} /></Form.Item></Col>
            <Col span={4}><Form.Item name="httpStatus" label="HTTP status"><Select mode="multiple" allowClear options={HTTP_STATUSES.map((h) => ({ value: String(h.value), label: h.label }))} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col span={6}><Form.Item name="proxies" label="Proxy"><Select mode="multiple" allowClear options={opts(facets.data?.proxies)} /></Form.Item></Col>
            <Col span={6}><Form.Item name="tasks" label="APIM task (current or past change)"><Select mode="multiple" allowClear options={opts(facets.data?.tasks)} /></Form.Item></Col>
            <Col span={5}><Form.Item name="tags" label="Tag"><Select mode="multiple" allowClear options={opts(facets.data?.tags)} /></Form.Item></Col>
            <Col span={4}><Form.Item name="language" label="Has language"><Select allowClear options={LANGUAGES} /></Form.Item></Col>
            <Col span={3} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 24, gap: 8 }}>
              <Button type="primary" htmlType="submit" icon={<SearchOutlined />}>Search</Button>
              <Button onClick={() => { form.resetFields(); form.setFieldsValue(Object.fromEntries(FILTERS.map((f) => [f, undefined]))); apply({}); }}>Reset</Button>
            </Col>
          </Row>
        </Form>
      </Card>
      <Table<ErrorDefinition> rowKey="id" size="middle" loading={isLoading} dataSource={data?.items}
        pagination={{ current: page, pageSize, total: data?.total ?? 0, onChange: setPage, showTotal: (t: number) => `${t} error(s)` }}
        columns={[
          { title: 'Key', dataIndex: 'error_key', render: (k: string, r: ErrorDefinition) => <Link to={`/errors/${r.id}`}><Typography.Text code>{k}</Typography.Text></Link> },
          { title: 'HTTP', dataIndex: 'http_status', width: 80, render: (s: number) => <HttpTag status={s} /> },
          { title: 'Message', render: (_: unknown, r: ErrorDefinition) => (
            <>
              <div>{firstMessage(r.messages, r.default_language)}</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.messages[r.default_language]?.reason} · {Object.keys(r.messages).join(', ')}</Typography.Text>
            </>
          ) },
          { title: 'Proxies', dataIndex: 'proxies', render: (p: string[]) => <ListTags values={p} color="geekblue" /> },
          { title: 'Tags', dataIndex: 'tags', render: (t: string[]) => <ListTags values={t} /> },
          { title: 'Task', dataIndex: 'apim_task', render: (t: string) => <Link to={`/errors/tasks/${encodeURIComponent(t)}`}>{t}</Link> },
          { title: 'Status', dataIndex: 'status', render: (s: string, r: ErrorDefinition) => (
            <Space size={2}>
              <StatusTag status={s} />
              <Tag>v{r.version}</Tag>
              {r.pendingChange && <Tooltip title={`Approved v${r.approved_version} is still the deployable version`}><Tag color="orange">pending change</Tag></Tooltip>}
            </Space>
          ) },
          { title: 'Updated', dataIndex: 'updated_at', render: fmtDate, width: 150 },
        ]} />
    </>
  );
}
