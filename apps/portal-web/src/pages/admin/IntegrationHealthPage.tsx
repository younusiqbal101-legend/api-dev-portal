import { Alert, Button, Card, Col, List, Row, Statistic, Table, Tag, theme, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { PageHeader } from '../../components/common';
import PlatformArtifactsCard from './PlatformArtifactsCard';

const COLOR: Record<string, string> = { OK: 'success', WARN: 'warning', FAIL: 'error', MOCK: 'default' };

/** ADMIN: live connectivity / permission check of every external system (same checks as `npm run preflight`). */
export default function IntegrationHealthPage() {
  const { data, isFetching, refetch } = useQuery({ queryKey: ['integration-health'], queryFn: api.admin.health, refetchOnWindowFocus: false });
  const failed = data?.checks.filter((c) => c.status === 'FAIL').length ?? 0;
  const { token } = theme.useToken();
  const count = (s: string) => data?.checks.filter((c) => c.status === s).length ?? 0;

  return (
    <>
      <PageHeader title="Integration health" subtitle="Checks Apigee X, Secret Manager, GitHub, Jenkins, Confluence, e-mail and the AI analyzer with the configured credentials"
        extra={<Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()}>Run checks</Button>} />
      {data && (
        <Alert style={{ marginBottom: 16 }} showIcon
          type={data.mode === 'mock' ? 'info' : failed ? 'error' : 'success'}
          message={data.mode === 'mock'
            ? 'INTEGRATIONS_MODE=mock – every external system is simulated. Set INTEGRATIONS_MODE=live to use real systems.'
            : failed ? `${failed} integration(s) failing – provisioning, onboarding or documentation will fail until fixed.`
              : `Live mode${Array.isArray(data.mocked) && data.mocked.length ? ` (still mocked: ${data.mocked.join(', ')})` : ''} – no failures.`} />
      )}
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        {[
          { label: 'Working', value: count('OK'), color: token.colorSuccessText },
          { label: 'Warnings', value: count('WARN'), color: count('WARN') ? token.colorWarningText : undefined },
          { label: 'Failing', value: failed, color: failed ? token.colorErrorText : undefined },
          { label: 'Simulated (mock)', value: count('MOCK') },
        ].map((t) => (
          <Col xs={12} lg={6} key={t.label}>
            <Card size="small" style={{ height: '100%' }}><Statistic title={t.label} value={t.value} loading={!data && isFetching} valueStyle={t.color ? { color: t.color } : undefined} /></Card>
          </Col>
        ))}
      </Row>
      <Card>
        <Table rowKey="name" loading={isFetching} dataSource={data?.checks} pagination={false}
          columns={[
            { title: 'Integration', dataIndex: 'name', width: 200 },
            { title: 'Status', dataIndex: 'status', width: 90, render: (s) => <Tag color={COLOR[s]}>{s}</Tag> },
            { title: 'Details', dataIndex: 'message', responsive: ['sm'], onCell: () => ({ style: { overflowWrap: 'anywhere' } }), render: (m) => <Typography.Text style={{ fontSize: 12 }}>{m}</Typography.Text> },
            { title: 'What to do', dataIndex: 'hints', responsive: ['md'], render: (h: string[]) => (h.length ? <List size="small" dataSource={h} renderItem={(x) => <List.Item style={{ padding: '2px 0', fontSize: 12 }}>{x}</List.Item>} /> : '–') },
            { title: 'ms', dataIndex: 'durationMs', width: 70, responsive: ['lg'] },
          ]} />
      </Card>
      <PlatformArtifactsCard />
    </>
  );
}
