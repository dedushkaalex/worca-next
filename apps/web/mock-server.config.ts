import type { FlatMockServerConfig } from "mock-config-server"
import { MOCK_PORT, MOCK_WEB_ORIGIN } from "./mock/constants"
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
      origin: [MOCK_WEB_ORIGIN, "http://localhost:5175"],
      methods: ["GET", "POST", "OPTIONS"],
    },
  },
  {
    name: "api",
    baseUrl: "/api",
    configs: [...MOCK_REST_CONFIGS],
  },
]

export default mockServerConfig
