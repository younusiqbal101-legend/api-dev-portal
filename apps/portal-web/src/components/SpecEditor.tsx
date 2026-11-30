import Editor from '@monaco-editor/react';

export default function SpecEditor({ value, onChange, height = '65vh', readOnly }: { value: string; onChange?: (v: string) => void; height?: string; readOnly?: boolean }) {
  return (
    <div style={{ border: '1px solid #d9d9d9', borderRadius: 6, overflow: 'hidden' }}>
      <Editor
        height={height}
        language="yaml"
        value={value}
        onChange={(v) => onChange?.(v ?? '')}
        options={{ minimap: { enabled: false }, fontSize: 13, readOnly, scrollBeyondLastLine: false, tabSize: 2 }}
      />
    </div>
  );
}
