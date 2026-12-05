import { Alert, App, Button, Card, Checkbox, Col, DatePicker, Descriptions, Form, Input, List, Modal, Radio, Row, Select, Spin, Table, Tabs, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import SwaggerUI from 'swagger-ui-react';
import 'swagger-ui-react/swagger-ui.css';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import SpecEditor from '../../components/SpecEditor';
import { ConsumerTypeTag, LintReportView, PageHeader, StatusTag, fmtDate } from '../../components/common';

const TARGET_LABEL = { DEV_PORTAL: 'Developer portal', CONFLUENCE: 'Confluence' } as const;

export default function DesignDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { user, hasRole } = useAuth();
  const { data: d, isLoading } = useQuery({ queryKey: ['design', id], queryFn: () => api.designs.get(id!) });
  const preview = useQuery({ queryKey: ['design-preview', id], queryFn: () => api.designs.confluencePreview(id!), enabled: !!d });
  const developers = useQuery({ queryKey: ['users', 'DEVELOPER'], queryFn: () => api.users.list('DEVELOPER'), enabled: hasRole('APPROVER') });
  const [reviewOpen, setReviewOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (isLoading || !d) return <Spin />;
  const isOwner = d.owner_id === user?.id;
  const refresh = () => qc.invalidateQueries({ queryKey: ['design', id] });

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      refresh();
      return true;
    } catch (e) {
      message.error(errorBody(e).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const pages = (preview.data ?? []).flatMap((p) => [p, ...(p.children ?? [])]);
  const published = d.published_targets ?? [];
  const canPublish = (isOwner || hasRole('ADMIN')) && d.status === 'APPROVED';

  return (
    <>
      <PageHeader
        title={<>{d.title} <Tag>v{d.version}</Tag> <StatusTag status={d.status} /></>}
        subtitle={`${d.name} · owner ${d.owner_name}`}
        extra={
          <>
            {isOwner && ['DRAFT', 'CHANGES_REQUESTED'].includes(d.status) && (
              <>
                <Button onClick={() => nav(`/designs/${d.id}/edit`)}>Edit YAML</Button>
                <Button type="primary" loading={busy} onClick={() => run(() => api.designs.submit(d.id), 'Submitted for review')}>Submit for review</Button>
              </>
            )}
            {hasRole('APPROVER') && d.status === 'SUBMITTED' && !isOwner && <Button type="primary" onClick={() => setReviewOpen(true)}>Review design</Button>}
            {hasRole('APPROVER') && d.status === 'APPROVED' && <Button type="primary" onClick={() => setAssignOpen(true)}>Assign to developer</Button>}
            {canPublish && published.length < 2 && <Button type="primary" onClick={() => setPublishOpen(true)}>Publish</Button>}
          </>
        }
      />
      <Row gutter={16}>
        <Col span={17}>
          <Tabs
            items={[
              { key: 'overview', label: 'Overview', children: (
                <Card>
                  <Descriptions column={2} size="small" bordered>
                    <Descriptions.Item label="Consumer type"><ConsumerTypeTag type={d.consumer_type} /></Descriptions.Item>
                    <Descriptions.Item label="Data classification">{d.data_classification}</Descriptions.Item>
                    <Descriptions.Item label="Domain">{d.domain}</Descriptions.Item>
                    <Descriptions.Item label="Updated">{fmtDate(d.updated_at)}</Descriptions.Item>
                    <Descriptions.Item label="Description" span={2}>{d.description}</Descriptions.Item>
                    {d.status === 'APPROVED' && (
                      <Descriptions.Item label="Published to" span={2}>
                        {published.length ? published.map((t) => <Tag key={t} color="green">{TARGET_LABEL[t]}</Tag>) : <Tag>Not published yet</Tag>}
                        {published.length > 0 && <small> {fmtDate(d.published_at ?? undefined)}</small>}
                      </Descriptions.Item>
                    )}
                  </Descriptions>
                  <Typography.Title level={5} style={{ marginTop: 16 }}>Resources</Typography.Title>
                  <Table size="small" rowKey="operationId" pagination={false} dataSource={d.resources}
                    columns={[{ title: 'Method', dataIndex: 'verb', render: (v) => <Tag>{v}</Tag> }, { title: 'Path', dataIndex: 'path', render: (p) => <code>{p}</code> },
                      { title: 'Operation', dataIndex: 'operationId' }, { title: 'Summary', dataIndex: 'summary' }, { title: 'Scopes', dataIndex: 'scopes', render: (s: string[]) => s.join(', ') }]} />
                </Card>
              ) },
              { key: 'spec', label: 'Specification', children: <Card><SwaggerUI spec={d.spec_json} supportedSubmitMethods={[]} /></Card> },
              { key: 'yaml', label: 'YAML', children: <SpecEditor value={d.spec_yaml} readOnly /> },
              { key: 'lint', label: `Governance report (${d.lint_report?.warnCount ?? 0} warnings)`, children: <Card><LintReportView report={d.lint_report} /></Card> },
              { key: 'confluence', label: 'Confluence pages', children: (
                <Card extra={d.confluence?.url && <a href={d.confluence.url} target="_blank" rel="noreferrer">Open in Confluence</a>}>
                  {!d.confluence && <Alert showIcon type="info" message="No Confluence pages yet. They are created when the approved API is published to Confluence. Below is a preview of what they will contain." />}
                  {d.confluence && (
                    <List size="small" header={`Published ${fmtDate(d.confluence.publishedAt)}`} dataSource={d.confluence.pages}
                      renderItem={(p) => <List.Item><a href={p.url} target="_blank" rel="noreferrer">{p.title}</a></List.Item>} />
                  )}
                  <Typography.Title level={5} style={{ marginTop: 16 }}>Preview (Northbound / Mediation per resource / Southbound)</Typography.Title>
                  <Tabs tabPosition="left" items={pages.map((p) => ({ key: p.key, label: p.title.split(' - ').pop(), children: <div className="confluence-preview" dangerouslySetInnerHTML={{ __html: p.body }} /> }))} />
                </Card>
              ) },
            ]}
          />
        </Col>
        <Col span={7}>
          <Card title="Review history" size="small">
            <List size="small" dataSource={d.reviews} locale={{ emptyText: 'No reviews yet' }}
              renderItem={(r) => <List.Item><List.Item.Meta title={<><StatusTag status={r.decision} /> {r.reviewer_name}</>} description={<>{r.comments}<br /><small>{fmtDate(r.created_at)}</small></>} /></List.Item>} />
          </Card>
          <Card title="Development requests" size="small" style={{ marginTop: 16 }}>
            <List size="small" dataSource={d.devRequests} locale={{ emptyText: 'Not assigned yet' }}
              renderItem={(r) => <List.Item><Link to={`/dev-requests/${r.id}`}>{r.assignee_name}</Link> <StatusTag status={r.status} /></List.Item>} />
          </Card>
        </Col>
      </Row>

      <Modal title="Design governance review" open={reviewOpen} onCancel={() => setReviewOpen(false)} footer={null} destroyOnClose>
        <Form layout="vertical" initialValues={{ decision: 'APPROVED' }}
          onFinish={async (v) => (await run(() => api.designs.review(d.id, v.decision, v.comments), 'Review recorded')) && setReviewOpen(false)}>
          <Form.Item name="decision" label="Decision">
            <Radio.Group options={[{ value: 'APPROVED', label: 'Approve' }, { value: 'CHANGES_REQUESTED', label: 'Request changes' }, { value: 'REJECTED', label: 'Reject' }]} />
          </Form.Item>
          <Form.Item name="comments" label="Comments" dependencies={['decision']}
            rules={[({ getFieldValue }) => ({ required: getFieldValue('decision') !== 'APPROVED', message: 'Comments are required' })]}>
            <Input.TextArea rows={4} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Submit review</Button>
        </Form>
      </Modal>

      <Modal title="Publish API" open={publishOpen} onCancel={() => setPublishOpen(false)} footer={null} destroyOnClose>
        <Form layout="vertical" initialValues={{ targets: published.length ? published : ['DEV_PORTAL'] }}
          onFinish={async (v) => {
            const add = (v.targets as string[]).filter((t) => !published.includes(t as any));
            if (!add.length) return message.info('Already published there');
            if (await run(() => api.designs.publish(d.id, add), `Published to ${add.map((t) => TARGET_LABEL[t as keyof typeof TARGET_LABEL]).join(' and ')}`)) setPublishOpen(false);
          }}>
          <Form.Item name="targets" label="Where do you want to publish this API?" rules={[{ required: true, message: 'Choose at least one' }]}>
            <Checkbox.Group style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              options={[
                { value: 'DEV_PORTAL', label: 'Developer portal – listed in the API Catalog with all details (overview, resources, full specification)', disabled: published.includes('DEV_PORTAL') },
                { value: 'CONFLUENCE', label: 'Confluence – create the Confluence pages (Northbound, Mediation per resource, Southbound)', disabled: published.includes('CONFLUENCE') },
              ]} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Publish</Button>
        </Form>
      </Modal>

      <Modal title="Assign development request" open={assignOpen} onCancel={() => setAssignOpen(false)} footer={null} destroyOnClose>
        <Form layout="vertical"
          onFinish={async (v) => {
            await run(async () => {
              const r = await api.designs.assign(d.id, { assigneeId: v.assigneeId, dueDate: v.dueDate?.format('YYYY-MM-DD'), notes: v.notes });
              nav(`/dev-requests/${r.id}`);
            }, 'Development request created');
          }}>
          <Form.Item name="assigneeId" label="Developer" rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" options={developers.data?.map((u) => ({ value: u.id, label: `${u.name} (${u.team ?? ''})` }))} />
          </Form.Item>
          <Form.Item name="dueDate" label="Due date"><DatePicker /></Form.Item>
          <Form.Item name="notes" label="Notes for the developer"><Input.TextArea rows={3} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Assign</Button>
        </Form>
      </Modal>
    </>
  );
}
