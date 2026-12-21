import { defineConfig } from '@playwright/test';

// Screenshot checks: npm run shots (compare) / npm run shots:update (new baselines).
// See tests/visual/README.md. Baselines come from CI's Playwright container: fonts
// differ elsewhere, so a run on another machine shows font-only differences.
export default defineConfig({
  testDir: 'tests/visual',
  outputDir: 'test-results',
  snapshotPathTemplate: 'tests/visual/baselines/{arg}{ext}',
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  timeout: 180_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'test-results/results.json' }]] : [['list']],
  expect: {
    toHaveScreenshot: { animations: 'disabled', caret: 'hide', scale: 'css', maxDiffPixels: 20 },
  },
  use: {
    baseURL: 'http://localhost:5199',
    browserName: 'chromium',
    locale: 'en-CA',
    timezoneId: 'America/Toronto',
    colorScheme: 'dark',
    deviceScaleFactor: 1,
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js --port 5199 --strictPort',
    url: 'http://localhost:5199',
    reuseExistingServer: !process.env.CI,
  },
});
