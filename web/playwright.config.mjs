import { defineConfig } from '@playwright/test';

const port = process.env.WEB_TEST_PORT ?? '3000';
const tls = Boolean(process.env.WEB_TEST_TLS_CERT && process.env.WEB_TEST_TLS_KEY);
const baseURL = `${tls ? 'https' : 'http'}://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  outputDir: '../target/playwright-web',
  reporter: [['list']],
  use: {
    baseURL,
    ignoreHTTPSErrors: tls,
    channel: 'chrome',
    headless: true,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  webServer: {
    command: tls ? 'npm run dev -- --experimental-https --experimental-https-cert "$WEB_TEST_TLS_CERT" --experimental-https-key "$WEB_TEST_TLS_KEY"' : 'npm run dev',
    ignoreHTTPSErrors: tls,
    url: baseURL,
    env: { ...process.env, PORT: port },
    reuseExistingServer: !process.env.CI && !process.env.WEB_TEST_PORT,
    timeout: 120_000,
  },
});
