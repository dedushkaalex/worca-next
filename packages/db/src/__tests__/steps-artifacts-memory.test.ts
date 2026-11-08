import { assert, layer } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { ArtifactsRepository } from "../artifacts-repository.ts"
import { UniqueViolationError } from "../rows.ts"
import { StepsRepository } from "../steps-repository.ts"
import { artifactDraft, at, runId, stepDraft } from "./steps-artifacts-fixtures.ts"

/** The in-memory layers mirror the SQL ordering/uniqueness contracts without a
 *  database (HTTP/CLI tests and T5.2 use them). */
const MemoryLayer = Layer.mergeAll(StepsRepository.layerMemory, ArtifactsRepository.layerMemory)

const executionIdsOf = (
  steps: ReadonlyArray<{ readonly nodeExecutionId: string }>,
): ReadonlyArray<string> => steps.map((step) => step.nodeExecutionId)

const storageRefsOf = (
  artifacts: ReadonlyArray<{ readonly storageRef: string }>,
): ReadonlyArray<string> => artifacts.map((artifact) => artifact.storageRef)

layer(MemoryLayer)("steps/artifacts memory layers", (it) => {
  it.effect("steps: oldest-first ordering and (run, node execution) uniqueness", () =>
    Effect.gen(function* () {
      const repository = yield* StepsRepository
      const run = runId("mem-run")
      const now = at("2026-01-01T00:00:00.000Z")

      const later = at("2026-02-01T00:00:00.000Z")

      yield* repository.insert(stepDraft({ runId: run, nodeExecutionId: "b", createdAt: now }))
      yield* repository.insert(stepDraft({ runId: run, nodeExecutionId: "a", createdAt: later }))
      yield* repository.insert(
        stepDraft({
          runId: run,
          nodeExecutionId: "earlier",
          createdAt: at("2025-01-01T00:00:00.000Z"),
        }),
      )

      assert.deepStrictEqual(executionIdsOf(yield* repository.listByRun(run)), [
        "earlier",
        "b",
        "a",
      ])

      const duplicate = stepDraft({ runId: run, nodeExecutionId: "a" })
      const failure = yield* Effect.flip(repository.insert(duplicate))

      assert.isTrue(failure instanceof UniqueViolationError)

      if (failure instanceof UniqueViolationError) {
        assert.strictEqual(failure.constraint, "pipeline_steps_run_node_execution_key")
      }
    }),
  )

  it.effect("artifacts: newest-first ordering and primary-key uniqueness", () =>
    Effect.gen(function* () {
      const repository = yield* ArtifactsRepository
      const run = runId("mem-artifacts")
      const now = at("2026-01-01T00:00:00.000Z")

      yield* repository.insert(
        artifactDraft({ runId: run, storageRef: "old", createdAt: at("2025-01-01T00:00:00.000Z") }),
      )
      yield* repository.insert(artifactDraft({ runId: run, storageRef: "new", createdAt: now }))

      assert.deepStrictEqual(storageRefsOf(yield* repository.listByRun(run)), ["new", "old"])

      const duplicate = artifactDraft({
        id: (yield* repository.listByRun(run))[0]?.id ?? artifactDraft({ runId: run }).id,
        runId: run,
      })
      const failure = yield* Effect.flip(repository.insert(duplicate))

      assert.isTrue(failure instanceof UniqueViolationError)
    }),
  )
})
