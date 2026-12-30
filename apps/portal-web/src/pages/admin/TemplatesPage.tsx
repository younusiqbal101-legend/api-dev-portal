import { App, Button, Card, Flex, Tabs, Typography, theme } from 'antd';
import Editor from '@monaco-editor/react';
import '../../components/monacoSetup';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorBody } from '../../api/client';
import { useThemeMode } from '../../theme/ThemeMode';
import { PageHeader } from '../../components/common';
import { Hint } from '../../components/ui';

const PAGE_LABEL: Record<string, string> = { root: 'Overview', northbound: 'Northbound', mediation: 'Mediation', resource: 'Mediation of a resource', southbound: 'Southbound', configuration: 'Shared flows and configuration' };

/** Standard Confluence templates (Handlebars + Confluence storage format) maintained by design governance. */
export default function TemplatesPage() {
  const { dark } = useThemeMode();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const { data } = useQuery({ queryKey: ['templates'], queryFn: api.admin.templates });
  const [content, setContent] = useState<Record<string, string>>({});
  useEffect(() => {
    if (data) setContent(Object.fromEntries(data.map((t) => [t.key, t.content])));
  }, [data]);

  const save = async (key: string) => {
    try {
      await api.admin.saveTemplate(key, content[key]);
      message.success('Template saved – used the next time pages are published');
    } catch (e) {
      message.error(errorBody(e).message);
    }
  };

  const editor = (key: string) => (
    <Flex vertical gap="middle">
      <div style={{ border: `1px solid ${token.colorBorder}` }}>
        <Editor theme={dark ? 'vs-dark' : 'light'} height="60vh" language="html" value={content[key]} onChange={(v) => setContent({ ...content, [key]: v ?? '' })} options={{ minimap: { enabled: false }, fontSize: 12 }} />
      </div>
      <div><Button type="primary" onClick={() => save(key)}>Save template</Button></div>
    </Flex>
  );
  const set = (area: string) => (data ?? []).filter((t) => t.key.startsWith(`confluence.${area}.`)).map((t) => {
    const page = t.key.split('.')[2];
    return { key: t.key, label: PAGE_LABEL[page] ?? page, children: editor(t.key) };
  });

  return (
    <>
      <PageHeader title="Documentation templates" subtitle="Confluence pages of every API: the designer's pages (what was agreed) and the developer's pages (what was built)" />
      <Card>
        <Tabs items={[
          { key: 'design', label: 'Design pages', children: (
            <>
              <Typography.Paragraph type="secondary">
                Variables: <code>spec</code> (title, version, resources …), <code>backend</code>, <code>authentication</code>, <code>scopes</code>, <code>resources</code>; on the resource page <code>r</code> (target, parameters, request, response, errors).
                Helpers: <code>fill</code> (a place the designer completes), <code>valueOr</code>, <code>code</code>, <code>yesNo</code>, eq, join, inc, or.
              </Typography.Paragraph>
              <Tabs type="card" items={set('design')} />
            </>
          ) },
          { key: 'developer', label: 'Developer pages', children: (
            <>
              <Typography.Paragraph type="secondary">
                Variables: <code>dev</code>, <code>meta</code> (environment, revision, branch, links), <code>security</code>, <code>traffic</code>, <code>preFlow</code> / <code>postFlow</code> / <code>faults</code> (steps), <code>targetServers</code>, <code>sharedFlows</code>, <code>policies</code>, <code>kvms</code>;
                on the resource page <code>r</code> (request, targetRequest, targetResponse steps). The same helpers.
              </Typography.Paragraph>
              <Tabs type="card" items={set('developer')} />
            </>
          ) },
        ]} />
        <Hint>A page is split at its headings (h2). Keep the headings and the first column of the tables stable: the portal uses them to merge new content with what people wrote on the pages.</Hint>
      </Card>
    </>
  );
}
