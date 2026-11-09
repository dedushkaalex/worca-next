import { Effect, Layer, Schema } from "effect"
import { assert, layer } from "@effect/vitest"
import { getJson, postJson, runsTestApp } from "./support.ts"

const decodeList = Schema.decodeUnknownSync(Schema.Array(Schema.Unknown))

const jsonOf = (response: Response): Effect.Effect<unknown> => Effect.promise(() => response.json())

/** Regression guard for create+list: several runs (mock and real/OMP-selected)
 *  are persisted and returned by GET /api/runs. Split from the main runs suite
 *  to keep that file under the line budget. */
layer(Layer.empty)("runs multi-create", (suite) => {
  suite.effect("persists and lists several runs (mock and non-mock)", () =>
    Effect.gen(function* () {
      const app = runsTestApp()
      const mock = yield* postJson(app.handler, "/api/runs", { prompt: "one", mock: true })
      const real = yield* postJson(app.handler, "/api/runs", { prompt: "two", mock: false })

      assert.strictEqual(mock.status, 201)
      assert.strictEqual(real.status, 201)

      const list = yield* getJson(app.handler, "/api/runs")
      const body = yield* jsonOf(list)
      const runs = decodeList(body)

      assert.strictEqual(runs.length, 2)
    }),
  )
})
