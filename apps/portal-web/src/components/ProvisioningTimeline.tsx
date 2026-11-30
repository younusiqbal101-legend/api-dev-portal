import { Alert, Collapse, Steps, Typography } from 'antd';
import type { ProvisioningRun } from '../types';
import { fmtDate } from './common';

const STATUS: Record<string, 'wait' | 'process' | 'finish' | 'error'> = {
  PENDING: 'wait', RUNNING: 'process', SUCCEEDED: 'finish', SKIPPED: 'finish', FAILED: 'error',
};

/** Shows each automation step (Apigee, GitHub, Jenkins, Confluence…) with its outputs and errors. */
export default function ProvisioningTimeline({ run }: { run?: ProvisioningRun | null }) {
  if (!run) return <Typography.Text type="secondary">Provisioning has not started.</Typography.Text>;
  const links = Object.entries(run.context ?? {}).filter(([, v]) => typeof v === 'string' && /^https?:\/\//.test(v as string));
  return (
    <>
      {run.status === 'FAILED' && <Alert type="error" showIcon message="Provisioning failed" description={run.error} style={{ marginBottom: 16 }} />}
      {run.status === 'SUCCEEDED' && <Alert type="success" showIcon message="All steps completed" style={{ marginBottom: 16 }} />}
      <Steps
        direction="vertical"
        size="small"
        items={run.steps.map((s) => ({
          title: `${s.title}${s.status === 'SKIPPED' ? ' (skipped)' : ''}`,
          status: STATUS[s.status],
          description: (
            <>
              {s.finished_at && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(s.finished_at)} · attempt {s.attempts}</Typography.Text>}
              {s.error && <Typography.Paragraph type="danger" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{s.error}</Typography.Paragraph>}
            </>
          ),
        }))}
      />
      <Collapse size="small" items={[{ key: 'ctx', label: 'Run variables (client IDs, commit, revisions, links)', children: (
        <>
          {links.map(([k, v]) => <div key={k}><Typography.Text strong>{k}: </Typography.Text><a href={v as string} target="_blank" rel="noreferrer">{v as string}</a></div>)}
          <pre style={{ fontSize: 11, maxHeight: 300, overflow: 'auto' }}>{JSON.stringify(run.context, null, 2)}</pre>
        </>
      ) }]} />
    </>
  );
}
