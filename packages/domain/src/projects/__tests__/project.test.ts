import {
  InvalidProjectNameError,
  InvalidProjectPathError,
  PROJECT_ID_RE,
  PROJECT_NAME_MAX,
  PROJECT_PATH_MAX,
  ProjectDtoSchema,
  ProjectIdSchema,
  projectTextLength,
} from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Schema } from "effect"
import { isFailure } from "effect/Result"
import { newProject, type Project } from "../project.ts"

const PROJECT_ID = Schema.decodeSync(ProjectIdSchema)("00000000-0000-4000-8000-000000000001")
const NOW = Schema.decodeSync(Schema.DateTimeUtcFromString)("2026-11-08T00:00:00.000Z")
const ASTRAL_NAME = "😀".repeat(PROJECT_NAME_MAX)
const MAX_PATH = `/${"a".repeat(PROJECT_PATH_MAX - 1)}`
const ASTRAL_PATH = `/${"😀".repeat(PROJECT_PATH_MAX - 1)}`

const decodesThroughDto = (project: Project): boolean =>
  Schema.is(ProjectDtoSchema)(Schema.encodeSync(ProjectDtoSchema)(project))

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
      assert.isTrue(decodesThroughDto(project))
    }),
  )

  it.effect("mints a UUID id and a clock when none are injected", () =>
    Effect.gen(function* () {
      const project = yield* newProject("Do work", "/work/do")

      assert.match(project.id, PROJECT_ID_RE)
      assert.isTrue(DateTime.toEpochMillis(project.createdAt) > 0)
    }),
  )

  it.effect("fails with the typed name error before touching the path", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(newProject("", "not absolute"))

      assert.isTrue(isFailure(result))

      if (isFailure(result)) {
        assert.isTrue(result.failure instanceof InvalidProjectNameError)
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

        assert.isTrue(failure instanceof InvalidProjectPathError)

        if (failure instanceof InvalidProjectPathError) {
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

  it.effect("agrees with the DTO schema on the astral code-point boundaries", () =>
    Effect.gen(function* () {
      const project = yield* newProject(ASTRAL_NAME, ASTRAL_PATH, { id: PROJECT_ID, now: NOW })

      assert.strictEqual(Array.from(project.name).length, PROJECT_NAME_MAX)
      assert.strictEqual(Array.from(project.workspacePath).length, PROJECT_PATH_MAX)
      assert.isTrue(decodesThroughDto(project))

      const maxPath = yield* newProject("Name", MAX_PATH, { id: PROJECT_ID, now: NOW })

      assert.strictEqual(projectTextLength(maxPath.workspacePath), PROJECT_PATH_MAX)
      assert.isTrue(decodesThroughDto(maxPath))

      const longName = yield* Effect.result(
        newProject("😀".repeat(PROJECT_NAME_MAX + 1), "/work/project"),
      )
      const longPath = yield* Effect.result(newProject("Name", `/${"a".repeat(PROJECT_PATH_MAX)}`))

      assert.isTrue(isFailure(longName))
      assert.isTrue(isFailure(longPath))

      if (isFailure(longName)) {
        const failure = longName.failure

        assert.isTrue(failure instanceof InvalidProjectNameError)

        if (failure instanceof InvalidProjectNameError) {
          assert.strictEqual(failure.reason, "too-long")
        }
      }

      if (isFailure(longPath)) {
        const failure = longPath.failure

        assert.isTrue(failure instanceof InvalidProjectPathError)

        if (failure instanceof InvalidProjectPathError) {
          assert.strictEqual(failure.reason, "too-long")
        }
      }
    }),
  )
})
