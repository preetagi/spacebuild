import { defineConfig, devices } from '../../apps/fluid-workspace/node_modules/playwright/test.mjs';

const port = Number(process.env.PI2_E2E_PORT || 3145);
const baseURL = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${port}`;
const useExternalBaseUrl = Boolean(process.env.PLAYWRIGHT_BASE_URL);

export default defineConfig({
  testDir: './pi2',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 12_000,
  },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report-pi2' }]]
    : [['list']],
  outputDir: '../../test-results/pi2',
  use: {
    baseURL,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  ...(useExternalBaseUrl
    ? {}
    : {
        webServer: {
          command: `HOST=127.0.0.1 PORT=${port} SPACE_MANGO_V3_SEED_SAMPLES=0 FLUID_DISABLE_FIREBASE_AUTH=1 node apps/fluid-workspace/server.js`,
          cwd: '../..',
          url: `${baseURL}/api/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
      }),
});
