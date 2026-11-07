import { newRun } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { PgliteLive } from "../client.ts"
import { RunsRepository } from "../runs-repository.ts"

const DbTestLayer = RunsRepository.layer.pipe(Layer.provide(PgliteLive()))

layer(DbTestLayer)("RunsRepository (PGlite)", (it) => {
  it.effect("inserts, reads and lists a run", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const run = newRun("Add /search")
      yield* repository.insert(run)

      const found = yield* repository.findById(run.id)
      assert.isTrue(Option.isSome(found))
      assert.strictEqual(Option.getOrThrow(found).prompt, "Add /search")

      const all = yield* repository.list
      assert.strictEqual(all.length, 1)
      assert.strictEqual(all[0]?.status, "queued")
    }),
  )
})
