import { ReactNode } from 'react';
import { Alert, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import type { LintReport } from '../types';

const STATUS_COLORS: Record<string, string> = {
  DRAFT: 'default', SUBMITTED: 'processing', CHANGES_REQUESTED: 'warning', APPROVED: 'success', REJECTED: 'error',
  DEPRECATED: 'orange', RETIRED: 'default', ASSIGNED: 'cyan', IN_PROGRESS: 'blue', PROVISIONING: 'processing', DEPLOYED_DEV: 'success',
  FAILED: 'error', ACTIVE: 'success', PENDING: 'default', SUPERSEDED: 'default', RUNNING: 'processing', SUCCEEDED: 'success', SKIPPED: 'default',
  SECURITY_OK: 'success', SECURITY_CONCERNS: 'error', REVOKED: 'error', OVERLAP: 'warning', FINISHING: 'processing', COMPLETED: 'success',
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

export const fmtDate = (d?: string) => (d ? dayjs(d).format('DD MMM YYYY HH:mm') : '–');

export function PageHeader({ title, subtitle, extra }: { title: ReactNode; subtitle?: ReactNode; extra?: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>{title}</Typography.Title>
        {subtitle && <Typography.Text type="secondary">{subtitle}</Typography.Text>}
      </div>
      <Space>{extra}</Space>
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
