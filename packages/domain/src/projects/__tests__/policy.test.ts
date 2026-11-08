import {
  InvalidProjectNameError,
  InvalidProjectPathError,
  PROJECT_NAME_MAX,
  PROJECT_PATH_MAX,
  type InvalidProjectNameReason,
  type InvalidProjectPathReason,
} from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { isFailure, type Result } from "effect/Result"
import { normalizeWorkspacePath, validateProjectName, workspaceContains } from "../policy.ts"

const MAX_NAME = "😀".repeat(PROJECT_NAME_MAX)

const VALID_PATHS: readonly (readonly [string, string])[] = [
  ["/work/project", "/work/project"],
  ["/work/project/", "/work/project"],
  ["/a//b///c/", "/a/b/c"],
  ["/", "/"],
  ["  /trimmed/path  ", "/trimmed/path"],
  ["/дом/проект", "/дом/проект"],
  ["/a b/c", "/a b/c"],
  ["/a/./b", "/a/b"],
  ["/./a", "/a"],
  ["/a./b", "/a./b"],
  ["C:\\repo\\app", "C:/repo/app"],
  ["C:/repo/", "C:/repo"],
  ["C:\\", "C:/"],
  ["C:/a/./b", "C:/a/b"],
  ["\\\\server\\share\\x", "//server/share/x"],
  ["//server/share", "//server/share"],
  ["//server/share/./x", "//server/share/x"],
  [`/${"a".repeat(PROJECT_PATH_MAX - 1)}`, `/${"a".repeat(PROJECT_PATH_MAX - 1)}`],
  [`/${"😀".repeat(PROJECT_PATH_MAX - 1)}`, `/${"😀".repeat(PROJECT_PATH_MAX - 1)}`],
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
  ["/a\u0007b", "control-char"],
  ["/a\u200Bb", "control-char"],
  ["/a\u202Eb", "control-char"],
  ["\\\\?\\C:\\repo", "device-path"],
  ["\\\\.\\pipe", "device-path"],
  ["//?/C:/repo", "device-path"],
  ["//./share", "device-path"],
  ["///x", "leading-slash"],
  ["////a", "leading-slash"],
  ["//x", "unc-incomplete"],
  ["//server", "unc-incomplete"],
  ["//", "unc-incomplete"],
  ["\\\\server", "unc-incomplete"],
  ["/a/../b", "traversal"],
  ["/a/..", "traversal"],
  ["C:/a/../b", "traversal"],
  ["//server/../x", "traversal"],
  ["\\\\..\\..\\x", "traversal"],
  ["C:/work/.. /secret", "windows-segment"],
  ["C:/work/.../x", "windows-segment"],
  ["C:/work/ .. /x", "windows-segment"],
  ["C:/name./x", "windows-segment"],
  ["C:/name /x", "windows-segment"],
  [`/${"a".repeat(PROJECT_PATH_MAX)}`, "too-long"],
  [`/${"😀".repeat(PROJECT_PATH_MAX)}`, "too-long"],
]

const VALID_NAMES: readonly (readonly [string, string])[] = [
  ["My project", "My project"],
  ["  padded  ", "padded"],
  ["Проект", "Проект"],
  ["a".repeat(PROJECT_NAME_MAX), "a".repeat(PROJECT_NAME_MAX)],
  [MAX_NAME, MAX_NAME],
]

const INVALID_NAMES: readonly (readonly [string, InvalidProjectNameReason])[] = [
  ["", "empty"],
  ["   ", "empty"],
  ["a".repeat(PROJECT_NAME_MAX + 1), "too-long"],
  ["😀".repeat(PROJECT_NAME_MAX + 1), "too-long"],
  ["a/b", "path-separator"],
  ["a\\b", "path-separator"],
  ["a\u0007b", "control-char"],
  ["a\u200Bb", "control-char"],
  ["a\u202Eb", "control-char"],
]

const reasonOfPath = (result: Result<string, InvalidProjectPathError>): string | undefined =>
  isFailure(result) && result.failure instanceof InvalidProjectPathError
    ? result.failure.reason
    : undefined

const reasonOfName = (result: Result<string, InvalidProjectNameError>): string | undefined =>
  isFailure(result) && result.failure instanceof InvalidProjectNameError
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
  it("contains the root itself and everything below a normalized root", () => {
    assert.isTrue(workspaceContains("/work", "/work"))
    assert.isTrue(workspaceContains("/work", "/work/a"))
    assert.isTrue(workspaceContains("/work", "/work/a/b"))
    assert.isTrue(workspaceContains("/", "/anything"))
    assert.isTrue(workspaceContains("C:/", "C:/"))
    assert.isTrue(workspaceContains("C:/", "C:/repo"))
    assert.isTrue(workspaceContains("//server/share", "//server/share/x"))
  })

  it("fails closed on empty, unnormalized or lookalike inputs", () => {
    assert.isFalse(workspaceContains("", "/etc"))
    assert.isFalse(workspaceContains("/work", ""))
    assert.isFalse(workspaceContains("", ""))
    assert.isFalse(workspaceContains("/work/../etc", "/work/x"))
    assert.isFalse(workspaceContains("/work/", "/work/x"))
    assert.isFalse(workspaceContains("/work", "/work/x/"))
    assert.isFalse(workspaceContains("/work", "/work/./x"))
    assert.isFalse(workspaceContains("/work", "/work2"))
    assert.isFalse(workspaceContains("/work", "/works"))
    assert.isFalse(workspaceContains("/work", "/"))
    assert.isFalse(workspaceContains("/work/a", "/work"))
    assert.isFalse(workspaceContains("/", "C:/repo"))
    assert.isFalse(workspaceContains("/", "//server/share"))
    assert.isFalse(workspaceContains("C:/", "D:/repo"))
    assert.isFalse(workspaceContains("//server/share", "//server/share2"))
  })

  it("compares Windows volumes case-sensitively (documented false negative)", () => {
    assert.isFalse(workspaceContains("C:/Repo", "c:/Repo/x"))
  })
})
