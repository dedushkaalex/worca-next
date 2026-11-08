import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      "@worca-next/contracts": fromRoot("./packages/contracts/src/index.ts"),
      "@worca-next/domain": fromRoot("./packages/domain/src/index.ts"),
      "@worca-next/db": fromRoot("./packages/db/src/index.ts"),
      "@worca-next/engines": fromRoot("./packages/engines/src/index.ts"),
      "@worca-next/execution": fromRoot("./packages/execution/src/index.ts"),
    },
  },
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "tools/**/*.test.{js,ts}"],
    environment: "node",
    exclude: ["**/node_modules/**", "**/dist/**", "apps/web/**"],
  },
})
