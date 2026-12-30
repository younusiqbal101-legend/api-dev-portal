import { App, Button, Card, Col, Drawer, Row, Space, Typography, Upload } from 'antd';
import { CloudUploadOutlined, FileAddOutlined, SaveOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import SpecEditor from '../../components/SpecEditor';
import { LintReportView, PageHeader } from '../../components/common';
import type { LintReport } from '../../types';
import { LibraryBrowser } from '../designgov/DesignGovernancePage';
import { LinkButton } from '../../components/ui';

/**
 * YAML authoring with live governance feedback. Saving (upload) is blocked server-side
 * while any error-severity violation exists – the button is disabled here for fast feedback.
 */
export default function DesignEditorPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { message } = App.useApp();
  const [spec, setSpec] = useState('');
  const [report, setReport] = useState<LintReport | null>(null);
  const [linting, setLinting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const timer = useRef<number>();

  useEffect(() => {
    if (id) api.designs.get(id).then((d) => setSpec(d.spec_yaml));
  }, [id]);

  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!spec.trim()) return setReport(null);
    timer.current = window.setTimeout(async () => {
      setLinting(true);
      try {
        setReport(await api.governance.lint(spec));
      } finally {
        setLinting(false);
      }
    }, 700);
    return () => window.clearTimeout(timer.current);
  }, [spec]);

  const loadSample = async () => setSpec(await (await fetch('/samples/customer-accounts-v1.yaml')).text());
  const loadTemplate = async () => setSpec(await (await fetch('/samples/api-design-template.yaml')).text());

  const addHeaders = async () => {
    setAdding(true);
    try {
      const r = await api.governance.standardHeaders(spec);
      setSpec(r.spec);
      const done = [headersMissing && 'standard headers added to every resource', r.errorUpdated && 'error object updated'].filter(Boolean).join(', ');
      message.success(r.added ? `${done ? done[0].toUpperCase() + done.slice(1) : 'Specification updated'} – check and save` : 'The specification already has the standard headers and error object');
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setAdding(false);
    }
  };
  const errorOutdated = !!report?.violations.some((v) => v.ruleId === 'RESP-003' && v.path === 'components.schemas.Error');
  const headersMissing = !!report?.violations.some((v) => v.ruleId === 'HDR-001' || v.ruleId === 'HDR-002');

  const save = async () => {
    setSaving(true);
    try {
      const d = id ? await api.designs.updateSpec(id, spec) : await api.designs.create(spec);
      message.success('Specification saved');
      nav(`/designs/${d.id}`);
    } catch (e) {
      const b = errorBody(e);
      if (b.code === 'GOVERNANCE_VIOLATION') setReport(b.details);
      message.error(b.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title={id ? 'Edit API design' : 'New API design'}
        subtitle="Write or upload an OpenAPI 3 YAML that follows the enterprise API design guidelines"
        extra={
          <>
            <Upload accept=".yaml,.yml,.json" showUploadList={false} beforeUpload={(f) => { f.text().then(setSpec); return false; }}>
              <Button icon={<CloudUploadOutlined />}>Upload YAML</Button>
            </Upload>
            {!id && <Button icon={<FileAddOutlined />} onClick={loadTemplate}>Load blank template</Button>}
            {!id && <Button icon={<FileAddOutlined />} onClick={loadSample}>Load reference sample</Button>}
            {!id && <LinkButton to="/yaml-generator/new">Generate from documents</LinkButton>}
            {(headersMissing || errorOutdated) && <Button loading={adding} onClick={addHeaders}>{headersMissing ? 'Add standard headers' : 'Update error object'}</Button>}
            <Button onClick={() => setLibOpen(true)}>Standards library</Button>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!report?.valid || linting} onClick={save}>Save design</Button>
          </>
        }
      />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}><SpecEditor value={spec} onChange={setSpec} /></Col>
        <Col xs={24} lg={10}>
          <Card title={<Space>Governance check {linting && <Typography.Text type="secondary">checking…</Typography.Text>}</Space>} size="small">
            {report ? <LintReportView report={report} compact /> : <Typography.Text type="secondary">Start typing or upload a specification.</Typography.Text>}
          </Card>
        </Col>
      </Row>
      <Drawer title="Standards library – copy a $ref into your spec" width={720} open={libOpen} onClose={() => setLibOpen(false)}>
        <LibraryBrowser compact />
      </Drawer>
    </>
  );
}
