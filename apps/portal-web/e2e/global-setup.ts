import { request, type FullConfig } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PASSWORD, TOKEN_FILE } from './helpers';

/**
 * Signs in once per run through the API and keeps the token for the tests.
 * The login endpoint is rate-limited (20 attempts / 15 min), so tests must not
 * each go through the login form.
 */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL ?? 'http://localhost:5173';
  const api = await request.newContext({ baseURL });
  const email = process.env.E2E_ADMIN ?? 'admin@example.com';
  const res = await api.post('/api/v1/auth/login', { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`e2e sign-in as ${email} failed: HTTP ${res.status()} ${await res.text()}`);
  const { token } = (await res.json()) as { token: string };
  mkdirSync(dirname(TOKEN_FILE), { recursive: true });
  writeFileSync(TOKEN_FILE, token, { mode: 0o600 });
  await api.dispose();
}
