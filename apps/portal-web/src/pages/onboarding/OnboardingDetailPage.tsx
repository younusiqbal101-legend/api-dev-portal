import { Alert, App, Button, Card, Checkbox, Col, Descriptions, Form, Input, List, Popconfirm, Radio, Row, Spin, Table, Tag } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate, DESC_COLUMNS_BESIDE_PANEL, ShortId } from '../../components/common';

const STEP_LABEL: Record<string, string> = { PRODUCT_OWNER: 'Product owner', SECURITY: 'Security', GOVERNANCE: 'Security or design approver' };
const CLASS_COLOR: Record<string, string> = { PUBLIC: 'green', INTERNAL: 'blue', CONFIDENTIAL: 'orange', RESTRICTED: 'red' };

export default function OnboardingDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { user, hasRole } = useAuth();
  const { data: o, isLoading } = useQuery({
    queryKey: ['onboarding', id],
    queryFn: () => api.onboarding.get(id!),
    refetchInterval: (q) => (q.state.data?.status === 'PROVISIONING' ? 3000 : false),
  });
  if (isLoading || !o) return <Spin />;

  const review = async (v: { decision: string; comments?: string; dpoConfirmed?: boolean; dpoReference?: string }) => {
    try {
      await api.onboarding.review(o.id, v);
      message.success('Decision recorded');
      qc.invalidateQueries({ queryKey: ['onboarding', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  return (
    <>
      <PageHeader title={<>{o.org_name} · {o.app_name} <StatusTag status={o.status} /></>} subtitle={`Requested by ${o.requester_name} on ${fmtDate(o.created_at)}`}
        extra={<>
          {o.status === 'ACTIVE' && o.requester_id === user?.id && <Button type="primary" onClick={() => nav('/my-apps')}>Open sandbox</Button>}
          {o.status === 'FAILED' && hasRole('SECURITY', 'APPROVER') && <Button danger onClick={async () => { await api.onboarding.retry(o.id); qc.invalidateQueries({ queryKey: ['onboarding', id] }); }}>Retry</Button>}
        </>} />
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <Card title="Request">
            <Descriptions bordered size="small" column={DESC_COLUMNS_BESIDE_PANEL}>
              <Descriptions.Item label="Type"><ConsumerTypeTag type={o.consumer_type} /></Descriptions.Item>
              <Descriptions.Item label="Environment">{o.environment}</Descriptions.Item>
              <Descriptions.Item label="Contact">{o.contact.firstName} {o.contact.lastName} – {o.contact.email}</Descriptions.Item>
              <Descriptions.Item label="APIs">{o.requested_products.map((p: string) => <Tag key={p}>{p}</Tag>)}</Descriptions.Item>
              <Descriptions.Item label="Data classification" span="filled">
                {o.data_classification ? <Tag color={CLASS_COLOR[o.data_classification]}>{o.data_classification}</Tag> : '–'}
                {o.dpo_required && <Tag color="red">DPO approval and contract required</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="Certificate" span="filled">{o.cert_fingerprint ? <>{o.cert_subject}<br /><code>{o.cert_fingerprint}</code><br />expires {fmtDate(o.cert_not_after)}</> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Redirect URIs">{o.callback_urls?.join(', ') || '–'}</Descriptions.Item>
              <Descriptions.Item label="Origins">{o.allowed_origins?.join(', ') || '–'}</Descriptions.Item>
              <Descriptions.Item label="IP ranges" span="filled">{o.ip_allowlist?.join(', ') || '–'}</Descriptions.Item>
              <Descriptions.Item label="Justification" span="filled">{o.justification}</Descriptions.Item>
              {o.review_comments && <Descriptions.Item label="Review comments" span="filled">{o.review_comments}</Descriptions.Item>}
            </Descriptions>
          </Card>
          <Card title="Credentials" style={{ marginTop: 16 }}>
            <Table size="small" rowKey="id" pagination={false} dataSource={o.credentials}
              columns={[{ title: 'App', dataIndex: 'app_name' }, { title: 'Env', dataIndex: 'environment' }, { title: 'Client ID', dataIndex: 'client_id', render: (c) => <ShortId value={c} copyable /> },
                { title: 'Products', dataIndex: 'api_products', render: (p: string[]) => p?.map((x) => <div key={x} className="nowrap">{x}</div>) },
                { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
                // incident response (RG07): Security revokes a leaked or misused credential at once
                ...(hasRole('SECURITY') ? [{ title: '', render: (_: unknown, c: any) => c.status === 'ACTIVE' && (
                  <Popconfirm title="Revoke this credential now?" description="Calls with it stop immediately; the owner is notified." okText="Revoke" okButtonProps={{ danger: true }}
                    onConfirm={() => api.credentials.revoke(c.id).then(() => { message.success('Credential revoked'); qc.invalidateQueries({ queryKey: ['onboarding', id] }); }, (e) => message.error(errorBody(e).message))}>
                    <Button size="small" danger>Revoke</Button>
                  </Popconfirm>
                ) }] : [])]} />
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          {o.my_step && (
            <Card title={`Your approval: ${STEP_LABEL[o.my_step]}`} style={{ marginBottom: 16 }}>
              {o.my_step === 'PRODUCT_OWNER' && <Alert showIcon type="info" style={{ marginBottom: 12 }} message="Check the purpose, that this is the right API product and that the volume is realistic. For partner or restricted APIs a contract must exist." />}
              {o.my_step === 'SECURITY' && (
                <Alert showIcon type="info" style={{ marginBottom: 12 }}
                  message={o.cert_fingerprint ? 'Check the client certificate: leaf certificate, subject matches the organisation and app, reasonable validity, SHA-256 fingerprint.' : 'Check the security of this request.'} />
              )}
              <Form layout="vertical" initialValues={{ decision: 'APPROVED' }} onFinish={review}>
                <Form.Item name="decision">
                  <Radio.Group options={[{ value: 'APPROVED', label: (o.approvals ?? []).filter((a: any) => a.status === 'PENDING').length > 1 ? 'Approve' : 'Approve & provision' }, { value: 'REJECTED', label: 'Reject' }]} />
                </Form.Item>
                {o.my_step === 'SECURITY' && o.dpo_required && (
                  <Form.Item noStyle dependencies={['decision']}>
                    {({ getFieldValue }) => getFieldValue('decision') === 'APPROVED' && (
                      <>
                        <Form.Item name="dpoConfirmed" valuePropName="checked"
                          rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Required for restricted data'))) }]}>
                          <Checkbox>DPO approval and the contract are confirmed</Checkbox>
                        </Form.Item>
                        <Form.Item name="dpoReference" label="DPO approval / contract reference" rules={[{ required: true, whitespace: true, message: 'Enter the reference' }]}>
                          <Input placeholder="e.g. DPO-2026-014, contract C-1234" />
                        </Form.Item>
                      </>
                    )}
                  </Form.Item>
                )}
                <Form.Item name="comments" label="Comments" dependencies={['decision']}
                  rules={[({ getFieldValue }) => ({ required: getFieldValue('decision') === 'REJECTED', message: 'Give the reason for rejecting' })]}>
                  <Input.TextArea rows={3} />
                </Form.Item>
                <Button type="primary" htmlType="submit" block>Submit</Button>
              </Form>
            </Card>
          )}
          <Card title="Approvals" size="small" style={{ marginBottom: 16 }}>
            <List size="small" dataSource={o.approvals ?? []} locale={{ emptyText: 'No approvals recorded' }}
              renderItem={(a: any) => (
                <List.Item>
                  <List.Item.Meta
                    title={<>{STEP_LABEL[a.step] ?? a.step} <StatusTag status={a.status} /></>}
                    description={<>
                      {a.step === 'PRODUCT_OWNER' && <div>{a.assigned_user_name ?? 'Any product owner'}{a.product_names?.length ? ` – ${a.product_names.join(', ')}` : ''}</div>}
                      {a.decided_by_name && <div>{a.decided_by_name}, {fmtDate(a.decided_at)}</div>}
                      {a.dpo_reference && <div>DPO / contract: {a.dpo_reference}</div>}
                      {a.comments && <div>{a.comments}</div>}
                    </>} />
                </List.Item>
              )} />
          </Card>
          <Card title="Automation" size="small"><ProvisioningTimeline run={o.provisioning} /></Card>
        </Col>
      </Row>
    </>
  );
}
