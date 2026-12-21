import { Tag, Tooltip, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import type { KvcEntry, Role } from '../../types';

/** RACI – mirror of services/portal-api/src/modules/kvmconfig/kvmconfig.standard.ts. ADMIN passes every check. */
export const KVC_STAFF: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'SECURITY', 'TESTER'];
export const KVC_AUTHORS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];
export const KVC_REVIEWERS: Role[] = ['REVIEWER', 'OPS', 'ARCHITECT'];
export const KVC_DEPLOYERS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
export const TASK_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function useKvcStandard() {
  return useQuery({ queryKey: ['kvc-standard'], queryFn: api.kvmConfig.standard, staleTime: 5 * 60_000 });
}

const STATUS_COLORS: Record<string, string> = { DRAFT: 'default', SUBMITTED: 'gold', APPROVED: 'green', REJECTED: 'red', REMOVED: 'default' };
export function EntryStatus({ e }: { e: Pick<KvcEntry, 'status' | 'change_type'> }) {
  return (
    <Tag color={STATUS_COLORS[e.status] ?? 'default'}>
      {e.status === 'SUBMITTED' && e.change_type === 'REMOVE' ? 'REMOVAL SUBMITTED' : e.status}
    </Tag>
  );
}

/** What is deployed compared with what is approved (from the portal's deployment records, not a live read). */
export function DeployState({ e }: { e: KvcEntry }) {
  if (e.status === 'REMOVED') return e.live_version ? <Tag color="orange">removal not deployed</Tag> : <Tag>removed</Tag>;
  if (!e.approved_snapshot) return <Tag>not approved</Tag>;
  if (e.live_version === null || e.live_version === undefined) return <Tag color="blue">approved – not deployed</Tag>;
  if (e.live_version === e.approved_version) return <Tag color="green">v{e.live_version} deployed</Tag>;
  return <Tooltip title={`v${e.approved_version} is approved, v${e.live_version} is deployed`}><Tag color="orange">v{e.approved_version} not deployed</Tag></Tooltip>;
}

/** Plain values are shown; a secret only as "secret" – its value is never sent to the browser. */
export function ValueCell({ e }: { e: Pick<KvcEntry, 'secret' | 'value' | 'secret_ref'> }) {
  if (e.secret) return <Tooltip title={e.secret_ref ?? 'no value yet'}><Tag color={e.secret_ref ? 'purple' : 'red'}>{e.secret_ref ? 'secret (Secret Manager)' : 'secret – value needed'}</Tag></Tooltip>;
  const v = e.value ?? '';
  return <Typography.Text code title={v}>{v.length > 60 ? `${v.slice(0, 60)}…` : v}</Typography.Text>;
}

const LIVE_COLORS: Record<string, string> = {
  IN_SYNC: 'green', PRESENT: 'green', DIFFERENT: 'orange', MISSING: 'red', NOT_DEPLOYED: 'default', LIVE_NOT_APPROVED: 'volcano', REMOVAL_NOT_DEPLOYED: 'orange', REMOVED: 'default',
};
export const LiveTag = ({ state }: { state: string }) => <Tag color={LIVE_COLORS[state] ?? 'default'}>{state.replace(/_/g, ' ')}</Tag>;
