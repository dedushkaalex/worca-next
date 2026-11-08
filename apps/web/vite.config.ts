import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { WEB_DEV_PORT, WEB_PREVIEW_PORT } from "./network.ts"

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
  },
  preview: {
    host: "127.0.0.1",
    port: WEB_PREVIEW_PORT,
    strictPort: true,
  },
})
