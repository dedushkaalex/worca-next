import type { EngineError } from "@worca-next/contracts"
import {
  ompDoctor,
  ompExecFile,
  type OmpCommandRunner,
  type OmpDoctorReport,
} from "@worca-next/engines"
import { Context, Duration, Effect, Exit, Layer } from "effect"

/** First-non-mock-create preflight: a cached doctor check, injectable so tests
 *  never execute `omp`. */
export class OmpPreflight extends Context.Service<
  OmpPreflight,
  { readonly check: Effect.Effect<OmpDoctorReport, EngineError> }
>()("worca-next/server/OmpPreflight") {
  static readonly layer = (run: OmpCommandRunner = ompExecFile) =>
    Layer.effect(
      OmpPreflight,
      Effect.gen(function* () {
        // Single-flight + success-only TTL: concurrent first creates share one
        // doctor run, a failure is retried next time, and a success is cached
        // for the process lifetime.
        const check = yield* Effect.cachedWithTTL(ompDoctor(run), (exit) =>
          Exit.isSuccess(exit) ? Duration.infinity : Duration.zero,
        )

        return OmpPreflight.of({ check })
      }),
    )

  /** Test/operator override: a fixed doctor result. */
  static readonly layerOf = (check: Effect.Effect<OmpDoctorReport, EngineError>) =>
    Layer.succeed(OmpPreflight, OmpPreflight.of({ check }))
}
