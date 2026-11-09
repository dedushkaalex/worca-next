import type { EngineError } from "@worca-next/contracts"
import { ompDoctor, type OmpDoctorReport } from "@worca-next/engines"
import { Context, Effect, Layer, Option, Ref } from "effect"

/** First-non-mock-create preflight: a cached doctor check, injectable so tests
 *  never execute `omp`. */
export class OmpPreflight extends Context.Service<
  OmpPreflight,
  { readonly check: Effect.Effect<OmpDoctorReport, EngineError> }
>()("worca-next/server/OmpPreflight") {
  static readonly layer = Layer.effect(
    OmpPreflight,
    Effect.gen(function* () {
      const cached = yield* Ref.make<Option.Option<OmpDoctorReport>>(Option.none())

      const check = Effect.gen(function* () {
        const previous = yield* Ref.get(cached)

        if (Option.isSome(previous)) {
          return previous.value
        }

        const report = yield* ompDoctor()

        yield* Ref.set(cached, Option.some(report))

        return report
      })

      return OmpPreflight.of({ check })
    }),
  )

  /** Test/operator override: a fixed doctor result. */
  static readonly layerOf = (check: Effect.Effect<OmpDoctorReport, EngineError>) =>
    Layer.succeed(OmpPreflight, OmpPreflight.of({ check }))
}
