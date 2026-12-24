import { Alert, App, Badge, Button, Card, Col, Empty, List, Row, Space, Spin, Table, Tabs, Tag, Typography, Flex } from 'antd';
import { Descriptions } from '../../components/ui';
import { DownloadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import SwaggerUI from 'swagger-ui-react';
import 'swagger-ui-react/swagger-ui.css';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import SpecEditor from '../../components/SpecEditor';
import ProvisioningTimeline from '../../components/ProvisioningTimeline';
import { ConsumerTypeTag, LintReportView, PageHeader, StatusTag, fmtDate, DESC_COLUMNS_WIDE } from '../../components/common';
import type { GenerationResult, LintReport } from '../../types';

function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/yaml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/** One generated specification: edit, re-check, preview, download, hand over to the design workflow. */
function ResultPanel({ jobId, index, result, version }: { jobId: string; index: number; result: GenerationResult; version: string }) {
  const { message } = App.useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [yaml, setYaml] = useState(result.yaml);
  const [lint, setLint] = useState<LintReport | null>(result.lint);
  const [busy, setBusy] = useState<string>();
  const dirty = yaml !== result.yaml;
  const fileName = `${result.apiName}-v${version.split('.')[0]}.yaml`;

  useEffect(() => {
    setYaml(result.yaml);
    setLint(result.lint);
  }, [result.yaml, result.lint]);

  const act = async (kind: 'check' | 'save' | 'design') => {
    setBusy(kind);
    try {
      if (kind === 'check') setLint(await api.governance.lint(yaml));
      if (kind === 'save') {
        const r = await api.specGen.saveResult(jobId, index, yaml);
        setLint(r.lint);
        message.success('Changes saved');
        qc.invalidateQueries({ queryKey: ['spec-generation', jobId] });
      }
      if (kind === 'design') {
        if (dirty) await api.specGen.saveResult(jobId, index, yaml);
        const d = await api.specGen.createDesign(jobId, index);
        message.success('Design draft created – review and submit it for design governance approval');
        nav(`/designs/${d.id}`);
      }
    } catch (e) {
      const b = errorBody(e);
      if (b.code === 'GOVERNANCE_VIOLATION') setLint(b.details);
      message.error(b.message);
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Card
      title={<Space>{result.title}<Tag>{result.apiName}</Tag>{result.integrationPoint && <Tag color="purple">integration point: {result.integrationPoint}</Tag>}{result.edited && <Tag color="orange">edited</Tag>}</Space>}
      extra={
        <Space>
          <Button onClick={() => act('check')} loading={busy === 'check'}>Re-check</Button>
          <Button onClick={() => act('save')} loading={busy === 'save'} disabled={!dirty}>Save changes</Button>
          <Button icon={<DownloadOutlined />} onClick={() => download(fileName, yaml)}>Download YAML</Button>
          {result.designId ? (
            <Link to={`/designs/${result.designId}`}><Button type="primary">Open design</Button></Link>
          ) : (
            <Button type="primary" onClick={() => act('design')} loading={busy === 'design'} disabled={!lint?.valid}>Create design draft</Button>
          )}
        </Space>
      }
    >
      <Tabs
        items={[
          { key: 'yaml', label: 'YAML', children: <SpecEditor value={yaml} onChange={setYaml} height="60vh" /> },
          { key: 'lint', label: <Badge dot={!!lint && !lint.valid} offset={[6, 0]}>Governance report</Badge>, children: lint ? <LintReportView report={lint} /> : <Typography.Text type="secondary">Not checked yet</Typography.Text> },
          { key: 'preview', label: 'Preview', children: <SwaggerUI spec={yaml} supportedSubmitMethods={[]} /> }, // swagger-ui accepts a YAML string
          {
            key: 'trace', label: `Traceability (${result.traceability.length})`, children: (
              <Table size="small" pagination={false} dataSource={result.traceability.map((r, i) => ({ ...r, key: `${r.ref}-${i}` }))} locale={{ emptyText: 'No requirement ids were referenced' }}
                columns={[{ title: 'Requirement', dataIndex: 'ref' }, { title: 'Method', dataIndex: 'method', render: (m) => <Tag>{m}</Tag> },
                  { title: 'Path', dataIndex: 'path', render: (p) => <code>{p}</code> }, { title: 'Operation', dataIndex: 'operationId' }]} />
            ),
          },
        ]}
      />
    </Card>
  );
}

export default function SpecGenJobPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { data: job, isLoading } = useQuery({
    queryKey: ['spec-generation', id],
    queryFn: () => api.specGen.get(id!),
    refetchInterval: (q) => (q.state.data?.status === 'PROCESSING' ? 2500 : false),
  });
  if (isLoading || !job) return <Spin />;
  const bp = job.blueprint;

  return (
    <>
      <PageHeader
        title={<>{job.title} <StatusTag status={job.status} /></>}
        subtitle={<>Created {fmtDate(job.created_at)} · <ConsumerTypeTag type={job.input.consumerType} /> · {job.input.dataClassification} · analyzer: {job.analyzer ?? '…'}</>}
        extra={job.status === 'FAILED' && <Button danger onClick={async () => { await api.specGen.retry(job.id); qc.invalidateQueries({ queryKey: ['spec-generation', id] }); }}>Retry</Button>}
      />
      <Flex vertical gap={16}>{job.status === 'FAILED' && <Alert type="error" showIcon message="Generation failed" description={job.error} />}
      <Tabs
        defaultActiveKey={job.status === 'COMPLETED' ? 'results' : 'progress'}
        items={[
          {
            key: 'results', label: `Generated YAML (${job.results.length})`, children: job.results.length ? (
              <Space direction="vertical" style={{ width: '100%' }} size="large">
                {job.results.length > 1 && <Alert type="info" showIcon message={`${job.results.length} integration points were identified – one API specification (one Apigee proxy) each.`} />}
                {job.results.map((r, i) => <ResultPanel key={r.apiName} jobId={job.id} index={i} result={r} version={job.input.version} />)}
              </Space>
            ) : <Empty description={job.status === 'PROCESSING' ? 'Generating…' : 'No specification generated'} />,
          },
          {
            key: 'analysis', label: 'Analysis', children: (
              <Row gutter={16}>
                <Col xs={24} sm={14}>
                  <Card title="APIs identified" size="small">
                    {bp ? (
                      <>
                        <Typography.Paragraph>{bp.summary}</Typography.Paragraph>
                        <Table size="small" rowKey="apiName" pagination={false} dataSource={bp.apis}
                          columns={[
                            { title: 'API', dataIndex: 'apiName' },
                            { title: 'Integration point', dataIndex: 'integrationPoint' },
                            { title: 'Backend', render: (_, a) => a.backend?.host ?? '–' },
                            { title: 'Resources', render: (_, a) => a.resources.map((r: any) => <Tag key={r.name}>{r.name}{r.parent ? ` (in ${r.parent})` : ''}</Tag>) },
                            { title: 'Operations', render: (_, a) => a.resources.reduce((n: number, r: any) => n + r.operations.length, 0) },
                          ]} />
                      </>
                    ) : <Typography.Text type="secondary">Analysis not finished</Typography.Text>}
                  </Card>
                </Col>
                <Col xs={24} sm={10}>
                  <Card title="Assumptions" size="small"><List size="small" dataSource={bp?.assumptions ?? []} renderItem={(a) => <List.Item>{a}</List.Item>} /></Card>
                  <Card title="Open questions – resolve before submitting" size="small" style={{ marginTop: 16 }}>
                    <List size="small" dataSource={bp?.openQuestions ?? []} locale={{ emptyText: 'None' }} renderItem={(q) => <List.Item>{q}</List.Item>} />
                  </Card>
                </Col>
              </Row>
            ),
          },
          {
            key: 'documents', label: `Documents (${job.documents.length})`, children: (
              <Table size="small" rowKey="id" pagination={false} dataSource={job.documents}
                columns={[{ title: 'File', dataIndex: 'file_name' }, { title: 'Type', dataIndex: 'doc_type', render: (t) => <Tag>{t}</Tag> },
                  { title: 'Size', dataIndex: 'size_bytes', render: (s) => `${(s / 1024).toFixed(1)} KB` }, { title: 'Extracted characters', dataIndex: 'text_chars', render: (c) => c ?? '–' }]} />
            ),
          },
          { key: 'progress', label: 'Progress', children: <Card><ProvisioningTimeline run={job.run} /></Card> },
          {
            key: 'context', label: 'Input', children: (
              <Descriptions bordered size="small" column={DESC_COLUMNS_WIDE}>
                {Object.entries(job.input).filter(([k]) => k !== 'idp').map(([k, val]) => <Descriptions.Item key={k} label={k}>{String(val)}</Descriptions.Item>)}
              </Descriptions>
            ),
          },
        ]}
      /></Flex>
    </>
  );
}
