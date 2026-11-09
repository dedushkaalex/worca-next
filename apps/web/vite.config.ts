import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { API_PATH_PREFIX, REAL_API_BASE_URL, WEB_DEV_PORT, WEB_PREVIEW_PORT } from "./network.ts"

/** Resolve the backend the dev proxy forwards `/api` to. Only the origin is
 *  used, so `WORCA_API_URL` may carry the `/api` suffix the manual guide and
 *  `examples/manual-omp/setup.sh` print; an unrelated path prefix is rejected
 *  instead of silently forwarding the UI to a different backend. */
const fromEnv = process.env["WORCA_API_URL"]
/** An empty value is unset, as in the CLI contract. */
const configuredApiUrl = fromEnv === undefined || fromEnv === "" ? REAL_API_BASE_URL : fromEnv

let apiUrl: URL

try {
  apiUrl = new URL(configuredApiUrl)
} catch {
  throw new Error("WORCA_API_URL must be an absolute URL")
}

if (apiUrl.protocol !== "http:" && apiUrl.protocol !== "https:") {
  throw new Error(`WORCA_API_URL must use http or https, got ${apiUrl.protocol}`)
}

if (
  apiUrl.username !== "" ||
  apiUrl.password !== "" ||
  apiUrl.search !== "" ||
  apiUrl.hash !== ""
) {
  throw new Error("WORCA_API_URL must not contain credentials, a query, or a fragment")
}

if (apiUrl.pathname !== "/" && apiUrl.pathname !== API_PATH_PREFIX) {
  throw new Error(`WORCA_API_URL path must be empty or ${API_PATH_PREFIX}`)
}

/** Vite config for the Worca web shell. `@/` maps to `src/` through
 *  `resolve.tsconfigPaths` (native in Vite 8), backed by the same `paths`
 *  entry in `tsconfig.json` that `tsc` and oxlint read. */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    host: "127.0.0.1",
    port: WEB_DEV_PORT,
    strictPort: true,
    proxy: {
      [API_PATH_PREFIX]: apiUrl.origin,
    },
  },
  preview: {
    host: "127.0.0.1",
    port: WEB_PREVIEW_PORT,
    strictPort: true,
  },
})
