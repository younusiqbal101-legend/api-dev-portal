import { Col, Flex, Modal, Radio, Row } from 'antd';
import { useThemeMode, type ThemeChoice } from '../theme/ThemeMode';
import './ConsoleDialogs.css';

const CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Same as device' },
];

/** A small picture of the portal (menu + list) in light, dark or half-and-half – an illustration (ConsoleDialogs.css). */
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
  const { mode, setMode } = useThemeMode();
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={860} title="Choose a color theme for the portal">
      <Radio.Group value={mode} onChange={(e) => { setMode(e.target.value); onSaved('Color theme preference saved'); }}
        aria-label="Color theme" style={{ width: '100%' }}>
        <Row gutter={[16, 16]}>
          {CHOICES.map((c) => (
            <Col key={c.value} xs={24} sm={8}>
              <Radio.Button value={c.value} style={{ width: '100%', height: 'auto', padding: 12, lineHeight: 1.5 }}>
                <Flex vertical gap={10}><Preview kind={c.value} /><span>{c.label}</span></Flex>
              </Radio.Button>
            </Col>
          ))}
        </Row>
      </Radio.Group>
    </Modal>
  );
}
