import { Button, Checkbox, Modal } from 'antd';
import { useEffect, useState } from 'react';
import { keyLabel, SHORTCUTS, type ShortcutId } from './shortcuts';
import { useThemeMode } from '../theme/ThemeMode';
import './ConsoleDialogs.css';

/** Settings and utilities → Keyboard shortcuts: every shortcut with its keys; untick to turn one off. */
export default function ShortcutsDialog({ open, disabled, onClose, onSave }: {
  open: boolean;
  disabled: ShortcutId[];
  onClose: () => void;
  onSave: (disabled: ShortcutId[]) => void;
}) {
  const { dark } = useThemeMode();
  const [off, setOff] = useState<ShortcutId[]>(disabled);
  useEffect(() => { if (open) setOff(disabled); }, [open, disabled]);
  const allOn = off.length === 0;
  const toggle = (id: ShortcutId) => setOff((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));

  return (
    <Modal open={open} onCancel={onClose} width={560} title="Configure keyboard shortcuts" className="console-dialog" rootClassName={dark ? "console-dark" : undefined}
      footer={
        <div className="shortcuts-footer">
          <Button onClick={() => setOff([])} disabled={allOn}>Restore all defaults</Button>
          <span>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="primary" onClick={() => onSave(off)}>Save</Button>
          </span>
        </div>
      }>
      <p className="shortcuts-intro">Ticked shortcuts are on. They work anywhere in the portal except while you type in a field.</p>
      <table className="shortcuts-table">
        <thead>
          <tr>
            <th scope="col">
              <Checkbox checked={allOn} indeterminate={!allOn && off.length < SHORTCUTS.length}
                onChange={(e) => setOff(e.target.checked ? [] : SHORTCUTS.map((s) => s.id))} aria-label="Turn all shortcuts on or off" />
            </th>
            <th scope="col">Action</th>
            <th scope="col">Shortcut</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map((s) => (
            <tr key={s.id} className={off.includes(s.id) ? 'is-off' : ''}>
              <td><Checkbox checked={!off.includes(s.id)} onChange={() => toggle(s.id)} aria-label={`${s.action} (${keyLabel(s.keys)})`} /></td>
              <td>{s.action}</td>
              <td><kbd className="shortcut-keys">{keyLabel(s.keys)}</kbd></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
