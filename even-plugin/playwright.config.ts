import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts/,
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:5179',
    channel: 'chrome',
    headless: true,
    launchOptions: {
      args: ['--disable-gpu'],
    },
  },
  webServer: {
    command: 'npm run dev -- --port 5179 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:5179',
    reuseExistingServer: !process.env.CI,
  },
});
