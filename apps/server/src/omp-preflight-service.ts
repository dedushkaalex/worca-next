import type { EngineError } from "@worca-next/contracts"
import { ompDoctor, type OmpDoctorReport } from "@worca-next/engines"
import { Context, Effect, Layer } from "effect"

/** First-non-mock-create preflight: a cached doctor check, injectable so tests
 *  never execute `omp`. */
export class OmpPreflight extends Context.Service<
  OmpPreflight,
  { readonly check: Effect.Effect<OmpDoctorReport, EngineError> }
>()("worca-next/server/OmpPreflight") {
  static readonly layer = Layer.effect(
    OmpPreflight,
    Effect.gen(function* () {
      const cached = yield* Effect.cached(ompDoctor())

      return OmpPreflight.of({ check: cached })
    }),
  )

  /** Test/operator override: a fixed doctor result. */
  static readonly layerOf = (check: Effect.Effect<OmpDoctorReport, EngineError>) =>
    Layer.succeed(OmpPreflight, OmpPreflight.of({ check }))
}
