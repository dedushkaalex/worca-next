/* eslint-disable max-classes-per-file -- one persistence module owns the projects repository and its typed conflict */
import { WorkspacePathSchema, type ProjectId } from "@worca-next/contracts"
import { normalizeWorkspacePath, validateProjectName, type Project } from "@worca-next/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { PROJECT_FIELDS, PROJECT_TIMESTAMP_COLUMNS, ProjectRow } from "./projects-row.ts"
import {
  decodeRowEffect,
  insertRecordOf,
  mapSqlError,
  selectColumnsOf,
  UnexpectedSqlError,
  UniqueViolationError,
  type MappedSqlError,
} from "./rows.ts"

/** The UNIQUE workspace-path identity anchor was violated: the DB owns this
 *  SQLSTATE mapping, so the application layer never reads SQLSTATE/constraint
 *  names. */
export class ProjectWorkspacePathConflict extends Schema.TaggedError<
  ProjectWorkspacePathConflict,
  { readonly brand: unique symbol }
>()("ProjectWorkspacePathConflict", {
  workspacePath: WorkspacePathSchema,
}) {}

/** Both lists derive from `PROJECT_FIELDS`, so they cannot drift from the row schema. */
const SELECT_COLUMNS = selectColumnsOf(PROJECT_FIELDS, new Set(PROJECT_TIMESTAMP_COLUMNS))

/** Newest-first with `id DESC` as the stable tie-break. Canonical UUIDs compare
 *  identically as code-unit text and as `uuid` (`PROJECT_ID_RE` fixes lowercase
 *  hex), and the SQL uses `id::text COLLATE "C"` for the same reason. */
const newestFirst = (left: Project, right: Project): number => {
  const delta = DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt)

  if (delta !== 0) {
    return delta
  }

  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}

type ProjectColumn = keyof typeof PROJECT_FIELDS

const isProjectColumn = (value: string): value is ProjectColumn => value in PROJECT_FIELDS

/** One bound value per row-schema column; the exhaustive switch means a new
 *  `PROJECT_FIELDS` entry fails typecheck until its value mapping exists, and
 *  `sql.insert` derives INSERT columns + placeholders from the same record.
 *  The domain entity has no update path yet, so `updated_at` mirrors
 *  `created_at` at insert (documented in docs/db/projects-schema.md). */
const valueOf = (column: ProjectColumn, project: Project): unknown => {
  switch (column) {
    case "id":
      return project.id
    case "name":
      return project.name
    case "workspace_path":
      return project.workspacePath
    case "created_at":
      return DateTime.formatIso(project.createdAt)
    case "updated_at":
      return DateTime.formatIso(project.createdAt)
    default: {
      const exhausted: never = column

      return exhausted
    }
  }
}

const insertRecord = (project: Project): Record<string, unknown> =>
  insertRecordOf(PROJECT_FIELDS, (column) =>
    isProjectColumn(column) ? valueOf(column, project) : undefined,
  )

const unexpected = (field: string, detail: string): UnexpectedSqlError =>
  new UnexpectedSqlError({
    message: `projects.${field} is not the canonical stored form: ${detail}`,
  })

/** A non-canonical stored value is a typed failure, so it travels the same
 *  error channel as the schema/policy rejections (never a defect). */
const ensureCanonical = (
  field: string,
  canonical: string,
  stored: string,
): Effect.Effect<void, UnexpectedSqlError> =>
  canonical === stored
    ? Effect.void
    : Effect.fail(unexpected(field, `not the canonical stored form ${JSON.stringify(stored)}`))

/** The row must be the canonical stored form, not merely TEXT: the contract
 *  schemas bound length/non-emptiness, and the domain policy decides what a
 *  canonical name/path is (trimmed name, absolute forward-slash canonical path).
 *  A row written out-of-band around the domain fails here as a mapped error. */
const storedProject = (decoded: ProjectRow): Effect.Effect<Project, MappedSqlError> =>
  Effect.gen(function* () {
    const name = yield* validateProjectName(decoded.name).pipe(
      Effect.mapError((error) => unexpected("name", error.message)),
    )

    const workspacePath = yield* normalizeWorkspacePath(decoded.workspace_path).pipe(
      Effect.mapError((error) => unexpected("workspace_path", error.message)),
    )

    yield* ensureCanonical("name", name, decoded.name)
    yield* ensureCanonical("workspace_path", workspacePath, decoded.workspace_path)

    return { id: decoded.id, name, workspacePath, createdAt: decoded.created_at }
  })

const decodeRow = (row: unknown): Effect.Effect<Project, MappedSqlError> =>
  Effect.flatMap(decodeRowEffect(ProjectRow, row, "projects"), storedProject)

const duplicateId = (id: ProjectId): UniqueViolationError =>
  new UniqueViolationError({
    sqlState: "23505",
    message: `duplicate project id ${id}`,
    constraint: "projects_pkey",
  })

export class ProjectsRepository extends Context.Service<
  ProjectsRepository,
  {
    readonly insert: (
      project: Project,
    ) => Effect.Effect<void, MappedSqlError | ProjectWorkspacePathConflict>
    readonly findById: (id: ProjectId) => Effect.Effect<Option.Option<Project>, MappedSqlError>
    readonly list: Effect.Effect<ReadonlyArray<Project>, MappedSqlError>
    /** Idempotent for a well-formed UUID: deleting a missing project is not an
     *  error (a malformed id is still a `22P02` `UnexpectedSqlError`). */
    readonly delete: (id: ProjectId) => Effect.Effect<void, MappedSqlError>
  }
>()("worca-next/db/ProjectsRepository") {
  static readonly layer = Layer.effect(
    ProjectsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const insert = Effect.fn("ProjectsRepository.insert")((project: Project) =>
        sql`INSERT INTO projects ${sql.insert(insertRecord(project))}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
          Effect.catchIf(
            (error): error is UniqueViolationError =>
              error instanceof UniqueViolationError &&
              error.constraint === "projects_workspace_path_key",
            () =>
              Effect.fail(
                new ProjectWorkspacePathConflict({ workspacePath: project.workspacePath }),
              ),
          ),
        ),
      )

      const findById = Effect.fn("ProjectsRepository.findById")((id: ProjectId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM projects WHERE id = ${id}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap((rows) => {
            const row = rows[0]

            return row === undefined
              ? Effect.succeed(Option.none<Project>())
              : Effect.asSome(decodeRow(row))
          }),
        ),
      )

      const list =
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM projects ORDER BY projects.created_at DESC, id::text COLLATE "C" DESC`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(row))),
        )

      const remove = Effect.fn("ProjectsRepository.delete")((id: ProjectId) =>
        sql`DELETE FROM projects WHERE id = ${id}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),
      )

      return ProjectsRepository.of({ insert, findById, list, delete: remove })
    }),
  )

  /** In-memory implementation: no SQL at all, for HTTP and CLI tests. It mirrors
   *  the SQL ordering and PRIMARY-KEY uniqueness (duplicate id → the same
   *  `UniqueViolationError` as `projects_pkey`); the `workspace_path` UNIQUE
   *  constraint stays a database fact. */
  static readonly layerMemory = Layer.effect(
    ProjectsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, Project>())

      return ProjectsRepository.of({
        insert: (project) =>
          store.has(project.id)
            ? Effect.fail(duplicateId(project.id))
            : Effect.sync(() => void store.set(project.id, project)),
        findById: (id) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
        list: Effect.sync(() => [...store.values()].toSorted(newestFirst)),
        delete: (id) => Effect.sync(() => void store.delete(id)),
      })
    }),
  )
}
