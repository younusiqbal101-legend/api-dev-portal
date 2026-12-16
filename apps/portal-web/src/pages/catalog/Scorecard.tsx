import { Card, Col, Progress, Row, Table, Tag, Tooltip, Typography } from 'antd';
import { ShieldCheck } from 'lucide-react';
import { EmptyState } from '../../components/feedback';

/**
 * Governance scorecard of a published API: how well the spec follows the design, security and documentation rules of
 * the active ruleset. Shown as a grade on catalog cards and in full on the API page.
 */
export interface ScorecardData {
  overall: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'E';
  categories?: Record<'design' | 'security' | 'documentation', { score: number; errors: number; warnings: number; infos: number }>;
  findings?: { ruleId: string; category: string; severity: 'error' | 'warn' | 'info'; description: string; count: number }[];
}

const GRADE_COLOR: Record<ScorecardData['grade'], string> = { A: 'green', B: 'cyan', C: 'gold', D: 'orange', E: 'red' };
const SEVERITY_COLOR = { error: 'red', warn: 'orange', info: 'blue' } as const;

export const ScoreBadge = ({ score }: { score: ScorecardData }) => (
  <Tooltip title={`Governance score ${score.overall}/100 – design, security and documentation rules`}>
    <Tag color={GRADE_COLOR[score.grade]} bordered={false} style={{ fontWeight: 600, marginInlineEnd: 0 }}>{score.grade} · {score.overall}</Tag>
  </Tooltip>
);

export function ScorecardPanel({ score }: { score: ScorecardData }) {
  const cats = score.categories!;
  return (
    <Card>
      <Row gutter={[24, 16]} align="middle">
        <Col xs={24} md={6} style={{ textAlign: 'center' }}>
          <Progress type="dashboard" percent={score.overall} format={() => <>{score.grade}<div style={{ fontSize: 13 }}>{score.overall}/100</div></>} />
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
            Scored against the active governance ruleset. Security weighs 40 %, design 35 %, documentation 25 %.
          </Typography.Paragraph>
        </Col>
        <Col xs={24} md={18}>
          {(['security', 'design', 'documentation'] as const).map((k) => (
            <div key={k} style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography.Text strong style={{ textTransform: 'capitalize' }}>{k}</Typography.Text>
                <Typography.Text type="secondary">
                  {cats[k].errors + cats[k].warnings + cats[k].infos === 0 ? 'no findings' : `${cats[k].errors} errors · ${cats[k].warnings} warnings · ${cats[k].infos} info`}
                </Typography.Text>
              </div>
              <Progress percent={cats[k].score} showInfo={false} aria-label={`${k} score ${cats[k].score} of 100`} />
            </div>
          ))}
        </Col>
      </Row>
      {score.findings?.length ? (
        <Table size="small" rowKey="ruleId" pagination={false} dataSource={score.findings} style={{ marginTop: 8 }}
          columns={[
            { title: 'Rule', dataIndex: 'ruleId', width: 110 },
            { title: 'Severity', dataIndex: 'severity', width: 100, render: (s: 'error' | 'warn' | 'info') => <Tag color={SEVERITY_COLOR[s]}>{s}</Tag> },
            { title: 'What to improve', dataIndex: 'description' },
            { title: 'Findings', dataIndex: 'count', width: 90, align: 'right' },
          ]} />
      ) : (
        <EmptyState compact icon={ShieldCheck} title="Follows every governance rule" description="No findings against the active ruleset." />
      )}
    </Card>
  );
}
