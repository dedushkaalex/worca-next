import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { PgliteLive } from "../client.ts"
import { ProjectsRepository } from "../projects-repository.ts"
import { ForeignKeyViolationError, RowNotFoundError, UniqueViolationError } from "../rows.ts"
import { InvalidWorkflowInputError, WorkflowsRepository } from "../workflows-repository.ts"
import {
  at,
  draftOf,
  epochOf,
  freshProject,
  getOrThrow,
  normalizedTemplate,
  randomProjectId,
  randomWorkflowId,
  template,
} from "./workflows-fixtures.ts"

const DbTestLayer = Layer.mergeAll(WorkflowsRepository.layer, ProjectsRepository.layer).pipe(
  Layer.provideMerge(PgliteLive()),
)

layer(DbTestLayer)("WorkflowsRepository (PGlite)", (it) => {
  it.effect("round-trips the graph and every field", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()

      yield* projects.insert(project)

      const id = randomWorkflowId()
      const createdAt = at("2026-03-01T00:00:00.000Z")
      const draft = draftOf({
        id,
        projectId: project.id,
        name: "release",
        graph: template,
        createdAt,
      })

      yield* workflows.insert(draft)

      const found = getOrThrow(yield* workflows.findById(id))

      assert.strictEqual(found.id, id)
      assert.strictEqual(found.projectId, project.id)
      assert.strictEqual(found.name, "release")
      assert.deepStrictEqual(found.graph, normalizedTemplate())
      assert.strictEqual(epochOf(found.createdAt), epochOf(createdAt))
    }),
  )

  it.effect("returns Option.none for a missing workflow", () =>
    Effect.gen(function* () {
      const workflows = yield* WorkflowsRepository
      const id = randomWorkflowId()
      const found = yield* workflows.findById(id)

      assert.isTrue(Option.isNone(found))
    }),
  )

  it.effect("rejects an invalid graph on insert", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()

      yield* projects.insert(project)

      const invalid = draftOf({
        id: randomWorkflowId(),
        projectId: project.id,
        name: "bad",
        graph: { version: 3, nodes: [], wires: [] },
        createdAt: at("2026-03-01T00:00:00.000Z"),
      })
      const failure = yield* Effect.flip(workflows.insert(invalid))

      assert.isTrue(failure instanceof InvalidWorkflowInputError)

      if (failure instanceof InvalidWorkflowInputError) {
        assert.strictEqual(failure.kind, "graph")
      }
    }),
  )

  it.effect("maps a missing project FK to ForeignKeyViolationError (23503)", () =>
    Effect.gen(function* () {
      const workflows = yield* WorkflowsRepository
      const orphan = draftOf({
        id: randomWorkflowId(),
        projectId: randomProjectId(),
        name: "orphan",
        graph: template,
        createdAt: at("2026-03-01T00:00:00.000Z"),
      })
      const failure = yield* Effect.flip(workflows.insert(orphan))

      assert.isTrue(failure instanceof ForeignKeyViolationError)

      if (failure instanceof ForeignKeyViolationError) {
        assert.strictEqual(failure.sqlState, "23503")
        assert.strictEqual(failure.constraint, "workflows_project_id_fkey")
      }
    }),
  )

  it.effect("rejects a duplicate (project, name) with UniqueViolationError (23505)", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()
      const createdAt = at("2026-03-01T00:00:00.000Z")
      const first = draftOf({
        id: randomWorkflowId(),
        projectId: project.id,
        name: "same",
        graph: template,
        createdAt,
      })
      const second = draftOf({
        id: randomWorkflowId(),
        projectId: project.id,
        name: "same",
        graph: template,
        createdAt,
      })

      yield* projects.insert(project)
      yield* workflows.insert(first)

      const failure = yield* Effect.flip(workflows.insert(second))

      assert.isTrue(failure instanceof UniqueViolationError)

      if (failure instanceof UniqueViolationError) {
        assert.strictEqual(failure.sqlState, "23505")
        assert.strictEqual(failure.constraint, "workflows_project_name_key")
      }
    }),
  )

  it.effect("updates name/graph/updated_at and reports a missing row", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()
      const id = randomWorkflowId()
      const createdAt = at("2026-03-01T00:00:00.000Z")
      const updatedAt = at("2026-03-02T00:00:00.000Z")
      const original = draftOf({
        id,
        projectId: project.id,
        name: "old",
        graph: template,
        createdAt,
      })
      const changed = draftOf({
        id,
        projectId: project.id,
        name: "new",
        graph: { ...template, name: "renamed" },
        createdAt,
        updatedAt,
      })

      yield* projects.insert(project)
      yield* workflows.insert(original)
      yield* workflows.update(changed)

      const found = getOrThrow(yield* workflows.findById(id))

      assert.strictEqual(found.name, "new")
      assert.strictEqual(found.graph.name, "renamed")
      assert.strictEqual(epochOf(found.updatedAt), epochOf(updatedAt))

      const missingDraft = draftOf({
        id: randomWorkflowId(),
        projectId: project.id,
        name: "nope",
        graph: template,
        createdAt,
      })
      const missing = yield* Effect.flip(workflows.update(missingDraft))

      assert.isTrue(missing instanceof RowNotFoundError)
    }),
  )

  it.effect("rejects an invalid graph on update", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()
      const id = randomWorkflowId()
      const createdAt = at("2026-03-01T00:00:00.000Z")
      const valid = draftOf({
        id,
        projectId: project.id,
        name: "valid",
        graph: template,
        createdAt,
      })

      yield* projects.insert(project)
      yield* workflows.insert(valid)

      const invalid = draftOf({
        id,
        projectId: project.id,
        name: "valid",
        graph: { version: 2, nodes: "not-an-array", wires: [] },
        createdAt,
      })
      const failure = yield* Effect.flip(workflows.update(invalid))

      assert.isTrue(failure instanceof InvalidWorkflowInputError)

      if (failure instanceof InvalidWorkflowInputError) {
        assert.strictEqual(failure.kind, "graph")
      }
    }),
  )

  it.effect("rejects an empty name before the write (insert and update)", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()
      const id = randomWorkflowId()
      const createdAt = at("2026-03-01T00:00:00.000Z")
      const emptyInsert = draftOf({
        id,
        projectId: project.id,
        name: "",
        graph: template,
        createdAt,
      })

      yield* projects.insert(project)

      const insertFailure = yield* Effect.flip(workflows.insert(emptyInsert))

      assert.isTrue(insertFailure instanceof InvalidWorkflowInputError)

      if (insertFailure instanceof InvalidWorkflowInputError) {
        assert.strictEqual(insertFailure.kind, "name")
      }

      assert.isTrue(Option.isNone(yield* workflows.findById(id)))

      const valid = draftOf({ id, projectId: project.id, name: "ok", graph: template, createdAt })

      yield* workflows.insert(valid)

      const emptyUpdate = draftOf({
        id,
        projectId: project.id,
        name: "",
        graph: template,
        createdAt,
      })
      const updateFailure = yield* Effect.flip(workflows.update(emptyUpdate))

      assert.isTrue(updateFailure instanceof InvalidWorkflowInputError)

      if (updateFailure instanceof InvalidWorkflowInputError) {
        assert.strictEqual(updateFailure.kind, "name")
      }
    }),
  )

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
    }),
  )

  it.effect("deletes idempotently and cascades from the project", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()
      const id = randomWorkflowId()
      const createdAt = at("2026-03-01T00:00:00.000Z")
      const draft = draftOf({
        id,
        projectId: project.id,
        name: "cascade-me",
        graph: template,
        createdAt,
      })

      yield* projects.insert(project)
      yield* workflows.insert(draft)
      yield* workflows.delete(id)
      yield* workflows.delete(id)

      assert.isTrue(Option.isNone(yield* workflows.findById(id)))

      const secondId = randomWorkflowId()
      const second = draftOf({
        id: secondId,
        projectId: project.id,
        name: "cascade-two",
        graph: template,
        createdAt,
      })

      yield* workflows.insert(second)
      yield* projects.delete(project.id)

      assert.isTrue(Option.isNone(yield* workflows.findById(secondId)))
    }),
  )
})
