import { defineConfig, devices } from '@playwright/test'

// CI starts the built web app (vite preview) and the compiled API itself,
// then points this at them - see .github/workflows/ci.yml. There is no
// `webServer` entry here: CI owns that lifecycle so it can seed the test
// database in between starting the API and running these tests.
export default defineConfig({
  testDir: '.',
  timeout: 30_000,
  fullyParallel: false,
  retries: 0,
  // So a CI failure leaves something in e2e/playwright-report/ for the
  // "Upload Playwright report" workflow step to actually find - the default
  // reporter never writes to disk, so that step previously uploaded nothing.
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
