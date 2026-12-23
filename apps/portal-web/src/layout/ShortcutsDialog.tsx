import { Button, Checkbox, Flex, Modal, Space, Table, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { keyLabel, SHORTCUTS, type ShortcutId } from './shortcuts';

/** Settings and utilities → Keyboard shortcuts: every shortcut with its keys; untick to turn one off. */
export default function ShortcutsDialog({ open, disabled, onClose, onSave }: {
  open: boolean;
  disabled: ShortcutId[];
  onClose: () => void;
  onSave: (disabled: ShortcutId[]) => void;
}) {
  const [off, setOff] = useState<ShortcutId[]>(disabled);
  useEffect(() => { if (open) setOff(disabled); }, [open, disabled]);
  const allOn = off.length === 0;
  const toggle = (id: ShortcutId) => setOff((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));

  const fade = (id: ShortcutId) => ({ style: off.includes(id) ? { opacity: 0.5 } : undefined });
  return (
    <Modal open={open} onCancel={onClose} width={560} title="Configure keyboard shortcuts"
      footer={
        <Flex justify="space-between" gap="small">
          <Button onClick={() => setOff([])} disabled={allOn}>Restore all defaults</Button>
          <Space>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="primary" onClick={() => onSave(off)}>Save</Button>
          </Space>
        </Flex>
      }>
      <Typography.Paragraph type="secondary">Ticked shortcuts are on. They work anywhere in the portal except while you type in a field.</Typography.Paragraph>
      <Table size="small" pagination={false} rowKey="id" dataSource={SHORTCUTS}
        columns={[
          {
            key: 'on', width: 48,
            title: <Checkbox checked={allOn} indeterminate={!allOn && off.length < SHORTCUTS.length}
              onChange={(e) => setOff(e.target.checked ? [] : SHORTCUTS.map((s) => s.id))} aria-label="Turn all shortcuts on or off" />,
            render: (_, s) => <Checkbox checked={!off.includes(s.id)} onChange={() => toggle(s.id)} aria-label={`${s.action} (${keyLabel(s.keys)})`} />,
          },
          { title: 'Action', dataIndex: 'action', onCell: (s) => fade(s.id) },
          { title: 'Shortcut', key: 'keys', onCell: (s) => fade(s.id), render: (_, s) => <Typography.Text keyboard>{keyLabel(s.keys)}</Typography.Text> },
        ]} />
    </Modal>
  );
}
