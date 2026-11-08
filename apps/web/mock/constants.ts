/** Single source for the mock-server network coordinates: the config, the
 *  Playwright `webServer` block and the e2e helpers all import this file. */
export const MOCK_PORT = 5176
export const MOCK_API_ORIGIN = `http://127.0.0.1:${MOCK_PORT}`
export const MOCK_API_BASE_URL = `${MOCK_API_ORIGIN}/api`
export const MOCK_WEB_ORIGIN = "http://127.0.0.1:5175"

/** Mock-only control endpoints (never part of the API contract). */
export const MOCK_CONTROL_RESET = `${MOCK_API_BASE_URL}/__mock/reset`
export const MOCK_CONTROL_TOGGLES = `${MOCK_API_BASE_URL}/__mock/toggles`

/** Identity reported by the mock server; also asserted by the e2e probes. */
export const MOCK_SERVICE = "worca-next-mock"
export const MOCK_VERSION = "0.0.0-mock"
export const MOCK_INSTANCE_ID = "mock-instance-0001"

/** How long the mock keeps a polled run `working` before it reports `done`. */
export const MOCK_POLL_WINDOW_MS = 3000
