import { defineConfig } from '@playwright/test';
const browserName = (process.env.THIRA_BROWSER || 'chromium') as 'chromium' | 'firefox' | 'webkit';
// Uses the browser already installed on the machine (THIRA_CHANNEL=msedge or chrome). CI downloads Chromium.
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  globalSetup: './tests/e2e/setup.ts',
  outputDir: 'test-results',
  expect: { timeout: 12_000 },
  use: {
    baseURL: 'http://127.0.0.1:8850',
    browserName,
    channel: browserName === 'chromium' ? process.env.THIRA_CHANNEL || (process.env.CI ? undefined : 'msedge') : undefined,
    viewport: { width: 1360, height: 860 },
    screenshot: 'only-on-failure',
    trace: 'off',
    timezoneId: 'Asia/Kolkata',
    locale: 'en-GB',
    permissions: browserName === 'chromium' ? ['clipboard-read', 'clipboard-write'] : [],
  },
});
