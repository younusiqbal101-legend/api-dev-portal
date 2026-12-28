import { Alert, App, Button, Card, Col, Form, Input, Radio, Row, Spin, Table, Tag, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { PageHeader, StatusTag, fmtDate, DESC_COLUMNS_BESIDE_PANEL } from '../../components/common';

const KIND_LABEL: Record<string, string> = { QUOTA: 'Higher quota', CERT_RENEWAL: 'Certificate renewal' };
const STATUS_HELP: Record<string, string> = {
  OVERLAP: 'Old and new certificate both work – switch to the new one, then finish the renewal',
  FINISHING: 'Removing the old certificate',
  PROVISIONING: 'Registering the new certificate',
};

/** Quota increase and certificate renewal requests (role guide RG10 step 8). */
export default function ConsumerRequestsPage() {
  const nav = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['consumer-requests'], queryFn: api.consumerRequests.list });
  return (
    <>
      <PageHeader title="Quota & certificate requests" subtitle="Higher quotas (approved by the API's product owner) and partner certificate renewals (approved by Security)" />
      <Card>
        <Table size="small" rowKey="id" loading={isLoading} dataSource={data} onRow={(r) => ({ onClick: () => nav(`/consumer-requests/${r.id}`), style: { cursor: 'pointer' } })}
          locale={{ emptyText: 'No requests – start one from My Apps & Sandbox' }}
          columns={[
            { title: 'Request', dataIndex: 'kind', render: (k, r: any) => <Link to={`/consumer-requests/${r.id}`} onClick={(e) => e.stopPropagation()}>{KIND_LABEL[k] ?? k}</Link> },
            { title: 'App', dataIndex: 'app_name', responsive: ['sm'] },
            { title: 'Environment', dataIndex: 'environment', responsive: ['md'], render: (e) => <Tag>{e}</Tag> },
            { title: 'Details', responsive: ['lg'], render: (_, r: any) => (r.kind === 'QUOTA' ? `${r.requested_limit} / ${r.time_unit} on ${r.api_product}` : r.cert_subject) },
            { title: 'Requested by', dataIndex: 'requester_name', responsive: ['md'] },
            { title: 'Status', dataIndex: 'status', render: (s, r: any) => <><StatusTag status={s} />{r.awaiting_me && <Tag color="gold">your approval</Tag>}</> },
            { title: 'Created', dataIndex: 'created_at', responsive: ['sm'], render: fmtDate },
          ]} />
      </Card>
    </>
  );
}

