import { App, Button, Card, Select, Switch, Table, Tag } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { PageHeader, fmtDate } from '../../components/common';
import { downloadText } from '../../utils/download';

type RuleState = Record<string, { enabled: boolean; severity: string }>;

/** Governance team tunes rule severity / enablement and publishes a new ruleset version. */
export default function RulesetPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['rules'], queryFn: api.governance.rules });
  const history = useQuery({ queryKey: ['rulesets'], queryFn: api.governance.rulesets });
  const [state, setState] = useState<RuleState>({});

  useEffect(() => {
    if (data) setState(Object.fromEntries(data.rules.map((r) => [r.id, { enabled: r.enabled, severity: r.severity }])));
  }, [data]);

  const publish = async () => {
    try {
      await api.governance.publish(data?.ruleset?.name ?? 'enterprise-default', state);
      message.success('New ruleset version published and activated');
      qc.invalidateQueries({ queryKey: ['rules'] });
      qc.invalidateQueries({ queryKey: ['rulesets'] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  const exportSpectral = async () => {
    try {
      downloadText('.spectral.yaml', await api.governance.spectral(), 'text/yaml');
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  return (
    <>
      <PageHeader title="Governance rulesets" subtitle="Changes apply to new uploads and re-submissions"
        extra={<>
          <Button onClick={exportSpectral} title="The active ruleset as .spectral.yaml – for IDEs, CI pipelines and Apigee API hub">Export for Spectral / API hub</Button>
          <Button type="primary" onClick={publish}>Publish new version</Button>
        </>} />
      <Card>
        <Table rowKey="id" loading={isLoading} dataSource={data?.rules} pagination={false} size="small"
          columns={[
            { title: 'Rule', dataIndex: 'id', width: 110, render: (id) => <span className="nowrap">{id}</span> },
            { title: 'Category', dataIndex: 'category', width: 120, render: (c) => <Tag>{c}</Tag> },
            { title: 'Description', dataIndex: 'description' },
            { title: 'Enabled', width: 90, render: (_, r) => <Switch size="small" checked={state[r.id]?.enabled} onChange={(v) => setState({ ...state, [r.id]: { ...state[r.id], enabled: v } })} /> },
            { title: 'Severity', width: 130, render: (_, r) => (
              <Select size="small" style={{ width: 110 }} value={state[r.id]?.severity} onChange={(v) => setState({ ...state, [r.id]: { ...state[r.id], severity: v } })}
                options={['error', 'warn', 'info'].map((s) => ({ value: s, label: s }))} />
            ) },
          ]} />
      </Card>
      <Card title="Version history" style={{ marginTop: 16 }}>
        <Table rowKey="id" size="small" dataSource={history.data} pagination={false}
          columns={[{ title: 'Name', dataIndex: 'name' }, { title: 'Version', dataIndex: 'version' }, { title: 'Active', dataIndex: 'active', render: (a) => (a ? <Tag color="green">active</Tag> : '') },
            { title: 'Created', dataIndex: 'created_at', render: fmtDate }]} />
      </Card>
    </>
  );
}
