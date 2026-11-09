/** Single source for the web dev/e2e network coordinates. Imported by the Vite
 *  config, the mock server config, Playwright and the e2e helpers, so a port
 *  change is one edit and CORS/proxy/base URLs cannot drift. Pure constants
 *  only (no dependencies): Playwright loads this module outside the app build. */

export const WEB_DEV_PORT = 5175
export const WEB_PREVIEW_PORT = 4175
export const WEB_DEV_ORIGIN = `http://127.0.0.1:${WEB_DEV_PORT}`

export const MOCK_PORT = 5176
export const MOCK_API_ORIGIN = `http://127.0.0.1:${MOCK_PORT}`

/** HTTP path prefix shared by the mock mount point and the client base URL. */
export const API_PATH_PREFIX = "/api"

/** Default real-backend origin for the dev proxy. A web-side coordinate, so a
 *  default-port change stays one edit here. */
export const REAL_API_ORIGIN = "http://127.0.0.1:4317"
export const REAL_API_BASE_URL = `${REAL_API_ORIGIN}${API_PATH_PREFIX}`

export const MOCK_API_BASE_URL = `${MOCK_API_ORIGIN}${API_PATH_PREFIX}`

/** Mock-only control endpoints (never part of the API contract). */
export const MOCK_CONTROL_RESET = `${MOCK_API_BASE_URL}/__mock/reset`
export const MOCK_CONTROL_TOGGLES = `${MOCK_API_BASE_URL}/__mock/toggles`
export const MOCK_CONTROL_SEED = `${MOCK_API_BASE_URL}/__mock/runs`

/** How long the mock keeps a polled run `working` before it reports `done`. */
export const MOCK_POLL_WINDOW_MS = 3000

/** Identity reported by the mock server; also asserted by the e2e probes. */
export const MOCK_SERVICE = "worca-next-mock"
export const MOCK_VERSION = "0.0.0-mock"
export const MOCK_INSTANCE_ID = "mock-instance-0001"

/** E2E target switch, read by the Playwright config and the e2e helpers:
 *  `real` runs the contract-backed specs against `E2E_API_BASE_URL`. */
export const E2E_TARGET = process.env["E2E_TARGET"] ?? "mock"
export const IS_REAL_API = E2E_TARGET === "real"

/** The API base the e2e client (and Vite) must address: the mock API by
 *  default, the real backend when `E2E_API_BASE_URL` is provided. */
export const E2E_API_BASE_URL =
  process.env["E2E_API_BASE_URL"] ?? (IS_REAL_API ? "http://127.0.0.1:3000/api" : MOCK_API_BASE_URL)