export function ConsumerRequestDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { hasRole } = useAuth();
  const { data: r, isLoading } = useQuery({
    queryKey: ['consumer-request', id],
    queryFn: () => api.consumerRequests.get(id!),
    refetchInterval: (q) => (['PROVISIONING', 'FINISHING'].includes(q.state.data?.status) ? 3000 : false),
  });
  if (isLoading || !r) return <Spin />;
  const refresh = () => qc.invalidateQueries({ queryKey: ['consumer-request', id] });
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      message.success(ok);
      refresh();
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  return (
    <>
      <PageHeader title={<>{KIND_LABEL[r.kind]}: {r.app_name} <StatusTag status={r.status} /></>} subtitle={`Requested by ${r.requester_name} on ${fmtDate(r.created_at)}`}
        extra={<>
          {r.can_finish && <Button type="primary" onClick={() => act(() => api.consumerRequests.finish(r.id), 'Removing the old certificate')}>Finish renewal</Button>}
          {r.status === 'FAILED' && r.kind === 'CERT_RENEWAL' && hasRole('SECURITY') && <Button danger onClick={() => act(() => api.consumerRequests.retry(r.id), 'Retrying')}>Retry</Button>}
        </>} />
      <Flex vertical gap={16}>{STATUS_HELP[r.status] && <Alert showIcon type={r.status === 'OVERLAP' ? 'warning' : 'info'} message={STATUS_HELP[r.status]} />}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <Card title="Request">
            <Descriptions bordered size="small" column={DESC_COLUMNS_BESIDE_PANEL}>
              <Descriptions.Item label="App">{r.app_name}</Descriptions.Item>
              <Descriptions.Item label="Environment">{r.environment}</Descriptions.Item>
              {r.kind === 'QUOTA' && (
                <>
                  <Descriptions.Item label="API product">{r.api_product}</Descriptions.Item>
                  <Descriptions.Item label="Requested quota">{r.requested_limit} requests per {r.time_unit}</Descriptions.Item>
                  <Descriptions.Item label="Expected volume" span="filled">{r.expected_volume}</Descriptions.Item>
                  <Descriptions.Item label="Justification" span="filled">{r.justification}</Descriptions.Item>
                  <Descriptions.Item label="Approver" span="filled">{r.approver_name ?? 'Any product owner'}</Descriptions.Item>
                </>
              )}
              {r.kind === 'CERT_RENEWAL' && (
                <>
                  <Descriptions.Item label="New certificate" span="filled">{r.cert_subject}<br /><code>{r.cert_fingerprint}</code><br />expires {fmtDate(r.cert_not_after)}</Descriptions.Item>
                  <Descriptions.Item label="Replaces" span="filled"><code>{r.old_fingerprint}</code></Descriptions.Item>
                </>
              )}
              {r.decided_by_name && <Descriptions.Item label="Decided by" span="filled">{r.decided_by_name}, {fmtDate(r.decided_at)}{r.comments && <> – {r.comments}</>}</Descriptions.Item>}
            </Descriptions>
            {r.kind === 'QUOTA' && r.status === 'APPROVED' && (
              <Alert showIcon type="info" style={{ marginTop: 12 }} message="Approved. The API team applies the new limit (API product / development request); the consumer is told when it is live." />
            )}
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          {r.can_decide && (
            <Card title={r.kind === 'QUOTA' ? 'Your approval: product owner' : 'Your approval: Security'} style={{ marginBottom: 16 }}>
              <Flex vertical gap={12}>{r.kind === 'CERT_RENEWAL' && !r.renewal_enabled && (
                <Alert showIcon type="warning"
                  message="Renewal cannot be approved yet"
                  description={<>The platform shared flow <code>sf-mtls-cert-binding-v1</code> that accepts both certificates during the overlap must be deployed first (then <code>APIGEE_CERT_BINDING_MULTI=true</code>). You can still reject.</>} />
              )}
              {r.kind === 'CERT_RENEWAL' && (
                <Alert showIcon type="info" message="Check: leaf certificate, subject matches the organisation and app, reasonable validity, key size, SHA-256 fingerprint." />
              )}
              <Form layout="vertical" initialValues={{ decision: r.kind === 'CERT_RENEWAL' && !r.renewal_enabled ? 'REJECTED' : 'APPROVED' }}
                onFinish={(v) => act(() => api.consumerRequests.review(r.id, v.decision, v.comments), 'Decision recorded')}>
                <Form.Item name="decision">
                  <Radio.Group options={[{ value: 'APPROVED', label: 'Approve', disabled: r.kind === 'CERT_RENEWAL' && !r.renewal_enabled }, { value: 'REJECTED', label: 'Reject' }]} />
                </Form.Item>
                <Form.Item name="comments" label="Comments" dependencies={['decision']}
                  rules={[({ getFieldValue }) => ({ required: getFieldValue('decision') === 'REJECTED', message: 'Give the reason for rejecting' })]}>
                  <Input.TextArea rows={3} />
                </Form.Item>
                <Button type="primary" htmlType="submit" block>Submit</Button>
              </Form></Flex>
            </Card>
          )}
          {r.kind === 'CERT_RENEWAL' && <Card title="Automation" size="small"><ProvisioningTimeline run={r.provisioning} /></Card>}
          <div style={{ marginTop: 16 }}><Link to="/consumer-requests">All requests</Link></div>
        </Col>
      </Row></Flex>
    </>
  );
}
