import { defineConfig, devices } from "@playwright/test"

// Keep in sync with `server.port` in vite.config.ts (single source is the Vite config).
const PORT = 5175
const BASE_URL = `http://127.0.0.1:${PORT}`
const IS_CI = process.env["CI"] === "true"

/** UI smoke tests. Every API call is mocked with `page.route`, so the suite
 *  runs without the server; it proves routing, a11y landmarks and the
 *  loading → data/empty/error states of the runs page. */
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  forbidOnly: IS_CI,
  reporter: IS_CI ? "github" : "list",
  ...(IS_CI ? { retries: 2, workers: 1 } : {}),
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    headless: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm exec vite",
    url: BASE_URL,
    reuseExistingServer: !IS_CI,
    timeout: 120_000,
  },
})
