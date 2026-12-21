import { Card, Skeleton, Tag, Timeline, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type CatalogVersion } from '../../api';
import { fmtDate } from '../../components/common';
import { EmptyState } from '../../components/feedback';

/** Published versions of the API, newest first, each with what changed since the previous one (breaking changes marked). */
export default function VersionsPanel({ id }: { id: string }) {
  const { data, isLoading } = useQuery({ queryKey: ['catalog', id, 'versions'], queryFn: () => api.catalog.versions(id) });
  if (isLoading) return <Card><Skeleton active /></Card>;
  if (!data?.length) return <Card><EmptyState title="No version history" /></Card>;

  return (
    <Card>
      <Timeline
        items={data.map((v) => ({
          color: v.changes?.breaking || v.compat?.counts.BREAKING ? 'red' : v.current ? 'blue' : 'gray',
          children: <VersionEntry v={v} />,
        }))}
      />
      {data.length === 1 && (
        <Typography.Text type="secondary">Only one version is published. Later versions will show here with what changed.</Typography.Text>
      )}
    </Card>
  );
}

function VersionEntry({ v }: { v: CatalogVersion }) {
  const c = v.changes;
  const op = (o: { method: string; path: string }) => <code>{o.method} {o.path}</code>;
  return (
    <div>
      <Typography.Text strong>
        {v.current || v.lifecycle_status === 'RETIRED' ? `v${v.version}` : <Link to={`/catalog/${v.id}`}>v{v.version}</Link>}
      </Typography.Text>{' '}
      {v.current && <Tag color="blue">this page</Tag>}
      {v.lifecycle_status === 'DEPRECATED' && <Tag color="orange">deprecated</Tag>}
      {v.lifecycle_status === 'RETIRED' && <Tag>retired</Tag>}
      {(c?.breaking || !!v.compat?.counts.BREAKING) && <Tag color="red">breaking changes</Tag>}
      <Typography.Text type="secondary"> · published {fmtDate(v.published_at)}</Typography.Text>
      {!c && <div><Typography.Text type="secondary">First published version.</Typography.Text></div>}
      {c && !c.added.length && !c.removed.length && !c.changed.length && (
        <div><Typography.Text type="secondary">No operation changes since v{v.previousVersion}.</Typography.Text></div>
      )}
      {c && (
        <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
          {c.added.map((o) => <li key={`a${o.method}${o.path}`}><Tag color="green">added</Tag>{op(o)}{o.summary && ` – ${o.summary}`}</li>)}
          {c.removed.map((o) => <li key={`r${o.method}${o.path}`}><Tag color="red">removed</Tag>{op(o)}</li>)}
          {c.changed.map((o) => (
            <li key={`c${o.method}${o.path}`}>
              <Tag color={o.breaking ? 'red' : 'gold'}>{o.breaking ? 'breaking' : 'changed'}</Tag>{op(o)}: {o.changes.join('; ')}
            </li>
          ))}
        </ul>
      )}
      {!!v.compat?.breaking.length && (
        <div style={{ marginTop: 6 }}>
          <Typography.Text type="secondary">For existing consumers (F10):</Typography.Text>
          <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>
            {v.compat.breaking.map((f, i) => (
              <li key={i}><Tag color={f.level === 'BREAKING' ? 'red' : 'orange'}>{f.level.toLowerCase()}</Tag>{f.text}{f.operation && <> – <code>{f.operation}</code></>}{f.at && <> <code>{f.at}</code></>}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
