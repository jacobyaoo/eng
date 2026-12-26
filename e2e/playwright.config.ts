import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
const baseURL = 'http://127.0.0.1:4184';
export default defineConfig({
  testDir: '.',
  outputDir: '../node_modules/.playwright-results',
  workers: 1,
  use: {
    ...devices['iPhone 13'],
    browserName: 'chromium',
    viewport: { width: 390, height: 844 },
    baseURL,
    launchOptions: existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' } : {},
  },
  webServer: {
    cwd: process.cwd(),
    command: 'vite preview --host 127.0.0.1 --port 4184 --strictPort',
    url: baseURL,
  },
});
