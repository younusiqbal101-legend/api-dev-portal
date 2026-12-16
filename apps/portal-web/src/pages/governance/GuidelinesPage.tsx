import { Button, Card, Segmented, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { PageHeader } from '../../components/common';
import { downloadText } from '../../utils/download';

/** Read-only view of the active governance ruleset that every YAML is checked against. */
export default function GuidelinesPage() {
  const [cat, setCat] = useState('all');
  const { data, isLoading } = useQuery({ queryKey: ['rules'], queryFn: api.governance.rules });
  const rules = (data?.rules ?? []).filter((r) => cat === 'all' || r.category === cat);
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
        <Segmented style={{ marginBottom: 12 }} value={cat} onChange={(v) => setCat(v as string)} options={['all', 'design', 'security', 'documentation']} />
        <Table rowKey="id" loading={isLoading} dataSource={rules} pagination={false} size="small"
          columns={[
            { title: 'Rule', dataIndex: 'id', width: 110, render: (id) => <span className="nowrap">{id}</span> },
            { title: 'Category', dataIndex: 'category', width: 130, render: (c) => <Tag>{c}</Tag> },
            { title: 'Description', dataIndex: 'description' },
            { title: 'Guideline', dataIndex: 'guideline', width: 120 },
            { title: 'Severity', dataIndex: 'severity', width: 100, render: (s, r) => (r.enabled ? <Tag color={{ error: 'red', warn: 'orange', info: 'blue' }[s as string]}>{s}</Tag> : <Tag>disabled</Tag>) },
          ]} />
      </Card>
    </>
  );
}
