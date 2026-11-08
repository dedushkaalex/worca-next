import {
  InvalidProjectName,
  InvalidProjectPath,
  PROJECT_ABSOLUTE_PATH_RE,
  PROJECT_CONTROL_RE,
  PROJECT_NAME_MAX,
  PROJECT_NAME_SEPARATOR_RE,
  PROJECT_PATH_MAX,
  type InvalidProjectNameReason,
  type InvalidProjectPathReason,
} from "@worca-next/contracts"
import { Effect } from "effect"

/** A Unicode-aware length: the policy counts characters, not UTF-16 units. */
const lengthOf = (value: string): number => Array.from(value).length

const nameError = (projectName: string, reason: InvalidProjectNameReason): InvalidProjectName =>
  new InvalidProjectName({ projectName, reason })

/** Trim and validate a project name. The first failing rule decides the reason:
 *  empty → control characters → path separator → too long. */
export const validateProjectName = (raw: string): Effect.Effect<string, InvalidProjectName> => {
  const name = raw.trim()

  if (name === "") {
    return Effect.fail(nameError(raw, "empty"))
  }

  if (PROJECT_CONTROL_RE.test(name)) {
    return Effect.fail(nameError(raw, "control-char"))
  }

  if (PROJECT_NAME_SEPARATOR_RE.test(name)) {
    return Effect.fail(nameError(raw, "path-separator"))
  }

  if (lengthOf(name) > PROJECT_NAME_MAX) {
    return Effect.fail(nameError(raw, "too-long"))
  }

  return Effect.succeed(name)
}

type AbsoluteKind = "posix" | "drive" | "unc"

interface AbsolutePath {
  readonly kind: AbsoluteKind
  /** The leading token: the drive (`C:`), the UNC host/share, or `/` for POSIX. */
  readonly head: string
  readonly segments: readonly string[]
}

const TRAVERSAL_SEGMENTS: ReadonlySet<string> = new Set([".", ".."])

const toSegments = (value: string): readonly string[] =>
  value.split(/[\\/]+/u).filter((segment) => segment !== "")

/** Parse an absolute path into its canonical pieces, or undefined for a relative one. */
const parseAbsolute = (path: string): AbsolutePath | undefined => {
  const leading = /^[\\/]+/u.exec(path)?.[0] ?? ""
  const unc = leading.length === 2
  const drive = /^[A-Za-z]:/u.exec(path)

  if (unc) {
    const segments = toSegments(path)

    return segments.length < 2
      ? undefined
      : {
          kind: "unc",
          head: `//${segments[0] ?? ""}/${segments[1] ?? ""}`,
          segments: segments.slice(2),
        }
  }

  if (drive !== null) {
    return { kind: "drive", head: drive[0] ?? "", segments: toSegments(path.slice(2)) }
  }

  if (path.startsWith("/")) {
    return { kind: "posix", head: "/", segments: toSegments(path) }
  }

  return undefined
}

const hasTraversal = (segments: readonly string[]): boolean =>
  segments.some((segment) => TRAVERSAL_SEGMENTS.has(segment))

const pathError = (path: string, reason: InvalidProjectPathReason): InvalidProjectPath =>
  new InvalidProjectPath({ path, reason })

/** The checks that need no parsing: empty, control characters, non-absolute. */
const preParseIssue = (path: string): InvalidProjectPathReason | undefined => {
  if (path === "") {
    return "empty"
  }

  if (PROJECT_CONTROL_RE.test(path)) {
    return "control-char"
  }

  return PROJECT_ABSOLUTE_PATH_RE.test(path) ? undefined : "not-absolute"
}

const normalizeParsed = (parsed: AbsolutePath): string => {
  if (parsed.segments.length === 0) {
    return parsed.kind === "drive" ? `${parsed.head}/` : parsed.head
  }

  return `${parsed.head === "/" ? "/" : `${parsed.head}/`}${parsed.segments.join("/")}`
}

/** Validate and canonicalize a workspace path: trimmed, forward-slash canonical,
 *  no `.`/`..` segments, no repeated/trailing separators (roots keep theirs). The
 *  first failing rule decides the reason: empty → control characters →
 *  not absolute → traversal → too long. */
export const normalizeWorkspacePath = (raw: string): Effect.Effect<string, InvalidProjectPath> => {
  const path = raw.trim()
  const preParse = preParseIssue(path)

  if (preParse !== undefined) {
    return Effect.fail(pathError(raw, preParse))
  }

  // Check EVERY raw component first: the UNC host/share lives in `head` after
  // parsing, so a tail-only check would let `\\..\\..\\x` through.
  const components = toSegments(path)

  if (hasTraversal(components)) {
    return Effect.fail(pathError(raw, "traversal"))
  }

  const parsed = parseAbsolute(path)

  if (parsed === undefined) {
    return Effect.fail(pathError(raw, "not-absolute"))
  }

  const normalized = normalizeParsed(parsed)

  if (lengthOf(path) > PROJECT_PATH_MAX || lengthOf(normalized) > PROJECT_PATH_MAX) {
    return Effect.fail(pathError(raw, "too-long"))
  }

  return Effect.succeed(normalized)
}

/** True when `path` is `root` itself or lies below it. Both must be absolute,
 *  normalized paths (the output of `normalizeWorkspacePath`); the comparison is
 *  string-based and case-sensitive — Windows volume case is out of scope here. */
export const workspaceContains = (root: string, path: string): boolean => {
  if (root === "/") {
    return path.startsWith("/")
  }

  const base = root.endsWith("/") ? root.slice(0, -1) : root

  return path === base || path === `${base}/` || path.startsWith(`${base}/`)
}
