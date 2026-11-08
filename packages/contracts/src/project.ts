/* eslint-disable max-classes-per-file -- one contract module owns the project vocabulary and its tagged errors */
import { Schema } from "effect"

/** A project id is a UUID: the brand makes it unconfusable with other strings,
 *  and the pattern refuses a malformed id at the boundary. */
export const PROJECT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
export const ProjectIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PROJECT_ID_RE)),
  Schema.brand("ProjectId"),
)
export type ProjectId = typeof ProjectIdSchema.Type

/** Policy limits and vocabularies, single-sourced for the contracts and the
 *  domain policy (`packages/domain/src/projects/policy.ts`). Lengths count
 *  Unicode code points (`projectTextLength`), so the schema and the policy agree
 *  on what "80 characters" means for astral input too. */
export const PROJECT_NAME_MAX = 80
export const PROJECT_PATH_MAX = 4096

/** The user-visible length: Unicode code points, not UTF-16 units. */
export const projectTextLength = (value: string): number => Array.from(value).length

/** Control, zero-width and bidi-format characters never allowed in a project
 *  name or a workspace path (the session-label CONTROL_RE set plus the bidi and
 *  zero-width characters that can disguise a path). */
export const PROJECT_CONTROL_RE = new RegExp(
  // eslint-disable-next-line no-control-regex -- the baseline CONTROL_RE set is the contract here
  "[\\u0000-\\u001F\\u007F-\\u009F\\u00AD\\u200B-\\u200F\\u2028\\u2029\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]",
  "u",
)

/** A name never looks like a path. */
export const PROJECT_NAME_SEPARATOR_RE = /[\\/]/u

/** The absolute path shapes the workspace policy accepts before normalizing:
 *  a POSIX root, a Windows drive root, or a UNC share. A bare `C:`
 *  (drive-relative), `~` or a relative input is not absolute. */
export const PROJECT_ABSOLUTE_PATH_RE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u

/** Windows extended-length (`\\?\`) and device (`\\.\`) prefixes are refused:
 *  their Win32 semantics differ from the canonical workspace paths we store. */
export const PROJECT_DEVICE_PATH_RE = /^(?:\\\\[?.][\\/]|[\\/]{2}[?.][\\/])/u

const fitsNameMax = (value: string): value is string => projectTextLength(value) <= PROJECT_NAME_MAX
const fitsPathMax = (value: string): value is string => projectTextLength(value) <= PROJECT_PATH_MAX

/** A project name as stored: non-empty, at most {@link PROJECT_NAME_MAX} code
 *  points. The detailed rules (trim, separators, controls) are policy. */
export const ProjectNameSchema = Schema.NonEmptyString.pipe(Schema.refine(fitsNameMax))

/** A workspace path as stored: non-empty, at most {@link PROJECT_PATH_MAX} code
 *  points. Absoluteness/normalization are policy (the domain returns the
 *  canonical stored form). */
export const WorkspacePathSchema = Schema.NonEmptyString.pipe(Schema.refine(fitsPathMax))

/** The HTTP wire shape of a project: a Struct DTO mapped at the server edge, in
 *  the same style as `RunDtoSchema` (`createdAt` stays a `DateTimeUtc` at this
 *  boundary layer; JSON serialization is the API's concern). */
export const ProjectDtoSchema = Schema.Struct({
  id: ProjectIdSchema,
  name: ProjectNameSchema,
  workspacePath: WorkspacePathSchema,
  createdAt: Schema.DateTimeUtc,
})
export type ProjectDto = typeof ProjectDtoSchema.Type

/** The create-project input a boundary decodes before the domain policy runs. */
export const CreateProjectInputSchema = Schema.Struct({
  name: ProjectNameSchema,
  workspacePath: WorkspacePathSchema,
})
export type CreateProjectInput = typeof CreateProjectInputSchema.Type

/** Why a project name was refused (the domain's typed error channel). */
export const INVALID_PROJECT_NAME_REASONS = Object.freeze([
  "empty",
  "too-long",
  "path-separator",
  "control-char",
] as const)
export type InvalidProjectNameReason = (typeof INVALID_PROJECT_NAME_REASONS)[number]

export class InvalidProjectNameError extends Schema.TaggedError<
  InvalidProjectNameError,
  { readonly brand: unique symbol }
>()("InvalidProjectNameError", {
  projectName: Schema.String,
  reason: Schema.Literals(INVALID_PROJECT_NAME_REASONS),
}) {}

/** Why a workspace path was refused (the domain's typed error channel). */
export const INVALID_PROJECT_PATH_REASONS = Object.freeze([
  "empty",
  "too-long",
  "not-absolute",
  "traversal",
  "control-char",
  "device-path",
  "leading-slash",
  "unc-incomplete",
  "windows-segment",
] as const)
export type InvalidProjectPathReason = (typeof INVALID_PROJECT_PATH_REASONS)[number]

export class InvalidProjectPathError extends Schema.TaggedError<
  InvalidProjectPathError,
  { readonly brand: unique symbol }
>()("InvalidProjectPathError", {
  path: Schema.String,
  reason: Schema.Literals(INVALID_PROJECT_PATH_REASONS),
}) {}

/** A project id that is not in the registry: mapped to 404 at the API edge
 *  (T3.3); kept here so the error contract is single-owned. */
export class ProjectNotFound extends Schema.TaggedError<
  ProjectNotFound,
  { readonly brand: unique symbol }
>()("ProjectNotFound", {
  id: ProjectIdSchema,
}) {}
