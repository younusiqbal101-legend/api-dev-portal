import { Badge, Button, Card, List } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { PageHeader, fmtDate } from '../components/common';

export default function NotificationsPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['notifications'], queryFn: api.notifications.list });
  const markAll = async () => {
    await api.notifications.markRead();
    qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  return (
    <>
      <PageHeader title="Notifications" extra={<Button onClick={markAll}>Mark all as read</Button>} />
      <Card>
        <List loading={isLoading} dataSource={data?.items ?? []}
          renderItem={(n: any) => (
            <List.Item>
              <List.Item.Meta
                title={<Badge dot={!n.read}>{n.link ? <Link to={n.link} onClick={() => api.notifications.markRead(n.id)}>{n.title}</Link> : n.title}</Badge>}
                description={<span style={{ overflowWrap: 'anywhere' }}>{n.body}<br /><small>{fmtDate(n.created_at)}</small></span>} />
            </List.Item>
          )} />
      </Card>
    </>
  );
}
