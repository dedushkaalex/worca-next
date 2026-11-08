/* eslint-disable max-classes-per-file -- one contract module owns the project vocabulary and its tagged errors */
import { Schema } from "effect"

/** A project id is a UUID: the brand makes it unconfusable with other strings,
 *  and the pattern refuses a malformed id at the boundary (not just in a test). */
export const PROJECT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
export const ProjectIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PROJECT_ID_RE)),
  Schema.brand("ProjectId"),
)
export type ProjectId = typeof ProjectIdSchema.Type

/** Policy limits and vocabularies, single-sourced for the contracts and the
 *  domain policy (`packages/domain/src/projects/policy.ts`). */
export const PROJECT_NAME_MAX = 80
export const PROJECT_DESCRIPTION_MAX = 280
export const PROJECT_PATH_MAX = 4096

/** Control characters never allowed in a project name or a workspace path
 *  (baseline `CONTROL_RE` set: C0/C1 controls plus the line/paragraph separators). */
export const PROJECT_CONTROL_RE =
  // eslint-disable-next-line no-control-regex -- the baseline CONTROL_RE is the contract here
  new RegExp("[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029]", "u")

/** A name never looks like a path. */
export const PROJECT_NAME_SEPARATOR_RE = /[\\/]/u

/** The absolute path shapes the workspace policy accepts before normalizing:
 *  a POSIX root, a Windows drive root, or a UNC share. A bare `C:` (drive-
 *  relative) or `~`/relative input is not absolute. */
export const PROJECT_ABSOLUTE_PATH_RE = /^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/u

const NAME_MAX_CHECK = Schema.isMaxLength(PROJECT_NAME_MAX)
const PATH_MAX_CHECK = Schema.isMaxLength(PROJECT_PATH_MAX)
const DESCRIPTION_MAX_CHECK = Schema.isMaxLength(PROJECT_DESCRIPTION_MAX)

/** A project name as stored: non-empty, at most {@link PROJECT_NAME_MAX}
 *  characters. The detailed rules (trim, separators, controls) are policy. */
export const ProjectNameSchema = Schema.NonEmptyString.pipe(Schema.check(NAME_MAX_CHECK))

/** A workspace path as stored: non-empty, at most {@link PROJECT_PATH_MAX}
 *  characters. Absoluteness/normalization are policy (the domain returns the
 *  canonical stored form). */
export const WorkspacePathSchema = Schema.NonEmptyString.pipe(Schema.check(PATH_MAX_CHECK))

const DescriptionSchema = Schema.NonEmptyString.pipe(Schema.check(DESCRIPTION_MAX_CHECK))

/** A saved project: its registry identity, canonical workspace path and creation
 *  time. `description` is optional free text. */
export const ProjectSchema = Schema.Struct({
  id: ProjectIdSchema,
  name: ProjectNameSchema,
  workspacePath: WorkspacePathSchema,
  description: Schema.optional(DescriptionSchema),
  createdAt: Schema.DateTimeUtc,
})
export type Project = typeof ProjectSchema.Type

/** The create-project input a boundary decodes before the domain policy runs. */
export const CreateProjectInputSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  workspacePath: Schema.NonEmptyString,
  description: Schema.optional(DescriptionSchema),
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

export class InvalidProjectName extends Schema.TaggedError<
  InvalidProjectName,
  { readonly brand: unique symbol }
>()("InvalidProjectName", {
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
] as const)
export type InvalidProjectPathReason = (typeof INVALID_PROJECT_PATH_REASONS)[number]

export class InvalidProjectPath extends Schema.TaggedError<
  InvalidProjectPath,
  { readonly brand: unique symbol }
>()("InvalidProjectPath", {
  path: Schema.String,
  reason: Schema.Literals(INVALID_PROJECT_PATH_REASONS),
}) {}

/** A project id that is not in the registry: mapped to 404 at the API edge. */
export class ProjectNotFound extends Schema.TaggedError<
  ProjectNotFound,
  { readonly brand: unique symbol }
>()("ProjectNotFound", {
  id: ProjectIdSchema,
}) {}
