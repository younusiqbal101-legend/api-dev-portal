import { App, Button, Card, Col, Descriptions, Form, Input, Radio, Row, Spin, Table, Tag } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate } from '../../components/common';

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

  const review = async (v: { decision: string; comments?: string }) => {
    try {
      await api.onboarding.review(o.id, v.decision, v.comments);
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
      <Row gutter={16}>
        <Col span={16}>
          <Card title="Request">
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Type"><ConsumerTypeTag type={o.consumer_type} /></Descriptions.Item>
              <Descriptions.Item label="Environment">{o.environment}</Descriptions.Item>
              <Descriptions.Item label="Contact">{o.contact.firstName} {o.contact.lastName} – {o.contact.email}</Descriptions.Item>
              <Descriptions.Item label="APIs">{o.requested_products.map((p: string) => <Tag key={p}>{p}</Tag>)}</Descriptions.Item>
              <Descriptions.Item label="Certificate" span={2}>{o.cert_fingerprint ? <>{o.cert_subject}<br /><code>{o.cert_fingerprint}</code><br />expires {fmtDate(o.cert_not_after)}</> : '–'}</Descriptions.Item>
              <Descriptions.Item label="Redirect URIs">{o.callback_urls?.join(', ') || '–'}</Descriptions.Item>
              <Descriptions.Item label="Origins">{o.allowed_origins?.join(', ') || '–'}</Descriptions.Item>
              <Descriptions.Item label="IP ranges" span={2}>{o.ip_allowlist?.join(', ') || '–'}</Descriptions.Item>
              <Descriptions.Item label="Justification" span={2}>{o.justification}</Descriptions.Item>
              {o.review_comments && <Descriptions.Item label="Review comments" span={2}>{o.review_comments}</Descriptions.Item>}
            </Descriptions>
          </Card>
          <Card title="Credentials" style={{ marginTop: 16 }}>
            <Table size="small" rowKey="id" pagination={false} dataSource={o.credentials}
              columns={[{ title: 'App', dataIndex: 'app_name' }, { title: 'Env', dataIndex: 'environment' }, { title: 'Client ID', dataIndex: 'client_id', render: (c) => <code>{c}</code> },
                { title: 'Products', dataIndex: 'api_products', render: (p: string[]) => p?.join(', ') }]} />
          </Card>
        </Col>
        <Col span={8}>
          {hasRole('SECURITY', 'APPROVER') && o.status === 'SUBMITTED' && o.requester_id !== user?.id && (
            <Card title="Security approval" style={{ marginBottom: 16 }}>
              <Form layout="vertical" initialValues={{ decision: 'APPROVED' }} onFinish={review}>
                <Form.Item name="decision"><Radio.Group options={[{ value: 'APPROVED', label: 'Approve & provision' }, { value: 'REJECTED', label: 'Reject' }]} /></Form.Item>
                <Form.Item name="comments" label="Comments"><Input.TextArea rows={3} /></Form.Item>
                <Button type="primary" htmlType="submit" block>Submit</Button>
              </Form>
            </Card>
          )}
          <Card title="Automation" size="small"><ProvisioningTimeline run={o.provisioning} /></Card>
        </Col>
      </Row>
    </>
  );
}
