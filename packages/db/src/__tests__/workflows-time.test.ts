import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { PgliteLive } from "../client.ts"
import { ProjectsRepository } from "../projects-repository.ts"
import { InvalidWorkflowInputError, WorkflowsRepository } from "../workflows-repository.ts"
import {
  at,
  draftOf,
  epochOf,
  freshProject,
  getOrThrow,
  randomWorkflowId,
  template,
} from "./workflows-fixtures.ts"

const DbTestLayer = Layer.mergeAll(WorkflowsRepository.layer, ProjectsRepository.layer).pipe(
  Layer.provideMerge(PgliteLive()),
)

layer(DbTestLayer)("WorkflowsRepository time ordering (PGlite)", (it) => {
  it.effect("rejects updated_at earlier than created_at (typed, both write paths)", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()
      const createdAt = at("2026-03-02T00:00:00.000Z")
      const backwards = draftOf({
        id: randomWorkflowId(),
        projectId: project.id,
        name: "backwards",
        graph: template,
        createdAt,
        updatedAt: at("2026-03-01T00:00:00.000Z"),
      })

      yield* projects.insert(project)

      const insertFailure = yield* Effect.flip(workflows.insert(backwards))

      assert.isTrue(insertFailure instanceof InvalidWorkflowInputError)

      if (insertFailure instanceof InvalidWorkflowInputError) {
        assert.strictEqual(insertFailure.kind, "times")
      }

      // The rejection happens before the write: nothing persisted.
      assert.isTrue(Option.isNone(yield* workflows.findById(backwards.id)))

      // Update path: the stored created_at is the baseline (draft.createdAt is
      // ignored by SQL UPDATE), so an updated_at before it is rejected too.
      const id = randomWorkflowId()
      const valid = draftOf({
        id,
        projectId: project.id,
        name: "ordered",
        graph: template,
        createdAt: at("2026-03-02T00:00:00.000Z"),
        updatedAt: at("2026-03-03T00:00:00.000Z"),
      })

      yield* workflows.insert(valid)

      const stale = draftOf({
        id,
        projectId: project.id,
        name: "ordered",
        graph: template,
        // draft.createdAt is BEFORE its updatedAt (a draft-baseline check would
        // accept it); the stored created_at is AFTER it, so only the stored
        // baseline rejects the backwards update.
        createdAt: at("2026-03-01T00:00:00.000Z"),
        updatedAt: at("2026-03-01T12:00:00.000Z"),
      })
      const updateFailure = yield* Effect.flip(workflows.update(stale))

      assert.isTrue(updateFailure instanceof InvalidWorkflowInputError)

      if (updateFailure instanceof InvalidWorkflowInputError) {
        assert.strictEqual(updateFailure.kind, "times")
      }

      // The rejection happens before the write: the stored row is unchanged.
      const unchanged = getOrThrow(yield* workflows.findById(id))

      assert.strictEqual(unchanged.name, "ordered")
      assert.strictEqual(epochOf(unchanged.updatedAt), epochOf(valid.updatedAt))
    }),
  )
})
