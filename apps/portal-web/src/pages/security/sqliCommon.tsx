import { Checkbox, Col, Form, Radio, Row, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Hint } from '../../components/ui';
import { StatusTag } from '../../components/common';
import type { Role, SqliItem, SqliScope, SqliSettings } from '../../types';

/** RACI – mirror of services/portal-api/src/modules/sqli/sqli.standard.ts. ADMIN passes every check. */
export const SQLI_AUTHORS: Role[] = ['DEVELOPER', 'SECURITY', 'ARCHITECT'];
export const SQLI_REVIEWERS: Role[] = ['REVIEWER', 'SECURITY', 'ARCHITECT'];
export const SQLI_DEPLOYERS: Role[] = ['DEVELOPER', 'SECURITY', 'ARCHITECT', 'OPS'];
export const SQLI_PATH = '/security/sql-injection';

export const LOCATION_LABEL: Record<string, string> = { query: 'Query parameters', path: 'URL path', header: 'Headers', payload: 'Payload' };
export const LOCATION_OPTIONS = Object.entries(LOCATION_LABEL).map(([value, label]) => ({ value, label }));
export const MODE_LABEL: Record<string, string> = { OFF: 'Off', GENERAL: 'General settings', SPECIFIC: 'Specific to this API' };
export const DEFAULT_SCOPES = { query: { scan: true, names: [] }, path: { scan: true }, headers: { scan: false, names: [] }, payload: { scan: true, names: [] } };

export const useSqliStandard = () => useQuery({ queryKey: ['sqli-standard'], queryFn: api.sqli.standard, staleTime: 5 * 60_000 });
export const useSqliOverview = (enabled = true) => useQuery({ queryKey: ['sqli-overview'], queryFn: api.sqli.overview, enabled });

export const ModeTag = ({ mode }: { mode?: string }) => <Tag color={mode === 'SPECIFIC' ? 'geekblue' : mode === 'GENERAL' ? 'blue' : 'default'}>{mode === 'SPECIFIC' ? 'Specific' : mode === 'GENERAL' ? 'General' : 'Off'}</Tag>;
export const ActionTag = ({ action }: { action?: string }) => (action === 'MONITOR' ? <Tag color="gold">Monitor only</Tag> : <Tag color="green">Block</Tag>);

const scopeText = (label: string, s?: SqliScope) => (s?.scan ? [s.names?.length ? `${label} (${s.names.join(', ')})` : label] : []);
/** "Query parameters (q, sort), URL path, Payload" */
export const settingsText = (s?: Partial<SqliSettings> | null) =>
  s ? [...scopeText('Query parameters', s.query), ...scopeText('URL path', s.path), ...scopeText('Headers', s.headers), ...scopeText('Payload', s.payload)].join(', ') || 'nothing' : '–';

/** APPROVED, or the state of the newer version next to the approved one. */
export function ItemStatus({ i }: { i: SqliItem }) {
  return (
    <Space size={4} wrap>
      <StatusTag status={i.status} />
      {i.approved_version !== null && i.status !== 'APPROVED' && <Hint>v{i.approved_version} approved</Hint>}
    </Space>
  );
}
/** One tag per environment with the deployed version (production: the portal does not know, its job runs in Jenkins). */
export function LiveTags({ i }: { i: SqliItem }) {
  const envs = Object.entries(i.live ?? {});
  if (!envs.length) return <Hint>not deployed</Hint>;
  return (
    <Space size={[4, 4]} wrap>
      {envs.map(([env, v]) => (
        <Tooltip key={env} title={v === i.approved_version ? `v${v} is live in ${env}` : `v${v} is live in ${env}, v${i.approved_version} is approved`}>
          <Tag color={v === i.approved_version ? 'green' : 'orange'}>{env}: v{v}</Tag>
        </Tooltip>
      ))}
    </Space>
  );
}

type NamePath = (string | number)[];
const NAME_RULES: Record<string, { re: RegExp; message: string }> = {
  query: { re: /^[A-Za-z0-9_$@.:~-]{1,100}$/, message: 'is not a parameter name' },
  headers: { re: /^[A-Za-z0-9-]{1,100}$/, message: 'is not a header name' },
  payload: { re: /^(?:[A-Za-z0-9_@:-]{1,100}|\$(?:\.[A-Za-z0-9_@:-]{1,100}(?:\[(?:\*|\d{1,4})\])?){1,20})$/, message: 'is not a field: use its name (customerName) or its path ($.customer.name)' },
};

function ScopeRow({ base, part, label, placeholder, extra }: { base: NamePath; part: 'query' | 'headers' | 'payload'; label: string; placeholder: string; extra: string }) {
  const form = Form.useFormInstance();
  const on = Form.useWatch([...base, part, 'scan'], form) as boolean | undefined;
  return (
    <Row gutter={16}>
      <Col xs={24} md={8}><Form.Item name={[...base, part, 'scan']} valuePropName="checked"><Checkbox>{label}</Checkbox></Form.Item></Col>
      <Col xs={24} md={16}>
        <Form.Item name={[...base, part, 'names']} extra={on ? extra : undefined} rules={[{
          validator: (_, v?: string[]) => {
            const bad = on ? (v ?? []).find((n) => !NAME_RULES[part].re.test(n)) : undefined;
            return bad ? Promise.reject(new Error(`"${bad}" ${NAME_RULES[part].message}`)) : Promise.resolve();
          },
        }]}>
          <Select mode="tags" tokenSeparators={[',', ' ']} open={false} disabled={!on} placeholder={placeholder} aria-label={`${label}: names`} />
        </Form.Item>
      </Col>
    </Row>
  );
}

/** What happens and where the check looks – the same fields in the development request and on the page. */
export function SettingsFields({ base = [] }: { base?: NamePath }) {
  return (
    <>
      <Form.Item name={[...base, 'action']} label="When a pattern is found" initialValue="BLOCK" extra="Monitor only lets the call through and writes the finding to the log – useful for a first look at real traffic.">
        <Radio.Group optionType="button" options={[{ value: 'BLOCK', label: 'Block (400)' }, { value: 'MONITOR', label: 'Monitor only' }]} />
      </Form.Item>
      <Typography.Paragraph>Where to check</Typography.Paragraph>
      <ScopeRow base={base} part="query" label="Query parameters" placeholder="All parameters" extra="Empty = the whole query string. Or enter the parameter names to check." />
      <Form.Item name={[...base, 'path', 'scan']} valuePropName="checked"><Checkbox>URL path</Checkbox></Form.Item>
      <ScopeRow base={base} part="headers" label="Headers" placeholder="All headers" extra="Better name the headers the backend uses: free text such as User-Agent can look like an attack." />
      <ScopeRow base={base} part="payload" label="Payload" placeholder="Whole payload" extra="Empty = the whole payload. Or field names (customerName – at any depth) and paths from the root ($.customer.name)." />
    </>
  );
}

/** Patterns this API does not use, e.g. because a field legitimately holds SQL-like text. */
export function ExcludePatterns({ base = [] }: { base?: NamePath }) {
  const o = useSqliOverview();
  return (
    <Form.Item name={[...base, 'excludePatterns']} label="Patterns to leave out" extra="Only when a pattern refuses valid requests of this API.">
      <Select mode="multiple" allowClear optionFilterProp="label" placeholder="None – every pattern is used"
        options={(o.data?.patterns ?? []).map((p) => ({ value: p.key, label: `${p.key} – ${p.title}` }))} />
    </Form.Item>
  );
}
