import {
  ApiErrorEnvelope,
  OPAQUE_ID_PATTERN,
  ProjectIdSchema,
  type ApiErrorBody,
} from "@worca-next/contracts"
import { ProjectsRepository, RunsRepository, UniqueViolationError } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Option, Schema, type Scope } from "effect"
import { HttpServer } from "effect/http"
import type { Project } from "@worca-next/domain"
import { ProjectsHandlers, RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import { deleteRequest, getJson, postJson, projectsTestApp, releaseApp } from "./support.ts"

/** The projects wire shape decoded from response text (timestamps stay strings;
 *  the DTO codec is exercised by the client-side tests). */
const RawProjectSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  workspacePath: Schema.String,
  createdAt: Schema.String,
})

const RawProjectListSchema = Schema.Array(RawProjectSchema)
const decodeProject = Schema.decodeUnknownSync(Schema.fromJsonString(RawProjectSchema))
const decodeProjects = Schema.decodeUnknownSync(Schema.fromJsonString(RawProjectListSchema))
const decodeEnvelope = Schema.decodeUnknownSync(Schema.fromJsonString(ApiErrorEnvelope))

type RawProject = typeof RawProjectSchema.Type

const scopedAppOf = (
  factory: () => ReturnType<typeof projectsTestApp>,
): Effect.Effect<ReturnType<typeof projectsTestApp>, never, Scope.Scope> =>
  Effect.scoped(Effect.acquireRelease(Effect.sync(factory), releaseApp))

const scopedApp = scopedAppOf(projectsTestApp)
const conflictApp = () => projectsTestApp(conflictingRepositoryLayer())

const requestIdOf = (response: Response): string | undefined =>
  response.headers.get("x-request-id") ?? undefined

const expectValidRequestId = (response: Response): void => {
  const requestId = requestIdOf(response)

  assert.isDefined(requestId)
  assert.match(requestId ?? "", OPAQUE_ID_PATTERN)
}

const createPayload = (name: string, workspacePath: string) => ({ name, workspacePath })

const postProject = (
  handler: (request: Request) => Promise<Response>,
  name: string,
  workspacePath: string,
): Effect.Effect<Response> => postJson(handler, "/api/projects", createPayload(name, workspacePath))

const missingId = Schema.decodeSync(ProjectIdSchema)(crypto.randomUUID())

/** Decode a response body through a raw wire schema (timestamps stay strings). */
const bodyOf = <A>(response: Response, decode: (text: string) => A): Effect.Effect<A> =>
  Effect.promise(async () => decode(await response.text()))

/** Raw response text (204 body emptiness). */
const textOf = (response: Response): Effect.Effect<string> => Effect.promise(() => response.text())

/** The wire id sequence (assertion helper, no callbacks inside tests). */
const projectIds = (projects: readonly RawProject[]): ReadonlyArray<string> =>
  projects.map((project) => project.id)

/** The repository list contract on a wire fixture: created_at DESC, id DESC. */
const orderedIds = (projects: readonly RawProject[]): ReadonlyArray<string> =>
  projectIds(
    [...projects].toSorted(
      (left, right) =>
        right.createdAt.localeCompare(left.createdAt) || (left.id < right.id ? 1 : -1),
    ),
  )

/** Assert the standard T1.8 envelope and the T3.1 request id on a failure. */
const assertEnvelope = (
  response: Response,
  expected: { readonly code: string; readonly message?: string },
): Effect.Effect<ApiErrorBody> =>
  Effect.promise(async () => {
    const text = await response.text()
    const body = decodeEnvelope(text)

    assert.strictEqual(body.code, expected.code)

    if (expected.message !== undefined) {
      assert.include(body.message ?? "", expected.message)
    }

    assert.notInclude(text, "Error:")
    assert.notInclude(text, " at ")
    expectValidRequestId(response)

    return body
  })

