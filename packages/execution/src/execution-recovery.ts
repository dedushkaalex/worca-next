import { RunCommandsRepository, RunsRepository } from "@worca-next/db"
import { Context, DateTime, Duration, Effect, Layer } from "effect"
import { RunStatusWriter } from "./status-writer.ts"

export interface RecoveryOptions {
  /** A live run whose heartbeat is older than this is considered crashed. */
  readonly staleAfter: Duration.Input
}

export interface RecoveryResult {
  readonly requeuedCommands: number
  readonly interruptedRuns: number
}

const staleStatuses = ["starting", "working"] as const

/** Level-1 durability recovery: requeue commands whose dispatcher lease expired
 *  and interrupt runs whose in-process session died (stale heartbeat). In-flight
 *  OMP processes are gone; continuing them via OMP session restore is a later
 *  ticket. */
export class ExecutionRecovery extends Context.Service<
  ExecutionRecovery,
  { readonly runOnce: Effect.Effect<RecoveryResult> }
>()("worca-next/execution/ExecutionRecovery") {
  static readonly layer = (options: RecoveryOptions) =>
    Layer.effect(
      ExecutionRecovery,
      Effect.gen(function* () {
        const commands = yield* RunCommandsRepository
        const runs = yield* RunsRepository
        const writer = yield* RunStatusWriter

        const runOnce = Effect.gen(function* () {
          const now = yield* DateTime.now

          const before = DateTime.makeUnsafe(
            DateTime.toEpochMillis(now) -
              Duration.toMillis(Duration.fromInputUnsafe(options.staleAfter)),
          )

          const requeuedCommands = yield* commands.requeueExpiredLeases(now).pipe(Effect.orDie)

          const stale = yield* runs.listStaleActive(staleStatuses, before).pipe(Effect.orDie)

          let interruptedRuns = 0

          for (const run of stale) {
            const outcome = yield* writer.transition({ runId: run.id, event: "interrupt" }).pipe(
              Effect.as(true),
              Effect.catchTags({
                RunNotFound: () => Effect.succeed(false),
                RunStaleWrite: () => Effect.succeed(false),
                RunTransitionError: (error) =>
                  Effect.logWarning("recovery.transition-refused").pipe(
                    Effect.annotateLogs({ runId: run.id, reason: error.reason }),
                    Effect.as(false),
                  ),
              }),
            )

            if (outcome) {
              interruptedRuns += 1
            }
          }

          return { requeuedCommands, interruptedRuns } satisfies RecoveryResult
        })

        return ExecutionRecovery.of({ runOnce })
      }),
    )
}
