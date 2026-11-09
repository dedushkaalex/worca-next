import { RunIdSchema, RunStaleWrite } from "@worca-next/contracts"
import { RunEventsRepository, RunsRepository } from "@worca-next/db"
import { newRun, transitionRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { mockEngineLive } from "@worca-next/engines"
import { assert, layer } from "@effect/vitest"
import { DateTime, Duration, Effect, Layer, Option, Schema } from "effect"
import {
  ExecutionBackend,
  ExecutionError,
  ExecutionIds,
  InProcessExecutionBackendLive,
  WorkflowExecutor,
  RunStatusWriter,
} from "../index.ts"

/** Real-time wait: the backend session is a detached fiber, so the assertion
 *  must let the JS event loop run (the Effect TestClock never elapses). */
const sleepReal = (ms: number): Effect.Effect<void> =>
  Effect.promise(
    () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      }),
  )

const executionLayer = (engine = mockEngineLive()) => {
  const base = Layer.mergeAll(RunEventsRepository.layerMemory, engine, ExecutionIds.layer)
  const writer = RunStatusWriter.layer.pipe(Layer.provideMerge(base))

  return InProcessExecutionBackendLive.pipe(
    Layer.provideMerge(WorkflowExecutor.disabledLayer),
    Layer.provideMerge(writer),
    Layer.provideMerge(RunsRepository.layerMemory),
  )
}

const missingRunId = Schema.decodeSync(RunIdSchema)("ffffffff-ffff-4fff-8fff-ffffffffffff")

const eventTypes = (list: ReadonlyArray<{ readonly type: string }>): string[] =>
  list.map((event) => event.type)

const eventSequences = (list: ReadonlyArray<{ readonly sequence: number }>): number[] =>
  list.map((event) => event.sequence)

const countType = (types: ReadonlyArray<string>, wanted: string): number =>
  types.filter((type) => type === wanted).length

const rangeOf = (length: number): number[] => Array.from({ length }, (_, index) => index)

const finishRun = (run: Run, at: DateTime.Utc): Effect.Effect<Run, RunTransitionError> =>
  Effect.gen(function* () {
    const started = yield* transitionRun(run, "start", at)
    const working = yield* transitionRun(started, "progress", at)

    return yield* transitionRun(working, "finish", at)
  })

const statusOf = (
  runs: RunsRepository["Service"],
  runId: typeof missingRunId,
): Effect.Effect<string> =>
  runs.findById(runId).pipe(
    Effect.orDie,
    Effect.map((found) => (Option.isSome(found) ? found.value.status : "missing")),
  )

const awaitStatus = (
  runs: RunsRepository["Service"],
  runId: typeof missingRunId,
  expected: string,
): Effect.Effect<boolean> => {
  const attempt = (remaining: number): Effect.Effect<boolean> =>
    Effect.flatMap(statusOf(runs, runId), (status) =>
      status === expected
        ? Effect.succeed(true)
        : remaining <= 0
          ? Effect.succeed(false)
          : Effect.flatMap(sleepReal(10), () => attempt(remaining - 1)),
    )

  return attempt(200)
}

layer(executionLayer())("ExecutionBackend (in-process)", (it) => {
  it.effect("executes a waiting mock run to done and records the projection", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const writer = yield* RunStatusWriter
      const backend = yield* ExecutionBackend
      const events = yield* RunEventsRepository
      const at = yield* DateTime.now
      const run = newRun("seam", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* writer.record({ runId: run.id, type: "created", payload: {} })
      yield* backend.start(run.id)

      assert.isTrue(yield* awaitStatus(runs, run.id, "done"))

      const list = yield* events.listByRun(run.id)

      assert.deepStrictEqual(eventTypes(list), [
        "created",
        "started",
        "status",
        "status",
        "status",
        "done",
      ])
      assert.deepStrictEqual(eventSequences(list), [0, 1, 2, 3, 4, 5])
    }),
  )

  it.effect("start is idempotent by run id (one session, not just done)", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const backend = yield* ExecutionBackend
      const events = yield* RunEventsRepository
      const at = yield* DateTime.now
      const run = newRun("twice", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* backend.start(run.id)
      yield* backend.start(run.id)

      assert.isTrue(yield* awaitStatus(runs, run.id, "done"))

      const list = yield* events.listByRun(run.id)

      assert.strictEqual(countType(eventTypes(list), "started"), 1)
      assert.deepStrictEqual(eventSequences(list), rangeOf(list.length))
    }),
  )

  it.effect("start of a missing run fails with run-not-found", () =>
    Effect.gen(function* () {
      const backend = yield* ExecutionBackend
      const failure = yield* Effect.flip(backend.start(missingRunId))

      assert.isTrue(failure instanceof ExecutionError)
      assert.strictEqual(failure.reason, "run-not-found")
    }),
  )

  it.effect("concurrent starts fork exactly one session", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const backend = yield* ExecutionBackend
      const events = yield* RunEventsRepository
      const at = yield* DateTime.now
      const run = newRun("concurrent", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* Effect.all([backend.start(run.id), backend.start(run.id)], {
        concurrency: "unbounded",
      })

      assert.isTrue(yield* awaitStatus(runs, run.id, "done"))
      assert.deepStrictEqual(eventTypes(yield* events.listByRun(run.id)), [
        "started",
        "status",
        "status",
        "status",
        "done",
      ])
    }),
  )

  it.effect("unsupported engine releases the claim so a retry fails typed again", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const backend = yield* ExecutionBackend
      const at = yield* DateTime.now
      const run = newRun("retry", { now: at })

      yield* runs.insertExecution({ run, engine: "unsupported", graphSnapshotHash: undefined })

      const first = yield* Effect.flip(backend.start(run.id))
      const second = yield* Effect.flip(backend.start(run.id))

      assert.strictEqual(first.reason, "unsupported-engine")
      assert.strictEqual(second.reason, "unsupported-engine")
    }),
  )

  it.effect("start of a run pinned to an unsupported engine fails typed", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const backend = yield* ExecutionBackend
      const at = yield* DateTime.now
      const run = newRun("real", { now: at })

      yield* runs.insertExecution({ run, engine: "unsupported", graphSnapshotHash: undefined })

      const failure = yield* Effect.flip(backend.start(run.id))

      assert.strictEqual(failure.reason, "unsupported-engine")
    }),
  )

  it.effect("terminal run start/signal are no-ops and append no events", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const backend = yield* ExecutionBackend
      const events = yield* RunEventsRepository
      const at = yield* DateTime.now
      const run = newRun("finished", { now: at })
      const finished = yield* finishRun(run, at)

      yield* runs.insert(finished)
      yield* backend.start(run.id)
      yield* backend.signal(run.id, "cancel")

      const stored = Option.getOrThrow(yield* runs.findById(run.id))

      assert.strictEqual(stored.status, "done")
      assert.deepStrictEqual(yield* events.listByRun(run.id), [])
    }),
  )
})