const TestLayer = Layer.mergeAll(
  SystemHandlers,
  RunsHandlers,
  ProjectsHandlers,
  HttpServer.layerServices,
).pipe(
  Layer.provideMerge(RunsRepository.layerMemory),
  Layer.provideMerge(ProjectsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

layer(TestLayer)("projects API", (test) => {
  test.effect("POST /api/projects creates a normalized project (201 + DTO)", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* postProject(app.handler, "  Demo project  ", "  /work/demo/  ")
      const body = yield* bodyOf(response, decodeProject)

      assert.strictEqual(response.status, 201)
      assert.strictEqual(body.name, "Demo project")
      assert.strictEqual(body.workspacePath, "/work/demo")
      assert.match(body.id, /^[0-9a-f-]{36}$/u)
      assert.match(body.createdAt, /^\d{4}-\d{2}-\d{2}T/u)
      expectValidRequestId(response)
    }),
  )

  test.effect("POST /api/projects maps every domain policy refusal to a typed 422", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const cases: readonly {
        readonly name: string
        readonly workspacePath: string
        readonly reason: string
      }[] = [
        { name: "a/b", workspacePath: "/work/name-separator", reason: "path-separator" },
        { name: "bad\u0007name", workspacePath: "/work/control", reason: "control-char" },
        { name: "Relative", workspacePath: "relative/path", reason: "not-absolute" },
        { name: "Traversal", workspacePath: "/work/../escape", reason: "traversal" },
        { name: "Device", workspacePath: "\\\\?\\C:\\repo", reason: "device-path" },
      ]

      for (const { name, workspacePath, reason } of cases) {
        const response = yield* postProject(app.handler, name, workspacePath)

        assert.strictEqual(response.status, 422, reason)
        yield* assertEnvelope(response, { code: "UNPROCESSABLE", message: reason })
      }
    }),
  )

  test.effect("POST /api/projects rejects a body that does not decode with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const emptyName = yield* postJson(app.handler, "/api/projects", {
        name: "",
        workspacePath: "/work/empty-name",
      })

      assert.strictEqual(emptyName.status, 400)
      yield* assertEnvelope(emptyName, { code: "BAD_REQUEST" })

      const missingPath = yield* postJson(app.handler, "/api/projects", { name: "No path" })

      assert.strictEqual(missingPath.status, 400)
      yield* assertEnvelope(missingPath, { code: "BAD_REQUEST" })
    }),
  )

  test.effect("GET /api/projects lists newest-first", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const created: RawProject[] = []

      for (const name of ["oldest", "middle", "newest"]) {
        const response = yield* postProject(app.handler, name, `/work/${name}`)

        assert.strictEqual(response.status, 201)
        created.push(yield* bodyOf(response, decodeProject))
      }

      const response = yield* getJson(app.handler, "/api/projects")
      const listed = yield* bodyOf(response, decodeProjects)

      assert.strictEqual(response.status, 200)
      assert.deepStrictEqual(projectIds(listed), orderedIds(created))
    }),
  )

  test.effect("GET /api/projects/:id returns the project or a 404 envelope", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const created = yield* postProject(app.handler, "Fetch me", "/work/fetch")
      const body = yield* bodyOf(created, decodeProject)

      const found = yield* getJson(app.handler, `/api/projects/${body.id}`)

      assert.strictEqual(found.status, 200)
      assert.deepStrictEqual(yield* bodyOf(found, decodeProject), body)
      expectValidRequestId(found)

      const missing = yield* getJson(app.handler, `/api/projects/${missingId}`)

      assert.strictEqual(missing.status, 404)
      yield* assertEnvelope(missing, {
        code: "NOT_FOUND",
        message: `project '${missingId}' not found`,
      })
    }),
  )

  test.effect("GET /api/projects/:id rejects a malformed id with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* getJson(app.handler, "/api/projects/not-an-id")

      assert.strictEqual(response.status, 400)
      yield* assertEnvelope(response, { code: "BAD_REQUEST" })
    }),
  )

  test.effect("DELETE /api/projects/:id is idempotent (204, then 404 on GET)", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const created = yield* postProject(app.handler, "Delete me", "/work/delete")
      const body = yield* bodyOf(created, decodeProject)

      const deleted = yield* deleteRequest(app.handler, `/api/projects/${body.id}`)

      assert.strictEqual(deleted.status, 204)
      assert.strictEqual(yield* textOf(deleted), "")
      expectValidRequestId(deleted)

      const again = yield* deleteRequest(app.handler, `/api/projects/${body.id}`)

      assert.strictEqual(again.status, 204)

      const gone = yield* getJson(app.handler, `/api/projects/${body.id}`)

      assert.strictEqual(gone.status, 404)
    }),
  )

  test.effect("DELETE /api/projects/:id rejects a malformed id with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* deleteRequest(app.handler, "/api/projects/not-an-id")

      assert.strictEqual(response.status, 400)
      yield* assertEnvelope(response, { code: "BAD_REQUEST" })
    }),
  )

  test.effect("every endpoint answers with the T3.1 request id", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const created = yield* postProject(app.handler, "Header", "/work/header")

      expectValidRequestId(created)

      const list = yield* getJson(app.handler, "/api/projects")

      expectValidRequestId(list)
    }),
  )
})

/** A repository double that enforces the DB's workspace-path UNIQUE constraint
 *  (the memory layer only mirrors the primary key), so the route-level 409
 *  mapping is asserted without a database. */
const conflictingRepositoryLayer = (): Layer.Layer<ProjectsRepository> =>
  Layer.effect(
    ProjectsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, Project>())
      const paths = yield* Effect.sync(() => new Set<string>())

      return ProjectsRepository.of({
        insert: (project) =>
          paths.has(project.workspacePath)
            ? Effect.fail(
                new UniqueViolationError({
                  sqlState: "23505",
                  message: "duplicate workspace path",
                  constraint: "projects_workspace_path_key",
                }),
              )
            : Effect.sync(() => {
                store.set(project.id, project)
                paths.add(project.workspacePath)
              }),
        findById: (id) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
        list: Effect.sync(() => [...store.values()]),
        delete: (id) =>
          Effect.sync(() => {
            const existing = store.get(id)

            if (existing !== undefined) {
              paths.delete(existing.workspacePath)
            }

            store.delete(id)
          }),
      })
    }),
  )

const ConflictTestLayer = Layer.mergeAll(
  SystemHandlers,
  RunsHandlers,
  ProjectsHandlers,
  HttpServer.layerServices,
).pipe(
  Layer.provideMerge(RunsRepository.layerMemory),
  Layer.provideMerge(conflictingRepositoryLayer()),
  Layer.provide(InstanceIdentityLive),
)

layer(ConflictTestLayer)("projects API (path-unique repository)", (test) => {
  test.effect("POST /api/projects maps a duplicate canonical path to a 409 conflict", () =>
    Effect.gen(function* () {
      const app = yield* scopedAppOf(conflictApp)
      const first = yield* postProject(app.handler, "First", "/work/duplicate")

      assert.strictEqual(first.status, 201)

      const duplicate = yield* postProject(app.handler, "Second", " /work/duplicate/ ")

      assert.strictEqual(duplicate.status, 409)
      yield* assertEnvelope(duplicate, {
        code: "CONFLICT",
        message: "project for workspace path '/work/duplicate' already exists",
      })
    }),
  )
})
