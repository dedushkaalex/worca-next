import { mergeConfig } from "vite"
import { defineConfig } from "vitest/config"
import viteConfig from "./vite.config.ts"

/** Unit tests run in jsdom through the same Vite pipeline as the app, so the
 *  `@/` alias, the React plugin and Tailwind resolution stay identical. */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "jsdom",
      setupFiles: ["./vitest.setup.ts"],
      include: ["src/**/__tests__/**/*.test.{ts,tsx}", "mock/**/__tests__/**/*.test.ts"],
      restoreMocks: true,
      env: { TZ: "UTC" },
    },
  }),
)
