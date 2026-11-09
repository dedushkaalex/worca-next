import {
  EngineError,
  type EngineEvent,
  type EngineRequest,
  type RunId,
} from "@worca-next/contracts"
import { Duration, Effect, Layer, Option, Stream } from "effect"
import { EngineAdapter } from "./engine-adapter.ts"
import { ompArgs, ompEnv, parseOmpConfig } from "./omp-config.ts"
import {
  abortCommand,
  OmpFrameDecoder,
  negotiateCommand,
  promptCommand,
  stateCommand,
} from "./omp-frame.ts"
import { initialState, translateFrame, type OmpTranslationState } from "./omp-translate.ts"
import { OmpSpawner, OmpSpawnerLive, type OmpSession } from "./omp-spawner.ts"

const exitFailure = (runId: RunId, code: number, stderr: string): EngineError =>
  new EngineError({
    runId,
    reason: "non-zero-exit",
    message:
      code === 3
        ? "OMP stopped at the cost limit (--max-cost)"
        : `OMP exited with code ${String(code)}${stderr.length === 0 ? "" : `: ${stderr.slice(0, 500)}`}`,
  })

/** Polite-exit grace periods before each escalation step. */
const EXIT_GRACE = Duration.seconds(2)
const TERM_GRACE = Duration.seconds(1)

interface LiveSession {
  readonly session: OmpSession
  aborted: boolean
}

const sessionArtifact = (path: string): EngineEvent => ({
  _tag: "artifact",
  name: "omp.session",
  path,
  kind: "session",
})

/** Graceful, bounded shutdown: close stdin, then SIGTERM → SIGINT → SIGKILL,
 *  escalating only when the process outlives each grace period. */
const terminate = (session: OmpSession): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* session.endInput.pipe(Effect.ignore)

    const exited = yield* Effect.race(
      session.exitCode.pipe(Effect.as(true)),
      Effect.sleep(EXIT_GRACE).pipe(Effect.as(false)),
    )

    if (exited) {
      return
    }

    yield* session.signal("SIGTERM")

    const afterTerm = yield* Effect.race(
      session.exitCode.pipe(Effect.as(true)),
      Effect.sleep(TERM_GRACE).pipe(Effect.as(false)),
    )

    if (afterTerm) {
      return
    }

    yield* session.signal("SIGINT")

    const afterInt = yield* Effect.race(
      session.exitCode.pipe(Effect.as(true)),
      Effect.sleep(TERM_GRACE).pipe(Effect.as(false)),
    )

    if (!afterInt) {
      yield* session.signal("SIGKILL")
    }
  })

/** The wire→event pipeline for one session, including the session artifact. */
const sessionEvents = (input: {
  readonly session: OmpSession
  readonly state: () => OmpTranslationState
  readonly setState: (state: OmpTranslationState) => void
  readonly emittedRef: () => string | undefined
  readonly setRef: (value: string) => void
}): Stream.Stream<EngineEvent, EngineError> => {
  const decoder = new OmpFrameDecoder(input.session.runId)

  return input.session.lines.pipe(
    Stream.mapEffect((line) =>
      Effect.fromResult(decoder.push(line)).pipe(
        Effect.map((frame) => {
          const translated = translateFrame(frame, input.state())

          input.setState(translated.state)

          const path = translated.session.sessionFile ?? translated.session.sessionId
          const isNew = path !== undefined && path !== input.emittedRef()
          const artifact = path === undefined || !isNew ? undefined : sessionArtifact(path)

          if (path !== undefined) {
            input.setRef(path)
          }

          return artifact === undefined ? translated.events : [...translated.events, artifact]
        }),
      ),
    ),
    Stream.flatMap((events) => Stream.fromIterable(events)),
    Stream.takeUntil((event) => "outcome" in event),
  )
}

/** After the event stream ends: settle the process and map "no terminal frame"
 *  to a typed error (cost cap exit 3, non-zero exit, or a protocol surprise). */
