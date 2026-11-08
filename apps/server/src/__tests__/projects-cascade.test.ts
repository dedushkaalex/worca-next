import { PgliteLive, ProjectsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { createProject, deleteProject, listProjects } from "../application/projects.ts"

/** Real-schema integration for the one behaviour the memory layer cannot express:
 *  the workflows FK cascade on project delete. The PGlite layer lives for the
 *  suite, like the app composition's DB. */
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

const containsId = (projects: readonly { readonly id: string }[], id: string): boolean =>
  projects.some((project) => project.id === id)

layer(SqlDbLayer)("projects application (PGlite)", (test) => {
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
})
