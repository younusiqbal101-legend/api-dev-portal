import { useState } from 'react';
import { Button, Card, Col, Input, Row, Space, Spin, Statistic, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { HttpTag, ListTags } from './errorsCommon';

/** Tracking: which errors each APIM task introduced or modified. */
export function ErrorTasksPage() {
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['error-tasks', q], queryFn: () => api.errors.tasks(q || undefined) });
  return (
    <>
      <PageHeader title="Error tracking by APIM task" subtitle="Every create, change and deprecation is recorded with its APIM task"
        extra={<Input.Search allowClear placeholder="Find a task" onSearch={setQ} style={{ width: 260 }} />} />
      <Table rowKey="apim_task" loading={isLoading} dataSource={data}
        columns={[
          { title: 'APIM task', dataIndex: 'apim_task', render: (t: string) => <Link to={`/errors/tasks/${encodeURIComponent(t)}`}>{t}</Link> },
          { title: 'Errors introduced', dataIndex: 'introduced', render: (n: number) => (n ? <Tag color="green">+{n}</Tag> : '–') },
          { title: 'Errors modified / deprecated', dataIndex: 'modified', render: (n: number) => (n ? <Tag color="blue">~{n}</Tag> : '–') },
          { title: 'Errors touched', dataIndex: 'errors' },
          { title: 'First change', dataIndex: 'first_change', render: fmtDate },
          { title: 'Last change', dataIndex: 'last_change', render: fmtDate },
          { title: '', render: (_: unknown, r: any) => <Button size="small" onClick={() => nav(`/error-deployments?tasks=${encodeURIComponent(r.apim_task)}`)}>Deploy this task's errors</Button> },
        ]} />
    </>
  );
}

export function ErrorTaskDetailPage() {
  const { task } = useParams();
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['error-task', task], queryFn: () => api.errors.task(task!) });
  if (isLoading || !data) return <Spin />;
  return (
    <>
      <PageHeader title={<>APIM task <Typography.Text code style={{ fontSize: 20 }}>{data.task}</Typography.Text></>}
        extra={<Button type="primary" onClick={() => nav(`/error-deployments?tasks=${encodeURIComponent(data.task)}`)}>Deploy errors of this task</Button>} />
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={6}><Card size="small"><Statistic title="Errors introduced" value={data.introduced} /></Card></Col>
        <Col span={6}><Card size="small"><Statistic title="Existing errors modified / deprecated" value={data.modified} /></Card></Col>
      </Row>
      <Table rowKey="key" dataSource={data.errors} pagination={false}
        expandable={{
          expandedRowRender: (r: any) => (
            <Space direction="vertical" style={{ width: '100%' }}>
              {r.changes.map((c: any, i: number) => (
                <div key={i}>
                  <Tag>{c.action}</Tag> v{c.version} · {c.actor ?? 'system'} · {fmtDate(c.at)} {c.comment && <Typography.Text italic> – {c.comment}</Typography.Text>}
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
          { title: 'Error', dataIndex: 'key', render: (k: string, r: any) => <Link to={`/errors/${r.errorId}`}><Typography.Text code>{k}</Typography.Text></Link> },
          { title: 'In this task', render: (_: unknown, r: any) => (
            <Space size={2}>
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
