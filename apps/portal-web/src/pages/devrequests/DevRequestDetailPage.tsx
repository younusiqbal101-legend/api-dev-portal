import { App, Button, Card, Checkbox, Col, Form, Input, List, Radio, Row, Spin, Table, Tabs, Tag, Typography, Flex } from 'antd';
import { Descriptions, LinkButton } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ConfluencePages from '../../components/ConfluencePages';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { ConsumerTypeTag, PageHeader, StatusTag, fmtDate, DESC_COLUMNS_BESIDE_PANEL } from '../../components/common';
import { ResponseText } from './targetResponse';
import { settingsText } from '../security/sqliCommon';

/** Development governance checklist the reviewer must confirm (docs/05-development-guidelines.md §8). */
const CHECKLIST = [
  { key: 'namingConventions', label: 'Proxy, product, app and KVM names follow naming conventions' },
  { key: 'securityMatchesConsumer', label: 'Authentication matches consumer type (mTLS + OAuth CC for external/partner)' },
  { key: 'trafficLimits', label: 'Quota and spike arrest fit backend capacity – traffic framework (F4) with tier, proxy and resource limits where the authentication allows it' },
  { key: 'resourceTargets', label: 'Every resource has the right target endpoint (target server + path); each new target server is correct' },
  { key: 'targetResponse', label: 'Backend response rules (format, success codes, error object or status field, error fields) match what each backend really answers' },
  { key: 'noSecretsInPlainText', label: 'No secrets in plain text; secret KVM entries marked secret' },
  { key: 'targetTls', label: 'Southbound TLS enabled; timeouts configured' },
  { key: 'sharedFlowsApproved', label: 'Shared flows are approved platform flows or justified new flows' },
  { key: 'patternsReused', label: 'No hand-written equivalent of a catalogue pattern (backend auth, cache, idempotency – see the pattern hints)' },
];

/** F4 limit as text: "1000 / 1 minute · 20ps" */
const limitText = (l?: { quota?: { limit: number; interval?: number; timeUnit: string }; spike?: string }) =>
  [l?.quota ? `${l.quota.limit} / ${l.quota.interval ?? 1} ${l.quota.timeUnit}` : '', l?.spike ?? ''].filter(Boolean).join(' · ');

