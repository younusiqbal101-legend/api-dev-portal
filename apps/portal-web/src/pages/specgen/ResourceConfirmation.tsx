import { Alert, App, AutoComplete, Button, Card, Col, Empty, Flex, Form, Input, Row, Select, Space, Table, Tag, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { Tags } from '../../components/common';
import { Hint, KeyText, MethodTag } from '../../components/ui';
import type { GenerationJob, PlannedApi, PlannedOperation, ResourcePlan } from '../../types';
import { KINDS, kindLabel } from './options';

const NAME = { pattern: /^[A-Za-z][A-Za-z0-9 _-]*$/, message: 'letters, digits, spaces and hyphens' };

const toPlan = (apis: PlannedApi[]): ResourcePlan => ({
  apis: apis.map((a) => ({ index: a.index, operations: a.operations.map(({ resource, parent, kind, actionName }) => ({ resource, parent, kind, actionName })) })),
});

type NewOperation = Pick<PlannedOperation, 'resource' | 'parent' | 'kind' | 'actionName'>;

function AddResource({ planned, busy, onAdd }: { planned: PlannedApi; busy: boolean; onAdd: (o: NewOperation) => Promise<boolean> }) {
  const [form] = Form.useForm<NewOperation>();
  const kind = Form.useWatch('kind', form);
  const resource = Form.useWatch('resource', form);
  const names = [...new Set(planned.operations.map((o) => o.resource))];
  const isNew = !!resource?.trim() && !names.includes(resource.trim());
  return (
    <Form form={form} layout="vertical" initialValues={{ kind: 'LIST' }}
      onFinish={async (v) => {
        const known = planned.operations.find((o) => o.resource === v.resource.trim());
        if (await onAdd({ resource: v.resource.trim(), kind: v.kind, parent: known ? known.parent : v.parent, actionName: v.kind === 'ACTION' ? v.actionName : undefined })) form.resetFields();
      }}>
      <Row gutter={16}>
        <Col xs={24} sm={7}>
          <Form.Item name="resource" label="Resource (plural noun)" rules={[{ required: true, min: 2, max: 60 }, NAME]}>
            <AutoComplete options={names.map((n) => ({ value: n }))} placeholder="e.g. returns" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={5}><Form.Item name="kind" label="Operation"><Select options={KINDS} /></Form.Item></Col>
        {kind === 'ACTION' && (
          <Col xs={24} sm={5}><Form.Item name="actionName" label="Action name" rules={[{ required: true, max: 40 }, NAME]}><Input placeholder="e.g. cancel" /></Form.Item></Col>
        )}
        {isNew && names.length > 0 && (
          <Col xs={24} sm={5}><Form.Item name="parent" label="Belongs to (optional)"><Select allowClear options={names.map((n) => ({ value: n, label: n }))} /></Form.Item></Col>
        )}
        <Col xs={24} sm={6}><Form.Item><Button htmlType="submit" icon={<PlusOutlined />} loading={busy}>Add resource</Button></Form.Item></Col>
      </Row>
    </Form>
  );
}

/** No target specification was shared: the designer decides which resources are built before any YAML is written. */
export default function ResourceConfirmation({ job }: { job: GenerationJob }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [apis, setApis] = useState<PlannedApi[]>(job.plan ?? []);
  const [busy, setBusy] = useState<string>();
  const total = apis.reduce((n, a) => n + a.operations.length, 0);
  const building = apis.filter((a) => a.operations.length).length;

  const add = async (a: PlannedApi, o: NewOperation) => {
    setBusy(`add-${a.index}`);
    try {
      const next = apis.map((x) => (x.index === a.index ? { ...x, operations: [...x.operations, { ...o, method: '', path: '', operationId: '', sourceRefs: [] }] } : x));
      const preview = await api.specGen.previewPlan(job.id, toPlan(next));
      setApis(next.map((x) => preview.find((p) => p.index === x.index) ?? x));
      return true;
    } catch (e) {
      message.error(errorBody(e).message);
      return false;
    } finally {
      setBusy(undefined);
    }
  };
  const remove = (a: PlannedApi, o: PlannedOperation) =>
    setApis(apis.map((x) => (x.index === a.index ? { ...x, operations: x.operations.filter((y) => y !== o) } : x)));

  const confirm = async () => {
    setBusy('confirm');
    try {
      await api.specGen.confirm(job.id, toPlan(apis));
      message.success('Resources confirmed – generating the YAML');
      await qc.invalidateQueries({ queryKey: ['spec-generation', job.id] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Flex vertical gap="middle">
      <Alert type="warning" showIcon message="Confirm the resources to build"
        description={`No target specification covers ${apis.length === 1 ? 'this API' : 'these APIs'}. The list below comes from your documents: remove what is not needed, add what is missing, then confirm. No YAML is generated before that.`} />
      {apis.map((a) => (
        <Card key={a.index} size="small" title={<Space wrap>{a.title}<KeyText>{a.apiName}</KeyText>{a.integrationPoint && <Hint>integration point: {a.integrationPoint}</Hint>}</Space>}
          extra={<Typography.Text type="secondary">{a.operations.length} {a.operations.length === 1 ? 'resource' : 'resources'}</Typography.Text>}>
          <Flex vertical gap="middle">
            <Table<PlannedOperation> size="small" pagination={false} rowKey={(o) => `${o.kind} ${o.resource} ${o.actionName ?? ''}`} dataSource={a.operations} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing left – no YAML is generated for this API" /> }}
              columns={[
                { title: 'Resource', render: (_, o) => <Space size={0}><MethodTag method={o.method} /><KeyText plain>{o.path}</KeyText></Space> },
                { title: 'Operation', render: (_, o) => (o.kind === 'ACTION' ? `Action: ${o.actionName}` : kindLabel(o.kind)) },
                { title: 'Requirement', render: (_, o) => (o.sourceRefs.length ? <Tags>{o.sourceRefs.map((r) => <Tag key={r}>{r}</Tag>)}</Tags> : <Hint>none</Hint>) },
                { title: '', align: 'right', render: (_, o) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${o.method} ${o.path}`} onClick={() => remove(a, o)}>Remove</Button> },
              ]} />
            <AddResource planned={a} busy={busy === `add-${a.index}`} onAdd={(o) => add(a, o)} />
          </Flex>
        </Card>
      ))}
      <Flex gap="middle" align="center" wrap>
        <Button type="primary" loading={busy === 'confirm'} disabled={!total && !job.targets.length} onClick={confirm}>Confirm and generate YAML</Button>
        <Hint>
          {total} {total === 1 ? 'resource' : 'resources'} in {building} {building === 1 ? 'API' : 'APIs'}
          {job.targets.length ? `, plus ${job.targets.length} from target specifications` : ''}
        </Hint>
      </Flex>
    </Flex>
  );
}
