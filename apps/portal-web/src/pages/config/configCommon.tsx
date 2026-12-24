import { Radio, Tag } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import type { Role } from '../../types';

/** F7 RACI (mirror services/portal-api/src/modules/config/config.service.ts). ADMIN passes every check. */
export const CFG_STAFF: Role[] = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'];
export const CFG_OPERATORS: Role[] = ['OPS', 'ARCHITECT'];
export const CFG_EDITORS: Role[] = ['DEVELOPER', 'OPS', 'ARCHITECT'];
export const CFG_SECRET_OWNERS: Role[] = ['SECURITY'];
export const CFG_DRIFT_RUNNERS: Role[] = ['OPS', 'ARCHITECT', 'SECURITY', 'DEVELOPER'];

export function useCfgStandard() {
  return useQuery({ queryKey: ['cfg-standard'], queryFn: api.config.standard, staleTime: 5 * 60_000 });
}

export function CfgEnvPicker({ value, onChange, readableOnly }: { value?: string; onChange: (e: string) => void; readableOnly?: boolean }) {
  const { data } = useCfgStandard();
  const envs = (data?.environments ?? []).filter((e) => !readableOnly || e.readable);
  return (
    <Radio.Group value={value} onChange={(e) => onChange(e.target.value)} optionType="button">
      {envs.map((e) => <Radio.Button key={e.name} value={e.name}>{e.name}{e.production ? ' (production)' : ''}</Radio.Button>)}
    </Radio.Group>
  );
}

const CHECK_COLORS: Record<string, string> = {
  OK: 'green', PLATFORM: 'default', NOT_IN_GIT: 'gold', NOT_LIVE: 'orange', MISSING: 'red', MISSING_FILE: 'red', PLACEHOLDER: 'volcano', MISSING_KEYS: 'red',
};
export const CheckTag = ({ status }: { status: string }) => <Tag color={CHECK_COLORS[status] ?? 'default'}>{status.replace(/_/g, ' ')}</Tag>;

const SEV_COLORS: Record<string, string> = { HIGH: 'red', MEDIUM: 'orange', LOW: 'default' };
export const SeverityTag = ({ s, n }: { s: string; n?: number }) => <Tag color={SEV_COLORS[s]}>{n !== undefined ? `${n} ${s.toLowerCase()}` : s}</Tag>;

export const KIND_LABEL: Record<string, string> = {
  targetserver: 'Target server', kvm: 'KVM', propertyset: 'Property set',
  TARGET_SERVER: 'Target server', KVM: 'KVM', KVM_ENTRY: 'KVM entries', PROPERTY_SET: 'Property set', FLOW_HOOK: 'Flow hook', SECRET: 'Secret',
};
