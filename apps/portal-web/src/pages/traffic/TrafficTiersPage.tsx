import { useState } from 'react';
import { Alert, App, Button, Card, Col, Form, Input, InputNumber, Modal, Row, Select, Switch, Table, Tag, Typography } from 'antd';
import { Hint, KeyText } from '../../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { PageHeader } from '../../components/common';
import type { TrafficTier } from '../../types';
import { useScreen } from '../../layout/shellTheme';
import { PO, QuotaText, spikeRule, TIME_UNITS } from './trafficCommon';

/**
 * Tier catalogue (F4.2, owned by the product owner): the product-level allowance a developer picks for an API product
 * in the development form. Changing a tier does not change existing products; it is used for new / regenerated ones.
 */
export default function TrafficTiersPage() {
  const { hasRole } = useAuth();
  const sm = !useScreen().phone;
  const qc = useQueryClient();
  const { message } = App.useApp();
  const canEdit = hasRole(PO);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<TrafficTier | 'new' | null>(null);
  const [form] = Form.useForm();
  const tiers = useQuery({ queryKey: ['traffic-tiers', showAll], queryFn: () => api.traffic.tiers(showAll) });

  const open = (t: TrafficTier | 'new') => {
    setEditing(t);
    form.resetFields();
    if (t !== 'new')
      form.setFieldsValue({
        code: t.code, name: t.name, description: t.description, quotaLimit: t.quota_limit, quotaInterval: t.quota_interval, quotaUnit: t.quota_unit,
        spike: t.spike, maxPayloadKb: t.max_payload_kb, supportLevel: t.support_level, price: t.price, sortOrder: t.sort_order, active: t.active,
      });
    else form.setFieldsValue({ quotaInterval: 1, quotaUnit: 'day', sortOrder: 100, active: true });
  };

  const save = async () => {
    const v = await form.validateFields();
    const body = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== '' && x !== undefined));
    try {
      if (editing === 'new') await api.traffic.createTier(body);
      else {
        delete body.code;
        await api.traffic.updateTier((editing as TrafficTier).id, body);
      }
      message.success('Tier saved');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['traffic-tiers'] });
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  return (
    <>
      <PageHeader title="Tiers" subtitle="Product-level allowances (quota + spike arrest) offered to consumers. The developer picks a tier for each API product."
        extra={canEdit && <Button type="primary" onClick={() => open('new')}>New tier</Button>} />
      <Alert type="info" showIcon style={{ marginBottom: 16 }}
        message="How tiers are used"
        description="The tier's quota becomes the API product quota (the product level), its spike rate the product attribute traffic.spike. Consumers who need more ask through My Apps → Request higher quota; the product owner approves it as a consumer limit." />
      <Card size="small" extra={<span>Show inactive <Switch size="small" checked={showAll} onChange={setShowAll} /></span>}>
        <Table<TrafficTier> rowKey="id" size="small" loading={tiers.isLoading} dataSource={tiers.data} pagination={false}
          columns={[
            { title: 'Code', dataIndex: 'code', responsive: ['sm'], render: (c: string, t) => <><KeyText>{c}</KeyText>{!t.active && <Tag style={{ marginLeft: 6 }}>inactive</Tag>}</> },
            { title: 'Name', dataIndex: 'name', render: (n: string, t) => <div style={{ minWidth: sm ? 140 : 96 }}>{n}{/* Phones: the code (and inactive) beside the name instead of its own column */}{!sm && <> <KeyText size="small">{t.code}</KeyText>{!t.active && <Tag style={{ marginLeft: 6 }}>inactive</Tag>}</>}{t.description && <Hint block>{t.description}</Hint>}</div> },
            { title: 'Allowance', render: (_: unknown, t) => <QuotaText quota={{ limit: t.quota_limit, interval: t.quota_interval, unit: t.quota_unit }} spike={t.spike} /> },
            { title: 'Max payload', dataIndex: 'max_payload_kb', responsive: ['md'], render: (v: number | null) => (v ? `${v} KB` : '–') },
            { title: 'Support', dataIndex: 'support_level', responsive: ['lg'], render: (v: string | null) => v ?? '–' },
            { title: 'Commercial note', dataIndex: 'price', responsive: ['lg'], render: (v: string | null) => v ?? '–' },
            ...(canEdit ? [{ title: '', width: sm ? 80 : 56, render: (_: unknown, t: TrafficTier) => <Button size="small" onClick={() => open(t)}>Edit</Button> }] : []),
          ]} />
      </Card>

      <Modal open={!!editing} title={editing === 'new' ? 'New tier' : `Edit tier ${(editing as TrafficTier | null)?.code ?? ''}`} onOk={save} onCancel={() => setEditing(null)} okText="Save" width={640} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col xs={24} sm={8}><Form.Item name="code" label="Code" rules={[{ required: true }, { pattern: /^[A-Za-z][A-Za-z0-9_]{1,29}$/, message: 'Letters, digits, _' }]}><Input disabled={editing !== 'new'} placeholder="GOLD" /></Form.Item></Col>
            <Col xs={24} sm={16}><Form.Item name="name" label="Name" rules={[{ required: true, min: 2 }]}><Input placeholder="Gold" /></Form.Item></Col>
          </Row>
          <Form.Item name="description" label="Description"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
          <Row gutter={12}>
            <Col xs={24} sm={10}><Form.Item name="quotaLimit" label="Quota" rules={[{ required: true }]}><InputNumber min={1} max={1_000_000_000} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={24} sm={5}><Form.Item name="quotaInterval" label="Interval"><InputNumber min={1} max={1000} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={24} sm={9}><Form.Item name="quotaUnit" label="Unit" rules={[{ required: true }]}><Select options={TIME_UNITS} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} sm={8}><Form.Item name="spike" label="Spike arrest" rules={[spikeRule]}><Input placeholder="50ps" /></Form.Item></Col>
            <Col xs={24} sm={8}><Form.Item name="maxPayloadKb" label="Max payload (KB)"><InputNumber min={1} max={10240} style={{ width: '100%' }} /></Form.Item></Col>
            <Col xs={24} sm={8}><Form.Item name="sortOrder" label="Sort order"><InputNumber min={0} max={1000} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} sm={12}><Form.Item name="supportLevel" label="Support level"><Input placeholder="Business hours, 8h response" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="price" label="Commercial note" tooltip="Information only – monetization is not part of F4"><Input /></Form.Item></Col>
          </Row>
          {editing !== 'new' && <Form.Item name="active" label="Active" valuePropName="checked"><Switch /></Form.Item>}
        </Form>
      </Modal>
    </>
  );
}
