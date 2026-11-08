import { PgliteLive, ProjectsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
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

const newestFirstIds = (
  projects: readonly { readonly id: string; readonly createdAt: DateTime.Utc }[],
): ReadonlyArray<string> =>
  idsOf(
    [...projects].toSorted(
      (left, right) =>
        DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt) ||
        (left.id < right.id ? 1 : -1),
    ),
  )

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

  test.effect("listProjects is newest-first with the id tie-break", () =>
    Effect.gen(function* () {
      const older = yield* createProject({ name: "Older", workspacePath: "/work/order-older" })
      const newer = yield* createProject({ name: "Newer", workspacePath: "/work/order-newer" })
      const created = [older, newer]
      const ours = new Set(idsOf(created))
      const listed = onlyIds(yield* listProjects, ours)

      assert.deepStrictEqual(idsOf(listed), newestFirstIds(created))
    }),
  )
})
