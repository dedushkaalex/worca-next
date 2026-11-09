/* eslint-disable max-classes-per-file -- the two engine port tags live with the router */
import {
  EngineError,
  type EngineEvent,
  type EngineRequest,
  type RunId,
} from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import {
  EngineAdapter,
  isEngineSelection,
  UNKNOWN_ENGINE_PIN_MESSAGE,
  type EngineAdapterPort,
  type OmpConfig,
} from "@worca-next/engines"
import { Context, Effect, Layer, Option, Stream } from "effect"

/** Layers the router dispatches between; the composition root supplies the real
 *  OMP adapter for production and fakes in tests (CI never spawns `omp`). */
export interface EngineRouterOptions {
  readonly mock: Layer.Layer<EngineAdapter>
  readonly omp: Layer.Layer<EngineAdapter>
  /** Per-run OMP config (cwd/session dir/models/limits) from server config. */
  readonly ompConfig?: ((runId: RunId) => OmpConfig | undefined) | undefined
}

/** Distinct tags so both engine layers can coexist in one composition. */
class MockEnginePort extends Context.Service<MockEnginePort, EngineAdapterPort>()(
  "worca-next/execution/MockEnginePort",
) {}

class OmpEnginePort extends Context.Service<OmpEnginePort, EngineAdapterPort>()(
  "worca-next/execution/OmpEnginePort",
) {}

const unknownPin = (runId: RunId): EngineError =>
  new EngineError({
    runId,
    reason: "protocol",
    message: UNKNOWN_ENGINE_PIN_MESSAGE,
  })

/** Per-node overrides (T5.5c) may only change cwd/sessionDir; everything else
 *  comes from the per-run OMP config (guardrails/models/limits). */
const mergedEngineConfig = (
  base: OmpConfig | undefined,
  request: EngineRequest,
): Readonly<Record<string, unknown>> | undefined => {
  const requestedCwd = request.config?.["cwd"]
  const requestedSessionDir = request.config?.["sessionDir"]

  if (base === undefined && requestedCwd === undefined && requestedSessionDir === undefined) {
    return undefined
  }

  return {
    ...base,
    ...(typeof requestedCwd === "string" ? { cwd: requestedCwd } : {}),
    ...(typeof requestedSessionDir === "string" ? { sessionDir: requestedSessionDir } : {}),
  }
}

const engineOfPin = (
  runs: RunsRepository["Service"],
  runId: RunId,
): Effect.Effect<string | undefined> =>
  Effect.map(runs.engineOf(runId).pipe(Effect.orDie), (pin) => Option.getOrUndefined(pin))

/** Dispatches engine sessions per run by the persisted `runs.engine` pin:
 *  `mock` → deterministic mock, `omp` → the real adapter. The pin is the single
 *  source; an unknown/missing pin is a typed `EngineError`, never a defect. */
const engineTags = (options: EngineRouterOptions): Layer.Layer<MockEnginePort | OmpEnginePort> => {
  const mock = Layer.effect(
    MockEnginePort,
    Effect.map(EngineAdapter, (port): EngineAdapterPort => port),
  ).pipe(Layer.provide(options.mock))

  const omp = Layer.effect(
    OmpEnginePort,
    Effect.map(EngineAdapter, (port): EngineAdapterPort => port),
  ).pipe(Layer.provide(options.omp))

  return Layer.mergeAll(mock, omp)
}

export const engineRouterLive = (options: EngineRouterOptions) => {
  const tags = engineTags(options)

  return Layer.effect(
    EngineAdapter,
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const mock = yield* MockEnginePort
      const omp = yield* OmpEnginePort

      const portFor = (pin: string | undefined) => {
        if (!isEngineSelection(pin)) {
          return Option.none()
        }

        return Option.some(pin === "mock" ? mock : omp)
      }

      const start = (request: EngineRequest): Stream.Stream<EngineEvent, EngineError> =>
        Stream.unwrap(
          Effect.gen(function* () {
            const pin = yield* engineOfPin(runs, request.runId)
            const port = portFor(pin)

            if (Option.isNone(port)) {
              return yield* unknownPin(request.runId)
            }

            const base = port.value === omp ? options.ompConfig?.(request.runId) : undefined
            const config = mergedEngineConfig(base, request)

            return config === undefined
              ? port.value.start(request)
              : port.value.start({ ...request, config })
          }),
        )

      const abort = (runId: RunId): Effect.Effect<void> =>
        Effect.gen(function* () {
          const pin = yield* engineOfPin(runs, runId)
          const port = portFor(pin)

          if (Option.isSome(port)) {
            yield* port.value.abort(runId)
            return
          }

          // No pin (legacy row): aborting both is safe because abort is
          // idempotent and a no-op for unknown runs.
          yield* Effect.all([mock.abort(runId), omp.abort(runId)], { discard: true })
        })

      return EngineAdapter.of({
        name: "router",
        // Intersection of both adapters: the mock cannot resume, so the router cannot
        // promise it for every run even though OMP can.
        capabilities: { resume: false, stream: true, abort: true },
        start,
        abort,
      })
    }),
  ).pipe(Layer.provide(tags))
}