const settle = (input: {
  readonly runId: RunId
  readonly session: OmpSession
  readonly state: () => OmpTranslationState
  readonly aborted: () => boolean
  readonly cleanup: () => void
}): Effect.Effect<Option.Option<EngineEvent>, EngineError> =>
  Effect.gen(function* () {
    yield* terminate(input.session)

    // Read the abort flag BEFORE dropping the per-run entry: `abort` keeps it
    // until this settle path observes it, so a cancel is never misreported as
    // a non-zero-exit failure.
    const wasAborted = input.aborted()
    const exit = yield* input.session.exitCode.pipe(Effect.orElseSucceed(() => 1))
    const current = input.state()

    input.cleanup()

    if (current.done) {
      return Option.none()
    }

    if (wasAborted) {
      return Option.some({ _tag: "done", outcome: "cancelled" })
    }

    if (current.costCap || exit === 3) {
      return yield* exitFailure(input.runId, 3, yield* input.session.stderr)
    }

    return yield* exit === 0
      ? exitFailure(input.runId, 1, "OMP ended without a prompt_result")
      : exitFailure(input.runId, exit, yield* input.session.stderr)
  })

/** Layer-level factory over an injected spawner. Tests provide a fake spawner;
 *  production provides `OmpSpawnerLive`, so CI never spawns `omp`. */
export const ompEngineFromSpawner = Layer.effect(
  EngineAdapter,
  Effect.gen(function* () {
    const spawner = yield* OmpSpawner
    const live = yield* Effect.sync(() => new Map<string, LiveSession>())

    const startSession = (
      request: EngineRequest,
    ): Effect.Effect<Stream.Stream<EngineEvent, EngineError>, EngineError> =>
      Effect.gen(function* () {
        const sessionKey = request.sessionKey ?? request.runId
        const config = yield* parseOmpConfig(request.runId, request.config)

        const session = yield* spawner.spawn({
          runId: request.runId,
          args: ompArgs(config),
          cwd: config.cwd,
          env: ompEnv(process.env, config),
        })

        live.set(request.runId, { session, aborted: false })
        yield* session.write(negotiateCommand())
        yield* session.write(stateCommand())
        yield* session.write(promptCommand("prompt", request.prompt))

        let state = initialState
        let emittedRef: string | undefined

        const events = sessionEvents({
          session,
          state: () => state,
          setState: (next) => {
            state = next
          },
          emittedRef: () => emittedRef,
          setRef: (value) => {
            emittedRef = value
          },
        })

        const settled = Stream.fromEffect(
          settle({
            runId: request.runId,
            session,
            state: () => state,
            aborted: () => live.get(sessionKey)?.aborted ?? false,
            cleanup: () => {
              live.delete(sessionKey)
            },
          }),
        ).pipe(Stream.flatMap((event) => Stream.fromIterable(Option.toArray(event))))

        return Stream.concat(events, settled).pipe(
          // A typed protocol failure skips `settle`, so terminate the child
          // here as well; `settle` already did this on the normal path.
          Stream.onError(() => terminate(session).pipe(Effect.ignore)),
          Stream.ensuring(Effect.sync(() => live.delete(sessionKey))),
        )
      })

    const start = (request: EngineRequest): Stream.Stream<EngineEvent, EngineError> =>
      Stream.unwrap(startSession(request))

    const abort = (runId: RunId): Effect.Effect<void> =>
      Effect.gen(function* () {
        const keys = [...live.keys()].filter((key) => key === runId || key.startsWith(`${runId}#`))

        for (const key of keys) {
          yield* abortKey(key)
        }
      })

    const abortKey = (key: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        const entry = live.get(key)

        if (entry === undefined) {
          return
        }

        entry.aborted = true
        yield* entry.session.write(abortCommand()).pipe(Effect.ignore)
        yield* terminate(entry.session)
        // Keep the entry (and its aborted flag) until the settle path reads it;
        // settle removes it. Removing it here made the cancelled session look
        // like an unexpected non-zero exit.
      })

    return EngineAdapter.of({
      name: "omp",
      capabilities: { resume: true, stream: true, abort: true },
      start,
      abort,
    })
  }),
)

/** Production OMP adapter: real child process, JSONL RPC, sessions/resume. */
export const OmpEngineLive = ompEngineFromSpawner.pipe(Layer.provide(OmpSpawnerLive))
