import { Alert, Avatar, Button, Card, Col, ConfigProvider, Divider, Flex, Form, Grid, Input, Modal, Row, Typography, theme } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { loginEmailDefault } from '../auth/signOutState';
import { errorMessage } from '../api/client';
import { FONT_FAMILY } from '../theme/ThemeMode';
import { BRAND } from '../brand/brand';
import { BrandMark } from '../brand/BrandMark';
import { useViewport } from '../layout/shellTheme';
import './LoginPage.css';

const LOGIN_BLUE = '#2f7ff6';
const LOGIN_INK = '#4a5568';
const PANEL_BG = '#f8f9fb';

export default function LoginPage() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string; switchAccount?: boolean } };
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const phone = Grid.useBreakpoint().md === false; // below 768 px: the card stacks its two halves and scrolls
  const { vw, vh } = useViewport();
  const [form] = Form.useForm<{ email: string; password: string }>();
  // Show the eye (show/hide) toggle only once something has been typed in the password field.
  const password = Form.useWatch('password', form);

  useEffect(() => {
    document.title = `Sign in · ${BRAND.short}`;
  }, []);

  const onFinish = async (v: { email: string; password: string }) => {
    setLoading(true);
    setError(undefined);
    try {
      await login(v.email, v.password);
      nav(loc.state?.from ?? '/', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  // The card scales with the window as one piece, as the original design: about 70% of the width, never taller than ~78% of
  // the height, 820 x 460 in proportion. `u(n)` is n "design pixels" of that 820-wide design (with a floor for small text).
  // Phones (≤ 768 px) stack the two panels at fixed sizes; the card scrolls inside only if it must, never the page.
  const cardW = phone ? Math.min(440, vw - 32) : Math.min(Math.max(vw * 0.7, 740), vw - 48, (vh * 0.78 * 820) / 460, 1520);
  const s = phone ? 1 : cardW / 820;
  const u = (n: number, min = 0) => Math.max(min, Math.round(n * s * 10) / 10);
  const fieldFont = u(15, 13);

  return (
    <ConfigProvider theme={{
      inherit: false, algorithm: theme.defaultAlgorithm,
      token: { colorPrimary: LOGIN_BLUE, fontFamily: FONT_FAMILY },
      components: {
        Button: { primaryShadow: `0 ${u(10)}px ${u(22)}px rgba(47,127,246,0.35)`, controlHeightLG: Math.max(36, u(42)), contentFontSizeLG: u(14, 13) },
        Form: { itemMarginBottom: u(34) },
        Input: { inputFontSizeLG: fieldFont, paddingInlineLG: 0, paddingBlockLG: u(7), colorBgContainer: 'transparent', activeBg: 'transparent', hoverBg: 'transparent' },
        Card: { colorBgContainer: PANEL_BG },
      },
    }}>
      <div className="login-page" style={{ padding: phone ? '16px 16px 40px' : '24px 24px 44px' }}>
        {/* Background decoration only (soft blobs, dot grid, faint ring and diamond) */}
        <div className="login-bg" aria-hidden>
          <span className="login-blob login-blob--a" />
          <span className="login-blob login-blob--b" />
          <span className="login-blob login-blob--c" />
          <span className="login-bg-ring" />
          <span className="login-bg-diamond" />
        </div>
        <Card variant="borderless" className="login-card"
          styles={{ body: { padding: 0, height: '100%' } }}
          style={{
            width: cardW, maxHeight: '100%', aspectRatio: phone ? undefined : '820 / 460', overflowX: 'hidden', overflowY: phone ? 'auto' : 'hidden',
            borderRadius: phone ? 16 : Math.min(32, Math.max(16, vw * 0.019)), boxShadow: '0 2px 6px rgba(30,41,59,0.04), 0 30px 80px rgba(31,79,191,0.18)',
          }}>
          <Row align="stretch" style={{ height: phone ? undefined : '100%' }}>
            <Col span={phone ? 24 : 12} style={{ background: LOGIN_BLUE }}>
              <Flex vertical justify="center" style={{ height: '100%', boxSizing: 'border-box', padding: phone ? '28px 28px 24px' : `${u(40)}px ${u(48)}px ${u(40)}px ${u(60)}px` }}>
                <Flex align="center" gap={u(12)} style={{ marginBottom: u(26) }}>
                  <Avatar shape="square" size={u(48, 40) + 2 * u(6)} icon={<BrandMark title={`${BRAND.company} logo`} size={u(48, 40)} />}
                    style={{ background: '#fff', color: '#171717', borderRadius: u(12), display: 'grid', placeItems: 'center', boxShadow: '0 4px 14px rgba(15,40,100,0.22)' }} />
                  <Typography.Text style={{ color: '#fff', fontSize: u(19, 16), fontWeight: 600, letterSpacing: '-0.01em' }}>{BRAND.company}</Typography.Text>
                </Flex>
                <Typography.Title level={1} style={{ color: '#fff', margin: 0, fontSize: phone ? 21 : u(25), fontWeight: 600, lineHeight: 1.3 }}>
                  Welcome to the {BRAND.product}
                </Typography.Title>
                <Divider style={{ width: u(64), minWidth: 0, margin: `${u(12)}px 0 ${u(24)}px`, borderTop: `${u(3, 2)}px solid #fff`, borderRadius: 2 }} />
                <Typography.Paragraph style={{ color: 'rgba(255,255,255,0.9)', maxWidth: u(290), margin: `0 0 ${phone ? 18 : u(28)}px`, fontSize: u(13, 12), lineHeight: 1.6 }}>
                  Design, security and development governance for Apigee X: from API design and review through
                  automated provisioning to the catalog and consumer onboarding.
                </Typography.Paragraph>
                <Flex>
                  {/* Outlined in white on the blue panel; pointing at it fills it white with blue text */}
                  <ConfigProvider theme={{ components: { Button: {
                    defaultBg: 'transparent', defaultColor: '#fff', defaultBorderColor: 'rgba(255,255,255,0.85)',
                    defaultHoverBg: '#fff', defaultHoverColor: LOGIN_BLUE, defaultHoverBorderColor: '#fff',
                    defaultActiveBg: '#f0f6ff', defaultActiveColor: LOGIN_BLUE, defaultActiveBorderColor: '#fff', defaultShadow: 'none',
                    controlHeight: Math.max(28, u(32)), fontSize: u(13, 12), paddingInline: u(20), lineWidth: 1.5,
                  } } }}>
                    <Button shape="round" onClick={() => setAboutOpen(true)} style={{ fontWeight: 500 }}>Know More</Button>
                  </ConfigProvider>
                </Flex>
              </Flex>
            </Col>

            <Col span={phone ? 24 : 12} style={{ position: 'relative', zIndex: 1, overflowY: phone ? 'visible' : 'auto' }}>
              <Flex vertical justify="center" style={{ minHeight: '100%', boxSizing: 'border-box', padding: phone ? 28 : `${u(36)}px ${u(88)}px` }}>
                <Typography.Title level={2} style={{ margin: 0, textAlign: 'center', color: LOGIN_INK, fontSize: phone ? 22 : u(22), fontWeight: 600 }}>Sign in</Typography.Title>
                <Divider style={{ width: u(28), minWidth: 0, margin: `${u(8)}px auto ${u(36)}px`, borderTop: `${u(3, 2)}px solid ${LOGIN_BLUE}`, borderRadius: 2 }} />
                {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 20 }} />}
                <Form form={form} onFinish={onFinish} initialValues={{ email: loginEmailDefault('designer@example.com') }} requiredMark={false}>
                  <Form.Item name="email" rules={[{ required: true, type: 'email', message: 'Enter a valid email' }]}>
                    <Input variant="underlined" size="large" placeholder="Enter email …" aria-label="Email" autoComplete="username" />
                  </Form.Item>
                  <Form.Item name="password" rules={[{ required: true, message: 'Enter your password' }]}>
                    <Input.Password variant="underlined" size="large" placeholder="Enter password …" aria-label="Password"
                      autoComplete="current-password" visibilityToggle={Boolean(password)} />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" block size="large" shape="round" loading={loading}
                    style={{ marginTop: u(14), fontWeight: 600, letterSpacing: '0.04em' }}>
                    LOGIN
                  </Button>
                </Form>
              </Flex>
            </Col>
          </Row>
          {!phone && (
            <>
              <span className="login-diamond" aria-hidden style={{ boxSizing: 'border-box', width: u(128), height: u(128), borderWidth: u(26), borderRadius: u(38) }} />
              <span className="login-ring" aria-hidden style={{ boxSizing: 'border-box', width: u(110), height: u(110), borderWidth: u(25) }} />
            </>
          )}
        </Card>

        <Typography.Text style={{ position: 'absolute', insetInline: 0, bottom: 14, zIndex: 1, textAlign: 'center', fontSize: 12, color: LOGIN_INK }}>
          © {new Date().getFullYear()} {BRAND.company}
        </Typography.Text>

        <Modal
          open={aboutOpen}
          onCancel={() => setAboutOpen(false)}
          footer={null}
          title={`About the ${BRAND.company} ${BRAND.product}`}
        >
          <Typography.Paragraph>
            One place to take an API on Apigee X from design to consumers, with governance at each step:
          </Typography.Paragraph>
          <Typography><ol>
            <li>Designers upload an OpenAPI spec (or generate one from a requirement document); governance lint checks it.</li>
            <li>Security, data and approvers review the design; the designer publishes and completes its design pages in Confluence.</li>
            <li>Developers request implementation; after review, the portal provisions the Apigee app, repo artifacts and Jenkins pipelines, and writes the developer pages.</li>
            <li>Published APIs appear in the catalog, where consumers onboard (mTLS + OAuth for partners) and try the sandbox.</li>
          </ol></Typography>
          {/* Temporary: demo sign-in details, to be replaced later. */}
          <Alert
            type="info"
            showIcon
            message="Demo users"
            description={
              <>
                designer / approver / security / developer / reviewer / consumer / admin @example.com, password{' '}
                <code>Portal@12345</code>. Production deployments use corporate SSO (OIDC).
              </>
            }
          />
        </Modal>
      </div>
    </ConfigProvider>
  );
}
