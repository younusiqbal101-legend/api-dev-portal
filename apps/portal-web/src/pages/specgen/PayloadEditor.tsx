import { Alert, App, Button, Checkbox, Collapse, Empty, Flex, Form, Input, InputNumber, Popconfirm, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { Tags } from '../../components/common';
import { Hint, KeyText } from '../../components/ui';
import type { PayloadField, PayloadObject } from '../../types';

const SIMPLE = [
  { value: 'string', label: 'Text' }, { value: 'integer', label: 'Whole number' }, { value: 'number', label: 'Decimal number' }, { value: 'boolean', label: 'Yes / no' },
  { value: 'date', label: 'Date' }, { value: 'date-time', label: 'Date and time' }, { value: 'email', label: 'E-mail address' }, { value: 'uuid', label: 'UUID' }, { value: 'object', label: 'Object without a definition' },
];
const AS = { request: 'request', response: 'response', nested: 'nested' } as const;

type Row = PayloadField & { key: string };
type Obj = Omit<PayloadObject, 'fields'> & { fields: Row[]; isNew?: boolean };
let seq = 0;
const row = (f: Partial<PayloadField> = {}): Row => ({ name: '', type: 'string', list: false, required: false, readOnly: false, ...f, key: `f${++seq}` });
const strip = ({ key: _k, ...f }: Row): PayloadField => {
  const simple = SIMPLE.some((s) => s.value === f.type);
  return {
    ...f, name: f.name.trim(), description: f.description?.trim() || undefined, target: f.target?.trim() || undefined,
    maxLength: f.type === 'string' && !f.enum?.length ? f.maxLength : undefined,
    enum: f.type === 'string' && f.enum?.length ? f.enum : undefined,
    ...(simple ? {} : { maxLength: undefined, enum: undefined }),
  };
};
const problem = (o: Obj): string | undefined => {
  if (!o.fields.length) return 'enter at least one field';
  const names = o.fields.map((f) => f.name.trim());
  const bad = names.find((n) => !/^[a-z][a-zA-Z0-9]*$/.test(n));
  if (bad !== undefined) return bad ? `"${bad}" is not camelCase (e.g. orderNumber)` : 'every field needs a name';
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) return `"${twice}" is listed twice`;
  const value = o.fields.flatMap((f) => (f.type === 'string' ? f.enum ?? [] : [])).find((v) => !/^[A-Z][A-Z0-9_]*$/.test(v));
  return value ? `the value "${value}" is not UPPER_SNAKE_CASE (e.g. IN_TRANSIT)` : undefined;
};

