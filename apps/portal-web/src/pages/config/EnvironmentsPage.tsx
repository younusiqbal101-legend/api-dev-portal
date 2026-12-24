import { useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Input, InputNumber, Modal, Row, Select, Space, Switch, Table, Tag, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader, StatusTag, fmtDate } from '../../components/common';
import { EmptyState, ListSkeleton } from '../../components/feedback';
import type { CfgEnvironment } from '../../types';
import { CFG_OPERATORS, CFG_SECRET_OWNERS, CfgEnvPicker, useCfgStandard } from './configCommon';

function EditEnvironment({ env, onClose }: { env: CfgEnvironment; onClose: () => void }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const { data: std } = useCfgStandard();
  const [busy, setBusy] = useState(false);
  const canOps = hasRole(...CFG_OPERATORS);
  const canSec = hasRole(...CFG_SECRET_OWNERS);
  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await api.config.saveEnvironment(env.name, {
        stage: v.stage, region: v.region?.trim() || null, ownerTeam: v.ownerTeam?.trim() || null, description: v.description?.trim() || null,
        driftCheckEnabled: v.driftCheckEnabled, secretMaxAgeDays: v.secretMaxAgeDays, version: env.settings.version,
      });
      message.success(`${env.name} saved`);
      qc.invalidateQueries({ queryKey: ['cfg-environments'] });
      onClose();
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title={`Environment ${env.name}`} onCancel={onClose} onOk={save} okText="Save" confirmLoading={busy} destroyOnClose>
      <Form form={form} layout="vertical" initialValues={env.settings}>
        <Form.Item name="stage" label="Stage" rules={[{ required: true }]}><Select disabled={!canOps} options={(std?.stages ?? []).map((s) => ({ value: s, label: s }))} /></Form.Item>
        <Form.Item name="region" label="Region" extra="Where the environment's runtime runs, e.g. europe-west1 (data residency)."><Input disabled={!canOps} /></Form.Item>
        <Form.Item name="ownerTeam" label="Owner team"><Input disabled={!canOps} /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea rows={2} disabled={!canOps} /></Form.Item>
        <Form.Item name="driftCheckEnabled" label="Daily drift check" valuePropName="checked"><Switch disabled={!canOps} /></Form.Item>
        <Form.Item name="secretMaxAgeDays" label="Secret rotation policy (days)" extra="Set by Security. Secret versions older than this are reported by the drift check." rules={[{ required: true }]}>
          <InputNumber min={1} max={3650} disabled={!canSec} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** F7: the environment matrix. */
export default function EnvironmentsPage() {
  const { hasRole } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ['cfg-environments'], queryFn: api.config.environments });
  const [edit, setEdit] = useState<CfgEnvironment | null>(null);
  const canEdit = hasRole(...CFG_OPERATORS, ...CFG_SECRET_OWNERS);
  return (
    <>
      <PageHeader title="Environments"
        subtitle="F7: everything that differs between environments lives as configuration in git, one folder per environment. Secrets only as Secret Manager references; the drift check compares git with what is live." />
      {isLoading || !data ? <ListSkeleton rows={4} /> : (
        <Flex vertical gap={12}>
          {data.some((e) => e.envGroupsError) && <Alert type="warning" showIcon message={`Environment groups not readable: ${data.find((e) => e.envGroupsError)?.envGroupsError}`} />}
          {/* One card per environment: a handful of environments read better as cards than as a ten-column table */}
          <Row gutter={[16, 16]}>
            {data.map((e) => (
              <Col key={e.name} xs={24} xxl={12}>
                <Card size="small" className="cfg-env-card"
                  title={<Space size={8}><span>{e.name}</span>{e.production && <Tag color="red">production</Tag>}{e.existsInApigee === false && <Tag color="red">not found in Apigee</Tag>}</Space>}
                  extra={canEdit && <Button size="small" onClick={() => setEdit(e)}>Edit</Button>}>
                  <Descriptions size="small" column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }} colon={false}>
                    <Descriptions.Item label="Stage">
                      <span>{e.settings.stage}{!e.settings.saved && <Typography.Text type="secondary"> (default)</Typography.Text>}</span>
                    </Descriptions.Item>
                    <Descriptions.Item label="Region · owner">{[e.settings.region, e.settings.ownerTeam].filter(Boolean).join(' · ') || <Typography.Text type="secondary">not set</Typography.Text>}</Descriptions.Item>
                    <Descriptions.Item label="Apigee" span="filled">
                      <Space size={4} wrap><code>{e.org}</code><span>/</span>{e.apigeeEnv ? <code>{e.apigeeEnv}</code> : <Tag color="orange">APIGEE_PROD_ENV not set</Tag>}</Space>
                    </Descriptions.Item>
                    <Descriptions.Item label="Config in git" span="filled">
                      <Space size={4} wrap>{['targetservers', 'kvms', 'propertysets'].map((d) => <code key={d}>{d}/{e.folder}/</code>)}</Space>
                    </Descriptions.Item>
                    <Descriptions.Item label="Host names" span="filled">
                      {e.envGroups === null ? '–' : e.envGroups.length ? (
                        <Space direction="vertical" size={4}>
                          {e.envGroups.map((g) => (
                            <span key={g.name}><Tag>{g.name}</Tag><span className="cfg-hosts">{g.hostnames.join(' · ')}</span></span>
                          ))}
                        </Space>
                      ) : <Tag color="orange">no environment group</Tag>}
                    </Descriptions.Item>
                    <Descriptions.Item label="Secrets">
                      <Link to={`/config/secrets?env=${e.name}`}>rotate after {e.settings.secretMaxAgeDays} days</Link>
                    </Descriptions.Item>
                    <Descriptions.Item label="Drift">
                      {!e.readable ? <Typography.Text type="secondary">not readable from the portal</Typography.Text>
                        : e.lastDrift ? (
                          <Space size={6} wrap>
                            <Link to={`/config/drift/${e.lastDrift.id}`} className="nowrap">{fmtDate(e.lastDrift.created_at)}</Link>
                            {e.openFindings.HIGH ? <Tag color="red">{e.openFindings.HIGH} high</Tag> : null}
                            {e.openFindings.MEDIUM ? <Tag color="orange">{e.openFindings.MEDIUM} medium</Tag> : null}
                            {!e.openFindings.HIGH && !e.openFindings.MEDIUM ? <Tag color="green">clean</Tag> : null}
                            {!e.settings.driftCheckEnabled && <Typography.Text type="secondary">daily check off</Typography.Text>}
                          </Space>
                        ) : <Link to={`/config/drift?env=${e.name}`}>never checked</Link>}
                    </Descriptions.Item>
                  </Descriptions>
                </Card>
              </Col>
            ))}
          </Row>
        </Flex>
      )}
      {edit && <EditEnvironment env={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** F7: Secret Manager references used by an environment's KVM files – existence and age against the rotation policy. */
export function SecretsPage() {
  const [params, setParams] = useSearchParams();
  const { data: std } = useCfgStandard();
  const env = params.get('env') ?? std?.environments[0]?.name;
  const { data, isLoading } = useQuery({ queryKey: ['cfg-secrets', env], queryFn: () => api.config.secrets(env!), enabled: !!env });
  return (
    <>
      <PageHeader title="Secrets"
        subtitle="Secrets live only in Secret Manager; git holds the reference (valueFrom.secretManager) and the pipeline resolves it at deploy time. The portal never reads secret values here." />
      <Space style={{ marginBottom: 12 }}><CfgEnvPicker value={env} onChange={(e) => setParams({ env: e }, { replace: true })} /></Space>
      {isLoading || !data ? <ListSkeleton rows={4} /> : (
        <Card size="small" title={`${data.secrets.length === 1 ? '1 reference' : `${data.secrets.length} references`} in kvms/${std?.environments.find((e) => e.name === env)?.folder ?? env}/ · rotation policy ${data.maxAgeDays} days`}>
          <Flex vertical gap={12}>{data.mocked && <Alert type="info" showIcon message="GitHub is mocked: no repository to read." />}
          <Table size="small" rowKey="ref" pagination={false} dataSource={data.secrets}
            locale={{ emptyText: <EmptyState compact title="No secret references in this environment" description="KVM entries marked as secret appear here with their Secret Manager reference." /> }}
            columns={[
              { title: 'Reference', dataIndex: 'ref', render: (r: string) => <code>{r}</code> },
              { title: 'Used by (KVM/entry)', dataIndex: 'usedBy', render: (u: string[]) => u.map((x) => <Tag key={x}>{x}</Tag>) },
              { title: 'State', render: (_: unknown, s) => (s.error ? <Tag color="orange">{s.error}</Tag> : s.exists === null ? '–' : !s.exists ? <Tag color="red">missing</Tag> : <Tag color={s.state === 'ENABLED' ? 'green' : 'red'}>{s.state}</Tag>) },
              { title: 'Created', dataIndex: 'createdAt', render: (d: string | null) => fmtDate(d ?? undefined) },
              { title: 'Age', render: (_: unknown, s) => (s.ageDays === null ? '–' : <Tag color={s.overdue ? 'red' : 'default'}>{s.ageDays} d{s.overdue ? ' – rotate' : ''}</Tag>) },
            ]} /></Flex>
        </Card>
      )}
    </>
  );
}
