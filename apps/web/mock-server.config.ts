import type { FlatMockServerConfig } from "mock-config-server"
import { API_PATH_PREFIX, MOCK_PORT, WEB_DEV_ORIGIN } from "./network"
import { MOCK_REST_CONFIGS } from "./mock/routes"

/** Dev/e2e mock API. Serves only contract-backed responses; the two
 *  `/api/__mock/*` control routes are mock tooling and are not part of the
 *  product API. The browser talks to it through `VITE_API_BASE_URL`, so no
 *  mock code is bundled into the app. Uses the flat (non-deprecated) config. */
const mockServerConfig: FlatMockServerConfig = [
  {
    port: MOCK_PORT,
    baseUrl: "/",
    cors: {
      origin: [WEB_DEV_ORIGIN],
      methods: ["GET", "POST", "OPTIONS"],
    },
  },
  {
    name: "api",
    baseUrl: API_PATH_PREFIX,
    configs: [...MOCK_REST_CONFIGS],
  },
]

export default mockServerConfig
