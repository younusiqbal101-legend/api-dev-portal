import { ReactNode } from 'react';
import { Alert, Space, Table, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import type { LintReport } from '../types';

const STATUS_COLORS: Record<string, string> = {
  DRAFT: 'default', SUBMITTED: 'processing', CHANGES_REQUESTED: 'warning', APPROVED: 'success', REJECTED: 'error',
  DEPRECATED: 'orange', RETIRED: 'default', ASSIGNED: 'cyan', IN_PROGRESS: 'blue', PROVISIONING: 'processing', DEPLOYED_DEV: 'success',
  FAILED: 'error', ACTIVE: 'success', PENDING: 'default', SUPERSEDED: 'default', RUNNING: 'processing', SUCCEEDED: 'success', SKIPPED: 'default',
  SECURITY_OK: 'success', SECURITY_CONCERNS: 'error', REVOKED: 'error', OVERLAP: 'warning', FINISHING: 'processing', COMPLETED: 'success',
  ENDED: 'default', AWAITING_MANUAL: 'warning',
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
  return (
    <div className="page-header">
      <div className="page-header-text">
        <Typography.Title level={3} style={{ margin: 0 }}>{title}</Typography.Title>
        {subtitle && <Typography.Text type="secondary">{subtitle}</Typography.Text>}
      </div>
      {extra && <Space wrap className="page-header-actions">{extra}</Space>}
    </div>
  );
}

const SEV_COLOR = { error: 'red', warn: 'orange', info: 'blue' } as const;

/** Displays governance violations; errors block upload. */
export function LintReportView({ report, compact }: { report?: LintReport | null; compact?: boolean }) {
  if (!report) return null;
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {report.valid ? (
        <Alert type={report.warnCount ? 'warning' : 'success'} showIcon
          message={report.warnCount ? `Compliant with ${report.warnCount} warning(s) – upload allowed` : 'Fully compliant with API design & security guidelines'} />
      ) : (
        <Alert type="error" showIcon message={`${report.errorCount} blocking violation(s) – the specification cannot be uploaded until fixed`} />
      )}
      {report.violations.length > 0 && (
        <Table size="small" rowKey={(r, i) => `${r.ruleId}-${i}`} pagination={compact ? { pageSize: 8 } : false} dataSource={report.violations}
          columns={[
            { title: 'Severity', dataIndex: 'severity', width: 90, render: (s: keyof typeof SEV_COLOR) => <Tag color={SEV_COLOR[s]}>{s}</Tag>,
              sorter: (a, b) => a.severity.localeCompare(b.severity) },
            { title: 'Rule', dataIndex: 'ruleId', width: 100 },
            { title: 'Message', dataIndex: 'message' },
            { title: 'Location', dataIndex: 'path', render: (p: string) => <Typography.Text code style={{ fontSize: 11 }}>{p}</Typography.Text> },
          ]} />
      )}
    </Space>
  );
}
