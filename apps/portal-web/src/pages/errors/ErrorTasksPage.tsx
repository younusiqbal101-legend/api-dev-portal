import { useState } from 'react';
import { Button, Card, Col, Input, Row, Space, Table, Tag, Typography } from 'antd';
import { Rocket } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton, EmptyState } from '../../components/feedback';
import { ErrorKey, HttpTag, ListTags } from './errorsCommon';

const when = (d: string) => <span className="nowrap">{fmtDate(d)}</span>;

/** Tracking: which errors each APIM task introduced or modified. */
export function ErrorTasksPage() {
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['error-tasks', q], queryFn: () => api.errors.tasks(q || undefined) });
  return (
    <>
      <PageHeader title="Task Tracking" subtitle="Which errors each APIM task introduced, changed or deprecated. Every change is recorded with its task." />
      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search allowClear placeholder="Find a task, e.g. APIM-1234" onSearch={(v) => setQ(v.trim())} style={{ width: 280 }} />
      </Space>
      <Table rowKey="apim_task" loading={isLoading} dataSource={data} pagination={{ hideOnSinglePage: true, pageSize: 25 }}
        locale={{ emptyText: <EmptyState title={q ? `No task matches "${q}"` : 'No tasks yet'} description="A task appears here when an error is created or changed with its APIM task id." /> }}
        columns={[
          { title: 'APIM task', dataIndex: 'apim_task', render: (t: string) => <Link className="nowrap" to={`/errors/tasks/${encodeURIComponent(t)}`}><b>{t}</b></Link> },
          { title: 'New errors', dataIndex: 'introduced', align: 'center', render: (n: number) => (n ? <Tag color="green">+{n}</Tag> : <Typography.Text type="secondary">–</Typography.Text>) },
          { title: 'Changed or deprecated', dataIndex: 'modified', align: 'center', render: (n: number) => (n ? <Tag color="blue">{n}</Tag> : <Typography.Text type="secondary">–</Typography.Text>) },
          { title: 'Errors in total', dataIndex: 'errors', align: 'center' },
          { title: 'First change', dataIndex: 'first_change', render: when },
          { title: 'Last change', dataIndex: 'last_change', render: when },
          { title: '', align: 'right', render: (_: unknown, r: any) => (
            <Button size="small" icon={<Rocket size={14} aria-hidden />} onClick={() => nav(`/error-deployments?tasks=${encodeURIComponent(r.apim_task)}`)}>Deploy errors</Button>
          ) },
        ]} />
    </>
  );
}

export function ErrorTaskDetailPage() {
  const { task } = useParams();
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['error-task', task], queryFn: () => api.errors.task(task!) });
  if (isLoading || !data) return <ListSkeleton rows={4} />;
  const tiles = [
    { label: 'Errors in this task', value: data.errors?.length ?? 0 },
    { label: 'New errors', value: data.introduced },
    { label: 'Existing errors changed or deprecated', value: data.modified },
  ];
  return (
    <>
      <PageHeader title={<Space size={10} wrap>APIM task <ErrorKey value={data.task} size="large" /></Space>}
        subtitle="Expand an error to see what this task changed"
        extra={<Button type="primary" icon={<Rocket size={16} aria-hidden />} onClick={() => nav(`/error-deployments?tasks=${encodeURIComponent(data.task)}`)}>Deploy errors of this task</Button>} />
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        {tiles.map((t) => (
          <Col key={t.label} xs={24} sm={8} lg={6}>
            <Card size="small" className="err-stat">
              <span className="err-stat-value">{t.value}</span>
              <span className="err-stat-label">{t.label}</span>
            </Card>
          </Col>
        ))}
      </Row>
      <Table rowKey="key" dataSource={data.errors} pagination={false}
        expandable={{
          expandedRowRender: (r: any) => (
            <Space direction="vertical" style={{ width: '100%' }}>
              {r.changes.map((c: any, i: number) => (
                <div key={i}>
                  <Tag>{c.action}</Tag> v{c.version} · {c.actor ?? 'system'} · <span className="nowrap">{fmtDate(c.at)}</span> {c.comment && <Typography.Text italic> – {c.comment}</Typography.Text>}
                  {c.changes && Object.entries(c.changes).map(([f, d]: [string, any]) => (
                    <div key={f} style={{ fontSize: 12, marginLeft: 16 }}>
                      <Typography.Text strong>{f}</Typography.Text>: <Typography.Text delete type="secondary">{JSON.stringify(d.from)}</Typography.Text> → {JSON.stringify(d.to)}
                    </div>
                  ))}
                </div>
              ))}
            </Space>
          ),
        }}
        columns={[
          { title: 'Error', dataIndex: 'key', width: 280, render: (k: string, r: any) => <Link to={`/errors/${r.errorId}`}><ErrorKey value={k} /></Link> },
          { title: 'In this task', render: (_: unknown, r: any) => (
            <Space size={4} wrap>
              {r.introduced && <Tag color="green">introduced</Tag>}
              {r.modified && <Tag color="blue">modified</Tag>}
              {r.deprecated && <Tag color="red">deprecated</Tag>}
            </Space>
          ) },
          { title: 'HTTP', dataIndex: 'httpStatus', render: (s: number) => <HttpTag status={s} /> },
          { title: 'Proxies', dataIndex: 'proxies', render: (p: string[]) => <ListTags values={p} color="geekblue" /> },
          { title: 'Tags', dataIndex: 'tags', render: (t: string[]) => <ListTags values={t} /> },
          { title: 'Current status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
        ]} />
    </>
  );
}
