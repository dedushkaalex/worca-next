import { RunIdSchema, type RunId } from "@worca-next/contracts"
import {
  RunCommandsMemoryLive,
  RunCommandsRepository,
  RunEventsRepository,
  RunsRepository,
} from "@worca-next/db"
import { Run } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Duration, Effect, Layer, Option, Ref, Schema } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { ExecutionBackend, ExecutionError } from "../execution-backend.ts"
import { ExecutionIds } from "../ids.ts"
import { ExecutionRecovery } from "../execution-recovery.ts"
import { RunCommandDispatcher } from "../run-command-dispatcher.ts"
import { RunStatusWriter } from "../status-writer.ts"

const NOW = DateTime.makeUnsafe("1970-01-01T00:00:00.000Z")
const PAST = DateTime.makeUnsafe("1969-12-31T23:00:00.000Z")
const runIdOf = (suffix: string): RunId =>
  Schema.decodeSync(RunIdSchema)(`00000000-0000-4000-8000-0000000000${suffix}`)

const calls = Ref.makeUnsafe<ReadonlyArray<string>>([])

const recordingBackend = (failFirst: boolean): Layer.Layer<ExecutionBackend> => {
  const failed = { value: false }

  return Layer.succeed(
    ExecutionBackend,
    ExecutionBackend.of({
      start: (runId) =>
        Effect.gen(function* () {
          yield* Ref.update(calls, (all) => [...all, `start:${runId}`])

          if (failFirst && !failed.value) {
            failed.value = true

            return yield* new ExecutionError({
              runId,
              reason: "protocol",
              message: "transient",
            })
          }

          return yield* Effect.void
        }),
      signal: () => Effect.void,
      cancel: (runId) =>
        Ref.update(calls, (all) => [...all, `cancel:${runId}`]).pipe(Effect.asVoid),
    }),
  )
}

const commandStore = RunCommandsMemoryLive.pipe(Layer.provideMerge(RunsRepository.layerMemory))

const statusLayer = RunStatusWriter.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(RunEventsRepository.layerMemory, ExecutionIds.layer)),
)

const outboxLayer = (backend: Layer.Layer<ExecutionBackend>) => {
  const recovery = ExecutionRecovery.layer({ staleAfter: Duration.zero }).pipe(
    Layer.provideMerge(statusLayer),
  )
  const dispatcher = RunCommandDispatcher.layer({
    dispatcherId: "test",
    lease: Duration.seconds(10),
    maxAttempts: 2,
    retryDelay: Duration.seconds(1),
  }).pipe(Layer.provideMerge(backend))

  return Layer.mergeAll(recovery, dispatcher, statusLayer).pipe(Layer.provideMerge(commandStore))
}

interface SeedOptions {
  readonly runId: RunId
  readonly commandId: string
  readonly status?: "waiting" | "starting" | undefined
  readonly engine?: string | undefined
}

const seed = ({
  runId,
  commandId,
  status = "waiting",
  engine = "mock",
}: SeedOptions): Effect.Effect<void, never, RunsRepository | RunCommandsRepository> =>
  Effect.gen(function* () {
    const commands = yield* RunCommandsRepository
    const run =
      status === "waiting"
        ? new Run({
            id: runId,
            prompt: "outbox",
            status: "waiting",
            createdAt: NOW,
            updatedAt: NOW,
          })
        : new Run({
            id: runId,
            prompt: "outbox",
            status: "starting",
            createdAt: PAST,
            updatedAt: PAST,
            startedAt: PAST,
          })

    yield* commands.createWithRun({
      run,
      engine,
      graphSnapshotHash: undefined,
      command: {
        commandId,
        type: "start",
        payload: {},
        availableAt: NOW,
      },
    })
  }).pipe(Effect.orDie)

layer(outboxLayer(recordingBackend(false)))("Outbox dispatcher", (it) => {
  it.effect("claims the start command, calls the backend and marks it done", () =>
    Effect.gen(function* () {
      const runId = runIdOf("f1")
      const commandId = "00000000-0000-4000-8000-0000000000f2"

      yield* seed({ runId, commandId })

      const dispatcher = yield* RunCommandDispatcher
      const commands = yield* RunCommandsRepository
      const result = yield* dispatcher.runOnce

      assert.strictEqual(result.claimed, 1)
      assert.strictEqual(result.completed, 1)
      assert.isTrue((yield* Ref.get(calls)).includes(`start:${runId}`))

      const command = yield* commands.findById(commandId)

      assert.strictEqual(Option.getOrThrow(command).state, "done")
    }),
  )
})

layer(outboxLayer(recordingBackend(true)))("Outbox dispatcher retry", (it) => {
  it.effect("a transient backend failure retries, then completes on the next pass", () =>
    Effect.gen(function* () {
      const runId = runIdOf("e1")
      const commandId = "00000000-0000-4000-8000-0000000000e2"

      yield* seed({ runId, commandId })

      const dispatcher = yield* RunCommandDispatcher
      const commands = yield* RunCommandsRepository

      const first = yield* dispatcher.runOnce

      assert.strictEqual(first.claimed, 1)
      assert.strictEqual(first.failed, 1)
      assert.strictEqual(Option.getOrThrow(yield* commands.findById(commandId)).attempts, 1)

      yield* TestClock.adjust(Duration.seconds(1))

      const second = yield* dispatcher.runOnce

      assert.strictEqual(second.completed, 1)
      assert.strictEqual(Option.getOrThrow(yield* commands.findById(commandId)).state, "done")
    }),
  )
})

layer(outboxLayer(recordingBackend(false)))("Execution recovery", (it) => {
  it.effect("requeues an expired lease and interrupts a stale live run", () =>
    Effect.gen(function* () {
      const runId = runIdOf("d1")
      const commandId = "00000000-0000-4000-8000-0000000000d2"

      yield* seed({ runId, commandId, status: "starting" })

      const commands = yield* RunCommandsRepository
      const runs = yield* RunsRepository
      const recovery = yield* ExecutionRecovery

      // Claim with a lease that is already expired at recovery time.
      yield* commands
        .claimNext({
          claimedBy: "crashed",
          leaseUntil: PAST,
          now: NOW,
        })
        .pipe(Effect.orDie)

      const result = yield* recovery.runOnce

      assert.strictEqual(result.requeuedCommands, 1)
      assert.strictEqual(result.interruptedRuns, 1)

      const stored = Option.getOrThrow(yield* runs.findById(runId))

      assert.strictEqual(stored.status, "interrupted")
    }),
  )
})
