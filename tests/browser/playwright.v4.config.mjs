import { defineConfig, devices } from '../../apps/fluid-workspace/node_modules/playwright/test.mjs';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173';
const useExternalBaseUrl = Boolean(process.env.PLAYWRIGHT_BASE_URL);

export default defineConfig({
  testDir: './v4',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : 2,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report-v4' }]]
    : [['list']],
  outputDir: '../../test-results/v4',
  use: {
    baseURL,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
  ...(useExternalBaseUrl
    ? {}
    : {
        webServer: {
          command:
            'test -f apps/space-mango-web/dist/index.html || npm --prefix apps/space-mango-web run build; npm --prefix apps/space-mango-web run preview -- --port 4173 --host 127.0.0.1 --strictPort',
          cwd: '../..',
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
      }),
});
