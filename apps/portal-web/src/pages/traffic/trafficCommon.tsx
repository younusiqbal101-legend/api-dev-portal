import { Col, Form, InputNumber, Row, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { CodeBlock, Hint, KeyText } from '../../components/ui';
import type { Rule } from 'antd/es/form';
import { Link } from 'react-router-dom';
import { fmtDate } from '../../components/common';
import type { LimitSource, Role, TrafficHistoryRow, TrafficLevel, TrafficQuota } from '../../types';

/** Who does what (F4.6). ADMIN passes every check. Mirrors traffic.service.ts. */
export const PO: Role = 'PRODUCT_OWNER';
export const ARCH: Role = 'ARCHITECT';
export const STAFF: Role[] = ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'];
export const LIMIT_AUTHORS: Role[] = ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER'];
export const PROXY_AUTHORS: Role[] = ['DEVELOPER', 'ARCHITECT'];
export const DEPLOYERS: Role[] = ['DEVELOPER', 'ARCHITECT', 'SECURITY'];

export const TIME_UNITS: { value: TrafficQuota['unit']; label: string }[] = [
  { value: 'minute', label: 'per minute' }, { value: 'hour', label: 'per hour' }, { value: 'day', label: 'per day' }, { value: 'month', label: 'per month' },
];
export const SPIKE_RE = /^[1-9]\d{0,6}(ps|pm)$/;
export const spikeRule: Rule = { pattern: SPIKE_RE, message: 'Rate such as 30ps (per second) or 600pm (per minute)' };
export const APIM_TASK_RULES: Rule[] = [{ required: true, message: 'APIM task or ticket, e.g. APIM-1234' }, { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/, message: 'Task id such as APIM-1234' }];

const n = (v: number) => v.toLocaleString('en-US');
export const fmtQuota = (q?: TrafficQuota | null) => {
  if (!q) return '–';
  if (q.limit === 0) return 'suspended (0)';
  return `${n(q.limit)} / ${q.interval > 1 ? `${q.interval} ` : ''}${q.unit}${q.interval > 1 ? 's' : ''}`;
};

export const QuotaText = ({ quota, spike }: { quota?: TrafficQuota | null; spike?: string | null }) => {
  if (quota?.limit === 0) return <Tag color="red">suspended</Tag>;
  if (!quota && !spike) return <Typography.Text type="secondary">–</Typography.Text>;
  return (
    <Space size={[6, 4]} wrap>
      {quota && <span className="nowrap">{fmtQuota(quota)}</span>}
      {spike && <Tag>spike {spike}</Tag>}
    </Space>
  );
};

const LEVEL_COLOR: Record<TrafficLevel, string> = { PRODUCT: 'purple', PROXY: 'blue', RESOURCE: 'cyan' };
export const LevelTag = ({ level }: { level: TrafficLevel }) => <Tag color={LEVEL_COLOR[level]}>{level.toLowerCase()}</Tag>;

const SOURCE_LABEL: Record<LimitSource, [string, string]> = {
  CONSUMER: ['consumer limit', 'gold'], PRODUCT: ['product / tier', 'purple'], DEFAULT: ['default', 'blue'], NONE: ['no limit', 'default'],
};
export const SourceTag = ({ source }: { source: LimitSource }) => <Tag color={SOURCE_LABEL[source][1]}>{SOURCE_LABEL[source][0]}</Tag>;

/** "product orders", "proxy orders-v1", "orders-v1 · searchOrders" */
export const targetLabel = (r: { level: TrafficLevel; product_name?: string | null; proxy_name?: string | null; operation_id?: string | null }) =>
  r.level === 'PRODUCT' ? r.product_name : r.level === 'PROXY' ? r.proxy_name : `${r.proxy_name} · ${r.operation_id}`;

/** quota (limit / interval / unit) as form fields under `name` */
export function QuotaFields({ name, required, allowZero, disabled }: { name: (string | number)[]; required?: boolean; allowZero?: boolean; disabled?: boolean }) {
  return (
    <Row gutter={8}>
      <Col xs={24} sm={10}>
        <Form.Item name={[...name, 'limit']} noStyle rules={required ? [{ required: true, message: 'Limit' }] : []}>
          <InputNumber min={allowZero ? 0 : 1} max={1_000_000_000} placeholder="limit" style={{ width: '100%' }} disabled={disabled} />
        </Form.Item>
      </Col>
      <Col xs={24} sm={5}>
        {/* the tooltip needs an element of its own: a Form.Item gives it none (React's findDOMNode warning) */}
        <Tooltip title="Interval: e.g. 2 with unit hour = per 2 hours">
          <div>
            <Form.Item name={[...name, 'interval']} noStyle>
              <InputNumber min={1} max={1000} placeholder="1" style={{ width: '100%' }} disabled={disabled} />
            </Form.Item>
          </div>
        </Tooltip>
      </Col>
      <Col xs={24} sm={9}>
        <Form.Item name={[...name, 'unit']} noStyle>
          <Select options={TIME_UNITS} placeholder="unit" disabled={disabled} />
        </Form.Item>
      </Col>
    </Row>
  );
}

/** form value → quota (or undefined when the limit is empty) */
export const toQuota = (v?: { limit?: number | null; interval?: number | null; unit?: string | null } | null): TrafficQuota | undefined =>
  v && v.limit !== undefined && v.limit !== null ? { limit: Number(v.limit), interval: Number(v.interval || 1), unit: (v.unit || 'minute') as TrafficQuota['unit'] } : undefined;

export function HistoryTable({ rows }: { rows?: TrafficHistoryRow[] }) {
  return (
    <Table size="small" rowKey="id" pagination={{ pageSize: 8 }} dataSource={rows ?? []}
      columns={[
        { title: 'When', dataIndex: 'created_at', width: 110, render: (v: string) => fmtDate(v) },
        { title: 'Action', dataIndex: 'action', width: 140, render: (a: string, r: TrafficHistoryRow) => <Space size={4}><Tag>{a.replace(/_/g, ' ').toLowerCase()}</Tag>{r.version ? `v${r.version}` : ''}</Space> },
        { title: 'Task', dataIndex: 'apim_task', width: 120, responsive: ['md'], render: (t: string | null) => t ? <Link to={`/traffic/tasks/${encodeURIComponent(t)}`}>{t}</Link> : '–' },
        { title: 'By', dataIndex: 'actor_name', width: 140, responsive: ['sm'] },
        { title: 'Comment / changes', render: (_: unknown, r: TrafficHistoryRow) => (
          <>
            {r.comment && <div>{r.comment}</div>}
            {r.changes && Object.keys(r.changes).length > 0 && <Hint>changed: {Object.keys(r.changes).join(', ')}</Hint>}
          </>
        ) },
      ]} />
  );
}

export function EnvironmentsTable({ rows, expected }: { rows?: { entry_key: string; environment: string; version: string; set_name: string | null; verified_at: string }[]; expected?: string }) {
  if (!rows?.length) return <Typography.Text type="secondary">Not verified in any environment yet. Deploy the set, or use "Check what is live" on Traffic Deployments.</Typography.Text>;
  return (
    <Table size="small" rowKey={(r) => `${r.entry_key}-${r.environment}`} pagination={false} dataSource={rows}
      columns={[
        { title: 'Environment', dataIndex: 'environment', render: (e: string) => <Tag color="blue">{e}</Tag> },
        { title: 'Key', dataIndex: 'entry_key', render: (k: string) => <KeyText size="small">{k}</KeyText> },
        { title: 'Live version', dataIndex: 'version', render: (v: string) => <>{v}{expected && (v === expected ? <Tag color="green" style={{ marginLeft: 6 }}>current</Tag> : <Tag color="orange" style={{ marginLeft: 6 }}>outdated</Tag>)}</> },
        { title: 'Set', dataIndex: 'set_name', responsive: ['lg'], render: (s: string | null) => s ?? '–' },
        { title: 'Verified', dataIndex: 'verified_at', responsive: ['md'], render: (v: string) => fmtDate(v) },
      ]} />
  );
}

export const KvmPreview = ({ value }: { value: unknown }) => <CodeBlock>{JSON.stringify(value, null, 2)}</CodeBlock>;
