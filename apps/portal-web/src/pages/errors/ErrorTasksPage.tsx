import { useState } from 'react';
import { Button, Card, Col, Input, Row, Space, Statistic, Table, Tag, Typography, Flex } from 'antd';
import { Rocket } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton, EmptyState } from '../../components/feedback';
import { useScreen } from '../../layout/shellTheme';
import { ErrorKey, HttpTag, ListTags } from './errorsCommon';
import { LinkButton } from '../../components/ui';

const when = (d: string) => <span className="nowrap">{fmtDate(d)}</span>;

/** Tracking: which errors each APIM task introduced or modified. */
export function ErrorTasksPage() {
  const [q, setQ] = useState('');
  const { phone } = useScreen();
  const { data, isLoading } = useQuery({ queryKey: ['error-tasks', q], queryFn: () => api.errors.tasks(q || undefined) });
  return (
    <>
      <PageHeader title="Task Tracking" subtitle="Which errors each APIM task introduced, changed or deprecated. Every change is recorded with its task." />
      <Flex vertical gap={16}><Space wrap>
        <Input.Search allowClear placeholder="Find a task, e.g. APIM-1234" onSearch={(v) => setQ(v.trim())} style={{ width: 280, maxWidth: '100%' }} />
      </Space>
      <Row gutter={[16, 16]}>
        {[
          { label: 'APIM tasks', value: data?.length ?? 0 },
          { label: 'New errors', value: (data ?? []).reduce((n: number, x: any) => n + (x.introduced ?? 0), 0) },
          { label: 'Changed or deprecated', value: (data ?? []).reduce((n: number, x: any) => n + (x.modified ?? 0), 0) },
        ].map((t) => (
          <Col xs={8} key={t.label}><Card size="small" style={{ height: '100%' }}><Statistic title={t.label} value={t.value} loading={isLoading} /></Card></Col>
        ))}
      </Row>
      <Table rowKey="apim_task" loading={isLoading} dataSource={data} pagination={{ hideOnSinglePage: true, pageSize: 25 }}
        locale={{ emptyText: <EmptyState title={q ? `No task matches "${q}"` : 'No tasks yet'} description="A task appears here when an error is created or changed with its APIM task id." /> }}
        columns={[
          { title: 'APIM task', dataIndex: 'apim_task', render: (t: string) => <Link className="nowrap" to={`/errors/tasks/${encodeURIComponent(t)}`}><b>{t}</b></Link> },
          { title: 'New errors', dataIndex: 'introduced', align: 'center', render: (n: number) => (n ? <Tag color="green">+{n}</Tag> : <Typography.Text type="secondary">–</Typography.Text>) },
          { title: 'Changed or deprecated', dataIndex: 'modified', align: 'center', responsive: ['sm'], render: (n: number) => (n ? <Tag color="blue">{n}</Tag> : <Typography.Text type="secondary">–</Typography.Text>) },
          { title: 'Errors in total', dataIndex: 'errors', align: 'center', responsive: ['md'] },
          { title: 'First change', dataIndex: 'first_change', responsive: ['lg'], render: when },
          { title: 'Last change', dataIndex: 'last_change', responsive: ['sm'], render: when },
          { title: '', align: 'right', render: (_: unknown, r: any) => (
            <LinkButton size="small" icon={<Rocket size={14} aria-hidden />} to={`/error-deployments?tasks=${encodeURIComponent(r.apim_task)}`}
              aria-label={phone ? 'Deploy errors' : undefined} title={phone ? 'Deploy errors' : undefined}>{!phone && 'Deploy errors'}</LinkButton>
          ) },
        ]} /></Flex>
    </>
  );
}

export function ErrorTaskDetailPage() {
  const { task } = useParams();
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
        extra={<LinkButton type="primary" icon={<Rocket size={16} aria-hidden />} to={`/error-deployments?tasks=${encodeURIComponent(data.task)}`}>Deploy errors of this task</LinkButton>} />
      <Flex vertical gap={16}><Row gutter={[16, 16]}>
        {tiles.map((t) => (
          <Col key={t.label} xs={24} sm={8} lg={6}>
            <Card size="small" style={{ height: '100%' }}>
              <Statistic title={t.label} value={t.value} />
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
          { title: 'Error', dataIndex: 'key', render: (k: string, r: any) => <Link to={`/errors/${r.errorId}`}><ErrorKey value={k} /></Link> },
          { title: 'In this task', render: (_: unknown, r: any) => (
            <Space size={4} wrap>
              {r.introduced && <Tag color="green">introduced</Tag>}
              {r.modified && <Tag color="blue">modified</Tag>}
              {r.deprecated && <Tag color="red">deprecated</Tag>}
            </Space>
          ) },
          { title: 'HTTP', dataIndex: 'httpStatus', responsive: ['sm'], render: (s: number) => <HttpTag status={s} /> },
          { title: 'Proxies', dataIndex: 'proxies', responsive: ['lg'], render: (p: string[]) => <ListTags values={p} color="geekblue" /> },
          { title: 'Tags', dataIndex: 'tags', responsive: ['lg'], render: (t: string[]) => <ListTags values={t} /> },
          { title: 'Current status', dataIndex: 'status', responsive: ['md'], render: (s: string) => <StatusTag status={s} /> },
        ]} /></Flex>
    </>
  );
}
