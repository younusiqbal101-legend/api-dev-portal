import { App, Button, Card, Checkbox, Col, Descriptions, Form, Input, List, Radio, Row, Spin, Tabs, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate, DESC_COLUMNS_BESIDE_PANEL } from '../../components/common';

/** Development governance checklist the reviewer must confirm (docs/05-development-guidelines.md §8). */
const CHECKLIST = [
  { key: 'namingConventions', label: 'Proxy, product, app and KVM names follow naming conventions' },
  { key: 'securityMatchesConsumer', label: 'Authentication matches consumer type (mTLS + OAuth CC for external/partner)' },
  { key: 'trafficLimits', label: 'Spike arrest and quota are appropriate for backend capacity' },
  { key: 'noSecretsInPlainText', label: 'No secrets in plain text; secret KVM entries marked secret' },
  { key: 'targetTls', label: 'Southbound TLS enabled; timeouts configured' },
  { key: 'sharedFlowsApproved', label: 'Shared flows are approved platform flows or justified new flows' },
  { key: 'patternsReused', label: 'No hand-written equivalent of a catalogue pattern (backend auth, cache, idempotency – see the pattern hints)' },
];

export default function DevRequestDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const { user, hasRole } = useAuth();
  const [busy, setBusy] = useState(false);
  const { data: r, isLoading } = useQuery({
    queryKey: ['dev-request', id],
    queryFn: () => api.devRequests.get(id!),
    refetchInterval: (q) => (q.state.data?.status === 'PROVISIONING' ? 3000 : false),
  });
  if (isLoading || !r) return <Spin />;
  const isAssignee = r.assignee_id === user?.id;
  const c = r.config ?? {};

  const review = async (v: { decision: string; comments?: string; checklist?: string[] }) => {
    setBusy(true);
    try {
      const checklist = Object.fromEntries(CHECKLIST.map((i) => [i.key, (v.checklist ?? []).includes(i.key)]));
      await api.devRequests.review(r.id, { decision: v.decision, comments: v.comments, checklist: v.decision === 'APPROVED' ? checklist : undefined });
      message.success(v.decision === 'APPROVED' ? 'Approved – provisioning started' : 'Changes requested');
      qc.invalidateQueries({ queryKey: ['dev-request', id] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={<>{c.proxyName ?? r.design_title} <StatusTag status={r.status} /></>}
        subtitle={<>Design <Link to={`/designs/${r.design_id}`}>{r.design_title} v{r.design_version}</Link> · developer {r.assignee_name}</>}
        extra={
          <>
            {isAssignee && ['ASSIGNED', 'IN_PROGRESS', 'CHANGES_REQUESTED'].includes(r.status) && <Button type="primary" onClick={() => nav(`/dev-requests/${r.id}/edit`)}>Open development form</Button>}
            {r.status === 'FAILED' && (isAssignee || hasRole('REVIEWER')) && (
              <Button danger onClick={async () => { await api.devRequests.retry(r.id); qc.invalidateQueries({ queryKey: ['dev-request', id] }); }}>Retry provisioning</Button>
            )}
          </>
        }
      />
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <Tabs
            items={[
              { key: 'summary', label: 'Configuration', children: (
                <Card>
                  {!r.config ? <Typography.Text type="secondary">The developer has not started yet. {r.notes && <>Notes: {r.notes}</>}</Typography.Text> : (
                    <Descriptions bordered size="small" column={DESC_COLUMNS_BESIDE_PANEL}>
                      <Descriptions.Item label="Proxy">{c.proxyName}</Descriptions.Item>
                      <Descriptions.Item label="Base path"><code>{c.basePath}</code></Descriptions.Item>
                      <Descriptions.Item label="Consumer type"><ConsumerTypeTag type={c.consumerType} /></Descriptions.Item>
                      <Descriptions.Item label="Auth">{c.security?.authType}{c.security?.mtlsRequired ? ' + mTLS' : ''}</Descriptions.Item>
                      <Descriptions.Item label="Security profile">{c.security?.profile ? <Link to="/security?tab=profiles"><Tag color="geekblue">{c.security.profile}</Tag></Link> : <Tag color="orange">none (own authentication)</Tag>}</Descriptions.Item>
                      <Descriptions.Item label="Spike arrest">{c.traffic?.spikeArrest}</Descriptions.Item>
                      <Descriptions.Item label="Quota">{c.traffic?.quota?.limit} / {c.traffic?.quota?.interval} {c.traffic?.quota?.timeUnit}</Descriptions.Item>
                      <Descriptions.Item label="IP allowlist">{c.ipAllowlist?.enabled ? c.ipAllowlist.cidrs?.join(', ') : 'off'}</Descriptions.Item>
                      <Descriptions.Item label="CORS">{c.cors?.enabled ? c.cors.allowOrigins?.join(', ') : 'off'}</Descriptions.Item>
                      <Descriptions.Item label="Target" span="filled">{c.target?.serverName} → {c.target?.host}:{c.target?.port}{c.target?.basePath} ({c.target?.backendAuth})</Descriptions.Item>
                      <Descriptions.Item label="KVMs" span="filled">{c.kvms?.map((k: any) => k.name).join(', ') || '–'}</Descriptions.Item>
                      <Descriptions.Item label="Shared flows" span="filled">
                        pre: {c.sharedFlows?.preFlow?.join(', ') || '–'} · post: {c.sharedFlows?.postFlow?.join(', ') || '–'} · target pre: {c.sharedFlows?.targetPreFlow?.join(', ') || '–'} · target post: {c.sharedFlows?.targetPostFlow?.join(', ') || '–'} · new: {c.sharedFlows?.newSharedFlows?.map((s: any) => s.name).join(', ') || '–'}
                      </Descriptions.Item>
                      <Descriptions.Item label="Consumers" span="filled">{c.consumers?.map((x: any) => `${x.consumerName} (${x.kind} app ${x.appName})`).join('; ')}</Descriptions.Item>
                      <Descriptions.Item label="Product" span="filled">{c.product?.name}</Descriptions.Item>
                      <Descriptions.Item label="Resources" span="filled">{c.resources?.filter((x: any) => x.enabled !== false).map((x: any) => `${x.verb} ${x.path}`).join(' · ')}</Descriptions.Item>
                    </Descriptions>
                  )}
                </Card>
              ) },
              { key: 'prov', label: 'Provisioning', children: <Card><ProvisioningTimeline run={r.provisioning} /></Card> },
              { key: 'json', label: 'Raw JSON', children: <Card><pre style={{ fontSize: 12 }}>{JSON.stringify(r.config, null, 2)}</pre></Card> },
            ]}
          />
        </Col>
        <Col xs={24} xl={8}>
          {hasRole('REVIEWER') && r.status === 'SUBMITTED' && !isAssignee && (
            <Card title="Development review" style={{ marginBottom: 16 }}>
              <Form layout="vertical" initialValues={{ decision: 'APPROVED' }} onFinish={review}>
                <Form.Item name="decision"><Radio.Group options={[{ value: 'APPROVED', label: 'Approve & provision' }, { value: 'CHANGES_REQUESTED', label: 'Request changes' }]} /></Form.Item>
                <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => getFieldValue('decision') === 'APPROVED' && (
                  <Form.Item name="checklist" label="Checklist" rules={[{ validator: (_, v) => (v?.length === CHECKLIST.length ? Promise.resolve() : Promise.reject(new Error('Confirm every item'))) }]}>
                    <Checkbox.Group style={{ display: 'flex', flexDirection: 'column', gap: 4 }} options={CHECKLIST.map((i) => ({ value: i.key, label: i.label }))} />
                  </Form.Item>
                )}</Form.Item>
                <Form.Item name="comments" label="Comments"><Input.TextArea rows={3} /></Form.Item>
                <Button type="primary" htmlType="submit" loading={busy} block>Submit review</Button>
              </Form>
            </Card>
          )}
          <Card title="Review history" size="small">
            <List size="small" dataSource={r.reviews} locale={{ emptyText: 'No reviews yet' }}
              renderItem={(x) => <List.Item><List.Item.Meta title={<><StatusTag status={x.decision} /> {x.reviewer_name}</>} description={<>{x.comments}<br /><small>{fmtDate(x.created_at)}</small></>} /></List.Item>} />
          </Card>
        </Col>
      </Row>
    </>
  );
}
