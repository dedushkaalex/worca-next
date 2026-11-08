import { assert, layer } from "@effect/vitest"
import { Effect, Option } from "effect"
import { RowNotFoundError, UniqueViolationError } from "../rows.ts"
import { InvalidWorkflowInputError, WorkflowsRepository } from "../workflows-repository.ts"
import {
  at,
  draftOf,
  epochOf,
  fixedProjectId,
  getOrThrow,
  normalizedTemplate,
  randomProjectId,
  randomWorkflowId,
  template,
} from "./workflows-fixtures.ts"

const workflowIds = (workflows: readonly { readonly id: string }[]): readonly string[] =>
  workflows.map((workflow) => workflow.id)

const createdAt = at("2026-03-01T00:00:00.000Z")
const updatedAt = at("2026-03-02T00:00:00.000Z")

layer(WorkflowsRepository.layerMemory)("WorkflowsRepository (memory)", (it) => {
  it.effect("round-trips the canonical graph", () =>
    Effect.gen(function* () {
      const workflows = yield* WorkflowsRepository
      const projectId = randomProjectId()
      const id = randomWorkflowId()
      const draft = draftOf({ id, projectId, name: "memory", graph: template, createdAt })

      yield* workflows.insert(draft)

      const found = getOrThrow(yield* workflows.findById(id))

      assert.deepStrictEqual(found.graph, normalizedTemplate())
    }),
  )

  it.effect("update keeps created_at/project_id and applies name/graph/updated_at", () =>
    Effect.gen(function* () {
      const workflows = yield* WorkflowsRepository
      const projectId = randomProjectId()
      const otherProjectId = randomProjectId()
      const id = randomWorkflowId()
      const original = draftOf({ id, projectId, name: "old", graph: template, createdAt })
      const change = draftOf({
        id,
        projectId: otherProjectId,
        name: "new",
        graph: { ...template, name: "renamed" },
        createdAt: at("2026-03-03T00:00:00.000Z"),
        updatedAt,
      })

      yield* workflows.insert(original)
      yield* workflows.update(change)

      const found = getOrThrow(yield* workflows.findById(id))

      assert.strictEqual(found.projectId, projectId)
      assert.strictEqual(epochOf(found.createdAt), epochOf(createdAt))
      assert.strictEqual(found.name, "new")
      assert.strictEqual(found.graph.name, "renamed")
      assert.strictEqual(epochOf(found.updatedAt), epochOf(updatedAt))
    }),
  )

  it.effect("mirrors duplicate id/name and missing-update errors", () =>
    Effect.gen(function* () {
      const workflows = yield* WorkflowsRepository
      const projectId = randomProjectId()
      const id = randomWorkflowId()
      const first = draftOf({ id, projectId, name: "same", graph: template, createdAt })
      const secondId = randomWorkflowId()
      const duplicateNameDraft = draftOf({
        id: secondId,
        projectId,
        name: "same",
        graph: template,
        createdAt,
      })
      const missingId = randomWorkflowId()
      const missingDraft = draftOf({
        id: missingId,
        projectId,
        name: "missing",
        graph: template,
        createdAt,
      })

      yield* workflows.insert(first)

      const duplicateId = yield* Effect.flip(workflows.insert(first))
      const duplicateName = yield* Effect.flip(workflows.insert(duplicateNameDraft))
      const missing = yield* Effect.flip(workflows.update(missingDraft))

      assert.isTrue(duplicateId instanceof UniqueViolationError)
      assert.isTrue(duplicateName instanceof UniqueViolationError)
      assert.isTrue(missing instanceof RowNotFoundError)

      if (duplicateId instanceof UniqueViolationError) {
        assert.strictEqual(duplicateId.constraint, "workflows_pkey")
      }

      if (duplicateName instanceof UniqueViolationError) {
        assert.strictEqual(duplicateName.constraint, "workflows_project_name_key")
      }
    }),
  )

  it.effect("rejects invalid graph/name/times identically to SQL", () =>
    Effect.gen(function* () {
      const workflows = yield* WorkflowsRepository
      const projectId = randomProjectId()
      const badGraphDraft = draftOf({
        id: randomWorkflowId(),
        projectId,
        name: "bad-graph",
        graph: { version: 3, nodes: [], wires: [] },
        createdAt,
      })
      const badNameDraft = draftOf({
        id: randomWorkflowId(),
        projectId,
        name: "",
        graph: template,
        createdAt,
      })
      const badTimeDraft = draftOf({
        id: randomWorkflowId(),
        projectId,
        name: "bad-time",
        graph: template,
        createdAt,
        updatedAt: at("2026-02-01T00:00:00.000Z"),
      })

      const badGraph = yield* Effect.flip(workflows.insert(badGraphDraft))
      const badName = yield* Effect.flip(workflows.insert(badNameDraft))
      const badTime = yield* Effect.flip(workflows.insert(badTimeDraft))

      assert.isTrue(badGraph instanceof InvalidWorkflowInputError)
      assert.isTrue(badName instanceof InvalidWorkflowInputError)
      assert.isTrue(badTime instanceof InvalidWorkflowInputError)

      if (badGraph instanceof InvalidWorkflowInputError) {
        assert.strictEqual(badGraph.kind, "graph")
      }

      if (badName instanceof InvalidWorkflowInputError) {
        assert.strictEqual(badName.kind, "name")
      }

      if (badTime instanceof InvalidWorkflowInputError) {
        assert.strictEqual(badTime.kind, "times")
      }
    }),
  )

  it.effect("scopes listByProject to the project", () =>
    Effect.gen(function* () {
      const workflows = yield* WorkflowsRepository
      const projectId = fixedProjectId("11111111-1111-4111-8111-111111111111")
      const otherId = fixedProjectId("22222222-2222-4222-8222-222222222222")
      const mineDraft = draftOf({
        id: randomWorkflowId(),
        projectId,
        name: "a",
        graph: template,
        createdAt,
      })
      const otherDraft = draftOf({
        id: randomWorkflowId(),
        projectId: otherId,
        name: "b",
        graph: template,
        createdAt,
      })

      yield* workflows.insert(mineDraft)
      yield* workflows.insert(otherDraft)

      const mine = yield* workflows.listByProject(projectId)
      const others = yield* workflows.listByProject(otherId)

      assert.deepStrictEqual(workflowIds(mine), [mineDraft.id])
      assert.deepStrictEqual(workflowIds(others), [otherDraft.id])
      assert.isTrue(Option.isSome(yield* workflows.findById(mineDraft.id)))
    }),
  )
})
