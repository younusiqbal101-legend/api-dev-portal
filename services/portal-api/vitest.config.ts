import { defineConfig } from 'vitest/config';

/**
 * Tests never read `.env`: with INTEGRATIONS_MODE=live in it they would write to the real Confluence, Jenkins, GitHub and Apigee.
 * `dotenv/config` takes the path from DOTENV_CONFIG_PATH; variables that are already set in the shell are overridden here too.
 */
export default defineConfig({
  test: {
    env: {
      DOTENV_CONFIG_PATH: '/dev/null',
      INTEGRATIONS_MODE: 'mock',
      MOCK_INTEGRATIONS: '',
      JWT_SECRET: 'only-for-tests-only-for-tests-only-for-tests',
      DATABASE_URL: 'postgres://tests:tests@127.0.0.1:9/tests',
    },
  },
});
