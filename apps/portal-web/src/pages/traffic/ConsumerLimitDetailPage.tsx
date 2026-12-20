import { useState } from 'react';
import { Alert, App, Button, Card, Col, Descriptions, Form, Input, Modal, Row, Space, Steps, Tag, Tooltip, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import type { ConsumerLimit } from '../../types';
import { APIM_TASK_RULES, DEPLOYERS, EnvironmentsTable, HistoryTable, KvmPreview, LevelTag, LIMIT_AUTHORS, QuotaText, STAFF, targetLabel } from './trafficCommon';

const SOURCE_LABEL: Record<ConsumerLimit['source'], string> = { PORTAL: 'API team', CONSUMER_REQUEST: 'consumer quota request', EMERGENCY: 'emergency suspension (Security)' };

export default function ConsumerLimitDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message, modal } = App.useApp();
  const { hasRole } = useAuth();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'reject' | 'end' | null>(null);
  const [form] = Form.useForm();
  const { data: r, isLoading } = useQuery({ queryKey: ['traffic-limit', id], queryFn: () => api.traffic.limit(id!) });
  if (isLoading || !r) return <ListSkeleton rows={6} />;

  const staff = hasRole(...STAFF);
  const author = hasRole(...LIMIT_AUTHORS);
  const call = async (f: () => Promise<ConsumerLimit>, ok: string) => {
    setBusy(true);
    try {
      qc.setQueryData(['traffic-limit', id], await f());
      qc.invalidateQueries({ queryKey: ['traffic-limits'] });
      message.success(ok);
      return true;
    } catch (e) {
      message.error(errorBody(e).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const decide = async () => {
    const v = await form.validateFields();
    const ok = dialog === 'reject'
      ? await call(() => api.traffic.rejectLimit(r.id, v.comment), 'Rejected')
      : await call(() => api.traffic.endLimit(r.id, v.apimTask, v.comment), 'Ended – deploy the consumer set so the default applies again');
    if (ok) { setDialog(null); form.resetFields(); }
  };
  const approve = () => modal.confirm({
    title: `Approve ${r.suspended ? 'the suspension' : 'the limit'} of ${r.app_name}?`,
    content: r.needsArchitect && !r.po_approved_by_name ? 'The limit is above the ceiling: an architect approves after you.' : undefined,
    onOk: () => call(() => api.traffic.approveLimit(r.id), 'Approved'),
  });

  const poStep = r.po_approved_by_name ? 'finish' : r.status === 'SUBMITTED' ? 'process' : 'wait';
  const archStep = r.arch_approved_by_name ? 'finish' : r.status === 'SUBMITTED' && r.po_approved_by_name ? 'process' : 'wait';
  const renewParams = new URLSearchParams({ app: r.app_name, level: r.level, ...(r.product_name ? { product: r.product_name } : {}), ...(r.proxy_name ? { proxy: r.proxy_name } : {}), ...(r.operation_id ? { op: r.operation_id } : {}) });

  return (
    <>
      <PageHeader
        title={<Space size={10} wrap>{r.suspended ? 'Suspension' : 'Consumer limit'} · {r.app_name}</Space>}
        subtitle={<Space size={6} wrap><LevelTag level={r.level} />{targetLabel(r)} · {r.consumer_name}</Space>}
        extra={
          <Space wrap>
            <StatusTag status={r.status} />
            <Tag>v{r.version}{r.approved_version && r.approved_version !== r.version ? ` · v${r.approved_version} approved` : ''}</Tag>
            {author && ['DRAFT', 'REJECTED', 'APPROVED'].includes(r.status) && <Button onClick={() => nav(`/traffic/consumers/${r.id}/edit`)}>{r.status === 'APPROVED' ? 'Change / renew' : 'Edit'}</Button>}
            {author && ['DRAFT', 'REJECTED'].includes(r.status) && <Button type="primary" loading={busy} onClick={() => call(() => api.traffic.submitLimit(r.id), 'Submitted for approval')}>Submit</Button>}
            {r.canDecide && <Button type="primary" loading={busy} onClick={approve}>Approve</Button>}
            {r.canDecide && <Button danger onClick={() => setDialog('reject')}>Reject</Button>}
            {r.canEnd && <Button danger={r.status === 'APPROVED'} onClick={() => setDialog('end')}>{r.status === 'APPROVED' ? (r.suspended ? 'End suspension' : 'End limit') : 'Withdraw'}</Button>}
            {staff && hasRole(...DEPLOYERS) && (r.deployable || r.status === 'ENDED') && <Link to={`/traffic/deployments?apps=${encodeURIComponent(r.app_name)}`}><Button>Deploy consumer-{r.app_name}…</Button></Link>}
          </Space>
        } />

      {r.status === 'APPROVED' && !r.environments?.length && <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Approved – not live yet" description={<>Deploy the set <code className="err-key is-small">consumer-{r.app_name}</code> to an environment (Traffic Deployments). Production runs from the Jenkins <code>-prod</code> job.</>} />}
      {r.status === 'ENDED' && <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Ended" description={`The default applies again once consumer-${r.app_name} is deployed (the entry is rewritten without this limit, or removed when no limit is left).`} />}
      {r.expired && r.status === 'APPROVED' && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="The validity window has ended" description="The gateway already ignores it. Renew it with a new end date, or end it to clean up." action={author && <Link to={`/traffic/consumers/new?${renewParams}`}><Button size="small">Create follow-up</Button></Link>} />}
      {r.status === 'REJECTED' && r.review_comment && <Alert type="error" showIcon style={{ marginBottom: 16 }} message="Rejected" description={r.review_comment} />}
      {r.needsArchitect && r.status !== 'ENDED' && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Above the ceiling – needs an architect's approval" description={<ul className="trf-list">{r.above_ceiling.map((x) => <li key={x}>{x}</li>)}</ul>} />}
      {r.warnings.length > 0 && r.status !== 'ENDED' && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Consistency warnings" description={<ul className="trf-list">{r.warnings.map((x) => <li key={x}>{x}</li>)}</ul>} />}

      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Card size="small" title="Limit" style={{ marginBottom: 16 }}>
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Limit"><QuotaText quota={r.quota} spike={r.spike} /></Descriptions.Item>
              {r.approved_snapshot && r.pendingChange && <Descriptions.Item label="Approved (deployable)"><QuotaText quota={r.approved_snapshot.quota} spike={r.approved_snapshot.spike} /></Descriptions.Item>}
              <Descriptions.Item label="Valid">{r.valid_from ? `from ${fmtDate(r.valid_from)} ` : ''}{r.valid_to ? `until ${fmtDate(r.valid_to)}` : r.valid_from ? '' : 'permanent'}{r.temporary && <Tag style={{ marginLeft: 6 }}>temporary</Tag>}</Descriptions.Item>
              <Descriptions.Item label="Reason">{r.reason}</Descriptions.Item>
              <Descriptions.Item label="APIM task"><Link to={`/traffic/tasks/${encodeURIComponent(r.apim_task)}`}>{r.apim_task}</Link></Descriptions.Item>
              <Descriptions.Item label="Raised by">{SOURCE_LABEL[r.source]} · {r.created_by_name ?? '–'}</Descriptions.Item>
              <Descriptions.Item label="Owner">{r.app_group ? `app group ${r.app_group}` : r.developer_email ?? '–'}</Descriptions.Item>
            </Descriptions>
          </Card>
          <Card size="small" title="Approvals" style={{ marginBottom: 16 }}>
            <Steps size="small" direction="vertical"
              items={[
                { title: 'Submitted', status: r.status === 'DRAFT' ? 'wait' : 'finish', description: r.updated_by_name ?? r.created_by_name },
                { title: "API's product owner", status: poStep as any, description: r.po_approved_by_name ? `${r.po_approved_by_name} · ${fmtDate(r.po_approved_at ?? undefined)}` : r.approver_name ? `waiting for ${r.approver_name}` : 'any product owner' },
                ...(r.needsArchitect ? [{ title: 'Architect (above ceiling)', status: archStep as any, description: r.arch_approved_by_name ? `${r.arch_approved_by_name} · ${fmtDate(r.arch_approved_at ?? undefined)}` : 'another person than the product owner' }] : []),
                { title: 'Approved – deploy', status: (r.status === 'APPROVED' || r.status === 'ENDED') && r.approved_version ? 'finish' : 'wait' },
              ]} />
            {r.status === 'SUBMITTED' && !r.canDecide && <Typography.Text type="secondary" className="trf-small">You cannot decide this one (not the approver, or it is your own change).</Typography.Text>}
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="Live in environments" style={{ marginBottom: 16 }}><EnvironmentsTable rows={r.environments} expected={(r.kvm?.value as any)?.version} /></Card>
          {r.kvm && staff && (
            <Card size="small" title={<Tooltip title={r.kvm.keys.join(', ')}>KVM value of the app ({r.kvm.keys.length} key{r.kvm.keys.length === 1 ? '' : 's'})</Tooltip>} style={{ marginBottom: 16 }}>
              <Typography.Paragraph type="secondary" className="trf-small">All approved limits of {r.app_name}, written to C.&lt;client_id&gt; of every active key.</Typography.Paragraph>
              <KvmPreview value={r.kvm.value} />
            </Card>
          )}
          <Card size="small" title="History" style={{ marginBottom: 16 }}><HistoryTable rows={r.history} /></Card>
        </Col>
      </Row>

      <Modal open={!!dialog} title={dialog === 'reject' ? 'Reject the limit' : r.status === 'APPROVED' ? 'End the limit' : 'Withdraw the limit'} okText={dialog === 'reject' ? 'Reject' : 'End'}
        okButtonProps={{ danger: true, loading: busy }} onOk={decide} onCancel={() => setDialog(null)} destroyOnClose>
        <Form form={form} layout="vertical" initialValues={{ apimTask: r.apim_task }}>
          {dialog === 'end' && <Form.Item name="apimTask" label="APIM task" rules={APIM_TASK_RULES}><Input /></Form.Item>}
          <Form.Item name="comment" label="Comment" rules={[{ required: true, min: 3 }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
