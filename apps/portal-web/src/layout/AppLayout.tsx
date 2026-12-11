import { Avatar, Badge, Dropdown, Layout, Menu, Space, Tag, Typography } from 'antd';
import type { MenuProps } from 'antd';
import {
  ApiOutlined, AppstoreOutlined, CloudServerOutlined, AuditOutlined, BellOutlined, BookOutlined, CodeOutlined, DashboardOutlined,
  CloudUploadOutlined, ExperimentOutlined, SwapOutlined, FileTextOutlined, LogoutOutlined, SafetyOutlined, SolutionOutlined, TeamOutlined, UserAddOutlined,
} from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api';
import type { Role } from '../types';

const { Sider, Header, Content } = Layout;

interface NavItem { key: string; label: string; icon: JSX.Element; roles?: Role[] }
interface NavGroup { label: string; items: NavItem[] }

const NAV: NavGroup[] = [
  { label: 'Discover', items: [
    { key: '/', label: 'Dashboard', icon: <DashboardOutlined /> },
    { key: '/catalog', label: 'API Catalog', icon: <AppstoreOutlined /> },
    { key: '/guidelines', label: 'Guidelines & Rules', icon: <BookOutlined /> },
  ] },
  { label: 'Design governance', items: [
    { key: '/yaml-generator', label: 'YAML Generator', icon: <ExperimentOutlined />, roles: ['DESIGNER'] },
    { key: '/designs', label: 'API Designs', icon: <FileTextOutlined />, roles: ['DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER'] },
    { key: '/publishing', label: 'API Publishing', icon: <CloudUploadOutlined />, roles: ['DESIGNER', 'PUBLISHER'] },
  ] },
  { label: 'Development governance', items: [
    { key: '/dev-requests', label: 'Development Requests', icon: <CodeOutlined />, roles: ['DEVELOPER', 'REVIEWER', 'APPROVER', 'PRODUCT_OWNER'] },
  ] },
  { label: 'Consumers', items: [
    { key: '/onboarding', label: 'Onboarding', icon: <UserAddOutlined /> },
    { key: '/my-apps', label: 'My Apps & Sandbox', icon: <ApiOutlined /> },
    { key: '/consumer-requests', label: 'Quota & Certificate Requests', icon: <SwapOutlined /> },
  ] },
  { label: 'Administration', items: [
    { key: '/admin/rulesets', label: 'Governance Rulesets', icon: <SafetyOutlined />, roles: ['APPROVER', 'SECURITY'] },
    { key: '/admin/templates', label: 'Doc Templates', icon: <SolutionOutlined />, roles: ['APPROVER'] },
    { key: '/admin/users', label: 'Users & Roles', icon: <TeamOutlined />, roles: ['ADMIN'] },
    { key: '/admin/integrations', label: 'Integration Health', icon: <CloudServerOutlined />, roles: ['ADMIN'] },
    { key: '/admin/audit', label: 'Audit Log', icon: <AuditOutlined />, roles: ['ADMIN', 'SECURITY'] },
  ] },
];

export default function AppLayout() {
  const { user, logout, hasRole } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const { data: notif } = useQuery({ queryKey: ['notifications'], queryFn: api.notifications.list, refetchInterval: 30000 });

  const items: MenuProps['items'] = NAV.map((g) => ({
    type: 'group' as const,
    label: g.label,
    children: g.items.filter((i) => !i.roles || hasRole(...i.roles)).map((i) => ({ key: i.key, icon: i.icon, label: i.label })),
  })).filter((g) => g.children.length);

  const selected = '/' + (loc.pathname.split('/').filter(Boolean).slice(0, loc.pathname.startsWith('/admin') ? 2 : 1).join('/'));

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider width={240} theme="light" style={{ borderRight: '1px solid #f0f0f0' }}>
        <div style={{ padding: 16, fontWeight: 700, fontSize: 16 }}>
          <ApiOutlined /> API Developer Portal
        </div>
        <Menu mode="inline" selectedKeys={[selected]} items={items} onClick={(e) => nav(e.key)} />
      </Sider>
      <Layout>
        <Header style={{ background: '#fff', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 24, borderBottom: '1px solid #f0f0f0' }}>
          <Badge count={notif?.unread ?? 0} size="small">
            <BellOutlined style={{ fontSize: 18, cursor: 'pointer' }} onClick={() => nav('/notifications')} />
          </Badge>
          <Dropdown menu={{ items: [{ key: 'logout', icon: <LogoutOutlined />, label: 'Sign out', onClick: () => { logout(); nav('/login'); } }] }}>
            <Space style={{ cursor: 'pointer' }}>
              <Avatar>{user?.name?.[0]}</Avatar>
              <div style={{ lineHeight: 1.2 }}>
                <Typography.Text strong>{user?.name}</Typography.Text>
                <div>{user?.roles.map((r) => <Tag key={r} style={{ fontSize: 10 }}>{r}</Tag>)}</div>
              </div>
            </Space>
          </Dropdown>
        </Header>
        <Content style={{ padding: 24 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