function FieldTable({ object, types, disabled, onChange }: { object: Obj; types: { label: string; options: { value: string; label: string }[] }[]; disabled: boolean; onChange: (fields: Row[]) => void }) {
  const set = (key: string, change: Partial<Row>) => onChange(object.fields.map((f) => (f.key === key ? { ...f, ...change } : f)));
  const check = (k: 'list' | 'required' | 'readOnly', title: string) => ({
    title, align: 'center' as const, width: 90,
    render: (_: unknown, f: Row) => <Checkbox checked={f[k]} disabled={disabled} aria-label={`${title}: ${f.name || 'new field'}`} onChange={(e) => set(f.key, { [k]: e.target.checked })} />,
  });
  return (
    <Flex vertical gap="middle">
      <Table<Row> size="small" rowKey="key" pagination={false} dataSource={object.fields} scroll={{ x: 900 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No fields yet" /> }}
        expandable={{
          expandedRowRender: (f) => (
            <Form layout="vertical" disabled={disabled}>
              <Form.Item label="Description" style={{ marginBottom: 12 }}><Input value={f.description} maxLength={500} onChange={(e) => set(f.key, { description: e.target.value })} /></Form.Item>
              {f.type === 'string' && (
                <Flex gap="middle" wrap>
                  <Form.Item label="Maximum length" style={{ marginBottom: 0 }}><InputNumber min={1} max={100000} value={f.maxLength} disabled={disabled || !!f.enum?.length} placeholder="255" onChange={(v) => set(f.key, { maxLength: v ?? undefined })} /></Form.Item>
                  <Form.Item label="Allowed values (empty = any text)" style={{ marginBottom: 0, flex: 1, minWidth: 260 }}>
                    <Select mode="tags" open={false} suffixIcon={null} tokenSeparators={[',', ' ']} value={f.enum ?? []} placeholder="e.g. OPEN, IN_TRANSIT" onChange={(v: string[]) => set(f.key, { enum: v.length ? v : undefined })} />
                  </Form.Item>
                </Flex>
              )}
            </Form>
          ),
        }}
        columns={[
          { title: 'Field', width: 200, render: (_, f) => <Input value={f.name} disabled={disabled} placeholder="camelCase" aria-label="Field name" onChange={(e) => set(f.key, { name: e.target.value })} /> },
          { title: 'Type', width: 190, render: (_, f) => <Select value={f.type} disabled={disabled} options={types} style={{ width: '100%' }} aria-label={`Type of ${f.name || 'new field'}`} onChange={(type) => set(f.key, { type })} /> },
          check('list', 'List'),
          check('required', 'Required'),
          check('readOnly', 'Read only'),
          { title: 'Field of the target', width: 200, render: (_, f) => <Input value={f.target} disabled={disabled} placeholder="same name" aria-label={`Target field of ${f.name || 'new field'}`} onChange={(e) => set(f.key, { target: e.target.value })} /> },
          { title: '', width: 50, align: 'right', render: (_, f) => <Button type="text" danger icon={<DeleteOutlined />} disabled={disabled} aria-label={`Remove ${f.name || 'field'}`} onClick={() => onChange(object.fields.filter((x) => x.key !== f.key))} /> },
        ]} />
      <div><Button icon={<PlusOutlined />} disabled={disabled} onClick={() => onChange([...object.fields, row()])}>Add field</Button></div>
    </Flex>
  );
}

/**
 * Request and response objects of a standard API. The generator proposes them from the target; here the designer changes them
 * and enters the ones that could not be derived. Saving writes them into the YAML.
 */
export default function PayloadEditor({ jobId, index, yaml, yamlChanged, designCreated }: { jobId: string; index: number; yaml: string; yamlChanged: boolean; designCreated: boolean }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({ queryKey: ['spec-generation', jobId, 'payloads', index, yaml], queryFn: () => api.specGen.payloads(jobId, index), retry: false });
  const [objects, setObjects] = useState<Obj[]>([]);
  const [open, setOpen] = useState<string[]>([]);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setObjects(data.objects.map((o) => ({ ...o, fields: o.fields.map(row) })));
    setOpen(data.objects.filter((o) => o.incomplete).map((o) => o.name));
  }, [data]);

  const saved = useMemo(() => new Map((data?.objects ?? []).map((o) => [o.name, JSON.stringify(o.fields.map((f) => strip(row(f))))])), [data]);
  const changed = objects.filter((o) => !o.locked && JSON.stringify(o.fields.map(strip)) !== (saved.get(o.name) ?? '[]'));
  const problems = changed.map((o) => [o.name, problem(o)] as const).filter((p) => p[1]);
  const incomplete = objects.filter((o) => o.incomplete);
  const disabled = yamlChanged || designCreated;

  const types = [
    { label: 'Simple', options: SIMPLE },
    { label: 'Objects of this API', options: objects.map((o) => ({ value: o.name, label: o.name })) },
    { label: 'Standards library', options: (data?.libraryObjects ?? []).map((n) => ({ value: n, label: n })) },
  ];
  const addObject = () => {
    const name = newName.trim();
    if (!/^[A-Z][A-Za-z0-9]+$/.test(name)) return message.error('Use PascalCase for the object, e.g. OrderLine');
    if (objects.some((o) => o.name === name) || data?.libraryObjects.includes(name)) return message.error(`"${name}" exists already`);
    setObjects([...objects, { name, incomplete: false, usedBy: [], fields: [row()], isNew: true }]);
    setOpen([...open, name]);
    setNewName('');
  };
  const save = async () => {
    setSaving(true);
    try {
      await api.specGen.savePayloads(jobId, index, changed.map((o) => ({ name: o.name, fields: o.fields.map(strip) })));
      message.success('Payloads saved – the YAML and its examples are updated');
      await qc.invalidateQueries({ queryKey: ['spec-generation', jobId] });
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) return <Spin />;
  if (error) return <Alert type="error" showIcon message={errorBody(error).message} />;
  return (
    <Flex vertical gap="middle">
      {designCreated ? <Alert type="info" showIcon message="A design was created from this YAML. Change its payloads in the design." />
        : yamlChanged ? <Alert type="warning" showIcon message="The YAML has changes that are not saved. Save or undo them first, then edit the payloads here." />
          : incomplete.length > 0 && (
            <Alert type="warning" showIcon message={`Enter the fields of ${incomplete.map((o) => o.name).join(', ')}`}
              description="The target does not describe these payloads, so no standard payload could be generated. The design can be created when every payload has fields." />
          )}
      <Hint>Fields consumers send and receive. They follow the portal standard, not the target; the field of the target is the mapping for the developer.</Hint>
      {objects.length ? (
        <Collapse activeKey={open} onChange={(k) => setOpen(k as string[])}
          items={objects.map((o) => ({
            key: o.name,
            label: (
              <Space wrap>
                <KeyText>{o.name}</KeyText>
                {o.incomplete && <Tag color="warning">fields needed</Tag>}
                {o.isNew && <Tag color="blue">new</Tag>}
                {!o.isNew && changed.includes(o) && <Tag color="blue">changed</Tag>}
                <Hint>{o.fields.length} {o.fields.length === 1 ? 'field' : 'fields'}</Hint>
              </Space>
            ),
            children: o.locked ? <Typography.Text type="secondary">This object is {o.locked}. Change it in the YAML.</Typography.Text> : (
              <Flex vertical gap="middle">
                {o.usedBy.length > 0 && <Tags>{o.usedBy.map((u) => <Tag key={`${u.operationId}-${u.as}`}>{u.method} {u.path} · {AS[u.as]}</Tag>)}</Tags>}
                <FieldTable object={o} types={types} disabled={disabled} onChange={(fields) => setObjects(objects.map((x) => (x.name === o.name ? { ...x, fields } : x)))} />
              </Flex>
            ),
            extra: o.isNew ? (
              <Popconfirm title={`Remove ${o.name}?`} onConfirm={() => setObjects(objects.filter((x) => x.name !== o.name))}>
                <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${o.name}`} onClick={(e) => e.stopPropagation()} />
              </Popconfirm>
            ) : undefined,
          }))} />
      ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="This API has no JSON payloads" />}
      <Flex gap="middle" wrap align="center">
        <Space.Compact>
          <Input value={newName} disabled={disabled} placeholder="New object, e.g. OrderLine" aria-label="Name of the new object" onChange={(e) => setNewName(e.target.value)} onPressEnter={addObject} />
          <Button icon={<PlusOutlined />} disabled={disabled || !newName.trim()} onClick={addObject}>Add object</Button>
        </Space.Compact>
        <Button type="primary" loading={saving} disabled={disabled || !changed.length || problems.length > 0} onClick={save}>Save payloads</Button>
        {!disabled && problems.length > 0 && <Typography.Text type="danger">{problems[0][0]}: {problems[0][1]}</Typography.Text>}
      </Flex>
    </Flex>
  );
}
