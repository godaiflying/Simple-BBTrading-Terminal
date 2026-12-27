import { defineConfig } from '@playwright/test'

// scripts/e2e.sh starts a throwaway stack on this port. Never point this at the stack you use.
const port = process.env.E2E_PORT ?? '3199'

export default defineConfig({
  testDir: 'e2e',
  // The tests share one paper account, so they run in order.
  workers: 1,
  fullyParallel: false,
  timeout: 30_000,
  expect: { timeout: 8_000 },
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    // Uses the installed Chrome, so there is no browser download.
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
})
