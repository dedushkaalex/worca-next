import { EngineError } from "@worca-next/contracts"
import type {
  EngineCapabilities,
  EngineErrorReason,
  EngineEvent,
  EngineOutcome,
  EngineRequest,
  RunId,
} from "@worca-next/contracts"
import { Deferred, Duration, Effect, Exit, Layer, Queue, Ref, Stream } from "effect"
import type { Cause } from "effect"
import { EngineAdapter } from "./engine-adapter.ts"

/** How the deterministic mock script behaves. Every option has a stable default:
 *  no delay, two progress steps and a successful `done`. */
export interface MockEngineOptions {
  /** Delay before each scripted event, driven by the injected `Clock`. */
  readonly stepDelay?: Duration.Input | undefined
  /** Progress steps (each emits one log line plus one progress event). */
  readonly progressSteps?: number | undefined
  /** Scripted terminal outcome; the default is `done`. */
  readonly outcome?: EngineOutcome | undefined
  /** Message carried by a scripted `failed` outcome. */
  readonly failureMessage?: string | undefined
  /** Final assistant message carried by a successful `done` event (the workflow
   *  executor parses the mandatory outcome block from it). */
  readonly message?: string | undefined
  /** Capability overrides; the mock declares streaming and abort. */
  readonly capabilities?: Partial<EngineCapabilities> | undefined
  /** Scripted transport failure: the session stream fails with `EngineError`
   *  before any event (the "engine did not start / broke protocol" path). */
  readonly error?:
    | { readonly reason: EngineErrorReason; readonly message?: string | undefined }
    | undefined
}

const DEFAULT_PROGRESS_STEPS = 2

const MOCK_CAPABILITIES: EngineCapabilities = Object.freeze({
  resume: false,
  stream: true,
  abort: true,
})

const CANCELLED: EngineEvent = Object.freeze({ _tag: "done", outcome: "cancelled" })

interface MockRun {
  readonly queue: Queue.Queue<EngineEvent, EngineError | Cause.Done>
  readonly cancelled: Deferred.Deferred<void>
}

const stepsOf = (options: MockEngineOptions): number =>
  Math.max(0, Math.trunc(options.progressSteps ?? DEFAULT_PROGRESS_STEPS))

const delayOf = (options: MockEngineOptions): Duration.Duration =>
  Duration.fromInputUnsafe(options.stepDelay ?? 0)

const capabilitiesOf = (options: MockEngineOptions): EngineCapabilities =>
  Object.freeze({ ...MOCK_CAPABILITIES, ...options.capabilities })

const progressEvents = (steps: number): readonly EngineEvent[] =>
  Array.from({ length: steps }, (_, index): readonly EngineEvent[] => [
    { _tag: "log", level: "info", message: `mock step ${index + 1}/${steps}` },
    { _tag: "progress", step: index + 1, total: steps },
  ]).flat()

const doneEvent = (options: MockEngineOptions): EngineEvent => {
  const outcome = options.outcome ?? "done"

  if (outcome !== "failed") {
    return options.message === undefined
      ? { _tag: "done", outcome }
      : { _tag: "done", outcome, message: options.message }
  }

  return {
    _tag: "done",
    outcome,
    message: options.failureMessage ?? "mock engine failed",
  }
}

/** The fixed timeline: `starting → working → (log, progress)* → done`. */
const scriptOf = (options: MockEngineOptions): readonly EngineEvent[] => [
  { _tag: "status", status: "starting" },
  { _tag: "status", status: "working" },
  ...progressEvents(stepsOf(options)),
  doneEvent(options),
]

const failCancelled = (run: MockRun): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Queue.offer(run.queue, CANCELLED)
    yield* Queue.end(run.queue)
  })

const sleepOrCancel = (run: MockRun, delay: Duration.Duration): Effect.Effect<void> =>
  Duration.isPositive(delay)
    ? Deferred.await(run.cancelled).pipe(
        Effect.timeoutOrElse({ duration: delay, orElse: () => Effect.void }),
      )
    : Effect.void

