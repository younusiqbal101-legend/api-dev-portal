import { ReactNode } from 'react';
import { Alert, Card, Flex, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { Descriptions } from './ui';
import dayjs from 'dayjs';
import { Link } from 'react-router-dom';
import type { LintReport, LintViolation } from '../types';

const STATUS_COLORS: Record<string, string> = {
  DRAFT: 'default', SUBMITTED: 'processing', CHANGES_REQUESTED: 'warning', APPROVED: 'success', REJECTED: 'error',
  DEPRECATED: 'orange', RETIRED: 'default', ASSIGNED: 'cyan', IN_PROGRESS: 'blue', PROVISIONING: 'processing', DEPLOYED_DEV: 'success',
  FAILED: 'error', ACTIVE: 'success', PENDING: 'default', SUPERSEDED: 'default', RUNNING: 'processing', SUCCEEDED: 'success', SKIPPED: 'default',
  SECURITY_OK: 'success', SECURITY_CONCERNS: 'error', REVOKED: 'error', OVERLAP: 'warning', FINISHING: 'processing', COMPLETED: 'success',
  ENDED: 'default', AWAITING_MANUAL: 'warning', AWAITING_CONFIRMATION: 'warning',
  // F8 releases
  PENDING_APPROVAL: 'processing', DEPLOYED: 'success', CANCELLED: 'default', LIVE: 'success', REPLACED: 'default', ROLLED_BACK: 'volcano',
  // F2 security exceptions
  REQUESTED: 'processing', EXPIRED: 'default',
};

export const StatusTag = ({ status }: { status: string }) => <Tag color={STATUS_COLORS[status] ?? 'default'}>{status?.replace(/_/g, ' ')}</Tag>;

export const AUDIENCE_LABEL: Record<string, string> = { INTERNAL: 'Internal developers', PUBLIC: 'Public developers', BOTH: 'Internal + public' };
/** who may see a published API on the developer portal */
export const AudienceTag = ({ audience }: { audience: string }) => (
  <Tag color={({ INTERNAL: 'green', PUBLIC: 'magenta', BOTH: 'purple' } as Record<string, string>)[audience] ?? 'default'}>{AUDIENCE_LABEL[audience] ?? audience}</Tag>
);

export const ConsumerTypeTag = ({ type }: { type: string }) => (
  <Tag color={{ PARTNER: 'purple', EXTERNAL: 'magenta', BROWSER_APP: 'geekblue', INTERNAL: 'green' }[type] ?? 'default'}>{type}</Tag>
);

/** "Deprecated – switched off on <date>" shown wherever consumers pick an API (RG01 / RG10). */
export const DeprecatedTag = ({ sunset }: { sunset?: string | null }) => (
  <Tag color="orange">Deprecated{sunset ? ` – switched off ${dayjs(sunset).format('DD MMM YYYY')}` : ''}</Tag>
);

/** "14 Dec 2026 12:21": the date part never breaks across lines (non-breaking spaces), the time may wrap below it. */
/** Descriptions values are a flex row: tags need their own wrapping block, or they scroll sideways. */
export const Tags = ({ children }: { children: ReactNode }) => <Space size={[4, 4]} wrap>{children}</Space>;
/** One path or job name per line, inside a Descriptions value. */
export const Lines = ({ items }: { items: string[] }) => <div>{items.map((f) => <div key={f}><code style={{ overflowWrap: 'anywhere' }}>{f}</code></div>)}</div>;

/** What a framework pipeline read back from Apigee: a verified tag and the facts it checked, not raw JSON. */
export function ReadBackFacts({ r, labels = {} }: { r: Record<string, unknown>; labels?: Record<string, string> }) {
  const facts = Object.entries(r).filter(([k]) => k !== 'verified');
  return (
    <Card size="small" title="Read back from Apigee"
      extra={typeof r.verified === 'boolean' && (r.verified ? <Tag color="green">verified</Tag> : <Tag color="red">not verified</Tag>)}>
      <Descriptions size="small" column={1}>
        {facts.map(([k, v]) => (
          <Descriptions.Item key={k} label={labels[k] ?? k.charAt(0).toUpperCase() + k.slice(1)}>{v === null || v === undefined ? '–' : Array.isArray(v) ? (v.length ? <Tags>{v.map((x) => <code key={String(x)}>{String(x)}</code>)}</Tags> : 'none') : typeof v === 'object' ? <code className="code-wrap">{JSON.stringify(v)}</code> : String(v)}</Descriptions.Item>
        ))}
      </Descriptions>
    </Card>
  );
}

/** "apigee-apim #25" / "apigee-observability-platform #11" instead of a whole pull request or build URL. */
export function linkLabel(u: string) {
  const pr = u.match(/([^/]+)\/pull\/(\d+)/);
  if (pr) return `${pr[1]} #${pr[2]}`;
  const build = u.match(/\/job\/([^/]+)\/(\d+)\/?$/);
  return build ? `${build[1]} #${build[2]}` : u;
}

export const fmtDate = (d?: string) => (d ? dayjs(d).format('DD\u00a0MMM\u00a0YYYY HH:mm') : '–');

/** Columns for <Descriptions>: two columns only where there is room, one column otherwise.
 *  WIDE for full-width pages, BESIDE_PANEL for content next to a side panel. */
export const DESC_COLUMNS_WIDE = { xs: 1, sm: 1, md: 1, lg: 1, xl: 2, xxl: 2 } as const;
export const DESC_COLUMNS_BESIDE_PANEL = { xs: 1, sm: 1, md: 1, lg: 1, xl: 1, xxl: 2 } as const;

/** Long ids (UUIDs, client ids) shortened to "6f2fab50…354f"; full value in the tooltip. */
export function ShortId({ value, copyable }: { value?: string | null; copyable?: boolean }) {
  if (!value) return <>–</>;
  const short = value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
  return (
    <Tooltip title={value}>
      <Typography.Text code className="nowrap" copyable={copyable ? { text: value } : false}>{short}</Typography.Text>
    </Tooltip>
  );
}

export function PageHeader({ title, subtitle, extra }: { title: ReactNode; subtitle?: ReactNode; extra?: ReactNode }) {
  // Title on the left, actions on the right; the actions wrap below the title when there is not enough room.
  return (
    <Flex wrap justify="space-between" align="flex-start" gap="small large" style={{ marginBottom: 16 }}>
      <Flex vertical style={{ flex: '1 1 320px', minWidth: 0 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>{title}</Typography.Title>
        {subtitle && <Typography.Text type="secondary">{subtitle}</Typography.Text>}
      </Flex>
      {extra && <Space wrap>{extra}</Space>}
    </Flex>
  );
}

const SEV_COLOR = { error: 'red', warn: 'orange', info: 'blue' } as const;

/** Rules no waiver can cover (F1): the spec must parse, be valid OpenAPI and resolve every library $ref. */
export const NOT_WAIVABLE = ['PARSE', 'OAS-SCHEMA', 'LIB-003'];

/** Displays governance violations; errors block upload. With apiName, unwaived findings get a "Request waiver" link (F1). */
export function LintReportView({ report, compact, apiName }: { report?: LintReport | null; compact?: boolean; apiName?: string }) {
  if (!report) return null;
  const waiverLink = (v: LintViolation) =>
    `/design-governance?tab=waivers&request=1&api=${encodeURIComponent(apiName ?? '')}&rule=${encodeURIComponent(v.ruleId)}&path=${encodeURIComponent(v.path ?? '')}`;
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {report.valid ? (
        <Alert type={report.warnCount ? 'warning' : 'success'} showIcon
          message={report.warnCount ? `Compliant with ${report.warnCount} warning(s) – upload allowed` : 'Fully compliant with API design & security guidelines'} />
      ) : (
        <Alert type="error" showIcon message={`${report.errorCount} blocking violation(s) – the specification cannot be uploaded until fixed`} />
      )}
      {(report.rulesetVersion !== undefined || report.waivedCount || report.standards?.length) && (
        <Space size={4} wrap>
          {report.rulesetVersion !== undefined && <Tag>ruleset v{report.rulesetVersion}</Tag>}
          {!!report.waivedCount && <Tag color="purple">{report.waivedCount} waived</Tag>}
          {!!report.standards?.length && <Tag color="geekblue">{report.standards.length} library component(s)</Tag>}
        </Space>
      )}
      {report.violations.length > 0 && (
        <Table size="small" pagination={compact ? { pageSize: 8 } : false} dataSource={report.violations.map((r, i) => ({ ...r, key: `${r.ruleId}-${i}` }))}
          rowClassName={(r) => (r.waived ? 'row-muted' : '')}
          columns={[
            { title: 'Severity', dataIndex: 'severity', width: 110, render: (s: keyof typeof SEV_COLOR, r: LintViolation) => (
                <Space size={2} wrap><Tag color={r.waived ? 'default' : SEV_COLOR[s]}>{s}</Tag>{r.waived && <Tag color="purple">waived</Tag>}</Space>),
              sorter: (a, b) => a.severity.localeCompare(b.severity) },
            { title: 'Rule', dataIndex: 'ruleId', width: 100, responsive: ['sm'] },
            { title: 'Message', dataIndex: 'message', onCell: () => ({ style: { overflowWrap: 'anywhere' } }), render: (m: string, r: LintViolation) => (
                <>
                  {m}
                  {r.waived && <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>Waiver until {r.waived.validTo} – <Link to={`/design-governance?tab=waivers&waiver=${r.waived.id}`}>view</Link></Typography.Text></div>}
                  {!r.waived && apiName && !NOT_WAIVABLE.includes(r.ruleId) && r.severity !== 'info' && (
                    <div><Link to={waiverLink(r)} style={{ fontSize: 12 }}>Request waiver</Link></div>
                  )}
                </>
              ) },
            { title: 'Location', dataIndex: 'path', responsive: ['md'], onCell: () => ({ style: { overflowWrap: 'anywhere' } }), render: (p: string) => <Typography.Text code style={{ fontSize: 11 }}>{p}</Typography.Text> },
          ]} />
      )}
    </Space>
  );
}
