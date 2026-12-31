import { Card, Col, Row, Statistic, Tag, Tooltip, Typography } from 'antd';
import type { RelDora, Role } from '../../types';
import { ROLE_LABEL } from '../../components/journey/journeyFormat';

/** A role as people read it: PRODUCT_OWNER → Product owner. */
export const roleName = (r: string) => ROLE_LABEL[r] ?? r.toLowerCase().replace(/_/g, ' ');

/** F8 RACI (mirror services/portal-api/src/modules/releases/release.standard.ts). ADMIN passes every check. */
export const REL_STAFF: Role[] = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'];
export const REL_REQUESTERS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];
export const REL_POLICY_OWNERS: Role[] = ['ARCHITECT'];
export const REL_SECURITY_OWNERS: Role[] = ['SECURITY'];
export const REL_EVIDENCE: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER'];

const SOURCE: Record<string, { color: string; label: string; tip: string }> = {
  PROVISIONING: { color: 'blue', label: 'development request', tip: 'Deployed to dev by the development request (portal)' },
  PIPELINE: { color: 'geekblue', label: 'pipeline', tip: 'Deployed by a Jenkins pipeline (dev job, release-nonprod or release-prod release job)' },
  PROMOTION: { color: 'green', label: 'promotion', tip: 'The same revision promoted from the previous environment, or the release-prod job of a promotion' },
  ROLLBACK: { color: 'volcano', label: 'rollback', tip: 'Rolled back to an earlier revision' },
  OUTSIDE_PIPELINE: { color: 'red', label: 'outside pipeline', tip: 'Live in Apigee, but no pipeline deployed it (console or manual API call)' },
  NOT_RECORDED: { color: 'default', label: 'not recorded', tip: 'Deployed before the release record existed – use "Check what is live"' },
};
export const SourceTag = ({ source }: { source: string }) => {
  const s = SOURCE[source] ?? { color: 'default', label: source.toLowerCase(), tip: source };
  return <Tooltip title={s.tip}><Tag color={s.color}>{s.label}</Tag></Tooltip>;
};

/** Short form of a bundle hash (sha256:…) – the release identity. */
export const Hash = ({ h }: { h: string | null | undefined }) =>
  h ? <Tooltip title={h}><Typography.Text code>{h.replace(/^sha256:/, '').slice(0, 12)}</Typography.Text></Tooltip> : <Typography.Text type="secondary">unknown</Typography.Text>;

export const GateTag = ({ g }: { g: string | null | undefined }) =>
  g ? <Tag color={g.toLowerCase() === 'pass' ? 'green' : g.toLowerCase() === 'warn' ? 'gold' : 'red'}>gates {g.toLowerCase()}</Tag> : null;

export const fmtHours = (h: number | null) => (h === null ? '–' : h < 48 ? `${h} h` : `${Math.round((h / 24) * 10) / 10} d`);

export function DoraCards({ d }: { d: RelDora }) {
  const items = [
    { title: 'Deployments / week', value: d.deploymentsPerWeek, tip: `${d.deployments} deployments (not rollbacks) in ${d.days} days` },
    { title: 'Lead time', value: fmtHours(d.leadTimeHours), tip: 'Median time from the release’s first deployment (dev) to this environment' },
    { title: 'Change failure rate', value: d.changeFailureRate === null ? '–' : `${d.changeFailureRate} %`, tip: 'Share of deployments that were rolled back' },
    { title: 'Time to restore', value: fmtHours(d.timeToRestoreHours), tip: 'Median time from rollback request to the rollback being live' },
    { title: 'Through the pipeline', value: d.throughPipeline === null ? '–' : `${d.throughPipeline} %`, tip: 'Share of deployments made by a pipeline (target: 100 %)' },
  ];
  return (
    <Row gutter={[12, 12]}>
      {items.map((i) => (
        <Col key={i.title} xs={12} md={8} xl={{ flex: '20%' }}>
          <Tooltip title={i.tip}><Card size="small" style={{ height: '100%' }}><Statistic title={i.title} value={i.value} /></Card></Tooltip>
        </Col>
      ))}
    </Row>
  );
}
