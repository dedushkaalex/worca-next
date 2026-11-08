import {
  InvalidProjectName,
  InvalidProjectPath,
  ProjectIdSchema,
  type ProjectId,
} from "@worca-next/contracts"
import { assert, describe, expectTypeOf, it } from "@effect/vitest"
import { DateTime, Effect, Schema } from "effect"
import { isFailure } from "effect/Result"
import { newProject } from "../project.ts"

const PROJECT_ID = Schema.decodeSync(ProjectIdSchema)("00000000-0000-4000-8000-000000000001")
const NOW = Schema.decodeSync(Schema.DateTimeUtcFromString)("2026-11-08T00:00:00.000Z")
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

describe("newProject", () => {
  it.effect("builds a normalized project from raw name and path", () =>
    Effect.gen(function* () {
      const project = yield* newProject("  My project  ", "  /work/project/  ", {
        id: PROJECT_ID,
        now: NOW,
      })

      assert.strictEqual(project.id, PROJECT_ID)
      assert.strictEqual(project.name, "My project")
      assert.strictEqual(project.workspacePath, "/work/project")
      assert.strictEqual(DateTime.toEpochMillis(project.createdAt), DateTime.toEpochMillis(NOW))
    }),
  )

  it.effect("mints an id and a clock when none are injected", () =>
    Effect.gen(function* () {
      const project = yield* newProject("Do work", "/work/do")

      assert.match(project.id, UUID_RE)
      assert.isTrue(DateTime.toEpochMillis(project.createdAt) > 0)
    }),
  )

  it.effect("fails with the typed name error before touching the path", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(newProject("", "not absolute"))

      assert.isTrue(isFailure(result))

      if (isFailure(result)) {
        assert.isTrue(result.failure instanceof InvalidProjectName)
        assert.strictEqual(result.failure.reason, "empty")
      }
    }),
  )

  it.effect("fails with the typed path error", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(newProject("Valid name", "/work/../etc"))

      assert.isTrue(isFailure(result))

      if (isFailure(result)) {
        const failure = result.failure

        assert.isTrue(failure instanceof InvalidProjectPath)

        if (failure instanceof InvalidProjectPath) {
          assert.strictEqual(failure.reason, "traversal")
          assert.strictEqual(failure.path, "/work/../etc")
        }
      }
    }),
  )

  it.effect("accepts a Windows workspace path and normalizes it", () =>
    Effect.gen(function* () {
      const project = yield* newProject("Win", "C:\\repo\\app\\", { id: PROJECT_ID, now: NOW })

      assert.strictEqual(project.workspacePath, "C:/repo/app")
    }),
  )

  it("keeps the injected id branded at the type level", () => {
    expectTypeOf(PROJECT_ID).toEqualTypeOf<ProjectId>()
  })
})
