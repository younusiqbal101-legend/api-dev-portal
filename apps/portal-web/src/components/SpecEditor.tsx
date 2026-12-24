import Editor from '@monaco-editor/react';
import './monacoSetup';
import { useThemeMode } from '../theme/ThemeMode';

export default function SpecEditor({ value, onChange, height = '65vh', readOnly }: { value: string; onChange?: (v: string) => void; height?: string; readOnly?: boolean }) {
  const { dark } = useThemeMode();
  return (
    <div style={{ border: '1px solid var(--line, #d9d9d9)', borderRadius: 6, overflow: 'hidden' }}>
      <Editor
        theme={dark ? 'vs-dark' : 'light'}
        height={height}
        language="yaml"
        value={value}
        onChange={(v) => onChange?.(v ?? '')}
        options={{ minimap: { enabled: false }, fontSize: 13, readOnly, scrollBeyondLastLine: false, tabSize: 2 }}
      />
    </div>
  );
}
