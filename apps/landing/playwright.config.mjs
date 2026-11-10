import { defineConfig } from '@playwright/test';

const port = process.env.LANDING_TEST_PORT ?? '3001';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  outputDir: 'test-results',
  reporter: [['list']],
  use: { baseURL, channel: 'chrome', headless: true, trace: 'off', screenshot: 'off', video: 'off' },
  webServer: {
    command: `pnpm exec next dev --hostname 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI && !process.env.LANDING_TEST_PORT,
    timeout: 120_000,
  },
});
