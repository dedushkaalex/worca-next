import { Schema } from "effect"

/** The shape of the web environment after validation. */
const WebEnvSchema = Schema.Struct({
  /** Base URL of the HTTP API; paths in `modules/http` are appended to it. */
  apiBaseUrl: Schema.NonEmptyString,
  /** `vite build` output, used to decide logging verbosity later. */
  isProduction: Schema.Boolean,
  /** Optional list poll interval override for e2e/dev (ms). */
  runsPollIntervalMs: Schema.optional(Schema.Finite),
  /** Optional detail poll interval override for e2e/dev (ms). */
  runDetailPollIntervalMs: Schema.optional(Schema.Finite),
})

export type WebEnv = typeof WebEnvSchema.Type

const decodeEnv = Schema.decodeUnknownSync(WebEnvSchema)

let cached: WebEnv | undefined

/**
 * Reads and validates the build-time environment.
 *
 * Deliberately lazy: importing a config module must stay side-effect free, so
 * the first consumer (the HTTP client) performs validation and fails fast on
 * a broken `VITE_API_BASE_URL`.
 */
export const getWebEnv = (): WebEnv => {
  cached ??= decodeEnv({
    apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? "/api",
    isProduction: import.meta.env.PROD,
    ...(import.meta.env.VITE_RUNS_POLL_INTERVAL_MS === undefined
      ? {}
      : { runsPollIntervalMs: Number(import.meta.env.VITE_RUNS_POLL_INTERVAL_MS) }),
    ...(import.meta.env.VITE_RUN_DETAIL_POLL_INTERVAL_MS === undefined
      ? {}
      : { runDetailPollIntervalMs: Number(import.meta.env.VITE_RUN_DETAIL_POLL_INTERVAL_MS) }),
  })

  return cached
}
