import { Alert, App, Badge, Button, Card, Col, Drawer, Form, Input, Modal, Radio, Row, Space, Statistic, Table, Tabs, Tag, theme, Typography, Upload } from 'antd';
import { Descriptions } from '../../components/ui';
import { UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import SwaggerUI from 'swagger-ui-react';
import 'swagger-ui-react/swagger-ui.css';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import SpecEditor from '../../components/SpecEditor';
import { AudienceTag, ConsumerTypeTag, LintReportView, PageHeader, StatusTag, fmtDate, DESC_COLUMNS_WIDE } from '../../components/common';

const audienceField = (
  <Form.Item name="audience" label="Who may see this API on the developer portal?" rules={[{ required: true, message: 'Choose the audience' }]}>
    <Radio.Group style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
      options={[
        { value: 'INTERNAL', label: 'Internal developers only' },
        { value: 'PUBLIC', label: 'Public developers (external consumers) – staff see it too' },
        { value: 'BOTH', label: 'Both internal and public developers' },
      ]} />
  </Form.Item>
);

/**
 * API Publishing: designers request publishing of an API spec to the developer portal (API Catalog) for an audience –
 * an approved design, or an uploaded YAML (API-first or a modified spec). A PUBLISHER approves before it goes live.
 */
export default function PublishingPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { user, hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const isDesigner = hasRole('DESIGNER');
  const isPublisher = hasRole('PUBLISHER');
  const candidates = useQuery({ queryKey: ['pub-candidates'], queryFn: api.publications.candidates });
  const requests = useQuery({ queryKey: ['pub-requests'], queryFn: () => api.publications.list() });
  const [requestFor, setRequestFor] = useState<any>();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [yaml, setYaml] = useState('');
  const [violations, setViolations] = useState<any>();
  const [busy, setBusy] = useState(false);
  const openId = params.get('request');
  const detail = useQuery({ queryKey: ['pub', openId], queryFn: () => api.publications.get(openId!), enabled: !!openId });
  const pendingCount = (requests.data ?? []).filter((r) => r.status === 'PENDING').length;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['pub-candidates'] });
    qc.invalidateQueries({ queryKey: ['pub-requests'] });
    qc.invalidateQueries({ queryKey: ['pub'] });
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(ok);
      refresh();
      return true;
    } catch (e) {
      const b = errorBody(e);
      if (b.code === 'GOVERNANCE_VIOLATION') setViolations(b.details);
      message.error(b.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const { token } = theme.useToken();
  const cand = candidates.data ?? [];
  const devState = (r: any) =>
    r.development_completed ? <Tag color="green">Completed (deployed)</Tag> : r.development_status ? <StatusTag status={r.development_status} /> : <Tag>Not started</Tag>;

  return (
    <>
      <PageHeader
        title="API Publishing"
        subtitle="Publish API specifications to the developer portal for internal and/or public developers. A publisher approves every publication."
        extra={isDesigner && <Button type="primary" icon={<UploadOutlined />} onClick={() => { setYaml(''); setViolations(undefined); setUploadOpen(true); }}>Upload YAML and publish</Button>}
      />
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        {[
          { label: 'Approved designs', value: cand.length },
          { label: 'Development completed', value: cand.filter((r) => r.development_completed).length },
          { label: 'Published', value: cand.filter((r) => r.live_id).length, ok: true },
          { label: 'Waiting for publisher', value: pendingCount, warn: pendingCount > 0 },
        ].map((t) => (
          <Col xs={12} lg={6} key={t.label}>
            <Card size="small" style={{ height: '100%' }}>
              <Statistic title={t.label} value={t.value} loading={candidates.isLoading}
                valueStyle={t.warn ? { color: token.colorWarningText } : t.ok && t.value > 0 ? { color: token.colorSuccessText } : undefined} />
            </Card>
          </Col>
        ))}
      </Row>
      <Tabs
        defaultActiveKey={isPublisher && !isDesigner ? 'requests' : 'ready'}
        items={[
          {
            key: 'ready',
            label: 'APIs ready to publish',
            children: (
              <Card>
                <Typography.Paragraph type="secondary">Approved API designs. APIs whose development is completed are listed first.</Typography.Paragraph>
                <Table size="small" rowKey="id" loading={candidates.isLoading} dataSource={candidates.data} pagination={{ pageSize: 20 }}
                  columns={[
                    { title: 'API', render: (_, r) => <Link className="cell-title" to={`/designs/${r.id}`}>{r.title}</Link> },
                    { title: 'Version', dataIndex: 'version', responsive: ['sm'], render: (v) => <Tag>v{v}</Tag> },
                    { title: 'Consumer type', dataIndex: 'consumer_type', responsive: ['lg'], render: (t) => <ConsumerTypeTag type={t} /> },
                    { title: 'Development', responsive: ['md'], render: (_, r) => devState(r) },
                    { title: 'Published', responsive: ['sm'], render: (_, r) => (r.live_id ? <Space size={4} wrap><AudienceTag audience={r.live_audience} /><small>v{r.live_version}</small></Space> : <Tag>Not published</Tag>) },
                    { title: 'Request', responsive: ['lg'], render: (_, r) => (r.pending_id ? <a onClick={() => setParams({ request: r.pending_id })}><Tag color="gold">Waiting for publisher</Tag></a> : '–') },
                    ...(isDesigner
                      ? [{ title: '', render: (_: unknown, r: any) => <Button size="small" disabled={!!r.pending_id} title={r.live_id ? 'Republish this API' : 'Request publishing'} onClick={() => setRequestFor(r)}>{r.live_id ? 'Republish' : 'Request'}</Button> }]
                      : []),
                  ]} />
              </Card>
            ),
          },
          {
            key: 'requests',
            label: <Badge count={pendingCount} offset={[12, 0]} size="small">Publishing requests</Badge>,
            children: (
              <Card>
                <Table size="small" rowKey="id" loading={requests.isLoading} dataSource={requests.data} pagination={{ pageSize: 20 }}
                  onRow={(r) => ({ onClick: () => setParams({ request: r.id }), style: { cursor: 'pointer' } })}
                  columns={[
                    { title: 'API', render: (_, r) => <span className="cell-title">{r.title} <Tag>v{r.version}</Tag></span> },
                    { title: 'Source', dataIndex: 'source', responsive: ['md'], render: (s) => (s === 'UPLOAD' ? <Tag color="blue">Uploaded YAML</Tag> : <Tag>From design</Tag>) },
                    { title: 'Audience', dataIndex: 'audience', responsive: ['sm'], render: (a) => <AudienceTag audience={a} /> },
                    { title: 'Requested by', responsive: ['md'], render: (_, r) => <>{r.requested_by_name}<br /><small>{fmtDate(r.created_at)}</small></> },
                    { title: 'Status', dataIndex: 'status', render: (s) => (s === 'PENDING' ? <Tag color="gold">WAITING FOR PUBLISHER</Tag> : <StatusTag status={s} />) },
                    { title: 'Decision', responsive: ['lg'], render: (_, r) => (r.reviewed_by_name ? <>{r.reviewed_by_name}<br /><small>{fmtDate(r.reviewed_at)}</small></> : '–') },
                  ]} />
              </Card>
            ),
          },
        ]}
      />

      {/* designer: publish an approved design */}
      <Modal title={`Request publishing: ${requestFor?.title ?? ''} v${requestFor?.version ?? ''}`} open={!!requestFor} onCancel={() => setRequestFor(undefined)} footer={null} destroyOnHidden>
        <Form layout="vertical" initialValues={{ audience: requestFor?.live_audience }}
          onFinish={async (v) => (await run(() => api.publications.fromDesign(requestFor.id, v.audience, v.notes), 'Request sent to the publisher')) && setRequestFor(undefined)}>
          <Alert showIcon type="info" style={{ marginBottom: 16 }} message="The specification is checked against the API design guidelines again, then a publisher approves it before it appears on the developer portal." />
          {audienceField}
          <Form.Item name="notes" label="Notes for the publisher"><Input.TextArea rows={3} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Send for approval</Button>
        </Form>
      </Modal>

      {/* designer: upload a YAML (API-first, or a modified spec) */}
      <Modal title="Upload YAML and publish" width={900} open={uploadOpen} onCancel={() => setUploadOpen(false)} footer={null} destroyOnHidden>
        <Form layout="vertical"
          onFinish={async (v) => {
            if (!yaml.trim()) return message.error('Paste or load the OpenAPI YAML first');
            setViolations(undefined);
            if (await run(() => api.publications.upload(yaml, v.audience, v.notes), 'Specification passed the guidelines – request sent to the publisher')) setUploadOpen(false);
          }}>
          <Typography.Paragraph type="secondary">
            Use this for an API-first specification (before any development), or to publish a modified specification of an API that is already
            published (same API name and major version – it replaces the published one after approval). The YAML must pass the API design guidelines.
          </Typography.Paragraph>
          <Upload accept=".yaml,.yml,.json" showUploadList={false} beforeUpload={(f) => { f.text().then(setYaml); return false; }}>
            <Button icon={<UploadOutlined />} style={{ marginBottom: 8 }}>Load file</Button>
          </Upload>
          <SpecEditor value={yaml} onChange={setYaml} height="40vh" />
          {violations && <Card size="small" title="The specification does not follow the API design guidelines – fix these and send again" style={{ marginTop: 12 }}><LintReportView report={violations} compact /></Card>}
          <div style={{ marginTop: 16 }}>{audienceField}</div>
          <Form.Item name="notes" label="Notes for the publisher (e.g. what changed)"><Input.TextArea rows={2} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Check and send for approval</Button>
        </Form>
      </Modal>

      {/* request details + publisher decision */}
      <Drawer width="min(900px, 100vw)" open={!!openId} onClose={() => setParams({})} title={detail.data ? <>{detail.data.title} <Tag>v{detail.data.version}</Tag></> : 'Publishing request'} destroyOnHidden>
        {detail.data && <RequestDetail p={detail.data} canDecide={isPublisher && detail.data.status === 'PENDING' && detail.data.requested_by !== user?.id} busy={busy}
          onDecide={(decision, comments) => run(() => api.publications.review(detail.data.id, decision, comments), decision === 'APPROVED' ? 'Approved – the API is on the developer portal' : 'Request rejected')} />}
      </Drawer>
    </>
  );
}

function RequestDetail({ p, canDecide, busy, onDecide }: { p: any; canDecide: boolean; busy: boolean; onDecide: (d: 'APPROVED' | 'REJECTED', c?: string) => Promise<boolean> }) {
  const [form] = Form.useForm();
  return (
    <>
      <Descriptions column={DESC_COLUMNS_WIDE} size="small" bordered>
        <Descriptions.Item label="Status">{p.status === 'PENDING' ? <Tag color="gold">WAITING FOR PUBLISHER</Tag> : <StatusTag status={p.status} />}</Descriptions.Item>
        <Descriptions.Item label="Audience"><AudienceTag audience={p.audience} /></Descriptions.Item>
        <Descriptions.Item label="API name">{p.api_name} ({p.major_version})</Descriptions.Item>
        <Descriptions.Item label="Source">{p.source === 'UPLOAD' ? 'Uploaded YAML' : <>From design {p.design_id && <Link to={`/designs/${p.design_id}`}>(open)</Link>}</>}</Descriptions.Item>
        <Descriptions.Item label="Consumer type"><ConsumerTypeTag type={p.consumer_type} /></Descriptions.Item>
        <Descriptions.Item label="Requested">{p.requested_by_name} · {fmtDate(p.created_at)}</Descriptions.Item>
        <Descriptions.Item label="Notes" span="filled">{p.request_notes ?? '–'}</Descriptions.Item>
        {p.reviewed_by_name && <Descriptions.Item label="Decision" span="filled">{p.reviewed_by_name} · {fmtDate(p.reviewed_at)}{p.review_comments ? ` – ${p.review_comments}` : ''}</Descriptions.Item>}
      </Descriptions>

      {canDecide && (
        <Card size="small" title="Publisher decision" style={{ marginTop: 16 }}>
          <Form form={form} layout="vertical">
            <Form.Item name="comments" label="Comment (required to reject)"><Input.TextArea rows={2} /></Form.Item>
            <Space>
              <Button type="primary" loading={busy} onClick={() => onDecide('APPROVED', form.getFieldValue('comments'))}>Approve and publish</Button>
              <Button danger loading={busy} onClick={() => onDecide('REJECTED', form.getFieldValue('comments'))}>Reject</Button>
            </Space>
          </Form>
        </Card>
      )}

      <Tabs style={{ marginTop: 16 }}
        items={[
          { key: 'spec', label: 'Specification', children: <SwaggerUI spec={p.spec_json} supportedSubmitMethods={[]} /> },
          { key: 'lint', label: 'Guidelines check', children: <LintReportView report={p.lint_report} /> },
          { key: 'yaml', label: 'YAML', children: <SpecEditor value={p.spec_yaml} readOnly height="50vh" /> },
        ]} />
    </>
  );
}
