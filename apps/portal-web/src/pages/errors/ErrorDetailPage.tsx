import { useState } from 'react';
import { Alert, App, Button, Card, Col, Empty, Form, Input, Modal, Row, Space, Table, Tag, Timeline, Typography, Flex, theme } from 'antd';
import { CodeBlock, Descriptions, Hint, LinkButton } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { DESC_COLUMNS_BESIDE_PANEL, PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import { useScreen } from '../../layout/shellTheme';
import { AUTHOR_ROLES, ErrorKey, HttpTag, ListTags, MessagesTable, REVIEWER_ROLES } from './errorsCommon';

const ACTION_COLOR: Record<string, string> = { CREATED: 'green', UPDATED: 'blue', SUBMITTED: 'gray', APPROVED: 'green', REJECTED: 'red', DEPRECATED: 'red', DEPLOYED: 'purple' };


export default function ErrorDetailPage() {
  const { id } = useParams();
  const { token } = theme.useToken();
  const { phone } = useScreen();
  // Sentence-long tags: on phones they wrap (Ant Design tags never do) with small corners instead of the pill
  const WRAP_TAG = phone ? { whiteSpace: 'normal', borderRadius: token.borderRadiusSM } as const : undefined;
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole, user } = useAuth();
  const [modal, setModal] = useState<'approve' | 'reject' | 'deprecate' | null>(null);
  const [busy, setBusy] = useState(false);
  const [runbookOpen, setRunbookOpen] = useState(false);
  const [runbook, setRunbook] = useState('');
  const [form] = Form.useForm();
  const { data: e, isLoading } = useQuery({ queryKey: ['error', id], queryFn: () => api.errors.get(id!) });

  if (isLoading || !e) return <ListSkeleton rows={5} />;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['error', id] });
    qc.invalidateQueries({ queryKey: ['errors'] });
  };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      setModal(null);
      form.resetFields();
      refresh();
    } catch (err) {
      message.error(errorBody(err).message);
    } finally {
      setBusy(false);
    }
  };
  const isAuthor = hasRole(...AUTHOR_ROLES);
  const isReviewer = hasRole(...REVIEWER_ROLES);
  const ownChange = e.updated_by === user?.id;

  return (
    <>
      <Modal open={runbookOpen} title="Runbook link (F5)" okText="Save" confirmLoading={busy} onCancel={() => setRunbookOpen(false)}
        onOk={() => act(async () => { await api.errors.setRunbook(e.id, runbook.trim() || null); setRunbookOpen(false); }, 'Runbook link saved')}>
        <Typography.Paragraph type="secondary">Where OPS finds what to do when this error code shows up in alerts and dashboards. Not part of the KVM entry: no new version, no review.</Typography.Paragraph>
        <Input value={runbook} onChange={(x) => setRunbook(x.target.value)} placeholder="https://wiki.example.com/runbooks/PAYMENTS.E1001" />
      </Modal>
      <PageHeader
        title={<Space size={10} wrap><ErrorKey value={e.error_key} size="large" /><HttpTag status={e.http_status} /></Space>}
        subtitle={`${e.system_code} · version ${e.version}${e.approved_version ? ` · approved v${e.approved_version}` : ''}`}
        extra={
          <Space wrap>
            <StatusTag status={e.status} />
            {isAuthor && ['DRAFT', 'REJECTED', 'APPROVED'].includes(e.status) && <LinkButton to={`/errors/${e.id}/edit`}>Edit</LinkButton>}
            {isAuthor && ['DRAFT', 'REJECTED'].includes(e.status) && <Button type="primary" loading={busy} onClick={() => act(() => api.errors.submit(e.id), 'Submitted for review')}>Submit for review</Button>}
            {isReviewer && e.status === 'SUBMITTED' && (
              <>
                <Button danger onClick={() => setModal('reject')}>Request changes</Button>
                <Button type="primary" disabled={ownChange} title={ownChange ? 'You made this change – another reviewer must approve it' : undefined} onClick={() => setModal('approve')}>Approve</Button>
              </>
            )}
            {isReviewer && e.status !== 'DEPRECATED' && e.error_key !== 'GLOBAL.DEFAULT' && <Button danger type="text" onClick={() => setModal('deprecate')}>Deprecate</Button>}
          </Space>
        }
      />
      {e.status === 'REJECTED' && e.review_comment && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Changes requested" description={e.review_comment} />}
      {e.pendingChange && <Alert type="info" showIcon style={{ marginBottom: 16 }} message={`Version ${e.version} is not approved yet – deployments use approved version ${e.approved_version}.`} />}
      {e.status === 'DEPRECATED' && <Alert type="error" showIcon style={{ marginBottom: 16 }} message="Deprecated – the next deployment that selects this error removes its key from the KVM." />}

      <Row gutter={16}>
        <Col xs={24} xl={14}>
          <Flex vertical gap={16}><Card size="small" title="Messages">
            <MessagesTable messages={e.messages} defaultLanguage={e.default_language} />
          </Card>
          <Card size="small" title="Details">
            <Descriptions size="small" column={DESC_COLUMNS_BESIDE_PANEL}>
              <Descriptions.Item label="Error system">{e.system_code}</Descriptions.Item>
              <Descriptions.Item label="Error code"><ErrorKey value={e.error_code} /></Descriptions.Item>
              <Descriptions.Item label="Latest APIM task"><Link className="nowrap" to={`/errors/tasks/${encodeURIComponent(e.apim_task)}`}>{e.apim_task}</Link></Descriptions.Item>
              <Descriptions.Item label="Default language">{e.default_language}</Descriptions.Item>
              <Descriptions.Item label="Return actual error code">
                {e.return_actual_code ? <Tag style={WRAP_TAG} color="blue">Yes – code passed by the proxy</Tag> : <Tag style={WRAP_TAG}>No – catalogue code</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="Return actual error description">
                {e.return_actual_message ? <Tag style={WRAP_TAG} color="blue">Yes – description passed by the proxy</Tag> : <Tag style={WRAP_TAG}>No – catalogue message</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="Runbook">
                <Space size={8} wrap>
                  {e.runbook_url ? <a href={e.runbook_url} target="_blank" rel="noreferrer">{e.runbook_url}</a> : <Typography.Text type="secondary">none</Typography.Text>}
                  {hasRole('OPS', 'ARCHITECT', 'DEVELOPER', 'DESIGNER') && (
                    <Button size="small" onClick={() => { setRunbook(e.runbook_url ?? ''); setRunbookOpen(true); }}>{e.runbook_url ? 'Change' : 'Add'}</Button>
                  )}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="Proxies"><ListTags values={e.proxies} color="geekblue" /></Descriptions.Item>
              <Descriptions.Item label="Tags"><ListTags values={e.tags} /></Descriptions.Item>
              <Descriptions.Item label="Created"><span><span className="nowrap">{fmtDate(e.created_at)}</span> by {e.created_by_name ?? 'system'}</span></Descriptions.Item>
              <Descriptions.Item label="Updated"><span><span className="nowrap">{fmtDate(e.updated_at)}</span> by {e.updated_by_name ?? '–'}</span></Descriptions.Item>
              {e.reviewed_by_name && <Descriptions.Item label="Reviewed by">{e.reviewed_by_name}</Descriptions.Item>}
              {e.notes && <Descriptions.Item label="Notes" span="filled">{e.notes}</Descriptions.Item>}
            </Descriptions>
          </Card>
          <Card size="small" title="History" extra={<Hint>Every change with its APIM task</Hint>}>
            <Timeline items={(e.history ?? []).map((h) => ({
              color: ACTION_COLOR[h.action] ?? 'gray',
              children: (
                <>
                  <Space wrap>
                    <Tag color={ACTION_COLOR[h.action]}>{h.action}</Tag>
                    <Typography.Text>v{h.version}</Typography.Text>
                    {h.apim_task && <Link to={`/errors/tasks/${encodeURIComponent(h.apim_task)}`}>{h.apim_task}</Link>}
                    <Typography.Text type="secondary">{h.actor_name ?? 'system'} · {fmtDate(h.created_at)}</Typography.Text>
                  </Space>
                  {h.comment && <div><Typography.Text italic>{h.comment}</Typography.Text></div>}
                  {h.changes && Object.entries(h.changes as Record<string, { from: unknown; to: unknown }>).map(([f, c]) => (
                    <div key={f} style={{ fontSize: 12 }}>
                      <Typography.Text strong>{f}</Typography.Text>: <Typography.Text delete type="secondary">{JSON.stringify(c.from)}</Typography.Text> → {JSON.stringify(c.to)}
                    </div>
                  ))}
                </>
              ),
            }))} />
          </Card></Flex>
        </Col>
        <Col xs={24} xl={10}>
          <Flex vertical gap={16}><Card size="small" title="Live in environments" extra={<Link to="/error-deployments">Deploy</Link>}>
            {e.environments?.length ? (
              <Table size="small" pagination={false} rowKey="environment" dataSource={e.environments}
                columns={[
                  { title: 'Environment', dataIndex: 'environment' },
                  { title: 'Version', dataIndex: 'version', render: (v: number | null) => (v === null ? <Tag>removed</Tag> : <Tag color={v === e.approved_version ? 'green' : 'orange'}>v{v}</Tag>) },
                  { title: 'Set', dataIndex: 'set_name', responsive: ['sm'], render: (s?: string) => s ?? '–' },
                  { title: 'Checked', dataIndex: 'verified_at', responsive: ['md'], render: (d: string) => fmtDate(d) },
                ]} />
            ) : (
              <Empty description="Not deployed yet" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
          <Card size="small" title="KVM entry" extra={<Hint>current version</Hint>}>
            <ErrorKey value={e.kvm.key} />
            <CodeBlock>{JSON.stringify(e.kvm.value, null, 2)}</CodeBlock>
          </Card></Flex>
        </Col>
      </Row>

      <Modal open={!!modal} onCancel={() => setModal(null)} confirmLoading={busy} destroyOnHidden
        title={modal === 'approve' ? `Approve ${e.error_key} v${e.version}` : modal === 'reject' ? `Request changes to ${e.error_key}` : `Deprecate ${e.error_key}`}
        okText={modal === 'approve' ? 'Approve' : modal === 'reject' ? 'Request changes' : 'Deprecate'}
        okButtonProps={{ danger: modal !== 'approve' }}
        onOk={async () => {
          const v = await form.validateFields();
          if (modal === 'approve') return act(() => api.errors.approve(e.id, v.comment), 'Approved – the error can now be deployed');
          if (modal === 'reject') return act(() => api.errors.reject(e.id, v.comment), 'Changes requested');
          return act(() => api.errors.deprecate(e.id, v.apimTask, v.comment), 'Deprecated');
        }}>
        <Form form={form} layout="vertical">
          {modal === 'deprecate' && (
            <Form.Item name="apimTask" label="APIM task" rules={[{ required: true }, { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/, message: 'Task id such as APIM-1234' }]}>
              <Input placeholder="APIM-1234" />
            </Form.Item>
          )}
          <Form.Item name="comment" label="Comment" rules={modal === 'approve' ? [] : [{ required: true, min: 3 }]}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
