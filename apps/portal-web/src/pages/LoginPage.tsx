import { Alert, Button, ConfigProvider, Form, Input, Modal, Typography, theme } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { errorMessage } from '../api/client';
import { FONT_FAMILY } from '../theme/ThemeMode';
import { BRAND } from '../brand/brand';
import { BrandMark } from '../brand/BrandMark';
import './LoginPage.css';

const LOGIN_BLUE = '#2f7ff6';

export default function LoginPage() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string; switchAccount?: boolean } };
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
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

  return (
    <ConfigProvider theme={{ inherit: false, algorithm: theme.defaultAlgorithm, token: { colorPrimary: LOGIN_BLUE, fontFamily: FONT_FAMILY } }}>
      <div className="login-page">
        <div className="login-bg" aria-hidden>
          <span className="login-blob login-blob--a" />
          <span className="login-blob login-blob--b" />
          <span className="login-blob login-blob--c" />
          <span className="login-bg-ring" />
          <span className="login-bg-diamond" />
        </div>
        <div className="login-card">
          <section className="login-welcome">
            <div className="login-brand">
              <span className="login-brand-badge"><BrandMark title={`${BRAND.company} logo`} /></span>
              <span className="login-brand-name">{BRAND.company}</span>
            </div>
            <h1>Welcome to the {BRAND.product}</h1>
            <div className="login-rule" />
            <p>
              Design, security and development governance for Apigee X: from API design and review through
              automated provisioning to the catalog and consumer onboarding.
            </p>
            <button type="button" className="login-know-more" onClick={() => setAboutOpen(true)}>
              Know More
            </button>
          </section>

          <section className="login-form-panel">
            <h2>Sign in</h2>
            <div className="login-rule" />
            {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 20 }} />}
            <Form form={form} onFinish={onFinish} initialValues={{ email: loc.state?.switchAccount ? '' : 'designer@example.com' }} requiredMark={false}>
              <Form.Item name="email" rules={[{ required: true, type: 'email', message: 'Enter a valid email' }]}>
                <Input
                  variant="underlined"
                  size="large"
                  placeholder="Enter email …"
                  aria-label="Email"
                  autoComplete="username"
                />
              </Form.Item>
              <Form.Item name="password" rules={[{ required: true, message: 'Enter your password' }]}>
                <Input.Password
                  variant="underlined"
                  size="large"
                  placeholder="Enter password …"
                  aria-label="Password"
                  autoComplete="current-password"
                  visibilityToggle={Boolean(password)}
                />
              </Form.Item>
              <Button type="primary" htmlType="submit" block loading={loading} className="login-submit">
                LOGIN
              </Button>
            </Form>
          </section>

          <span className="login-diamond" aria-hidden />
          <span className="login-ring" aria-hidden />
        </div>

        <footer className="login-footer">© {new Date().getFullYear()} {BRAND.company}</footer>

        <Modal
          open={aboutOpen}
          onCancel={() => setAboutOpen(false)}
          footer={null}
          title={`About the ${BRAND.company} ${BRAND.product}`}
        >
          <Typography.Paragraph>
            One place to take an API on Apigee X from design to consumers, with governance at each step:
          </Typography.Paragraph>
          <ol style={{ paddingLeft: 20, lineHeight: 1.8 }}>
            <li>Designers upload an OpenAPI spec (or generate one from a requirement document); governance lint checks it.</li>
            <li>Approvers and security review the design; Confluence pages are created automatically.</li>
            <li>Developers request implementation; after review, the portal provisions the Apigee app, repo artifacts and Jenkins pipelines.</li>
            <li>Published APIs appear in the catalog, where consumers onboard (mTLS + OAuth for partners) and try the sandbox.</li>
          </ol>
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
