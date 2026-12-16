import { defineConfig, devices } from '@playwright/test';

const apiPort = process.env.E2E_API_PORT ?? '3101';
const uiPort = process.env.E2E_UI_PORT ?? '4173';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${uiPort}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'node dist-server/serve.cjs',
      url: `http://localhost:${apiPort}/api/config`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        SIM_MODE: 'true',
        PORT: apiPort,
      },
    },
    {
      command: `npx vite preview --port ${uiPort} --strictPort`,
      url: `http://localhost:${uiPort}`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        E2E_API_PORT: apiPort,
      },
    },
  ],
});
