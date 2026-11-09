import { Effect } from "effect"
import { resolveApiUrl } from "../api-url.ts"
import { CliEnvironment } from "../environment.ts"
import { ApiUrlFlag } from "../flags.ts"
import { DEFAULT_REQUEST_TIMEOUT_MILLIS } from "../http.ts"
import { DEFAULT_POLLING, type RunPolling } from "../run-watch.ts"

/** `--api-url`/`WORCA_API_URL` + the bounded request timeout shared by every
 *  API-talking command. */
export const requestOptions = Effect.gen(function* () {
  const env = yield* CliEnvironment
  const apiUrl = yield* resolveApiUrl(yield* ApiUrlFlag, env)

  return { apiUrl, timeoutMillis: env.requestTimeoutMillis ?? DEFAULT_REQUEST_TIMEOUT_MILLIS }
})

/** The watch cadence; the internal env knobs let tests run without real sleeps. */
export const pollingOptions = Effect.gen(function* () {
  const env = yield* CliEnvironment

  return {
    intervalMillis: env.runPollIntervalMillis ?? DEFAULT_POLLING.intervalMillis,
    timeoutMillis: env.runTimeoutMillis ?? DEFAULT_POLLING.timeoutMillis,
    cancelWaitMillis: env.runCancelWaitMillis ?? DEFAULT_POLLING.cancelWaitMillis,
  } satisfies RunPolling
})
