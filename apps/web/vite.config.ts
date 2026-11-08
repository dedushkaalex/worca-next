import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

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
    port: 5175,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4175,
    strictPort: true,
  },
})
