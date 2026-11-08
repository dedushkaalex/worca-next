import {
  InvalidProjectNameError,
  InvalidProjectPathError,
  PROJECT_ABSOLUTE_PATH_RE,
  PROJECT_CONTROL_RE,
  PROJECT_DEVICE_PATH_RE,
  PROJECT_NAME_MAX,
  PROJECT_NAME_SEPARATOR_RE,
  PROJECT_PATH_MAX,
  projectTextLength,
  type InvalidProjectNameReason,
  type InvalidProjectPathReason,
} from "@worca-next/contracts"
import { Effect } from "effect"

const nameError = (
  projectName: string,
  reason: InvalidProjectNameReason,
): InvalidProjectNameError => new InvalidProjectNameError({ projectName, reason })

/** Trim and validate a project name. The first failing rule decides the reason:
 *  empty → control characters → path separator → too long. Lengths count code
 *  points (`projectTextLength`), the same measure `ProjectNameSchema` uses. */
export const validateProjectName = (
  raw: string,
): Effect.Effect<string, InvalidProjectNameError> => {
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

  if (projectTextLength(name) > PROJECT_NAME_MAX) {
    return Effect.fail(nameError(raw, "too-long"))
  }

  return Effect.succeed(name)
}

type AbsoluteKind = "posix" | "drive" | "unc"

interface AbsolutePath {
  readonly kind: AbsoluteKind
  /** The leading token: the drive (`C:`), the UNC host/share, or `/` for POSIX. */
  readonly head: string
  /** The UNC host and share (empty for drive/POSIX); validated like path components. */
  readonly host: readonly string[]
  /** The components after the head, `.` segments included until canonicalization. */
  readonly segments: readonly string[]
}

type PathCheck =
  | { readonly ok: true; readonly value: string; readonly kind: AbsoluteKind }
  | { readonly ok: false; readonly reason: InvalidProjectPathReason }

const invalid = (reason: InvalidProjectPathReason): PathCheck => ({ ok: false, reason })
const valid = (value: string, kind: AbsoluteKind): PathCheck => ({ ok: true, value, kind })

const isDot = (component: string): boolean => component === "."

const isTraversal = (components: readonly string[]): boolean =>
  components.some((component) => component === "..")

/** Win32 folds a trailing dot or space away, so `.. ` (and `...`) mean (`..`). */
const hasWindowsAliasSegment = (components: readonly string[]): boolean =>
  components.some((component) => !isDot(component) && /[ .]$/u.test(component))

const leadingSeparators = (path: string): number => (/^[\\/]+/u.exec(path)?.[0] ?? "").length

const toComponents = (value: string): readonly string[] =>
  value.split(/[\\/]+/u).filter((component) => component !== "")

const parseAbsolute = (path: string): AbsolutePath | undefined => {
  if (leadingSeparators(path) === 2) {
    const components = toComponents(path)
    const host = components.slice(0, 2)

    return host.length < 2
      ? undefined
      : {
          kind: "unc",
          head: `//${host[0] ?? ""}/${host[1] ?? ""}`,
          host,
          segments: components.slice(2),
        }
  }

  const drive = /^[A-Za-z]:/u.exec(path)

  if (drive !== null) {
    return {
      kind: "drive",
      head: drive[0] ?? "",
      host: [],
      segments: toComponents(path.slice(2)),
    }
  }

  return path.startsWith("/")
    ? { kind: "posix", head: "/", host: [], segments: toComponents(path) }
    : undefined
}

/** Canonical form: forward slashes, roots keep their separator, `.` segments are
 *  resolved away, no repeated or trailing separators. `..` never reaches here. */
const canonicalOf = (parsed: AbsolutePath): string => {
  const tail = parsed.segments.filter((component) => !isDot(component))

  if (parsed.kind === "posix") {
    return tail.length === 0 ? "/" : `/${tail.join("/")}`
  }

  if (parsed.kind === "drive") {
    return tail.length === 0 ? `${parsed.head}/` : `${parsed.head}/${tail.join("/")}`
  }

  return tail.length === 0 ? parsed.head : `${parsed.head}/${tail.join("/")}`
}

