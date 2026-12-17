import { Modal } from 'antd';
import { useThemeMode, type ThemeChoice } from '../theme/ThemeMode';
import './ConsoleDialogs.css';

const CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Same as device' },
];

/** A small picture of the portal (menu + list) in light, dark or half-and-half. */
function Preview({ kind }: { kind: ThemeChoice }) {
  return (
    <span className={`theme-preview is-${kind}`} aria-hidden>
      <span className="tp-side"><i /><i /><i className="is-active" /><i /></span>
      <span className="tp-main">
        <i className="tp-bar" />
        {[0, 1, 2, 3, 4, 5].map((n) => <span key={n} className={`tp-row ${n === 3 ? 'is-active' : ''}`}><b /><i /></span>)}
      </span>
    </span>
  );
}

/** Settings and utilities → Appearance: choose Light, Dark or Same as device; applied at once. */
export default function AppearanceDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const { mode, setMode, dark } = useThemeMode();
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={860} title="Choose a color theme for the portal" className="console-dialog" rootClassName={dark ? "console-dark" : undefined}>
      <div className="theme-choices" role="radiogroup" aria-label="Color theme">
        {CHOICES.map((c) => (
          <label key={c.value} className={`theme-choice ${mode === c.value ? 'is-selected' : ''}`}>
            <Preview kind={c.value} />
            <span className="theme-choice-label">
              <input type="radio" name="portal-theme" value={c.value} checked={mode === c.value}
                onChange={() => { setMode(c.value); onSaved('Color theme preference saved'); }} />
              {c.label}
            </span>
          </label>
        ))}
      </div>
    </Modal>
  );
}
