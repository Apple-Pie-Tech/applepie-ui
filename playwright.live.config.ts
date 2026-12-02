import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Live end-to-end test against a deployed stack. Never runs in CI: it signs in
// real test users, records spoken audio through the browser microphone path,
// and waits for real transcription, clustering and podcast generation.
//
//   LIVE_BASE_URL=https://d2t027w0zfwq2k.cloudfront.net npx playwright test -c playwright.live.config.ts
//
// See tests/live/README.md for the required environment.
export default defineConfig({
  fullyParallel: false,
  outputDir: path.join(tmpdir(), 'applepie-ui-playwright-live'),
  reporter: 'list',
  testDir: './tests/live',
  timeout: 30 * 60_000,
  use: {
    ...devices['Desktop Chrome'],
    actionTimeout: 30_000,
    baseURL: process.env.LIVE_BASE_URL,
    headless: true,
    screenshot: 'on',
    trace: 'retain-on-failure',
    video: 'off',
  },
  workers: 1,
});
