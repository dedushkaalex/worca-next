import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { makeGuardrailModes, type GuardrailModesState } from "../guardrail-registry.ts"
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

const scopedApp = (modes: GuardrailModesState = makeGuardrailModes("normal")) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() => runsTestApp(undefined, undefined, { modes })),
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
