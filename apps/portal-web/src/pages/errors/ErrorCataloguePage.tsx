import { useState } from 'react';
import dayjs from 'dayjs';
import { Badge, Button, Card, Col, Flex, Form, Input, Row, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { Hint, LinkButton } from '../../components/ui';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { ChevronDown, ChevronUp, SearchX } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { EmptyState } from '../../components/feedback';
import type { ErrorDefinition } from '../../types';
import { AUTHOR_ROLES, ErrorKey, HTTP_STATUSES, HttpTag, LANGUAGES, ListTags, STATUSES, firstMessage } from './errorsCommon';

const FILTERS = ['text', 'systems', 'statuses', 'proxies', 'tasks', 'tags', 'httpStatus', 'language', 'codes'] as const;
/** Filters behind "More filters" (the main four stay on the first line). */
const MORE_FILTERS = ['codes', 'proxies', 'tasks', 'tags', 'language'] as const;

/** Error Catalogue: search by text and any combination of criteria (also used to find existing errors before adding one). */
export default function ErrorCataloguePage() {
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
  const activeCount = Object.keys(filters).length;
  const moreActive = MORE_FILTERS.filter((f) => filters[f]).length;
  const [showMore, setShowMore] = useState(moreActive > 0);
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
  const reset = () => { form.resetFields(); form.setFieldsValue(Object.fromEntries(FILTERS.map((f) => [f, undefined]))); apply({}); };

  return (
    <>
      <PageHeader
        title="Error Catalogue"
        subtitle="Errors returned by the sf-error-handler-v1 shared flow. KVM key = ERRORSYSTEM.ERRORCODE. Search first to avoid duplicates."
        extra={
          <Space wrap>
            <LinkButton to="/errors/tasks">Task tracking</LinkButton>
            <LinkButton to="/error-deployments">Deploy errors</LinkButton>
            {hasRole(...AUTHOR_ROLES) && <LinkButton type="primary" icon={<PlusOutlined />} to={'/errors/new'}>New error</LinkButton>}
          </Space>
        }
      />
      <Flex vertical gap={16}><Card size="small" styles={{ body: { paddingBottom: 2 } }}>
        <Form form={form} layout="vertical" initialValues={initial} onFinish={apply}>
          <Row gutter={12}>
            <Col xs={24} md={12} xl={9}><Form.Item name="text" label="Search">
              <Input allowClear prefix={<SearchOutlined />} placeholder="Message, reason, key or notes – e.g. payment not found" />
            </Form.Item></Col>
            <Col xs={24} md={12} xl={5}><Form.Item name="systems" label="Error system"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="All systems" options={(systems.data ?? []).map((s) => ({ value: s.code, label: s.code }))} /></Form.Item></Col>
            <Col xs={24} md={12} xl={5}><Form.Item name="statuses" label="Status"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any status" options={opts(STATUSES)} /></Form.Item></Col>
            <Col xs={24} md={12} xl={5}><Form.Item name="httpStatus" label="HTTP status"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any status code" options={HTTP_STATUSES.map((h) => ({ value: String(h.value), label: h.label }))} /></Form.Item></Col>
          </Row>
          {showMore && (
            <Row gutter={12}>
              <Col xs={24} md={8} xl={{ flex: '20%' }}><Form.Item name="codes" label="Error code"><Select mode="tags" allowClear maxTagCount="responsive" tokenSeparators={[',', ' ']} placeholder="E1001" /></Form.Item></Col>
              <Col xs={24} md={8} xl={{ flex: '20%' }}><Form.Item name="proxies" label="Proxy"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any proxy" options={opts(facets.data?.proxies)} /></Form.Item></Col>
              <Col xs={24} md={8} xl={{ flex: '20%' }}><Form.Item name="tasks" label="APIM task" tooltip="The task of the current or of any earlier change"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any task" options={opts(facets.data?.tasks)} /></Form.Item></Col>
              <Col xs={24} md={8} xl={{ flex: '20%' }}><Form.Item name="tags" label="Tag"><Select mode="multiple" allowClear maxTagCount="responsive" placeholder="Any tag" options={opts(facets.data?.tags)} /></Form.Item></Col>
              <Col xs={24} md={8} xl={{ flex: '20%' }}><Form.Item name="language" label="Has language"><Select allowClear placeholder="Any language" options={LANGUAGES} /></Form.Item></Col>
            </Row>
          )}
          <Flex wrap align="center" gap="small" style={{ margin: '-4px 0 12px' }}>
            <Button type="text" onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}
              icon={showMore ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}>
              {showMore ? 'Fewer filters' : 'More filters'}
              {!showMore && moreActive > 0 && <Badge count={moreActive} size="small" color="blue" style={{ marginLeft: 6 }} />}
            </Button>
            <Typography.Text type="secondary" style={{ marginRight: 'auto' }}>{activeCount ? `${activeCount} filter${activeCount > 1 ? 's' : ''} applied` : ''}</Typography.Text>
            {activeCount > 0 && <Button onClick={reset}>Clear filters</Button>}
            <Button type="primary" htmlType="submit" icon={<SearchOutlined />}>Search</Button>
          </Flex>
        </Form>
      </Card>
      <Table<ErrorDefinition> rowKey="id" size="middle" loading={isLoading} dataSource={data?.items}
        pagination={{ current: page, pageSize, total: data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t: number) => `${t} error${t === 1 ? '' : 's'}` }}
        locale={{ emptyText: activeCount
          ? <EmptyState icon={SearchX} title="No errors match these filters" description="Try fewer filters or other words." action={<Button onClick={reset}>Clear filters</Button>} />
          : <EmptyState title="No errors yet" description="Errors you add here are returned by the sf-error-handler-v1 shared flow." /> }}
        columns={[
          { title: 'Key', dataIndex: 'error_key', render: (k: string, r: ErrorDefinition) => <Link style={{ display: 'inline-block', minWidth: 140 }} to={`/errors/${r.id}`}><ErrorKey value={k} /></Link> },
          { title: 'HTTP', dataIndex: 'http_status', width: 76, responsive: ['sm'], render: (s: number) => <HttpTag status={s} /> },
          { title: 'Message', render: (_: unknown, r: ErrorDefinition) => (
            <div style={{ minWidth: 150 }}>
              <div>{firstMessage(r.messages, r.default_language)}</div>
              <Hint block style={{ marginTop: 2 }}><ErrorKey value={r.messages[r.default_language]?.reason} size="small" plain /> · {Object.keys(r.messages).join(', ')}</Hint>
            </div>
          ) },
          { title: 'Proxies', dataIndex: 'proxies', responsive: ['xl'], render: (p: string[]) => <ListTags values={p} color="geekblue" /> },
          { title: 'Tags', dataIndex: 'tags', responsive: ['lg'], render: (t: string[]) => <ListTags values={t} /> },
          { title: 'Task', dataIndex: 'apim_task', responsive: ['md'], render: (t: string) => <Link className="nowrap" to={`/errors/tasks/${encodeURIComponent(t)}`}>{t}</Link> },
          { title: 'Status', dataIndex: 'status', responsive: ['sm'], render: (s: string, r: ErrorDefinition) => (
            <Space size={4} wrap>
              <StatusTag status={s} />
              <Tag>v{r.version}</Tag>
              {r.pendingChange && <Tooltip title={`Approved v${r.approved_version} is still the deployable version`}><Tag color="orange">pending change</Tag></Tooltip>}
            </Space>
          ) },
          { title: 'Updated', dataIndex: 'updated_at', responsive: ['xxl'], render: (d: string) => <Tooltip title={fmtDate(d)}><span className="nowrap">{dayjs(d).format('DD MMM YYYY')}</span></Tooltip> },
        ]} /></Flex>
    </>
  );
}
