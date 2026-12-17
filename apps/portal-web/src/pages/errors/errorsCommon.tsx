import { Fragment } from 'react';
import { Table, Tag, Tooltip, Typography } from 'antd';
import type { ErrorMessages } from '../../types';
import './errors.css';

export const AUTHOR_ROLES = ['DESIGNER', 'DEVELOPER'] as const;
export const REVIEWER_ROLES = ['REVIEWER', 'APPROVER'] as const;
export const VIEWER_ROLES = ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY'] as const;

export const HTTP_STATUSES: { value: number; label: string }[] = [
  [400, 'Bad Request'], [401, 'Unauthorized'], [403, 'Forbidden'], [404, 'Not Found'], [405, 'Method Not Allowed'], [406, 'Not Acceptable'],
  [408, 'Request Timeout'], [409, 'Conflict'], [410, 'Gone'], [412, 'Precondition Failed'], [413, 'Payload Too Large'],
  [415, 'Unsupported Media Type'], [422, 'Unprocessable Entity'], [429, 'Too Many Requests'], [500, 'Internal Server Error'],
  [501, 'Not Implemented'], [502, 'Bad Gateway'], [503, 'Service Unavailable'], [504, 'Gateway Timeout'],
].map(([value, label]) => ({ value: value as number, label: `${value} ${label}` }));

export const STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'DEPRECATED'];

export const LANGUAGES: { value: string; label: string }[] = [
  ['en', 'English'], ['hi', 'Hindi'], ['mr', 'Marathi'], ['ta', 'Tamil'], ['te', 'Telugu'], ['kn', 'Kannada'], ['bn', 'Bengali'],
  ['gu', 'Gujarati'], ['ar', 'Arabic'], ['de', 'German'], ['es', 'Spanish'], ['fr', 'French'], ['ja', 'Japanese'], ['zh', 'Chinese'],
].map(([value, label]) => ({ value, label: `${label} (${value})` }));

export const HttpTag = ({ status }: { status: number }) => <Tag color={status >= 500 ? 'red' : status >= 409 ? 'orange' : 'gold'}>{status}</Tag>;

export const ListTags = ({ values, color }: { values?: string[]; color?: string }) =>
  values?.length ? <span className="err-tags">{values.map((v) => <Tag key={v} color={color}>{v}</Tag>)}</span> : <Typography.Text type="secondary">–</Typography.Text>;

/**
 * An error key, reason or code (APIM.API_400_MISSING_PARAMETERS) as a monospace chip. Long values wrap only after
 * ".", "_" or "-", never in the middle of a word. `size` small for secondary lines, large for page titles.
 */
export function ErrorKey({ value, size, plain }: { value?: string | null; size?: 'small' | 'large'; plain?: boolean }) {
  if (!value) return <Typography.Text type="secondary">–</Typography.Text>;
  const parts = value.split(/(?<=[._-])/);
  return (
    <code className={`err-key${size ? ` is-${size}` : ''}${plain ? ' is-plain' : ''}`}>
      {parts.map((p, i) => <Fragment key={i}>{p}{i < parts.length - 1 && <wbr />}</Fragment>)}
    </code>
  );
}

export const firstMessage = (m: ErrorMessages, lang: string) => m[lang]?.message ?? Object.values(m)[0]?.message ?? '';

export function MessagesTable({ messages, defaultLanguage }: { messages: ErrorMessages; defaultLanguage: string }) {
  return (
    <Table size="small" pagination={false} rowKey="lang"
      dataSource={Object.entries(messages).map(([lang, m]) => ({ lang, ...m }))}
      columns={[
        { title: 'Language', dataIndex: 'lang', width: 110, render: (l: string) => <>{l}{l === defaultLanguage && <Tooltip title="Default language"><Tag color="blue" style={{ marginLeft: 6 }}>default</Tag></Tooltip>}</> },
        { title: 'Reason', dataIndex: 'reason', width: 240, render: (r: string) => <ErrorKey value={r} size="small" /> },
        { title: 'Message', dataIndex: 'message' },
      ]} />
  );
}
