import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Demo users from `npm run seed` (override for other environments). */
export const PASSWORD = process.env.E2E_PASSWORD ?? 'Portal@12345';

/** Written by global-setup.ts; git-ignored with the rest of test-results/. */
export const TOKEN_FILE = fileURLToPath(new URL('../test-results/.e2e-token', import.meta.url));

/** Opens the portal already signed in (token from global setup, kept in sessionStorage like the app does). */
export async function signIn(page: Page) {
  const token = readFileSync(TOKEN_FILE, 'utf8');
  await page.addInitScript((t) => sessionStorage.setItem('devportal.token', t), token);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible({ timeout: 15_000 });
}
