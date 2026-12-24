import { Alert, Space, Table, Tag, Typography } from 'antd';
import type { LcCompat, LcFinding, LcLevel, LcProblem } from '../../types';

/** F10: colours of the change levels of ci/scripts/oas-diff.js */
export const LEVEL_COLOR: Record<LcLevel, string> = { BREAKING: 'red', WARNING: 'orange', COMPATIBLE: 'green', INFO: 'default' };

/** Compatibility of a version with its baseline (shown here and on the design page). */
export function CompatView({ c, compact }: { c: LcCompat | null | undefined; compact?: boolean }) {
  if (!c) return <Typography.Text type="secondary">Not checked yet (designs uploaded before F10 are checked at their next upload or submission).</Typography.Text>;
  if (!c.baselineVersion) return <Typography.Text type="secondary">First version of this API – nothing to compare with.</Typography.Text>;
  const shown = c.findings.filter((f) => !compact || f.level === 'BREAKING' || f.level === 'WARNING');
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space wrap>
        <span>Compared with <b>v{c.baselineVersion}</b>:</span>
        {(['BREAKING', 'WARNING', 'COMPATIBLE', 'INFO'] as LcLevel[]).map((l) => <Tag key={l} color={LEVEL_COLOR[l]}>{l.toLowerCase()} {c.counts[l]}</Tag>)}
        <span>needs <b>{c.requiredBump}</b>, is <b>{c.actualBump}</b></span>
        {c.ok ? <Tag color="green">version OK</Tag> : <Tag color="red">version check failed</Tag>}
      </Space>
      {c.problems.map((p: LcProblem) => <Alert key={p.rule} type={p.severity === 'error' ? 'error' : 'warning'} showIcon message={`${p.rule}: ${p.message}`} />)}
      {shown.length > 0 && <FindingsTable findings={shown} />}
      {c.truncated && <Typography.Text type="secondary">Only the first findings are stored.</Typography.Text>}
    </Space>
  );
}

export function FindingsTable({ findings }: { findings: LcFinding[] }) {
  return (
    <Table size="small" dataSource={findings.map((f, i) => ({ ...f, key: `${f.rule}${f.operation}${f.at}${i}` }))} pagination={findings.length > 15 ? { pageSize: 15 } : false}
      columns={[
        { title: 'Level', dataIndex: 'level', width: 110, render: (l: LcLevel) => <Tag color={LEVEL_COLOR[l]}>{l.toLowerCase()}</Tag> },
        { title: 'Rule', dataIndex: 'rule', width: 210, render: (r: string) => <code>{r}</code> },
        { title: 'Operation', dataIndex: 'operation', render: (o: string) => (o ? <code>{o}</code> : '–') },
        { title: 'Where', dataIndex: 'at', render: (a: string, f) => <>{a && <code>{a}</code>}{f.detail && <Typography.Text type="secondary"> {f.detail}</Typography.Text>}</> },
      ]} />
  );
}

