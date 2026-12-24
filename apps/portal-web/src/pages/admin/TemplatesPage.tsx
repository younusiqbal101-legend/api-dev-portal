import { App, Button, Card, Tabs, Typography } from 'antd';
import Editor from '@monaco-editor/react';
import '../../components/monacoSetup';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useThemeMode } from '../../theme/ThemeMode';
import { PageHeader } from '../../components/common';

/** Standard Confluence templates (Handlebars + Confluence storage format) maintained by design governance. */
export default function TemplatesPage() {
  const { dark } = useThemeMode();
  const { message } = App.useApp();
  const { data } = useQuery({ queryKey: ['templates'], queryFn: api.admin.templates });
  const [content, setContent] = useState<Record<string, string>>({});
  useEffect(() => {
    if (data) setContent(Object.fromEntries(data.map((t) => [t.key, t.content])));
  }, [data]);

  const save = async (key: string) => {
    try {
      await api.admin.saveTemplate(key, content[key]);
      message.success('Template saved – used for the next page generation');
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  return (
    <>
      <PageHeader title="Documentation templates" subtitle="Northbound, Mediation (rendered once per resource) and Southbound Confluence page templates" />
      <Card>
        <Typography.Paragraph type="secondary">
          Variables: <code>spec</code> (title, version, resources, securitySchemes…), <code>dev</code> (development configuration, after approval),
          <code>plan</code> (ordered policies), <code>resource</code> (mediation only), <code>target</code>, <code>traffic</code>, <code>security</code>. Helpers: eq, join, inc, or.
        </Typography.Paragraph>
        <Tabs items={(data ?? []).map((t) => ({
          key: t.key, label: t.key.replace('confluence.', ''), children: (
            <>
              <div style={{ border: '1px solid var(--line, #d9d9d9)' }}>
                <Editor theme={dark ? 'vs-dark' : 'light'} height="60vh" language="html" value={content[t.key]} onChange={(v) => setContent({ ...content, [t.key]: v ?? '' })} options={{ minimap: { enabled: false }, fontSize: 12 }} />
              </div>
              <Button type="primary" style={{ marginTop: 12 }} onClick={() => save(t.key)}>Save template</Button>
            </>
          ),
        }))} />
      </Card>
    </>
  );
}
