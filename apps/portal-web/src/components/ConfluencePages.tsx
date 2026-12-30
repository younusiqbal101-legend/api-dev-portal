import { Alert, App, Button, Empty, Flex, List, Modal, Space, Spin, Table, Tabs, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { errorBody } from '../api/client';
import { useScreen } from '../layout/shellTheme';
import type { ConfluenceArea, ConfluenceTree } from '../types';
import { fmtDate } from './common';
import { Hint } from './ui';

const RESULT = { created: ['green', 'new'], updated: ['blue', 'updated'], merged: ['purple', 'merged with changes on the page'], unchanged: ['default', 'no change'] } as const;
const TEXT = {
  DESIGN: { button: 'design pages', empty: 'No design pages yet. The designer publishes them after the design is approved.', done: 'Design pages published' },
  DEVELOPER: { button: 'developer pages', empty: 'No developer pages yet. They are published when the API is deployed to development.', done: 'Developer pages published' },
} as const;

/**
 * The Confluence pages of one area (designer / developer): links, the result of the last publish, places both people and the
 * portal changed, publish button and a preview of what the portal writes.
 */
export default function ConfluencePages({ designId, area, tree, canPublish, blocked }: {
  designId: string; area: ConfluenceArea; tree?: ConfluenceTree | null; canPublish: boolean;
  /** why publishing is not possible yet */
  blocked?: string;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { phone } = useScreen();
  const [busy, setBusy] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const preview = useQuery({ queryKey: ['design-preview', designId, area], queryFn: () => api.designs.confluencePreview(designId, area), enabled: previewOpen });
  const text = TEXT[area];
  // pages published before the two folders existed
  const former = tree && tree.layout !== 2;
  const conflicts = former ? [] : (tree?.pages ?? []).flatMap((p) => (p.conflicts ?? []).map((c) => ({ ...c, page: p.label, url: p.url, onPage: c.page })));

  const publish = async () => {
    setBusy(true);
    try {
      const r = await api.designs.publishConfluence(designId, area);
      const n = r.pages.reduce((x, p) => x + (p.conflicts?.length ?? 0), 0);
      if (n) message.warning(`${text.done}. ${n} ${n === 1 ? 'place needs' : 'places need'} a check`);
      else message.success(r.pages.every((p) => p.result === 'unchanged') ? 'The pages are already up to date' : text.done);
      ['design', 'dev-request', 'journey', 'design-preview'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    } catch (e) {
      message.error(errorBody(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Flex vertical gap="middle">
      <Flex gap="small" wrap align="center">
        {canPublish && <Button type={tree && !former ? 'default' : 'primary'} loading={busy} disabled={!!blocked} onClick={publish}>{tree && !former ? `Update ${text.button}` : `Publish ${text.button}`}</Button>}
        {tree && <Button href={tree.url} target="_blank" rel="noreferrer">Open in Confluence</Button>}
        <Button onClick={() => setPreviewOpen(true)}>Preview</Button>
        {canPublish && blocked && <Hint>{blocked}</Hint>}
      </Flex>
      {!tree && <Alert type="info" showIcon message={text.empty} />}
      {former && <Alert type="warning" showIcon message="These pages are from before the design and developer folders" description="Publish the design pages to create them in the new folder. The former pages stay as they are; copy what you need, then delete them in Confluence." />}
      {conflicts.length > 0 && (
        <Alert type="warning" showIcon message={`${conflicts.length} ${conflicts.length === 1 ? 'place was' : 'places were'} changed on the page and in the portal`}
          description={
            <Flex vertical gap="small">
              <span>The text of the page was kept. The portal's content is listed at the end of each page under “Portal updates to check”.</span>
              <Table size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }} rowKey={(c) => `${c.page}|${c.where}`} dataSource={conflicts} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Page', render: (_, c) => <a href={c.url} target="_blank" rel="noreferrer">{c.page}</a> },
                  { title: 'Place', dataIndex: 'where' },
                  { title: 'Portal', dataIndex: 'portal', width: 240, ellipsis: true },
                  { title: 'Page (kept)', dataIndex: 'onPage', width: 240, ellipsis: true },
                ]} />
            </Flex>
          } />
      )}
      {tree && (
        <List size="small" header={<Hint>Published {fmtDate(tree.publishedAt)}</Hint>} dataSource={tree.pages}
          renderItem={(p) => (
            <List.Item>
              <Space wrap>
                <a href={p.url} target="_blank" rel="noreferrer">{p.label ?? p.title}</a>
                {p.result && p.result !== 'unchanged' && <Tag color={RESULT[p.result][0]}>{RESULT[p.result][1]}</Tag>}
              </Space>
            </List.Item>
          )} />
      )}
      <Modal title={`Preview: ${text.button}`} open={previewOpen} onCancel={() => setPreviewOpen(false)} footer={null} width={1100} destroyOnHidden>
        <Flex vertical gap="middle">
          <Hint>What the portal writes now. What people added in Confluence is not shown here; it stays on the pages.</Hint>
          {preview.isLoading ? <Spin /> : preview.error ? <Alert type="error" showIcon message={errorBody(preview.error).message} />
            : !preview.data?.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text.empty} />
              : <Tabs tabPosition={phone ? 'top' : 'left'} items={preview.data.map((p) => ({ key: p.key, label: p.label, children: (
                  <Typography><div className="confluence-preview" style={{ overflowX: 'auto', wordBreak: 'normal', overflowWrap: 'break-word' }} dangerouslySetInnerHTML={{ __html: p.html }} /></Typography>
                ) }))} />}
        </Flex>
      </Modal>
    </Flex>
  );
}
