import { RunCommandsRepository, type RunCommand } from "@worca-next/db"
import { Context, DateTime, Duration, Effect, Layer, Option } from "effect"
import type { ExecutionError } from "./execution-backend.ts"
import { ExecutionBackend } from "./execution-backend.ts"

export interface DispatcherOptions {
  /** Stable process identity written to `claimed_by`. */
  readonly dispatcherId: string
  readonly lease: Duration.Input
  readonly maxAttempts: number
  readonly retryDelay: Duration.Input
  readonly batchSize?: number | undefined
  readonly pollInterval?: Duration.Input | undefined
}

export interface DispatchResult {
  readonly claimed: number
  readonly completed: number
  readonly failed: number
}

/** Non-retryable backend outcomes: retrying cannot fix a missing run or an
 *  unknown engine pin, so the command fails terminally. */
const after = (at: DateTime.Utc, delay: Duration.Input): DateTime.Utc =>
  DateTime.makeUnsafe(
    DateTime.toEpochMillis(at) + Duration.toMillis(Duration.fromInputUnsafe(delay)),
  )

const isPermanent = (error: ExecutionError): boolean =>
  error.reason === "run-not-found" || error.reason === "unsupported-engine"

const execute = (
  backend: ExecutionBackend["Service"],
  command: RunCommand,
): Effect.Effect<void, ExecutionError> =>
  command.type === "cancel" ? backend.cancel(command.runId) : backend.start(command.runId)

interface DispatcherDeps {
  readonly backend: ExecutionBackend["Service"]
  readonly commands: RunCommandsRepository["Service"]
  readonly options: DispatcherOptions
}

const failCommand = (deps: DispatcherDeps) => (command: RunCommand, error: ExecutionError) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now
    const message = error.message ?? error.reason

    if (isPermanent(error) || command.attempts >= deps.options.maxAttempts) {
      yield* deps.commands.fail({
        commandId: command.commandId,
        claimedBy: deps.options.dispatcherId,
        lastError: message,
        now,
      })

      return false
    }

    yield* deps.commands.retry({
      commandId: command.commandId,
      claimedBy: deps.options.dispatcherId,
      availableAt: after(now, deps.options.retryDelay),
      lastError: message,
      now,
    })

    return true
  })

const dispatchOne = (deps: DispatcherDeps) => (command: RunCommand) =>
  Effect.gen(function* () {
    const outcome = yield* execute(deps.backend, command).pipe(
      Effect.as<"completed" | "failed">("completed"),
      Effect.catchTag("ExecutionError", (error) =>
        failCommand(deps)(command, error).pipe(
          Effect.map((retried): "completed" | "failed" => {
            // A scheduled retry is not a completion: count it as failed for
            // this pass and let the next due pass claim it again.
            void retried
            return "failed"
          }),
        ),
      ),
      Effect.orDie,
    )

    if (outcome === "completed") {
      yield* deps.commands
        .complete({
          commandId: command.commandId,
          claimedBy: deps.options.dispatcherId,
          now: yield* DateTime.now,
        })
        .pipe(Effect.orDie)
    }

    return outcome
  })

const runOnce = (deps: DispatcherDeps): Effect.Effect<DispatchResult> =>
  Effect.gen(function* () {
    const batch = deps.options.batchSize ?? 8
    let claimed = 0
    let completed = 0
    let failed = 0

    for (let index = 0; index < batch; index += 1) {
      const now = yield* DateTime.now

      const next = yield* deps.commands
        .claimNext({
          claimedBy: deps.options.dispatcherId,
          leaseUntil: after(now, deps.options.lease),
          now,
        })
        .pipe(Effect.orDie)

      if (Option.isNone(next)) {
        break
      }

      claimed += 1

      if ((yield* dispatchOne(deps)(next.value)) === "completed") {
        completed += 1
      } else {
        failed += 1
      }
    }

    return { claimed, completed, failed }
  })

/** In-process outbox dispatcher: claims due commands with a leased claim, runs
 *  the backend action, then completes/retries/fails. At-least-once: an expired
 *  lease is requeued by the recovery scan. No separate worker process. */
export class RunCommandDispatcher extends Context.Service<
  RunCommandDispatcher,
  {
    readonly runOnce: Effect.Effect<DispatchResult>
    /** Daemon: repeatedly runOnce on a bounded interval (forked at startup). */
    readonly start: Effect.Effect<void>
  }
>()("worca-next/execution/RunCommandDispatcher") {
  static readonly layer = (options: DispatcherOptions) =>
    Layer.effect(
      RunCommandDispatcher,
      Effect.gen(function* () {
        const commands = yield* RunCommandsRepository
        const backend = yield* ExecutionBackend
        const deps: DispatcherDeps = { backend, commands, options }

        if (options.maxAttempts < 1) {
          return yield* Effect.die("dispatcher maxAttempts must be >= 1")
        }

        return RunCommandDispatcher.of({
          runOnce: runOnce(deps),
          start: Effect.gen(function* () {
            const interval = Duration.fromInputUnsafe(options.pollInterval ?? Duration.seconds(1))

            const tick = runOnce(deps).pipe(
              Effect.catchCause((cause) =>
                Effect.logError("dispatcher.pass-failed").pipe(
                  Effect.annotateLogs({ dispatcherId: options.dispatcherId, cause: String(cause) }),
                  Effect.asVoid,
                ),
              ),
              Effect.andThen(Effect.sleep(interval)),
            )

            yield* Effect.forkDetach(Effect.forever(tick))
          }),
        })
      }),
    )
}
