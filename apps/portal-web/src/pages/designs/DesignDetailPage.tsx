import { Alert, App, Button, Card, Checkbox, Col, DatePicker, Form, Input, List, Modal, Radio, Row, Select, Spin, Table, Tabs, Tag, Tooltip, Typography, Flex } from 'antd';
import { Descriptions, LinkButton } from '../../components/ui';
import { useScreen } from '../../layout/shellTheme';
import { CompatView } from '../../components/lifecycle/CompatView';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import SwaggerUI from 'swagger-ui-react';
import 'swagger-ui-react/swagger-ui.css';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import dayjs from 'dayjs';
import SpecEditor from '../../components/SpecEditor';
import JourneyView from '../../components/journey/JourneyView';
import DesignDataTab from '../data/DesignDataTab';
import { DATA_STAFF } from '../data/DataGovernancePage';
import { AudienceTag, ConsumerTypeTag, LintReportView, PageHeader, StatusTag, fmtDate, DESC_COLUMNS_BESIDE_PANEL } from '../../components/common';

const TARGET_LABEL = { DEV_PORTAL: 'Developer portal', CONFLUENCE: 'Confluence' } as const;

export default function DesignDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { message, modal } = App.useApp();
  const { user, hasRole } = useAuth();
  const { data: d, isLoading } = useQuery({ queryKey: ['design', id], queryFn: () => api.designs.get(id!) });
  const preview = useQuery({ queryKey: ['design-preview', id], queryFn: () => api.designs.confluencePreview(id!), enabled: !!d });
  const developers = useQuery({ queryKey: ['users', 'DEVELOPER'], queryFn: () => api.users.list('DEVELOPER'), enabled: hasRole('APPROVER') });
  const productOwners = useQuery({ queryKey: ['users', 'PRODUCT_OWNER'], queryFn: () => api.users.list('PRODUCT_OWNER'), enabled: hasRole('DESIGNER', 'APPROVER') });
  const [reviewOpen, setReviewOpen] = useState(false);
  // F1: the mandatory review checklist (every item confirmed to approve)
  const dgStandard = useQuery({ queryKey: ['design-gov-standard'], queryFn: api.designGov.standard, enabled: hasRole('APPROVER') && reviewOpen, staleTime: 300_000 });
  const checklist = dgStandard.data?.checklist.items ?? [];
  const [securityOpen, setSecurityOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const [deprecateOpen, setDeprecateOpen] = useState(false);
  const approvedApis = useQuery({ queryKey: ['designs', 'APPROVED'], queryFn: () => api.designs.list({ status: 'APPROVED' }), enabled: deprecateOpen });
  const [assignOpen, setAssignOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const { phone } = useScreen();
  if (isLoading || !d) return <Spin />;
  const isOwner = d.owner_id === user?.id;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['design', id] });
    qc.invalidateQueries({ queryKey: ['journey'] });
    qc.invalidateQueries({ queryKey: ['design-data', id] });
  };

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
  // developer portal: the live publication and/or a request waiting for a publisher
  const livePub = d.publications?.find((p) => p.status === 'APPROVED');
  const pendingPub = d.publications?.find((p) => p.status === 'PENDING');
  const portalBusy = !!livePub || !!pendingPub || published.includes('DEV_PORTAL');
  const canPublishMore = !portalBusy || !published.includes('CONFLUENCE');
  // product owner: the designer sets it until approval, a design reviewer at any time
  const canSetOwner = hasRole('APPROVER') || (isOwner && ['DRAFT', 'CHANGES_REQUESTED', 'SUBMITTED'].includes(d.status));
  const sec = d.security_review;
  const securityBlocksApproval = sec?.required && sec.status !== 'CLEARED';
  // F3: Data Governance reviews CONFIDENTIAL / RESTRICTED designs (per class policy) before approval
  const dr = d.data_review;
  const dataBlocksApproval = !!dr?.required && dr.status !== 'CLEARED';
  const blocksApproval = securityBlocksApproval || dataBlocksApproval;
  // lifecycle (RG01): the API's product owner or a design reviewer deprecates and retires it
  const canManageLifecycle = hasRole('APPROVER') || (hasRole('PRODUCT_OWNER') && d.product_owner_id === user?.id);
  const life = d.lifecycle;
  const retire = () =>
    modal.confirm({
      title: `Retire ${d.title} v${d.version}?`,
      content: life.activeConsumers
        ? `${life.activeConsumers} consumer app(s) still use it; they are told it is retired. It disappears from the API Catalog and onboarding.`
        : 'It disappears from the API Catalog and consumer onboarding.',
      okText: 'Retire',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const r = await api.designs.retire(d.id);
          refresh();
          modal.info({
            title: 'API retired',
            content: r.deployments.length
              ? <>Ask the release manager to undeploy it from Apigee (RG09): {r.deployments.map((x) => <Tag key={x.environment}>{x.proxy_name} @ {x.environment}</Tag>)}. Archive its Confluence pages.</>
              : 'Archive its Confluence pages if it has any.',
          });
        } catch (e) {
          message.error(errorBody(e).message);
        }
      },
    });
  const SEC_TAG = { PENDING: ['gold', 'Waiting for Security'], CLEARED: ['green', 'Cleared by Security'], CONCERNS: ['red', 'Security raised concerns'] } as const;
  const DATA_TAG = { PENDING: ['gold', 'Waiting for Data Governance'], CLEARED: ['green', 'Cleared by Data Governance'], CONCERNS: ['red', 'Data Governance raised concerns'] } as const;

  return (
    <>
      <PageHeader
        title={<>{d.title} <Tag>v{d.version}</Tag> <StatusTag status={d.status} /></>}
        subtitle={`${d.name} · owner ${d.owner_name}`}
        extra={
          <>
            {isOwner && ['DRAFT', 'CHANGES_REQUESTED'].includes(d.status) && (
              <>
                <LinkButton to={`/designs/${d.id}/edit`}>Edit YAML</LinkButton>
                <Tooltip title={!d.product_owner_id && 'Choose the product owner on the Overview tab first'}>
                  <Button type="primary" loading={busy} disabled={!d.product_owner_id} onClick={() => run(() => api.designs.submit(d.id), 'Submitted for review')}>Submit for review</Button>
                </Tooltip>
              </>
            )}
            {hasRole('SECURITY') && sec?.required && d.status === 'SUBMITTED' && !isOwner && (
              <Button type={sec.status === 'PENDING' ? 'primary' : 'default'} onClick={() => setSecurityOpen(true)}>Security review</Button>
            )}
            {hasRole('DATA') && dr?.required && d.status === 'SUBMITTED' && !isOwner && (
              <Button type={dr.status === 'PENDING' ? 'primary' : 'default'} onClick={() => setDataOpen(true)}>Data review</Button>
            )}
            {hasRole('APPROVER') && d.status === 'SUBMITTED' && !isOwner && <Button type="primary" onClick={() => setReviewOpen(true)}>Review design</Button>}
            {hasRole('APPROVER') && d.status === 'APPROVED' && <Button type="primary" onClick={() => setAssignOpen(true)}>Assign to developer</Button>}
            {canPublish && canPublishMore && <Button type="primary" onClick={() => setPublishOpen(true)}>Publish</Button>}
            {canManageLifecycle && d.status === 'APPROVED' && <Button danger onClick={() => setDeprecateOpen(true)}>Deprecate</Button>}
            {canManageLifecycle && d.status === 'DEPRECATED' && (
              <>
                <Button loading={busy} onClick={() => run(async () => message.info(`${(await api.designs.remindConsumers(d.id)).notifiedConsumers} consumer(s) reminded`), 'Reminder sent')}>Remind consumers</Button>
                <Button danger onClick={retire}>Retire</Button>
              </>
            )}
          </>
        }
      />
      <Row gutter={[16, 16]}>
        <Col xs={24} xxl={17}>
          <Tabs
            activeKey={params.get('tab') ?? 'overview'}
            onChange={(k) => { const p = new URLSearchParams(params); p.set('tab', k); setParams(p, { replace: true }); }}
            items={[
              { key: 'overview', label: 'Overview', children: (
                <Card>
                  <Descriptions column={DESC_COLUMNS_BESIDE_PANEL} size="small" bordered>
                    <Descriptions.Item label="Consumer type"><ConsumerTypeTag type={d.consumer_type} /></Descriptions.Item>
                    <Descriptions.Item label="Data classification">{d.data_classification}</Descriptions.Item>
                    <Descriptions.Item label="Domain">{d.domain}</Descriptions.Item>
                    <Descriptions.Item label="Updated">{fmtDate(d.updated_at)}</Descriptions.Item>
                    <Descriptions.Item label="Product owner" span={sec?.required ? 1 : 'filled'}>
                      {canSetOwner ? (
                        <Select style={{ minWidth: 220 }} placeholder="Choose the product owner" value={d.product_owner_id ?? undefined} loading={productOwners.isLoading}
                          options={productOwners.data?.filter((u) => u.active !== false).map((u) => ({ value: u.id, label: `${u.name}${u.team ? ` (${u.team})` : ''}` }))}
                          onChange={(v) => run(() => api.designs.setProductOwner(d.id, v), 'Product owner saved')} />
                      ) : (d.product_owner_name ?? <Tag>Not set</Tag>)}
                    </Descriptions.Item>
                    {sec?.required && (
                      <Descriptions.Item label="Security review">
                        {sec.status === 'NOT_REQUIRED' || d.status === 'DRAFT' ? <Tag>Needed after submit</Tag> : <Tag color={SEC_TAG[sec.status as keyof typeof SEC_TAG][0]}>{SEC_TAG[sec.status as keyof typeof SEC_TAG][1]}</Tag>}
                        {sec.review && <small> {sec.review.reviewer_name}, {fmtDate(sec.review.created_at)}</small>}
                        {sec.review?.dpo_reference && <div><small>DPO agreement: {sec.review.dpo_reference}</small></div>}
                      </Descriptions.Item>
                    )}
                    {dr?.required && (
                      <Descriptions.Item label="Data review">
                        {d.status === 'DRAFT' || dr.status === 'NOT_REQUIRED' ? <Tag>Needed after submit</Tag> : <Tag color={DATA_TAG[dr.status][0]}>{DATA_TAG[dr.status][1]}</Tag>}
                        {dr.review && <small> {dr.review.reviewer_name}, {fmtDate(dr.review.created_at)}</small>}
                        {dr.review?.comments && dr.status === 'CONCERNS' && <div><small>{dr.review.comments}</small></div>}
                      </Descriptions.Item>
                    )}
                    <Descriptions.Item label="Description" span="filled">{d.description}</Descriptions.Item>
                    {d.compat?.baselineVersion && (
                      <Descriptions.Item label="Compatibility (F10)" span="filled">
                        <CompatView c={d.compat} compact />
                        <Link to={`/inventory?api=${d.id}`}>All versions, comparison and consumer impact</Link>
                      </Descriptions.Item>
                    )}
                    {['DEPRECATED', 'RETIRED'].includes(d.status) && (
                      <Descriptions.Item label={d.status === 'RETIRED' ? 'Retired' : 'Deprecated'} span="filled">
                        {d.status === 'RETIRED' ? <>Retired {fmtDate(d.retired_at ?? undefined)} · </> : <>Switched off on <b>{d.sunset_date}</b> · </>}
                        {life.replacement ? <>replaced by <Link to={`/designs/${life.replacement.id}`}>{life.replacement.title} v{life.replacement.version}</Link> · </> : 'no replacement · '}
                        {life.activeConsumers} consumer app(s) still active
                        {d.deprecation_reason && <div>Reason: {d.deprecation_reason}</div>}
                      </Descriptions.Item>
                    )}
                    {d.status === 'APPROVED' && (
                      <Descriptions.Item label="Published to" span="filled">
                        {published.length ? published.map((t) => <Tag key={t} color="green">{TARGET_LABEL[t]}</Tag>) : !pendingPub && <Tag>Not published yet</Tag>}
                        {published.length > 0 && <small> {fmtDate(d.published_at ?? undefined)}</small>}
                        {livePub && <> · developer portal for <AudienceTag audience={livePub.audience} /> (v{livePub.version})</>}
                        {pendingPub && (
                          <div style={{ marginTop: 4 }}>
                            <Link to={`/publishing?request=${pendingPub.id}`}><Tag color="gold">Developer portal: waiting for publisher approval</Tag></Link>
                          </div>
                        )}
                      </Descriptions.Item>
                    )}
                  </Descriptions>
                  <Typography.Title level={5} style={{ marginTop: 16 }}>Resources</Typography.Title>
                  <Table size="small" rowKey="operationId" pagination={false} dataSource={d.resources}
                    columns={[{ title: 'Method', dataIndex: 'verb', render: (v) => <Tag>{v}</Tag> }, { title: 'Path', dataIndex: 'path', onCell: () => ({ style: { overflowWrap: 'anywhere' } }), render: (p) => <code>{p}</code> },
                      { title: 'Operation', dataIndex: 'operationId', responsive: ['lg'] }, { title: 'Summary', dataIndex: 'summary', responsive: ['sm'], render: (t) => <span className="cell-title">{t}</span> }, { title: 'Scopes', dataIndex: 'scopes', responsive: ['md'], render: (s: string[]) => s.join(', ') }]} />
                </Card>
              ) },
              ...(hasRole('DESIGNER', 'APPROVER', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER')
                ? [{ key: 'journey', label: 'Journey', children: <Card><JourneyView designId={d.id} hideLink={`/designs/${d.id}`} /></Card> }] : []),
              ...(hasRole(...DATA_STAFF) ? [{ key: 'data', label: 'Data', children: <DesignDataTab designId={d.id} /> }] : []),
              { key: 'spec', label: 'Specification', children: <Card><SwaggerUI spec={d.spec_json} supportedSubmitMethods={[]} /></Card> },
              { key: 'yaml', label: 'YAML', children: <SpecEditor value={d.spec_yaml} readOnly /> },
              { key: 'lint', label: `Governance (${d.lint_report?.warnCount ?? 0} warnings)`, children: <Card><LintReportView report={d.lint_report} apiName={(isOwner || hasRole('ARCHITECT', 'SECURITY', 'DATA')) ? d.name : undefined} /></Card> },
              { key: 'confluence', label: 'Confluence pages', children: (
                <Card extra={d.confluence?.url && <a href={d.confluence.url} target="_blank" rel="noreferrer">Open in Confluence</a>}>
                  {!d.confluence && <Alert showIcon type="info" message="No Confluence pages yet. They are created when the approved API is published to Confluence. Below is a preview of what they will contain." />}
                  {d.confluence && (
                    <List size="small" header={`Published ${fmtDate(d.confluence.publishedAt)}`} dataSource={d.confluence.pages}
                      renderItem={(p) => <List.Item><a href={p.url} target="_blank" rel="noreferrer">{p.title}</a></List.Item>} />
                  )}
                  <Typography.Title level={5} style={{ marginTop: 16 }}>Preview (Northbound / Mediation per resource / Southbound)</Typography.Title>
                  <Tabs tabPosition={phone ? 'top' : 'left'} items={pages.map((p) => ({ key: p.key, label: p.title.split(' - ').pop(), children: <div className="confluence-preview" style={{ overflowX: 'auto' }} dangerouslySetInnerHTML={{ __html: p.body }} /> }))} />
                </Card>
              ) },
            ]}
          />
        </Col>
        <Col xs={24} xxl={7}>
          <Card title="Review history" size="small">
            <List size="small" dataSource={d.reviews} locale={{ emptyText: 'No reviews yet' }}
              renderItem={(r) => <List.Item><List.Item.Meta title={<><StatusTag status={r.decision} /> {r.reviewer_name}</>} description={<>{r.comments}{r.checklist && <div><small>Checklist v{r.checklist.version}: {r.checklist.items.length} item(s) confirmed</small></div>}<br /><small>{fmtDate(r.created_at)}</small></>} /></List.Item>} />
          </Card>
          <Card title="Development requests" size="small" style={{ marginTop: 16 }}>
            <List size="small" dataSource={d.devRequests} locale={{ emptyText: 'Not assigned yet' }}
              renderItem={(r) => <List.Item><Link to={`/dev-requests/${r.id}`}>{r.assignee_name}</Link> <StatusTag status={r.status} /></List.Item>} />
          </Card>
        </Col>
      </Row>

      <Modal title="Design governance review" open={reviewOpen} onCancel={() => setReviewOpen(false)} footer={null} destroyOnHidden>
        <Form layout="vertical"
          onFinish={async (v) => (await run(() => api.designs.review(d.id, v.decision, v.comments, v.checklist ?? []), 'Review recorded')) && setReviewOpen(false)}>
          {securityBlocksApproval && (
            <Alert showIcon type={sec.status === 'CONCERNS' ? 'error' : 'warning'} style={{ marginBottom: 12 }}
              message={sec.status === 'CONCERNS' ? 'Security raised concerns about this API' : 'Waiting for the security review'}
              description="Confidential, restricted and partner / external APIs need Security's review before they can be approved. You can still request changes or reject." />
          )}
          {dataBlocksApproval && (
            <Alert showIcon type={dr?.status === 'CONCERNS' ? 'error' : 'warning'} style={{ marginBottom: 12 }}
              message={dr?.status === 'CONCERNS' ? 'Data Governance raised concerns about this API' : 'Waiting for the data review'}
              description="The class policy (or a restricted field) needs Data Governance's review before approval. You can still request changes or reject." />
          )}
          <Form.Item name="decision" label="Decision" initialValue={blocksApproval ? 'CHANGES_REQUESTED' : 'APPROVED'}>
            <Radio.Group options={[{ value: 'APPROVED', label: 'Approve', disabled: blocksApproval }, { value: 'CHANGES_REQUESTED', label: 'Request changes' }, { value: 'REJECTED', label: 'Reject' }]} />
          </Form.Item>
          <Form.Item name="checklist" label="Review checklist (every item is needed to approve)" dependencies={['decision']}
            extra={<>Findings you accept for a while need a rule waiver – see <Link to="/design-governance?tab=waivers">Rule waivers</Link>.</>}
            rules={[({ getFieldValue }) => ({
              validator: (_r, v: string[] | undefined) =>
                getFieldValue('decision') !== 'APPROVED' || checklist.every((i) => v?.includes(i.id)) ? Promise.resolve() : Promise.reject(new Error('Confirm every item before approving')),
            })]}>
            <Checkbox.Group style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {checklist.map((i) => (
                <Checkbox key={i.id} value={i.id}>
                  <b>{i.label}</b> <Typography.Text type="secondary" style={{ fontSize: 12 }}>– {i.hint}</Typography.Text>
                </Checkbox>
              ))}
            </Checkbox.Group>
          </Form.Item>
          <Form.Item name="comments" label="Comments" dependencies={['decision']}
            rules={[({ getFieldValue }) => ({ required: getFieldValue('decision') !== 'APPROVED', message: 'Comments are required' })]}>
            <Input.TextArea rows={4} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Submit review</Button>
        </Form>
      </Modal>

      <Modal title={`Deprecate ${d.title} v${d.version}`} open={deprecateOpen} onCancel={() => setDeprecateOpen(false)} footer={null} destroyOnHidden>
        <Flex vertical gap={12}><Alert showIcon type="info"
          message={`Consumers get at least ${life.noticeMonths} months' notice (${life.noticeMonths === 6 ? 'partner / public API' : 'internal API'})`}
          description={`${life.activeConsumers} consumer app(s) use this API; their owners are notified now. The API stays in the catalog, marked deprecated, until you retire it.`} />
        <Form layout="vertical" initialValues={{ sunsetDate: dayjs(life.earliestSunset) }}
          onFinish={async (v) => {
            const ok = await run(
              async () => message.info(`${(await api.designs.deprecate(d.id, { sunsetDate: v.sunsetDate.format('YYYY-MM-DD'), replacementDesignId: v.replacementDesignId, reason: v.reason })).notifiedConsumers} consumer(s) notified`),
              'API deprecated',
            );
            if (ok) setDeprecateOpen(false);
          }}>
          <Form.Item name="sunsetDate" label="Sunset date (switched off on)" rules={[{ required: true }]}>
            <DatePicker disabledDate={(x) => x.isBefore(dayjs(life.earliestSunset), 'day')} format="DD MMM YYYY" />
          </Form.Item>
          <Form.Item name="replacementDesignId" label="Replacement API">
            <Select allowClear placeholder="No replacement" loading={approvedApis.isLoading}
              options={approvedApis.data?.filter((x) => x.id !== d.id).map((x) => ({ value: x.id, label: `${x.title} v${x.version}` }))} />
          </Form.Item>
          <Form.Item name="reason" label="Reason (sent to consumers)" rules={[{ required: true, min: 10 }]}>
            <Input.TextArea rows={3} placeholder="e.g. Replaced by v2 with cursor pagination and the new address model" />
          </Form.Item>
          <Button danger type="primary" htmlType="submit" loading={busy}>Deprecate and notify consumers</Button>
        </Form></Flex>
      </Modal>

      <Modal title="Security review" open={securityOpen} onCancel={() => setSecurityOpen(false)} footer={null} destroyOnHidden>
        <Flex vertical gap={12}><Alert showIcon type="info"
          message={`${d.data_classification ?? 'INTERNAL'} data · ${d.consumer_type} consumers`}
          description="Check the security scheme for the consumer type, least-privilege scopes, no personal data in paths or query strings, minimal data exposure, how the backend checks object ownership, and limits (maxLength, maxItems, pagination). The design reviewer decides approval." />
        <Form layout="vertical" initialValues={{ decision: 'SECURITY_OK' }}
          onFinish={async (v) => (await run(() => api.designs.securityReview(d.id, v), 'Security review recorded')) && setSecurityOpen(false)}>
          <Form.Item name="decision" label="Result">
            <Radio.Group options={[{ value: 'SECURITY_OK', label: 'Cleared' }, { value: 'SECURITY_CONCERNS', label: 'Concerns – needs changes' }]} />
          </Form.Item>
          {sec?.dpoRequired && (
            <Form.Item name="dpoReference" label="DPO agreement reference (restricted data)" dependencies={['decision']}
              rules={[({ getFieldValue }) => ({ required: getFieldValue('decision') === 'SECURITY_OK', message: 'Enter the reference of the DPO agreement' })]}>
              <Input placeholder="e.g. DPO-2026-014 or the ticket ID" />
            </Form.Item>
          )}
          <Form.Item name="comments" label="Comments" dependencies={['decision']}
            rules={[({ getFieldValue }) => ({ required: getFieldValue('decision') === 'SECURITY_CONCERNS', message: 'Describe the concerns' })]}>
            <Input.TextArea rows={4} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Record security review</Button>
        </Form></Flex>
      </Modal>

      <Modal title="Data review" open={dataOpen} onCancel={() => setDataOpen(false)} footer={null} destroyOnHidden width={640}>
        <Flex vertical gap={12}><Alert showIcon type="info"
          message={`${d.data_classification ?? 'INTERNAL'} data · ${d.consumer_type} consumers`}
          description="Check on the Data tab: every personal or sensitive field is marked (x-pii / x-data-term) and masked, nothing is classified above the API, the API returns only the data its purpose needs, restricted data is not cached, and the retention of the class fits. The design reviewer decides approval." />
        <Form layout="vertical" initialValues={{ decision: 'DATA_OK' }}
          onFinish={async (v) => (await run(() => api.designs.dataReview(d.id, v), 'Data review recorded')) && setDataOpen(false)}>
          <Form.Item name="decision" label="Result">
            <Radio.Group options={[{ value: 'DATA_OK', label: 'Cleared' }, { value: 'DATA_CONCERNS', label: 'Concerns – needs changes' }]} />
          </Form.Item>
          <Form.Item name="comments" label="Comments" dependencies={['decision']}
            rules={[({ getFieldValue }) => ({ required: getFieldValue('decision') === 'DATA_CONCERNS', message: 'Describe the concerns' })]}>
            <Input.TextArea rows={4} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Record data review</Button>
        </Form></Flex>
      </Modal>

      <Modal title="Publish API" open={publishOpen} onCancel={() => setPublishOpen(false)} footer={null} destroyOnHidden>
        <Form layout="vertical" initialValues={{ targets: portalBusy ? [] : ['DEV_PORTAL'] }}
          onFinish={async (v) => {
            const add = (v.targets as string[]).filter((t) => !published.includes(t as any));
            if (!add.length) return message.info('Already published there');
            const msg = [
              add.includes('DEV_PORTAL') && 'Developer portal: request sent to the publisher for approval',
              add.includes('CONFLUENCE') && 'Published to Confluence',
            ].filter(Boolean).join(' · ');
            if (await run(() => api.designs.publish(d.id, add, v.audience), msg)) setPublishOpen(false);
          }}>
          <Form.Item name="targets" label="Where do you want to publish this API?" rules={[{ required: true, message: 'Choose at least one' }]}>
            <Checkbox.Group style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              options={[
                { value: 'DEV_PORTAL', label: 'Developer portal – listed in the API Catalog with all details (needs approval by a publisher)', disabled: portalBusy },
                { value: 'CONFLUENCE', label: 'Confluence – create the Confluence pages (Northbound, Mediation per resource, Southbound)', disabled: published.includes('CONFLUENCE') },
              ]} />
          </Form.Item>
          {portalBusy && (
            <Alert showIcon type="info" style={{ marginBottom: 16 }}
              message={pendingPub ? 'A developer portal request is already waiting for a publisher.' : 'Already on the developer portal.'}
              description={<>To publish a changed specification or change the audience, use <Link to="/publishing">API Publishing</Link>.</>} />
          )}
          <Form.Item noStyle dependencies={['targets']}>
            {({ getFieldValue }) =>
              (getFieldValue('targets') ?? []).includes('DEV_PORTAL') && (
                <Form.Item name="audience" label="Who may see it on the developer portal?" rules={[{ required: true, message: 'Choose the audience' }]}>
                  <Radio.Group style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                    options={[
                      { value: 'INTERNAL', label: 'Internal developers only' },
                      { value: 'PUBLIC', label: 'Public developers (external consumers) – staff see it too' },
                      { value: 'BOTH', label: 'Both internal and public developers' },
                    ]} />
                </Form.Item>
              )
            }
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Publish</Button>
        </Form>
      </Modal>

      <Modal title="Assign development request" open={assignOpen} onCancel={() => setAssignOpen(false)} footer={null} destroyOnHidden>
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
