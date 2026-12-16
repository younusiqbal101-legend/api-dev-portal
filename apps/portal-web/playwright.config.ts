import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests of the portal (US-1306). They run against a started stack:
 *   docker compose up --build            → E2E_BASE_URL=http://localhost:8081
 *   npm run dev (API + web, seeded DB)   → default http://localhost:5173
 * First time on a machine: npx playwright install --with-deps chromium
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  outputDir: './test-results/runs',
  timeout: 30_000,
  workers: process.env.CI ? 2 : 3,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: /responsive\.spec\.ts/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /responsive\.spec\.ts/ },
  ],
});
