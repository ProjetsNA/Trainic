import { defineConfig } from '@playwright/test';

// Ride scenarios: Trainic in ?sim on a fake clock, checking behaviour (not pixels).
// Run with: npm run scenarios. See tests/scenarios/README.md.
export default defineConfig({
  testDir: 'tests/scenarios',
  outputDir: 'test-results/scenarios',
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  timeout: 300_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5198',
    browserName: 'chromium',
    locale: 'en-CA',
    timezoneId: 'America/Toronto',
    viewport: { width: 1512, height: 860 },
    acceptDownloads: true,
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js --port 5198 --strictPort',
    url: 'http://localhost:5198',
    reuseExistingServer: !process.env.CI,
  },
});