export default function DevRequestDetailPage() {
  const { id } = useParams();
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
        subtitle={<>Design <Link to={`/designs/${r.design_id}`}>{r.design_title} v{r.design_version}</Link> · developer {r.assignee_name}{r.design.confluence?.url && <> · <a href={r.design.confluence.url} target="_blank" rel="noreferrer">Design pages in Confluence</a></>}</>}
        extra={
          <>
            {isAssignee && ['ASSIGNED', 'IN_PROGRESS', 'CHANGES_REQUESTED'].includes(r.status) && <LinkButton type="primary" to={`/dev-requests/${r.id}/edit`}>Open development form</LinkButton>}
            {r.status === 'FAILED' && (isAssignee || hasRole('REVIEWER')) && (
              <Button danger onClick={async () => { await api.devRequests.retry(r.id); qc.invalidateQueries({ queryKey: ['dev-request', id] }); }}>Retry provisioning</Button>
            )}
          </>
        }
      />
      <Row gutter={[16, 16]}>
        <Col xs={24} xxl={16}>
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
                      {c.frameworks?.traffic ? (
                        <>
                          <Descriptions.Item label="Traffic">Framework (F4){c.traffic?.tier ? <> · tier <Tag>{c.traffic.tier}</Tag></> : null}</Descriptions.Item>
                          <Descriptions.Item label="Product quota">{c.traffic?.quota?.limit} / {c.traffic?.quota?.interval} {c.traffic?.quota?.timeUnit}{c.traffic?.productSpike ? ` · ${c.traffic.productSpike}` : ''}</Descriptions.Item>
                          <Descriptions.Item label="Proxy default (per consumer)">{limitText(c.traffic?.proxyLimits?.default) || '–'}</Descriptions.Item>
                          <Descriptions.Item label="Proxy ceiling">{limitText(c.traffic?.proxyLimits?.ceiling) || '–'}</Descriptions.Item>
                          <Descriptions.Item label="Backend protection">{c.traffic?.spikeArrest}</Descriptions.Item>
                        </>
                      ) : (
                        <>
                          <Descriptions.Item label="Spike arrest">{c.traffic?.spikeArrest}</Descriptions.Item>
                          <Descriptions.Item label="Quota">{c.traffic?.quota?.limit} / {c.traffic?.quota?.interval} {c.traffic?.quota?.timeUnit}</Descriptions.Item>
                        </>
                      )}
                      <Descriptions.Item label="IP allowlist">{c.ipAllowlist?.enabled ? c.ipAllowlist.cidrs?.join(', ') : 'off'}</Descriptions.Item>
                      <Descriptions.Item label="CORS">{c.cors?.enabled ? c.cors.allowOrigins?.join(', ') : 'off'}</Descriptions.Item>
                      <Descriptions.Item label="SQL injection protection" span="filled">
                        {!c.sqlInjection?.mode || c.sqlInjection.mode === 'OFF' ? 'off' : c.sqlInjection.mode === 'GENERAL' ? 'general settings'
                          : <>{settingsText(c.sqlInjection)} · {c.sqlInjection.action === 'MONITOR' ? 'monitor only' : 'block'}{c.sqlInjection.excludePatterns?.length ? ` · without ${c.sqlInjection.excludePatterns.join(', ')}` : ''}</>}
                      </Descriptions.Item>
                      <Descriptions.Item label="Default target" span="filled">{c.target?.serverName} → {c.target?.host}:{c.target?.port}{c.target?.basePath} ({c.target?.backendAuth})</Descriptions.Item>
                      {(c.targetServers ?? []).length > 0 && (
                        <Descriptions.Item label="Other target servers" span="filled">{c.targetServers.map((t: any) => `${t.serverName} → ${t.host}:${t.port ?? 443}${t.isNew === false ? ' (existing)' : ''}`).join(' · ')}</Descriptions.Item>
                      )}
                      <Descriptions.Item label="Backend response" span="filled">
                        <ResponseText value={c.target?.response} />
                        {(c.targetServers ?? []).filter((t: any) => t.response).map((t: any) => <div key={t.serverName}><b>{t.serverName}</b>: <ResponseText value={t.response} /></div>)}
                      </Descriptions.Item>
                      <Descriptions.Item label="KVMs" span="filled">{c.kvms?.map((k: any) => k.name).join(', ') || '–'}</Descriptions.Item>
                      <Descriptions.Item label="Shared flows" span="filled">
                        pre: {c.sharedFlows?.preFlow?.join(', ') || '–'} · post: {c.sharedFlows?.postFlow?.join(', ') || '–'} · target pre: {c.sharedFlows?.targetPreFlow?.join(', ') || '–'} · target post: {c.sharedFlows?.targetPostFlow?.join(', ') || '–'} · new: {c.sharedFlows?.newSharedFlows?.map((s: any) => s.name).join(', ') || '–'}
                      </Descriptions.Item>
                      <Descriptions.Item label="Consumers" span="filled">{c.consumers?.map((x: any) => `${x.consumerName} (${x.kind} app ${x.appName})`).join('; ')}</Descriptions.Item>
                      <Descriptions.Item label="Product" span="filled">{c.product?.name}</Descriptions.Item>
                      <Descriptions.Item label="Resources" span="filled">{c.resources?.filter((x: any) => x.enabled !== false).map((x: any) => `${x.verb} ${x.path}`).join(' · ')}</Descriptions.Item>
                    </Descriptions>
                  )}
                  {r.config && (
                    <Table size="small" style={{ marginTop: 16 }} pagination={false} rowKey="operationId" title={() => <b>Target endpoint and limits per resource</b>}
                      dataSource={(c.resources ?? []).filter((x: any) => x.enabled !== false)}
                      columns={[
                        { title: 'Resource', onCell: () => ({ style: { overflowWrap: 'anywhere' as const } }), render: (_: unknown, x: any) => <><Tag style={{ marginInlineEnd: 4 }}>{x.verb}</Tag><code>{x.path}</code></> },
                        { title: 'TargetEndpoint', dataIndex: 'operationId', responsive: ['md'] },
                        { title: 'Target server + path', render: (_: unknown, x: any) => (x.target ? <code className="code-wrap">{x.target.serverName}<wbr />{x.target.path}</code> : <Typography.Text type="secondary">default: {c.target?.serverName}{c.target?.basePath}</Typography.Text>) },
                        { title: 'Response rules', responsive: ['md'], render: (_: unknown, x: any) => (x.target?.response ? <ResponseText value={x.target.response} /> : <Typography.Text type="secondary">of the target server</Typography.Text>) },
                        { title: 'Timeouts (ms)', responsive: ['lg'], render: (_: unknown, x: any) => `${x.target?.connectTimeoutMs ?? c.target?.connectTimeoutMs} / ${x.target?.ioTimeoutMs ?? c.target?.ioTimeoutMs}` },
                        ...(c.frameworks?.traffic
                          ? [
                              { title: 'Resource default (F4)', responsive: ['lg'] as ('lg')[], render: (_: unknown, x: any) => limitText(x.limits?.default) || '–' },
                              { title: 'Ceiling', responsive: ['lg'] as ('lg')[], render: (_: unknown, x: any) => limitText(x.limits?.ceiling) || '–' },
                            ]
                          : [{ title: 'Quota override', responsive: ['lg'] as ('lg')[], render: (_: unknown, x: any) => (x.quotaOverride ? `${x.quotaOverride.limit} / ${x.quotaOverride.interval} ${x.quotaOverride.timeUnit}` : '–') }]),
                      ]} />
                  )}
                </Card>
              ) },
              { key: 'prov', label: 'Provisioning', children: <Card><ProvisioningTimeline run={r.provisioning} /></Card> },
              { key: 'confluence', label: 'Confluence pages', children: (
                <Flex vertical gap="middle">
                  <Card title="Design pages: what was agreed"><ConfluencePages designId={r.design_id} area="DESIGN" tree={r.design.confluence} canPublish={false} /></Card>
                  <Card title="Developer pages: what was built">
                    <ConfluencePages designId={r.design_id} area="DEVELOPER" tree={r.design.confluence_dev} canPublish={isAssignee || hasRole('ADMIN')}
                      blocked={r.status === 'DEPLOYED_DEV' ? undefined : 'Possible once the API is deployed to development.'} />
                  </Card>
                </Flex>
              ) },
              { key: 'json', label: 'Raw JSON', children: <Card><pre style={{ fontSize: 12, overflowX: 'auto' }}>{JSON.stringify(r.config, null, 2)}</pre></Card> },
            ]}
          />
        </Col>
        <Col xs={24} xxl={8}>
          <Flex vertical gap={16}>{hasRole('REVIEWER') && r.status === 'SUBMITTED' && !isAssignee && (
            <Card title="Development review">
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
          </Card></Flex>
        </Col>
      </Row>
    </>
  );
}
