import { Flex, Layout, Skeleton, Spin, theme } from 'antd';
import { useThemeMode } from '../theme/ThemeMode';
import { SHELL, ShellTheme } from './shellTheme';
import './AppLayout.css';

/** While the sign-in is checked: the shell's outline in grey with a spinner, as the Cloud console shows while it loads. */
export default function ShellSkeleton() {
  return (
    <ShellTheme>
      <Outline />
    </ShellTheme>
  );
}

function Outline() {
  const { dark } = useThemeMode();
  const { token } = theme.useToken();
  return (
    <Layout className={`shell ${dark ? 'dark-mode' : ''}`} style={{ position: 'fixed', inset: 0, overflow: 'hidden' }}
      aria-busy="true" role="status" aria-label="Loading the portal">
      <Layout.Header>
        <Flex align="center" justify="space-between" gap={16} style={{ height: '100%', paddingLeft: 10 }}>
          <Flex align="center" gap={12}>
            <Skeleton.Avatar active size={36} />
            <Skeleton.Button active shape="round" style={{ width: 172 }} />
          </Flex>
          <div style={{ flex: '0 1 692px' }}><Skeleton.Input active block /></div>
          <Flex gap={8}>
            {[0, 1, 2].map((i) => <Skeleton.Avatar key={i} active size={36} />)}
          </Flex>
        </Flex>
      </Layout.Header>
      <Layout hasSider style={{ minHeight: 0, flex: 1, paddingRight: SHELL.gap }}>
        <Layout.Sider width={SHELL.sideW} theme="light" aria-hidden style={{ padding: '12px 16px' }}>
          <Skeleton active title={false} paragraph={{ rows: 10, width: [120, 150, 110, 90, 140, 130, 160, 100, 120, 80] }} />
        </Layout.Sider>
        <Layout.Content style={{ marginTop: 4, marginLeft: SHELL.gap, borderRadius: '16px 16px 0 0', background: token.colorBgLayout }}>
          <Flex align="center" justify="center" style={{ height: '100%' }}><Spin size="large" /></Flex>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
