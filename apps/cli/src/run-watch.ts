import type { RunDto, RunId } from "@worca-next/contracts"
import { Duration, Effect } from "effect"
import type { CliApiError } from "./errors.ts"
import { EXIT_CODES, type CliExitCode } from "./exit-codes.ts"
import { isParkedStatus, isSettledStatus } from "./render.ts"

/** The frozen `worca run` cadence (`docs/product/cli-journey.md` §3.2): 1 s
 *  polling, a bounded total wait, and the 10 s cancel settle window (§3.4). */
export interface RunPolling {
  readonly intervalMillis: number
  readonly timeoutMillis: number
  readonly cancelWaitMillis: number
}

export const DEFAULT_POLLING: RunPolling = Object.freeze({
  intervalMillis: 1000,
  timeoutMillis: 300_000,
  cancelWaitMillis: 10_000,
})

/** Everything the watch needs from the API, injected so the loop is unit-tested
 *  without HTTP or timers. */
export interface RunWatchDeps<R = never> {
  readonly getRun: (id: RunId) => Effect.Effect<RunDto, CliApiError, R>
  readonly cancel: (id: RunId) => Effect.Effect<RunDto, CliApiError, R>
}

export type WatchOutcome =
  | { readonly _tag: "settled"; readonly run: RunDto }
  | { readonly _tag: "timed-out" }
  | { readonly _tag: "cancel-stuck"; readonly run: RunDto }

export type CancelOutcome =
  | { readonly _tag: "settled"; readonly run: RunDto }
  | { readonly _tag: "cancel-stuck"; readonly run: RunDto }
  | { readonly _tag: "failed"; readonly error: unknown }

const sleep = (millis: number): Effect.Effect<void> => Effect.sleep(Duration.millis(millis))

const isStaleConflict = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "status" in error &&
  error.status === 409 &&
  "message" in error &&
  typeof error.message === "string" &&
  error.message.includes("changed while the request was applied")

/** Fetch until the run is terminal; the total wait is bounded (frozen §3.2). The
 *  first snapshot is the create response, so the loop always polls at least once
 *  for status transitions (the create response is `waiting`). */
export const watchUntilTerminal = <R>(input: {
  readonly first: RunDto
  readonly deps: RunWatchDeps<R>
  readonly polling: RunPolling
  readonly onStatus: (run: RunDto) => Effect.Effect<void>
}): Effect.Effect<WatchOutcome, CliApiError, R> => {
  const untilTerminal: Effect.Effect<RunDto, CliApiError, R> = Effect.gen(function* () {
    let current = input.first

    while (!isSettledStatus(current.status)) {
      yield* sleep(input.polling.intervalMillis)

      const next = yield* input.deps.getRun(current.id)

      if (next.status !== current.status) {
        yield* input.onStatus(next)
      }

      current = next
    }

    return current
  })

  return untilTerminal.pipe(
    Effect.map((run): WatchOutcome => ({ _tag: "settled", run })),
    Effect.timeoutOrElse({
      duration: Duration.millis(input.polling.timeoutMillis),
      orElse: () => Effect.succeed<WatchOutcome>({ _tag: "timed-out" }),
    }),
  )
}

/** After a cancel is delivered, wait for the terminal state for at most the
 *  frozen 10 s; a run that settles on its own is reported with its real status
 *  (never relabelled). */
const waitAfterCancel = <R>(input: {
  readonly cancelled: RunDto
  readonly deps: RunWatchDeps<R>
  readonly polling: RunPolling
  readonly onStatus: (run: RunDto) => Effect.Effect<void>
}): Effect.Effect<CancelOutcome, CliApiError, R> =>
  watchUntilTerminal({
    first: input.cancelled,
    deps: input.deps,
    polling: { ...input.polling, timeoutMillis: input.polling.cancelWaitMillis },
    onStatus: input.onStatus,
  }).pipe(
    Effect.map((outcome) =>
      outcome["_tag"] === "settled"
        ? { _tag: "settled" as const, run: outcome.run }
        : { _tag: "cancel-stuck" as const, run: input.cancelled },
    ),
  )

/** The Ctrl-C/SIGTERM handshake (§3.4): deliver one cancel, retry once on the
 *  server's stale compare-and-set discriminator, then wait for the terminal
 *  state. A cancel the server refuses is a typed failure (exit 130). */
export const cancelAndSettle = <R>(input: {
  readonly id: RunId
  readonly deps: RunWatchDeps<R>
  readonly polling: RunPolling
  readonly onCancelling: Effect.Effect<void>
  readonly onStatus: (run: RunDto) => Effect.Effect<void>
}): Effect.Effect<CancelOutcome, never, R> =>
  Effect.gen(function* () {
    yield* input.onCancelling

    const retryStale = Effect.gen(function* () {
      const fresh = yield* input.deps.getRun(input.id)

      return isSettledStatus(fresh.status) ? fresh : yield* input.deps.cancel(input.id)
    })

    const delivered = yield* input.deps.cancel(input.id).pipe(
      Effect.catchIf(isStaleConflict, () => retryStale),
      Effect.result,
    )

    if (delivered["_tag"] === "Failure") {
      return { _tag: "failed", error: delivered.failure }
    }

    if (isSettledStatus(delivered.success.status)) {
      return { _tag: "settled", run: delivered.success }
    }

    const waited = yield* waitAfterCancel({
      cancelled: delivered.success,
      deps: input.deps,
      polling: input.polling,
      onStatus: input.onStatus,
    }).pipe(Effect.result)

    return waited["_tag"] === "Failure" ? { _tag: "failed", error: waited.failure } : waited.success
  })

/** Frozen outcome → exit code (§3.3): done 0; failed/cancelled 1; parked 3 when
 *  non-interactive (a park a person watched is 0). */
export const exitCodeForRun = (run: RunDto, interactive: boolean): CliExitCode => {
  if (run.status === "done") {
    return EXIT_CODES.success
  }

  if (isParkedStatus(run.status)) {
    return interactive ? EXIT_CODES.success : EXIT_CODES.parked
  }

  return EXIT_CODES.failure
}
