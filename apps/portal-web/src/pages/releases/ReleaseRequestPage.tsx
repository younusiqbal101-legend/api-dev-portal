import { useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Input, Modal, Radio, Row, Space, Table, Tag, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { ListSkeleton } from '../../components/feedback';
import { Hash, REL_EVIDENCE } from './releaseCommon';

/** F8: one promotion or rollback request – approvals, evidence, run, production check. */
export default function ReleaseRequestPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { user, hasRole } = useAuth();
  const { data: r, isLoading } = useQuery({
    queryKey: ['rel-request', id],
    queryFn: () => api.releases.request(id!),
    refetchInterval: (q: any) => (q.state?.data?.status === 'RUNNING' ? 3000 : false),
  });
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const [evForm] = Form.useForm();
  if (isLoading || !r) return <ListSkeleton rows={6} />;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['rel-request', id] });
    qc.invalidateQueries({ queryKey: ['rel-requests'] });
  };
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) message.success(ok);
      refresh();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const decide = async () => {
    const v = await form.validateFields();
    await act(() => api.releases.decide(r.id, { decision: decision!, role: v.role, comment: v.comment }), decision === 'APPROVED' ? 'Approved' : 'Rejected');
    setDecision(null);
    form.resetFields();
  };
  const addEvidence = async () => {
    const v = await evForm.validateFields();
    await act(() => api.releases.addEvidence(r.id, v), 'Evidence added');
    evForm.resetFields();
  };
  const checkProd = () =>
    act(async () => {
      const res = await api.releases.checkProduction(r.id);
      if (!res.found) message.info(res.message ?? 'Not found yet');
    });
  const mine = r.requested_by === user?.id;
  const decided = new Set(r.approvals.map((a) => a.role));
  const title = r.type === 'PROMOTION' ? <>Promotion → {r.proxy_name}: {r.source_env} → {r.target_env}</> : <>Rollback → {r.proxy_name} in {r.target_env}</>;

  return (
    <>
      <PageHeader title={title}
        extra={<Space>
          <StatusTag status={r.status} />
          {r.status === 'FAILED' && (mine || hasRole('OPS', 'ARCHITECT')) && <Button type="primary" loading={busy} onClick={() => act(() => api.releases.retry(r.id))}>Retry</Button>}
          {['PENDING_APPROVAL', 'AWAITING_MANUAL'].includes(r.status) && (mine || hasRole('OPS', 'ARCHITECT')) && <Button loading={busy} onClick={() => act(() => api.releases.cancel(r.id), 'Cancelled')}>Cancel</Button>}
          <Link to={`/releases/apis/${r.proxy_name}`}>API releases</Link>
        </Space>} />

      {r.status === 'AWAITING_MANUAL' && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Waiting for the production run"
          description={
            <>
              {r.type === 'PROMOTION'
                ? <>1. Merge the release into the default branch. 2. In Jenkins run <Typography.Text code>{r.manual_job}</Typography.Text> and approve it. 3. Click <b>Check production run</b>.</>
                : <>1. In Jenkins run <Typography.Text code>{r.manual_job}</Typography.Text> with {Object.entries(r.manual_params ?? {}).map(([k, v]) => <Typography.Text key={k} code>{k}={v}</Typography.Text>)} and approve it. 2. Click <b>Check production run</b>.</>}
              <div style={{ marginTop: 8 }}><Button type="primary" loading={busy} onClick={checkProd}>Check production run</Button></div>
            </>
          } />
      )}
      {r.error && <Alert type="error" showIcon style={{ marginBottom: 16 }} message="Request failed" description={r.error} />}
      {r.readback?.sameBundle === false && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Production runs a different bundle than the one tested"
          description={<>Deployed <Hash h={r.readback.bundle} />, tested <Hash h={r.readback.tested} />. Check what changed on the default branch since the test.</>} />
      )}

      <Row gutter={16}>
        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Request">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Revision">
                {r.revision ? `r${r.revision}` : 'built by the release-prod job from the default branch'}{r.from_revision && ` (before: r${r.from_revision})`}
              </Descriptions.Item>
              <Descriptions.Item label="Release"><Hash h={r.bundle_hash} />{r.release?.spec_version && <Tag style={{ marginLeft: 6 }}>spec {r.release.spec_version}</Tag>}</Descriptions.Item>
              {r.change_ticket && <Descriptions.Item label="Change ticket">{r.change_ticket}</Descriptions.Item>}
              {r.notes && <Descriptions.Item label="Notes">{r.notes}</Descriptions.Item>}
              <Descriptions.Item label="Pipeline">{r.job_name ?? r.manual_job ?? '–'} {r.build_url && <a href={r.build_url} target="_blank" rel="noreferrer">build</a>}</Descriptions.Item>
              <Descriptions.Item label="Requested">{fmtDate(r.created_at)} by {r.requested_by_name}</Descriptions.Item>
              {r.sensitive && <Descriptions.Item label="API"><Tag color="red">sensitive</Tag> partner / external or confidential / restricted data</Descriptions.Item>}
            </Descriptions>
          </Card>

          {r.checks && (
            <Card size="small" title="Checks at request time">
              <Descriptions size="small" column={1}>
                <Descriptions.Item label={`Configuration of ${r.target_env} (F7)`}>
                  {r.checks.configuration.complete === true ? <Tag color="green">complete</Tag> : r.checks.configuration.complete === false ? <Tag color="red">incomplete</Tag> : <Tag>{r.checks.configuration.note ?? 'not checked'}</Tag>}
                </Descriptions.Item>
                {r.checks.defaultBranch && (
                  <Descriptions.Item label={`Bundle on ${r.checks.defaultBranch.branch}`}>
                    {r.checks.defaultBranch.same === true ? <Tag color="green">same as tested</Tag> : r.checks.defaultBranch.same === false ? <Tag color="orange">differs from the tested bundle – merge the release (or test again)</Tag> : <Tag>{r.checks.defaultBranch.note ?? 'unknown'}</Tag>}
                    {r.checks.defaultBranch.hash && <Hash h={r.checks.defaultBranch.hash} />}
                  </Descriptions.Item>
                )}
                {r.checks.tests && (
                  <Descriptions.Item label={`API tests in ${r.source_env ?? 'the source'} (F9)`}>
                    {r.checks.tests.result ? <Tag color={r.checks.tests.result === 'pass' ? 'green' : r.checks.tests.result === 'fail' ? 'red' : 'default'}>{r.checks.tests.result}</Tag> : <Tag>no run recorded</Tag>}
                    {r.checks.tests.required && <Tag>required</Tag>}
                    {r.checks.tests.buildUrl && <a href={r.checks.tests.buildUrl} target="_blank" rel="noreferrer">build</a>}
                  </Descriptions.Item>
                )}
              </Descriptions>
            </Card>
          )}

          <Card size="small" title="Steps"><ProvisioningTimeline run={r.run ?? null} /></Card></Flex>
        </Col>

        <Col xs={24} xl={12}>
          <Flex vertical gap={16}><Card size="small" title="Approvals"
            extra={r.canDecide.length > 0 && (
              <Space>
                <Button type="primary" onClick={() => setDecision('APPROVED')}>Approve</Button>
                <Button danger onClick={() => setDecision('REJECTED')}>Reject</Button>
              </Space>
            )}>
            {r.required_approvals.length === 0 ? <Typography.Text type="secondary">No approval needed by the release policy.</Typography.Text> : (
              <Table size="small" rowKey="role" pagination={false}
                dataSource={r.required_approvals.map((role) => ({ role, a: r.approvals.find((x) => x.role === role) }))}
                columns={[
                  { title: 'Role', dataIndex: 'role', render: (x: string) => <Tag>{x}</Tag> },
                  { title: 'Decision', render: (_: unknown, x) => (x.a ? <StatusTag status={x.a.decision} /> : decided.has(x.role) ? null : <Typography.Text type="secondary">waiting</Typography.Text>) },
                  { title: 'By', responsive: ['sm'], render: (_: unknown, x) => (x.a ? <>{x.a.user_name} · {fmtDate(x.a.created_at)}</> : '') },
                  { title: 'Comment', responsive: ['md'], render: (_: unknown, x) => x.a?.comment ?? '' },
                ]} />
            )}
            {mine && r.status === 'PENDING_APPROVAL' && <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>You cannot approve your own request.</Typography.Paragraph>}
          </Card>

          {r.type === 'PROMOTION' && (
            <Card size="small" title="Test evidence">
              {r.evidence.length === 0 ? <Typography.Text type="secondary">None yet.</Typography.Text> : r.evidence.map((e, i) => (
                <div key={i}><a href={e.url} target="_blank" rel="noreferrer">{e.label}</a> <Typography.Text type="secondary">– {e.addedBy}, {fmtDate(e.addedAt)}</Typography.Text></div>
              ))}
              {r.status === 'PENDING_APPROVAL' && (mine || hasRole(...REL_EVIDENCE)) && (
                <Form form={evForm} layout="inline" style={{ marginTop: 12 }}>
                  <Form.Item name="label" rules={[{ required: true, min: 2 }]}><Input placeholder="Label" style={{ width: 160 }} /></Form.Item>
                  <Form.Item name="url" rules={[{ required: true, type: 'url' }]}><Input placeholder="https://…" style={{ width: 240 }} /></Form.Item>
                  <Button loading={busy} onClick={addEvidence}>Add</Button>
                </Form>
              )}
            </Card>
          )}

          {r.readback != null && <Card size="small" title="Read back"><pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{JSON.stringify(r.readback, null, 2)}</pre></Card>}</Flex>
        </Col>
      </Row>

      <Modal open={!!decision} onCancel={() => setDecision(null)} onOk={decide} confirmLoading={busy} okButtonProps={{ danger: decision === 'REJECTED' }}
        okText={decision === 'APPROVED' ? 'Approve' : 'Reject'} title={decision === 'APPROVED' ? 'Approve the request' : 'Reject the request'}>
        <Form form={form} layout="vertical" initialValues={{ role: r.canDecide[0] }}>
          {r.canDecide.length > 1 && (
            <Form.Item name="role" label="Decide as">
              <Radio.Group optionType="button" options={r.canDecide.map((x) => ({ label: x, value: x }))} />
            </Form.Item>
          )}
          <Form.Item name="comment" label="Comment" rules={[{ required: decision === 'REJECTED', message: 'Give the reason' }]}><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
