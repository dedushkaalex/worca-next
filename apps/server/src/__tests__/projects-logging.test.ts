import { ProjectsRepository } from "@worca-next/db"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import {
  conflictingRepositoryLayer,
  errorLogs,
  getJson,
  postJson,
  projectsLoggingTestApp,
  releaseApp,
  requestLogs,
  type CapturedLog,
} from "./support.ts"

const missingId = crypto.randomUUID()

const scopedLoggingApp = (entries: CapturedLog[]) =>
  Effect.scoped(
    Effect.acquireRelease(
      Effect.sync(() => projectsLoggingTestApp(entries, conflictingRepositoryLayer)),
      releaseApp,
    ),
  )

/** The T3.1 guarantee: every non-2xx answers exactly one `http.error` (plus one
 *  access line) with the envelope code — asserted on the projects paths. */
it.effect("a 422 refusal logs exactly one http.error with UNPROCESSABLE", () =>
  Effect.gen(function* () {
    const entries: CapturedLog[] = []
    const app = yield* scopedLoggingApp(entries)
    const response = yield* postJson(app.handler, "/api/projects", {
      name: "a/b",
      workspacePath: "/work/log-name",
    })

    assert.strictEqual(response.status, 422)
    assert.strictEqual(requestLogs(entries).length, 1)
    assert.strictEqual(errorLogs(entries).length, 1)
    assert.strictEqual(errorLogs(entries)[0]?.annotations.errorCode, "UNPROCESSABLE")
  }),
)

it.effect("a 409 conflict logs exactly one http.error with CONFLICT", () =>
  Effect.gen(function* () {
    const entries: CapturedLog[] = []
    const app = yield* scopedLoggingApp(entries)
    yield* postJson(app.handler, "/api/projects", {
      name: "First",
      workspacePath: "/work/log-duplicate",
    })

    const duplicate = yield* postJson(app.handler, "/api/projects", {
      name: "Second",
      workspacePath: "/work/log-duplicate",
    })

    assert.strictEqual(duplicate.status, 409)
    assert.strictEqual(requestLogs(entries).length, 2)
    assert.strictEqual(errorLogs(entries).length, 1)
    assert.strictEqual(errorLogs(entries)[0]?.annotations.errorCode, "CONFLICT")
  }),
)

it.effect("a 404 lookup logs exactly one http.error with NOT_FOUND", () =>
  Effect.gen(function* () {
    const entries: CapturedLog[] = []
    const app = yield* scopedLoggingApp(entries)
    const response = yield* getJson(app.handler, `/api/projects/${missingId}`)

    assert.strictEqual(response.status, 404)
    assert.strictEqual(requestLogs(entries).length, 1)
    assert.strictEqual(errorLogs(entries).length, 1)
    assert.strictEqual(errorLogs(entries)[0]?.annotations.errorCode, "NOT_FOUND")
  }),
)

it.effect("a storage defect answers 500 and logs exactly one INTERNAL http.error", () =>
  Effect.gen(function* () {
    const entries: CapturedLog[] = []
    const failingRepository = Layer.succeed(
      ProjectsRepository,
      ProjectsRepository.of({
        insert: () => Effect.die("storage boom"),
        findById: () => Effect.die("storage boom"),
        list: Effect.die("storage boom"),
        delete: () => Effect.die("storage boom"),
      }),
    )
    const app = yield* Effect.scoped(
      Effect.acquireRelease(
        Effect.sync(() => projectsLoggingTestApp(entries, failingRepository)),
        releaseApp,
      ),
    )
    const response = yield* postJson(app.handler, "/api/projects", {
      name: "Failure",
      workspacePath: "/work/log-failure",
    })

    assert.strictEqual(response.status, 500)
    assert.strictEqual(requestLogs(entries).length, 1)
    assert.strictEqual(errorLogs(entries).length, 1)
    assert.strictEqual(errorLogs(entries)[0]?.annotations.errorCode, "INTERNAL")
    assert.notInclude(JSON.stringify(errorLogs(entries)), "storage boom")
  }),
)