/** The checks that need only the raw string: empty, control characters, absolute
 *  shape and the Windows device prefix. */
const shapeIssue = (path: string): InvalidProjectPathReason | undefined => {
  if (path === "") {
    return "empty"
  }

  if (PROJECT_CONTROL_RE.test(path)) {
    return "control-char"
  }

  if (!PROJECT_ABSOLUTE_PATH_RE.test(path)) {
    return "not-absolute"
  }

  if (PROJECT_DEVICE_PATH_RE.test(path)) {
    return "device-path"
  }

  // 3+ leading separators are a POSIX `//` ambiguity, not a workspace path.
  return leadingSeparators(path) >= 3 ? "leading-slash" : undefined
}

/** The checks over a parsed path's components (host/share included). */
const componentIssue = (parsed: AbsolutePath): InvalidProjectPathReason | undefined => {
  const components = [...parsed.host, ...parsed.segments]

  if (isTraversal(components)) {
    return "traversal"
  }

  if (parsed.kind === "unc" && parsed.host.some((component) => isDot(component))) {
    return "unc-incomplete"
  }

  return parsed.kind !== "posix" && hasWindowsAliasSegment(components)
    ? "windows-segment"
    : undefined
}

const lengthIssue = (path: string, value: string): InvalidProjectPathReason | undefined =>
  projectTextLength(path) > PROJECT_PATH_MAX || projectTextLength(value) > PROJECT_PATH_MAX
    ? "too-long"
    : undefined

/** The pure path check: first failing rule wins. Order: empty → control
 *  characters → absolute shape → device prefix → leading slashes → UNC shape →
 *  traversal → Windows alias segments → length. */
const checkWorkspacePath = (raw: string): PathCheck => {
  const path = raw.trim()
  const shape = shapeIssue(path)

  if (shape !== undefined) {
    return invalid(shape)
  }

  const parsed = parseAbsolute(path)

  if (parsed === undefined) {
    return invalid("unc-incomplete")
  }

  const component = componentIssue(parsed)

  if (component !== undefined) {
    return invalid(component)
  }

  const value = canonicalOf(parsed)
  const length = lengthIssue(path, value)

  return length === undefined ? valid(value, parsed.kind) : invalid(length)
}

/** Validate and canonicalize a workspace path. The first failing rule decides
 *  the reason; the accepted form is absolute, forward-slash canonical, has no
 *  `..` segments and no repeated/trailing separators (roots keep theirs). */
export const normalizeWorkspacePath = (
  raw: string,
): Effect.Effect<string, InvalidProjectPathError> => {
  const check = checkWorkspacePath(raw)

  return check.ok
    ? Effect.succeed(check.value)
    : Effect.fail(new InvalidProjectPathError({ path: raw, reason: check.reason }))
}

const containsNormalized = (root: string, path: string): boolean => {
  if (root === "/") {
    return path.startsWith("/")
  }

  const base = root.endsWith("/") ? root.slice(0, -1) : root

  return path === base || path === `${base}/` || path.startsWith(`${base}/`)
}

/** True when `path` is `root` itself or lies below it. Fails CLOSED: both must be
 *  non-empty paths that already equal their canonical policy form (pass the
 *  output of `normalizeWorkspacePath`); anything else is `false`, never a
 *  permissive guess. The check is LEXICAL only — symlinks and real filesystem
 *  identity are the filesystem layer's job (it needs fs, the domain is pure);
 *  Windows volume comparison is case-sensitive here (a known false negative: it
 *  may refuse a path Win32 would accept, never accept one it would refuse). */
export const workspaceContains = (root: string, path: string): boolean => {
  const rootCheck = checkWorkspacePath(root)
  const pathCheck = checkWorkspacePath(path)

  if (!rootCheck.ok || !pathCheck.ok) {
    return false
  }

  if (rootCheck.value !== root || pathCheck.value !== path) {
    return false
  }

  // Kinds never mix: a POSIX root does not contain a drive/UNC tree.
  if (rootCheck.kind !== pathCheck.kind) {
    return false
  }

  return containsNormalized(rootCheck.value, pathCheck.value)
}
