import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Collapse, Empty, Popconfirm, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { StatusTag, fmtDate } from '../../components/common';
import type { PlatformArtifactStatus, PlatformRun } from '../../types';

const active = (r?: PlatformRun) => !!r && ['PENDING', 'RUNNING'].includes(r.status);

function DeployedTag({ d }: { d?: { revisions: string[] | null; error?: string } }) {
  if (!d) return <Typography.Text type="secondary">–</Typography.Text>;
  if (d.error) return <Tooltip title={d.error}><Tag color="orange">unknown</Tag></Tooltip>;
  if (d.revisions === null) return <Tag>mock</Tag>;
  if (!d.revisions.length) return <Tag color="red">not deployed</Tag>;
  return <Tag color="green">rev {d.revisions.join(', ')}</Tag>;
}

/**
 * ADMIN: platform proxy / shared flows (oauth-token-v1, sf-…) – what is on the APIM repo base branch and deployed per
 * non-production environment, and deployment through their Jenkins jobs. Production is deployed in Jenkins only, with
 * the artifact's manual release-prod job (default branch, approval step); release-nonprod deploys any branch to a non-prod env.
 */
export default function PlatformArtifactsCard() {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const status = useQuery({ queryKey: ['platform-status'], queryFn: api.admin.platform, refetchOnWindowFocus: false });
  const runs = useQuery({
    queryKey: ['platform-runs'],
    queryFn: api.admin.platformRuns,
    refetchInterval: (q: any) => ((q.state.data as PlatformRun[] | undefined)?.some(active) ? 3000 : false),
  });
  const [env, setEnv] = useState<string>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const envs = status.data?.environments ?? [];
  useEffect(() => {
    if (!env && envs.length) setEnv(envs[0]);
  }, [envs.join()]);

  // refresh the deployed revisions when a run finishes
  const wasActive = useRef(false);
  const anyActive = !!runs.data?.some(active);
  useEffect(() => {
    if (wasActive.current && !anyActive) qc.invalidateQueries({ queryKey: ['platform-status'] });
    wasActive.current = anyActive;
  }, [anyActive]);

  const notDeployed = (env && status.data?.artifacts.filter((a) => a.deployments[env]?.revisions?.length === 0).map((a) => a.name)) || [];
  const notInRepo = status.data?.artifacts.filter((a) => a.inRepo.ok === false) ?? [];
  const runningForEnv = runs.data?.some((r) => active(r) && r.context?.environment === env);

  const deploy = async () => {
    if (!env) return;
    setBusy(true);
    try {
      await api.admin.deployPlatform(env, selected);
      message.success(`Deployment of ${selected.length} artifact(s) to ${env} started`);
      setSelected([]);
      qc.invalidateQueries({ queryKey: ['platform-runs'] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };
  const retry = async (id: string) => {
    try {
      await api.admin.retryPlatformRun(id);
      qc.invalidateQueries({ queryKey: ['platform-runs'] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  return (
    <Card style={{ marginTop: 16 }}
      title={<>Platform artifacts <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 'normal' }}>proxy and shared flows every generated proxy relies on</Typography.Text></>}
      extra={<Button size="small" icon={<ReloadOutlined />} loading={status.isFetching} onClick={() => status.refetch()}>Refresh</Button>}>
      {status.error && <Alert type="error" showIcon style={{ marginBottom: 12 }} message={errorBody(status.error).message} />}
      {notInRepo.length > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }}
          message={`Not on branch ${status.data?.branch} of the APIM repo: ${notInRepo.map((a) => a.name).join(', ')}`}
          description='Run "npm run bootstrap:apim" on the portal server and merge its pull request before deploying these.' />
      )}
      <Table<PlatformArtifactStatus> rowKey="name" size="small" pagination={false} loading={status.isLoading} dataSource={status.data?.artifacts}
        rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]), getCheckboxProps: (a) => ({ disabled: a.inRepo.ok === false }) }}
        columns={[
          { title: 'Artifact', dataIndex: 'name', render: (n: string, a) => (
            <>
              <Typography.Text code>{n}</Typography.Text> <Tag>{a.kind === 'proxy' ? 'proxy' : 'shared flow'}</Tag>
              <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{a.description}</Typography.Text></div>
            </>
          ) },
          { title: `In repo (${status.data?.branch ?? '…'})`, width: 140, responsive: ['sm'] as ('sm')[], render: (_: unknown, a) =>
            a.inRepo.ok === null ? <Tooltip title={a.inRepo.error}><Tag color="orange">unknown</Tag></Tooltip> : a.inRepo.ok ? <Tag color="green">yes</Tag> : <Tag color="red">missing</Tag> },
          ...envs.map((e) => ({ title: e, width: 120, responsive: ['md'] as ('md')[], render: (_: unknown, a: PlatformArtifactStatus) => <DeployedTag d={a.deployments[e]} /> })),
          { title: 'Jenkins jobs', dataIndex: 'job', responsive: ['lg'], render: (j: string, a) => (
            <div style={{ fontSize: 12, lineHeight: 1.6 }}>
              <div><Typography.Text type="secondary">{j}</Typography.Text></div>
              {a.releaseJobs && (
                <>
                  <div><Tooltip title="Manual: latest commit of the default branch to production, after approval"><Tag color="purple" style={{ fontSize: 11 }}>prod</Tag></Tooltip><Typography.Text type="secondary">{a.releaseJobs.prod}</Typography.Text></div>
                  <div><Tooltip title="Manual: any branch to a non-production environment"><Tag style={{ fontSize: 11 }}>branch</Tag></Tooltip><Typography.Text type="secondary">{a.releaseJobs.branch}</Typography.Text></div>
                </>
              )}
            </div>
          ) },
        ]} />
      <Space wrap style={{ marginTop: 12 }}>
        <Typography.Text>Deploy to</Typography.Text>
        <Select style={{ width: 160 }} value={env} onChange={setEnv} options={envs.map((e) => ({ value: e, label: e }))} />
        <Button size="small" disabled={!notDeployed.length} onClick={() => setSelected(notDeployed)}>Select not deployed ({notDeployed.length})</Button>
        <Popconfirm
          title={`Deploy to ${env}?`}
          description={<>Runs the Jenkins job of each selected artifact from <b>{status.data?.branch}</b>:<br />{selected.join(', ')}</>}
          onConfirm={deploy} disabled={!selected.length || !env || runningForEnv}>
          <Button type="primary" loading={busy} disabled={!selected.length || !env || runningForEnv}>
            {runningForEnv ? `Deployment to ${env} running…` : `Deploy selected (${selected.length})`}
          </Button>
        </Popconfirm>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>Non-production only – production is deployed by running the artifact's release-prod job in Jenkins.</Typography.Text>
      </Space>

      <Typography.Title level={5} style={{ marginTop: 24 }}>Recent deployments</Typography.Title>
      {runs.data?.length ? (
        <Collapse size="small" defaultActiveKey={runs.data.filter(active).map((r) => r.id)}
          items={runs.data.map((r) => ({
            key: r.id,
            label: (
              <Space wrap>
                <StatusTag status={r.status} />
                <Tag color="blue">{r.context?.environment}</Tag>
                <Typography.Text>{(r.context?.artifacts ?? []).join(', ')}</Typography.Text>
                <Typography.Text type="secondary">{r.requested_by_name ?? '–'} · {fmtDate(r.created_at)}</Typography.Text>
              </Space>
            ),
            extra: r.status === 'FAILED' ? <Button size="small" onClick={(e) => { e.stopPropagation(); retry(r.id); }}>Retry</Button> : undefined,
            children: <ProvisioningTimeline run={r} />,
          }))} />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No platform deployments from the portal yet" />
      )}
    </Card>
  );
}