const driveScript = (input: {
  readonly run: MockRun
  readonly script: readonly EngineEvent[]
  readonly delay: Duration.Duration
  readonly failure: EngineError | undefined
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (input.failure !== undefined) {
      yield* Queue.fail(input.run.queue, input.failure)

      return
    }

    for (const event of input.script) {
      yield* sleepOrCancel(input.run, input.delay)

      if (yield* Deferred.isDone(input.run.cancelled)) {
        yield* failCancelled(input.run)

        return
      }

      yield* Queue.offer(input.run.queue, event)
    }

    yield* Queue.end(input.run.queue)
  })

const failureOf = (request: EngineRequest, options: MockEngineOptions): EngineError | undefined => {
  const error = options.error

  if (error === undefined) {
    return undefined
  }

  return error.message === undefined
    ? new EngineError({ runId: request.runId, reason: error.reason })
    : new EngineError({ runId: request.runId, reason: error.reason, message: error.message })
}

const removeRun = (
  runs: ReadonlyMap<string, MockRun>,
  key: string,
  run: MockRun,
): ReadonlyMap<string, MockRun> => {
  if (runs.get(key) !== run) {
    return runs
  }

  const next = new Map(runs)
  next.delete(key)

  return next
}

const admitRun = (
  runs: Ref.Ref<ReadonlyMap<string, MockRun>>,
  key: string,
  run: MockRun,
): Effect.Effect<boolean> =>
  Ref.modify(runs, (current): readonly [boolean, ReadonlyMap<string, MockRun>] =>
    current.has(key) ? [false, current] : [true, new Map(current).set(key, run)],
  )

const sessionInUse = (runId: RunId, key: string): EngineError =>
  new EngineError({
    runId,
    reason: "protocol",
    message: `a mock session for '${key}' is already running`,
  })

const startOf =
  (runs: Ref.Ref<ReadonlyMap<string, MockRun>>, options: MockEngineOptions) =>
  (request: EngineRequest): Stream.Stream<EngineEvent, EngineError> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<EngineEvent, EngineError | Cause.Done>()
        const cancelled = yield* Deferred.make<void>()
        const run: MockRun = { queue, cancelled }
        const key = request.sessionKey ?? request.runId

        if (yield* admitRun(runs, key, run)) {
          // Admitted atomically; the session below owns the registry entry.
        } else {
          return yield* sessionInUse(request.runId, key)
        }

        yield* Effect.forkScoped(
          driveScript({
            run,
            script: scriptOf(options),
            delay: delayOf(options),
            failure: failureOf(request, options),
          }),
        )

        return Stream.fromQueue(queue).pipe(
          Stream.ensuring(Ref.update(runs, (current) => removeRun(current, key, run))),
        )
      }),
    )

const abortOf =
  (runs: Ref.Ref<ReadonlyMap<string, MockRun>>) =>
  (runId: RunId): Effect.Effect<void> =>
    Effect.gen(function* () {
      const all = yield* Ref.get(runs)
      const keys = [...all.keys()].filter((key) => key === runId || key.startsWith(`${runId}#`))

      for (const key of keys) {
        const run = all.get(key)

        if (run !== undefined) {
          yield* Deferred.done(run.cancelled, Exit.void)
        }
      }
    })

/** The mock engine service. Deterministic: the same options and request always
 *  produce the same event sequence, and every wait goes through the injected
 *  `Clock` (tests drive it with `TestClock`). */
const mockEngineOf = (runs: Ref.Ref<ReadonlyMap<string, MockRun>>, options: MockEngineOptions) =>
  EngineAdapter.of({
    name: "mock",
    capabilities: capabilitiesOf(options),
    start: startOf(runs, options),
    abort: abortOf(runs),
  })

/** A fresh mock engine per layer build; options configure the script. */
export const mockEngineLive = (options: MockEngineOptions = {}): Layer.Layer<EngineAdapter> => {
  const runs = Ref.make<ReadonlyMap<string, MockRun>>(new Map())

  return Layer.effect(
    EngineAdapter,
    Effect.map(runs, (created) => mockEngineOf(created, options)),
  )
}

/** The default mock: no delay, two progress steps, `done`. */
export const MockEngineLive: Layer.Layer<EngineAdapter> = mockEngineLive()
