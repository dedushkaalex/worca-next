import {
  InvalidProjectName,
  InvalidProjectPath,
  PROJECT_NAME_MAX,
  PROJECT_PATH_MAX,
  type InvalidProjectNameReason,
  type InvalidProjectPathReason,
} from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { isFailure, type Result } from "effect/Result"
import { normalizeWorkspacePath, validateProjectName, workspaceContains } from "../policy.ts"

const VALID_PATHS: readonly (readonly [string, string])[] = [
  ["/work/project", "/work/project"],
  ["/work/project/", "/work/project"],
  ["/a//b///c/", "/a/b/c"],
  ["///x", "/x"],
  ["////a//b", "/a/b"],
  ["/", "/"],
  ["  /trimmed/path  ", "/trimmed/path"],
  ["/дом/проект", "/дом/проект"],
  ["/a b/c", "/a b/c"],
  ["C:\\repo\\app", "C:/repo/app"],
  ["C:/repo/", "C:/repo"],
  ["C:\\", "C:/"],
  ["\\\\server\\share\\x", "//server/share/x"],
  ["//server/share", "//server/share"],
]

const INVALID_PATHS: readonly (readonly [string, InvalidProjectPathReason])[] = [
  ["", "empty"],
  ["   ", "empty"],
  ["tmp/x", "not-absolute"],
  ["./x", "not-absolute"],
  ["../x", "not-absolute"],
  ["~/x", "not-absolute"],
  ["C:rel", "not-absolute"],
  ["C:", "not-absolute"],
  ["\\\\server", "not-absolute"],
  ["/a/../b", "traversal"],
  ["/a/./b", "traversal"],
  ["/a/..", "traversal"],
  ["\\\\..\\..\\x", "traversal"],
  ["//../..", "traversal"],
  ["//server/../x", "traversal"],
  ["//./share", "traversal"],
  ["/a/\u0007b", "control-char"],
  [`/${"x".repeat(PROJECT_PATH_MAX)}`, "too-long"],
]

const VALID_NAMES: readonly (readonly [string, string])[] = [
  ["My project", "My project"],
  ["  padded  ", "padded"],
  ["Проект", "Проект"],
  ["a".repeat(PROJECT_NAME_MAX), "a".repeat(PROJECT_NAME_MAX)],
]

const INVALID_NAMES: readonly (readonly [string, InvalidProjectNameReason])[] = [
  ["", "empty"],
  ["   ", "empty"],
  ["a".repeat(PROJECT_NAME_MAX + 1), "too-long"],
  ["a/b", "path-separator"],
  ["a\\b", "path-separator"],
  ["a\u0007b", "control-char"],
  ["a\u2028b", "control-char"],
]

const reasonOfPath = (result: Result<string, InvalidProjectPath>): string | undefined =>
  isFailure(result) && result.failure instanceof InvalidProjectPath
    ? result.failure.reason
    : undefined

const reasonOfName = (result: Result<string, InvalidProjectName>): string | undefined =>
  isFailure(result) && result.failure instanceof InvalidProjectName
    ? result.failure.reason
    : undefined

describe("normalizeWorkspacePath", () => {
  it.effect("normalizes every accepted absolute path", () =>
    Effect.gen(function* () {
      for (const [input, expected] of VALID_PATHS) {
        const normalized = yield* normalizeWorkspacePath(input)

        assert.strictEqual(normalized, expected)
      }
    }),
  )

  it.effect("refuses adversarial paths with the first failing reason", () =>
    Effect.gen(function* () {
      for (const [input, reason] of INVALID_PATHS) {
        const result = yield* Effect.result(normalizeWorkspacePath(input))

        assert.isTrue(isFailure(result))
        assert.strictEqual(reasonOfPath(result), reason)
      }
    }),
  )
})

describe("validateProjectName", () => {
  it.effect("trims accepted names", () =>
    Effect.gen(function* () {
      for (const [input, expected] of VALID_NAMES) {
        const name = yield* validateProjectName(input)

        assert.strictEqual(name, expected)
      }
    }),
  )

  it.effect("refuses adversarial names with a typed reason", () =>
    Effect.gen(function* () {
      for (const [input, reason] of INVALID_NAMES) {
        const result = yield* Effect.result(validateProjectName(input))

        assert.isTrue(isFailure(result))
        assert.strictEqual(reasonOfName(result), reason)
      }
    }),
  )

  it.effect("checks control characters before path separators", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(validateProjectName("a\u0007/b"))

      assert.strictEqual(reasonOfName(result), "control-char")
    }),
  )
})

describe("workspaceContains", () => {
  it("contains the root itself and everything below it", () => {
    assert.isTrue(workspaceContains("/work", "/work"))
    assert.isTrue(workspaceContains("/work", "/work/a"))
    assert.isTrue(workspaceContains("/work", "/work/a/b"))
    assert.isTrue(workspaceContains("/", "/anything"))
    assert.isTrue(workspaceContains("C:/", "C:/"))
    assert.isTrue(workspaceContains("C:/", "C:/repo"))
    assert.isTrue(workspaceContains("//server/share", "//server/share/x"))
  })

  it("does not leak through prefix lookalikes or other volumes", () => {
    assert.isFalse(workspaceContains("/work", "/work2"))
    assert.isFalse(workspaceContains("/work", "/works"))
    assert.isFalse(workspaceContains("/work", "/"))
    assert.isFalse(workspaceContains("/work/a", "/work"))
    assert.isFalse(workspaceContains("C:/", "D:/repo"))
    assert.isFalse(workspaceContains("//server/share", "//server/share2"))
  })
})
