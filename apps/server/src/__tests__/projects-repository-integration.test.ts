import { ProjectIdSchema } from "@worca-next/contracts"
import { PgliteLive, ProjectsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { newProject } from "@worca-next/domain"
import { createProject, deleteProject, listProjects } from "../application/projects.ts"
import { ProjectPathConflict } from "../application/project-path-conflict.ts"

/** Real-schema integration: the behaviours the memory layer cannot express — the
 *  workspace-path UNIQUE conflict and the workflows FK cascade. The PGlite layer
 *  lives for the suite, like the app composition's DB. */
const sqlRepositoryLayer = ProjectsRepository.layer.pipe(Layer.provideMerge(PgliteLive()))
const SqlDbLayer = Layer.orDie(sqlRepositoryLayer)

const countWorkflows = (projectId: string): Effect.Effect<number, never, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql`
      SELECT count(*)::int AS count FROM workflows WHERE project_id = ${projectId}
    `

    return Number(rows[0]?.["count"] ?? 0)
  }).pipe(Effect.orDie)

const idsOf = (projects: readonly { readonly id: string }[]): ReadonlyArray<string> =>
  projects.map((project) => project.id)

const containsId = (projects: readonly { readonly id: string }[], id: string): boolean =>
  projects.some((project) => project.id === id)

const onlyIds = <A extends { readonly id: string }>(
  projects: readonly A[],
  ids: ReadonlySet<string>,
): ReadonlyArray<A> => projects.filter((project) => ids.has(project.id))

const TIE_AT = Schema.decodeSync(Schema.DateTimeUtcFromString)("2026-11-12T00:00:00.000Z")
const LOW_ID = Schema.decodeSync(ProjectIdSchema)("11111111-1111-4111-8111-111111111111")
const HIGH_ID = Schema.decodeSync(ProjectIdSchema)("ffffffff-ffff-4fff-8fff-ffffffffffff")

layer(SqlDbLayer)("projects application (PGlite)", (test) => {
  test.effect("createProject maps the UNIQUE workspace path to ProjectPathConflict", () =>
    Effect.gen(function* () {
      yield* createProject({ name: "First", workspacePath: "/work/sql-duplicate" })

      const failure = yield* Effect.flip(
        createProject({ name: "Second", workspacePath: " /work/sql-duplicate/ " }),
      )

      assert.isTrue(failure instanceof ProjectPathConflict)

      if (failure instanceof ProjectPathConflict) {
        assert.strictEqual(failure.workspacePath, "/work/sql-duplicate")
      }
    }),
  )

  test.effect("DELETE cascades project workflows (FK ON DELETE CASCADE)", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const project = yield* createProject({ name: "Cascade", workspacePath: "/work/cascade" })

      yield* sql`
        INSERT INTO workflows (id, project_id, name, graph, created_at, updated_at)
        VALUES (${crypto.randomUUID()}, ${project.id}, 'wf', '{}'::jsonb, now(), now())
      `

      assert.strictEqual(yield* countWorkflows(project.id), 1)

      yield* deleteProject(project.id)

      assert.strictEqual(yield* countWorkflows(project.id), 0)
      assert.isFalse(containsId(yield* listProjects, project.id))
    }),
  )

  test.effect("listProjects orders equal timestamps by id DESC (tie-break)", () =>
    Effect.gen(function* () {
      const repository = yield* ProjectsRepository
      const low = yield* newProject("Tie low", "/work/tie-low", { id: LOW_ID, now: TIE_AT })
      const high = yield* newProject("Tie high", "/work/tie-high", { id: HIGH_ID, now: TIE_AT })

      yield* repository.insert(low)
      yield* repository.insert(high)

      const ours = new Set([low.id, high.id])
      const listed = onlyIds(yield* listProjects, ours)

      assert.deepStrictEqual(idsOf(listed), [HIGH_ID, LOW_ID])
    }),
  )
})
