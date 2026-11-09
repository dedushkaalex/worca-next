import { defineConfig, devices } from "@playwright/test"
import { E2E_API_BASE_URL, IS_REAL_API, MOCK_API_BASE_URL, WEB_DEV_ORIGIN } from "./network"

const IS_CI = process.env["CI"] === "true"

/** `E2E_TARGET=real` switches the suite to a running Worca backend without
 *  touching the specs' selectors: Vite gets a real `VITE_API_BASE_URL` and the
 *  mock server is not started. Mock-only scenarios skip themselves. */
/** UI tests run against the real HTTP boundary: Vite serves the app and talks
 *  to `mock-config-server` (or, in real mode, to `E2E_API_BASE_URL`) through
 *  `VITE_API_BASE_URL`. No mock code is imported by the app source. */
const viteServer = {
  command: "pnpm exec vite",
  url: WEB_DEV_ORIGIN,
  // Never reuse: the bus factor is `VITE_API_BASE_URL`, which only applies when
  // this config starts the server itself.
  reuseExistingServer: false,
  timeout: 120_000,
  env: {
    VITE_API_BASE_URL: E2E_API_BASE_URL,
    VITE_RUNS_POLL_INTERVAL_MS: "500",
    VITE_RUN_DETAIL_POLL_INTERVAL_MS: "500",
  },
}

const mockServer = {
  command: "pnpm exec mcs --config mock-server.config.ts",
  url: `${MOCK_API_BASE_URL}/health`,
  reuseExistingServer: !IS_CI,
  timeout: 120_000,
}

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  forbidOnly: IS_CI,
  reporter: IS_CI ? "github" : "list",
  // The mock API is one process with one shared state/toggle set: one worker.
  workers: 1,
  ...(IS_CI ? { retries: 2 } : {}),
  use: {
    baseURL: WEB_DEV_ORIGIN,
    trace: "on-first-retry",
    headless: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: IS_REAL_API ? [viteServer] : [viteServer, mockServer],
})
