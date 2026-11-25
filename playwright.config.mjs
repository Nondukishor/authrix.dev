import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const channel =
  process.env.PLAYWRIGHT_CHANNEL ??
  (fs.existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined);

// Run through `npm test`, which starts a disposable database and API first.
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.mjs',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  outputDir: 'target/playwright',
  reporter: [['list'], ['json', { outputFile: 'target/playwright-results.json' }]],
  use: {
    baseURL: process.env.CONSOLE_ORIGIN ?? 'http://localhost:8080',
    ...(channel ? { channel } : {}),
    headless: true,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
