import { RunIdSchema, RunNotFound } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { Api } from "../api/index.ts"
import { RunsHandlers, SystemHandlers } from "../handlers.ts"

const ApiClient = HttpApiTest.groups(Api, ["system", "runs"])

const TestLayer = Layer.mergeAll(SystemHandlers, RunsHandlers, HttpServer.layerServices).pipe(
  Layer.provide(RunsRepository.layerMemory),
)

layer(TestLayer)("worca-next API", (it) => {
  it.effect("answers the health endpoint", () =>
    Effect.gen(function* () {
      const client = yield* ApiClient
      const health = yield* client.health()
      assert.strictEqual(health.service, "worca-next")
    }),
  )

  it.effect("creates a run and reads it back", () => {
    const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

    return Effect.gen(function* () {
      const client = yield* ApiClient
      const created = yield* client.runs.create({ payload: { prompt: "Add /search" } })
      assert.strictEqual(created.status, "queued")

      const fetched = yield* client.runs.getById({ params: { id: created.id } })
      assert.strictEqual(fetched.prompt, "Add /search")

      const missing = yield* Effect.flip(client.runs.getById({ params: { id: missingId } }))
      assert.instanceOf(missing, RunNotFound)

      const all = yield* client.runs.list()
      assert.strictEqual(all.length, 1)
    })
  })
})
