import { Button, Card, Flex, Segmented, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { PageHeader } from '../../components/common';
import { downloadText } from '../../utils/download';
import { useScreen } from '../../layout/shellTheme';

/** Read-only view of the active governance ruleset that every YAML is checked against. */
export default function GuidelinesPage() {
  const [cat, setCat] = useState('all');
  const { phone } = useScreen();
  const { data, isLoading } = useQuery({ queryKey: ['rules'], queryFn: api.governance.rules });
  const all = data?.rules ?? [];
  const rules = all.filter((r) => cat === 'all' || r.category === cat);
  const n = (c: string) => all.filter((r) => c === 'all' || r.category === c).length;
  const on = rules.filter((r) => r.enabled);
  const sev = (r: (typeof all)[number]) => (r.enabled ? <Tag color={{ error: 'red', warn: 'orange', info: 'blue' }[r.severity as string]}>{r.severity}</Tag> : <Tag>disabled</Tag>);
  return (
    <>
      <PageHeader title="API guidelines & governance rules"
        subtitle={data?.ruleset ? `Active ruleset: ${data.ruleset.name} v${data.ruleset.version}` : 'Default ruleset'}
        extra={<Button title="Lint your YAML in VS Code (Spectral extension) or CI with the same rules"
          onClick={async () => downloadText('.spectral.yaml', await api.governance.spectral(), 'text/yaml')}>Download Spectral ruleset</Button>} />
      <Card>
        <Typography.Paragraph>
          Specifications are checked automatically on every edit and upload. <Tag color="red">error</Tag> rules block upload and submission;
          <Tag color="orange">warn</Tag> rules are reported to reviewers. The full guidelines live in <code>docs/04-api-design-guidelines.md</code> and
          <code>docs/06-security-guidelines.md</code>.
        </Typography.Paragraph>
        <Flex wrap gap="8px 16px" align="center" style={{ marginBottom: 12 }}>
          <Segmented style={{ maxWidth: '100%', overflowX: 'auto' }} value={cat} onChange={(v) => setCat(v as string)}
            options={['all', 'design', 'security', 'documentation'].map((c) => ({ value: c, label: `${phone && c === 'documentation' ? 'docs' : c} (${n(c)})` }))} />
          <Typography.Text type="secondary">
            {rules.length} rules · <Typography.Text type="danger">{on.filter((r) => r.severity === 'error').length} block upload</Typography.Text>
            {' · '}<Typography.Text type="warning">{on.filter((r) => r.severity === 'warn').length} warn</Typography.Text>
            {rules.length > on.length && ` · ${rules.length - on.length} disabled`}
          </Typography.Text>
        </Flex>
        <Table rowKey="id" loading={isLoading} dataSource={rules} pagination={false} size="small"
          columns={[
            { title: 'Rule', dataIndex: 'id', width: phone ? 96 : 110, render: (id, r) => <><span className="nowrap">{id}</span>{phone && <div>{sev(r)}</div>}</> },
            { title: 'Category', dataIndex: 'category', width: 130, responsive: ['sm'], render: (c) => <Tag>{c}</Tag> },
            { title: 'Description', dataIndex: 'description', render: (d: string) => <span style={{ overflowWrap: 'anywhere' }}>{d}</span> },
            { title: 'Guideline', dataIndex: 'guideline', width: 120, responsive: ['md'] },
            { title: 'Severity', dataIndex: 'severity', width: 100, responsive: ['sm'], render: (_s, r) => sev(r) },
          ]} />
      </Card>
    </>
  );
}
