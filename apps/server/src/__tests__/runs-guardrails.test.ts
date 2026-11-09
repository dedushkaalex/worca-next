import { EngineAdapter, type EngineAdapterPort, type OmpConfig } from "@worca-next/engines"
import { assert, describe, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Stream } from "effect"
import { makeGuardrailModes, type GuardrailModesState } from "../guardrail-registry.ts"
import { ompConfigForServerRun } from "../omp-run-config.ts"
import {
  decodeEnvelope,
  decodeRun,
  decodeRuns,
  getJson,
  jsonOf,
  postJson,
  releaseApp,
  runsTestApp,
} from "./support.ts"

const capturingOmp = (
  delivered: Deferred.Deferred<OmpConfig | undefined>,
): Layer.Layer<EngineAdapter> =>
  Layer.succeed(
    EngineAdapter,
    EngineAdapter.of({
      name: "omp-marker",
      capabilities: { resume: false, stream: false, abort: false },
      start: (request): Stream.Stream<{ readonly _tag: "done"; readonly outcome: "done" }> => {
        Deferred.doneUnsafe(delivered, Effect.succeed(request.config))

        return Stream.succeed({ _tag: "done", outcome: "done" })
      },
      abort: () => Effect.void,
    } satisfies EngineAdapterPort),
  )

const scopedApp = (modes: GuardrailModesState = makeGuardrailModes("normal")) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() => runsTestApp(undefined, undefined, { modes })),
      releaseApp,
    ),
  )

const scopedMarkerApp = (modes: GuardrailModesState, omp: Layer.Layer<EngineAdapter>) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() =>
        runsTestApp(undefined, undefined, {
          modes,
          ompEngine: omp,
          ompConfig: (runId) =>
            ompConfigForServerRun(runId, modes.service.lookup(runId), {
              env: {},
              baseCwd: "/work",
            }),
        }),
      ),
      releaseApp,
    ),
  )

describe("guardrails on create (T5.3)", () => {
  it.effect("returns the selected set on the create DTO and on GET/list", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp()
      const created = yield* postJson(app.handler, "/api/runs", {
        prompt: "Guarded",
        guardrails: "strict",
      })
      const createdBody = yield* jsonOf(created, decodeRun)

      assert.strictEqual(created.status, 201)
      assert.strictEqual(createdBody.guardrails, "strict")

      const fetched = yield* getJson(app.handler, `/api/runs/${createdBody.id}`)

      assert.strictEqual((yield* jsonOf(fetched, decodeRun)).guardrails, "strict")

      const listed = yield* getJson(app.handler, "/api/runs")

      assert.strictEqual((yield* jsonOf(listed, decodeRuns))[0]?.guardrails, "strict")
    }),
  )

  it.effect("records the default mode when the run omits the field", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp()
      const response = yield* postJson(app.handler, "/api/runs", { prompt: "Plain" })

      assert.strictEqual((yield* jsonOf(response, decodeRun)).guardrails, "normal")
    }),
  )

  it.effect("refuses an unknown guardrail value with 400", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp()
      const response = yield* postJson(app.handler, "/api/runs", {
        prompt: "Bad",
        guardrails: "yolo",
      })
      const envelope = yield* jsonOf(response, decodeEnvelope)

      assert.strictEqual(response.status, 400)
      assert.strictEqual(envelope.code, "BAD_REQUEST")
    }),
  )
})

describe("guardrails reach the engine session (T5.3)", () => {
  it.effect("a strict run delivers the compiled OMP config to the OMP adapter", () =>
    Effect.gen(function* () {
      const modes = makeGuardrailModes("normal")
      const delivered = yield* Deferred.make<OmpConfig | undefined>()
      const app = yield* scopedMarkerApp(modes, capturingOmp(delivered))
      const response = yield* postJson(app.handler, "/api/runs", {
        prompt: "Strict run",
        guardrails: "strict",
      })

      assert.strictEqual(response.status, 201)

      const config = yield* Deferred.await(delivered)

      assert.deepStrictEqual(config?.["tools"], ["read", "glob", "grep", "find"])
      assert.strictEqual(config?.["approvalMode"], "always-ask")
      assert.deepStrictEqual(config?.["extraArgs"], ["--no-extensions", "--no-skills"])
    }),
  )
})
