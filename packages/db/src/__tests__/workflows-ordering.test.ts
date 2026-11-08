import type { ProjectId } from "@worca-next/contracts"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { PgliteLive } from "../client.ts"
import { ProjectsRepository } from "../projects-repository.ts"
import { WorkflowsRepository, type WorkflowsRepositoryError } from "../workflows-repository.ts"
import type { Workflow, WorkflowDraft, WorkflowId } from "../workflows-row.ts"
import {
  at,
  draftOf,
  fixedProjectId,
  fixedWorkflowId,
  freshProject,
  idsOf,
  randomWorkflowId,
  template,
} from "./workflows-fixtures.ts"

const DbTestLayer = Layer.mergeAll(WorkflowsRepository.layer, ProjectsRepository.layer).pipe(
  Layer.provideMerge(PgliteLive()),
)

const PROJECT_ID: ProjectId = fixedProjectId("11111111-1111-4111-8111-111111111111")

const ROWS: readonly { readonly id: WorkflowId; readonly createdAt: string }[] = [
  {
    id: fixedWorkflowId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: fixedWorkflowId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
    createdAt: "2026-01-15T00:00:00.000Z",
  },
  {
    id: fixedWorkflowId("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    createdAt: "2026-01-15T00:00:00.000Z",
  },
  {
    id: fixedWorkflowId("dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
    createdAt: "2026-02-01T00:00:00.000Z",
  },
]

const EXPECTED: readonly string[] = [
  "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
]

interface OrderableRepository {
  readonly insert: (draft: WorkflowDraft) => Effect.Effect<void, WorkflowsRepositoryError>
  readonly listByProject: (
    projectId: ProjectId,
  ) => Effect.Effect<ReadonlyArray<Workflow>, WorkflowsRepositoryError>
}

/** The ordering contract BOTH implementations share: newest-first by
 *  created_at, then id DESC, scoped to one project. Scrambled insertion order;
 *  the tie pair pins the id tie-break. */
const assertOrderingContract = (
  repository: OrderableRepository,
  projectId: ProjectId,
): Effect.Effect<void, WorkflowsRepositoryError> =>
  Effect.gen(function* () {
    for (const row of [ROWS[1], ROWS[3], ROWS[0], ROWS[2]]) {
      if (row === undefined) {
        continue
      }

      yield* repository.insert(
        draftOf({
          id: row.id,
          projectId,
          name: `wf-${row.id.slice(0, 4)}`,
          graph: template,
          createdAt: at(row.createdAt),
        }),
      )
    }

    assert.deepStrictEqual(idsOf(yield* repository.listByProject(projectId)), EXPECTED)
  })

layer(DbTestLayer)("WorkflowsRepository ordering (SQL)", (it) => {
  it.effect("scopes to the project and orders newest-first with id tie-break", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectsRepository
      const workflows = yield* WorkflowsRepository
      const project = freshProject()
      const other = freshProject("Other")

      yield* projects.insert(project)
      yield* projects.insert(other)
      yield* assertOrderingContract(workflows, project.id)

      const otherDraft = draftOf({
        id: randomWorkflowId(),
        projectId: other.id,
        name: "other",
        graph: template,
        createdAt: at("2026-05-01T00:00:00.000Z"),
      })

      yield* workflows.insert(otherDraft)

      assert.deepStrictEqual(idsOf(yield* workflows.listByProject(project.id)), EXPECTED)
      assert.deepStrictEqual(idsOf(yield* workflows.listByProject(other.id)), [otherDraft.id])
    }),
  )
})

layer(WorkflowsRepository.layerMemory)("WorkflowsRepository ordering (memory)", (it) => {
  it.effect("orders newest-first with id tie-break", () =>
    Effect.gen(function* () {
      yield* assertOrderingContract(yield* WorkflowsRepository, PROJECT_ID)
    }),
  )
})
