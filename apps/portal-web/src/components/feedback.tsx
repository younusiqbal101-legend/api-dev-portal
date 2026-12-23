import { Avatar, Card, Col, Empty, Flex, Row, Skeleton, Typography, theme } from 'antd';
import type { ReactNode } from 'react';
import { Inbox, type LucideIcon } from 'lucide-react';

/**
 * Empty and loading states. Loading shows grey shapes in the layout of the real content (no jump when data arrives);
 * empty says what the area is for and what to do next — never just "No data".
 */
export function EmptyState({ icon: Icon = Inbox, title, description, action, compact }: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  const { token } = theme.useToken();
  return (
    <div role="status">
    <Empty
      style={{ marginBlock: compact ? token.marginSM : token.marginXL }}
      image={<Avatar size={48} icon={<Icon size={24} />} style={{ background: token.colorPrimaryBg, color: token.colorPrimary }} />}
      styles={{ image: { height: 48, marginBottom: token.marginXS } }}
      description={
        <Flex vertical align="center" gap={4}>
          <Typography.Text strong style={{ fontSize: token.fontSizeLG - 1 }}>{title}</Typography.Text>
          {description && <Typography.Text type="secondary" style={{ maxWidth: 420 }}>{description}</Typography.Text>}
        </Flex>
      }
    >
      {action}
    </Empty>
    </div>
  );
}

/** A list of rows (work queue, notifications). */
export const ListSkeleton = ({ rows = 3 }: { rows?: number }) => (
  <div aria-busy="true" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => (
      <Skeleton key={i} active title={{ width: '60%' }} paragraph={{ rows: 1, width: '30%' }} style={{ marginBottom: 16 }} />
    ))}
  </div>
);

/** A grid of cards (catalog). */
export const CardGridSkeleton = ({ count = 6, span = 8 }: { count?: number; span?: number }) => (
  <Row gutter={[16, 16]} aria-busy="true" aria-label="Loading">
    {Array.from({ length: count }, (_, i) => (
      <Col xs={24} md={12} xl={span} key={i}>
        <Card><Skeleton active paragraph={{ rows: 3 }} /></Card>
      </Col>
    ))}
  </Row>
);

/** A number tile while its value loads. */
