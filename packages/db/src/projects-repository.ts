import type { ProjectId } from "@worca-next/contracts"
import type { Project } from "@worca-next/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  columnList,
  mapSqlError,
  quoteIdentifier,
  UnexpectedSqlError,
  type MappedSqlError,
} from "./rows.ts"
import { PROJECT_FIELDS, PROJECT_TIMESTAMP_COLUMNS, ProjectRow } from "./projects-row.ts"

/** One ISO projection per timestamp column; `to_char(NULL)` stays NULL. */
const isoProjection = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${column}`

const TIMESTAMP_COLUMNS: ReadonlySet<string> = new Set(PROJECT_TIMESTAMP_COLUMNS)

const renderColumn = (column: string): string =>
  TIMESTAMP_COLUMNS.has(column) ? isoProjection(column) : quoteIdentifier(column)

/** Both lists derive from `PROJECT_FIELDS`, so they cannot drift from the row schema. */
const SELECT_COLUMNS = columnList(PROJECT_FIELDS, renderColumn)

/** Newest-first with `id DESC` as the stable tie-break. The id comparison is
 *  code-unit (`<`), matching the SQL `id DESC` for canonical lowercase UUIDs, so
 *  both implementations order ids identically regardless of host/DB locale. */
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

const insertRecord = (project: Project): Record<string, unknown> => {
  const record: Record<string, unknown> = {}

  for (const column of Object.keys(PROJECT_FIELDS)) {
    if (isProjectColumn(column)) {
      record[column] = valueOf(column, project)
    }
  }

  return record
}

/** Project a decoded row onto the domain entity. The branded id is validated by
 *  the row schema itself (`ProjectIdSchema`), so this stays total and cannot die. */
const toProject = (decoded: ProjectRow): Project => ({
  id: decoded.id,
  name: decoded.name,
  workspacePath: decoded.workspace_path,
  createdAt: decoded.created_at,
})

/** Decode through the non-throwing path: a row that violates the shape (only
 *  possible for out-of-band writes, since the DB enforces types/NOT NULL)
 *  becomes a mapped `UnexpectedSqlError` instead of a fiber defect that would
 *  abort the whole list. */
const decodeRow = (row: unknown): Effect.Effect<Project, UnexpectedSqlError> =>
  Schema.decodeUnknownEffect(ProjectRow)(row).pipe(
    Effect.mapError(
      (error) =>
        new UnexpectedSqlError({ message: `projects row did not decode: ${error.message}` }),
    ),
    Effect.map(toProject),
  )

const optionOfRows = (
  rows: readonly unknown[],
): Effect.Effect<Option.Option<Project>, MappedSqlError> => {
  const row = rows[0]

  return row === undefined ? Effect.succeed(Option.none<Project>()) : Effect.asSome(decodeRow(row))
}

export class ProjectsRepository extends Context.Service<
  ProjectsRepository,
  {
    readonly insert: (project: Project) => Effect.Effect<void, MappedSqlError>
    readonly findById: (id: ProjectId) => Effect.Effect<Option.Option<Project>, MappedSqlError>
    readonly list: Effect.Effect<ReadonlyArray<Project>, MappedSqlError>
    /** Idempotent: deleting a missing project is not an error. */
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
        ),
      )

      const findById = Effect.fn("ProjectsRepository.findById")((id: ProjectId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM projects WHERE id = ${id}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap(optionOfRows),
        ),
      )

      const list =
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM projects ORDER BY created_at DESC, id DESC`.pipe(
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
   *  the SQL ordering contract; the UNIQUE constraint is a database fact (the
   *  runs memory layer makes the same trade-off). */
  static readonly layerMemory = Layer.effect(
    ProjectsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, Project>())

      return ProjectsRepository.of({
        insert: (project) => Effect.sync(() => void store.set(project.id, project)),
        findById: (id) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
        list: Effect.sync(() => [...store.values()].toSorted(newestFirst)),
        delete: (id) => Effect.sync(() => void store.delete(id)),
      })
    }),
  )
}