const slowLayer = executionLayer(mockEngineLive({ stepDelay: Duration.millis(50) }))

layer(slowLayer)("ExecutionBackend cancellation", (it) => {
  it.effect("cancel stops a running mock session", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const backend = yield* ExecutionBackend
      const at = yield* DateTime.now
      const run = newRun("cancel", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* backend.start(run.id)
      // Wait until the session has claimed the run, then cancel it.
      assert.isTrue(yield* awaitStatus(runs, run.id, "starting"))
      // Let the detached session admit its engine stream before aborting it.
      yield* sleepReal(50)
      yield* backend.cancel(run.id)

      assert.isTrue(yield* awaitStatus(runs, run.id, "cancelled"))
    }),
  )

  it.effect("cancel keeps the claim until the session settles (no second session)", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const backend = yield* ExecutionBackend
      const events = yield* RunEventsRepository
      const at = yield* DateTime.now
      const run = newRun("cancel-race", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* backend.start(run.id)
      assert.isTrue(yield* awaitStatus(runs, run.id, "starting"))
      yield* sleepReal(50)

      yield* backend.cancel(run.id)
      // Immediately try to restart: the session still owns the claim, so this is
      // a no-op. If cancel released the claim early, this would fork a second
      // session for the same run.
      yield* backend.start(run.id)

      assert.isTrue(yield* awaitStatus(runs, run.id, "cancelled"))
      yield* sleepReal(50)

      const list = yield* events.listByRun(run.id)
      assert.strictEqual(countType(eventTypes(list), "started"), 1)
      assert.deepStrictEqual(eventSequences(list), rangeOf(list.length))
    }),
  )
})

layer(executionLayer())("RunStatusWriter", (it) => {
  it.effect("persists the transition and appends the event", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const writer = yield* RunStatusWriter
      const events = yield* RunEventsRepository
      const at = yield* DateTime.now
      const run = newRun("writer", { now: at })

      yield* runs.insert(run)

      const started = yield* writer.transition({ runId: run.id, event: "start" })
      const list = yield* events.listByRun(run.id)

      assert.strictEqual(started.status, "starting")
      assert.deepStrictEqual(eventTypes(list), ["started"])
    }),
  )
})

const staleRepositoryLayer = (): Layer.Layer<RunsRepository> =>
  Layer.effect(
    RunsRepository,
    Effect.gen(function* () {
      const at = yield* DateTime.now

      return RunsRepository.of({
        insert: () => Effect.void,
        insertExecution: () => Effect.void,
        findById: () => Effect.succeedSome(newRun("stale", { now: at })),
        list: Effect.succeed([]),
        update: () => Effect.succeed(false),
        engineOf: () => Effect.succeedNone,
        listStaleActive: () => Effect.succeed([]),
        activationOf: () => Effect.succeedNone,
        listActivations: Effect.succeed(new Map()),
        snapshotOf: () => Effect.succeedNone,
      })
    }),
  )

const staleWriterLayer = RunStatusWriter.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(RunEventsRepository.layerMemory, ExecutionIds.layer)),
  Layer.provideMerge(staleRepositoryLayer()),
)

layer(staleWriterLayer)("RunStatusWriter compare-and-set", (it) => {
  it.effect("a lost CAS is a typed RunStaleWrite", () =>
    Effect.gen(function* () {
      const writer = yield* RunStatusWriter
      const runId = missingRunId
      const failure = yield* Effect.flip(writer.transition({ runId, event: "start" }))

      assert.isTrue(failure instanceof RunStaleWrite)
    }),
  )
})
