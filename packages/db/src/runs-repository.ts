import { RunIdSchema, type RunId } from "@worca-next/contracts"
import { Run } from "@worca-next/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { columnList, mapSqlError, quoteIdentifier, type MappedSqlError } from "./rows.ts"
import { RUN_FIELDS, RUN_TIMESTAMP_COLUMNS, RunRow } from "./runs-row.ts"

/** One ISO projection per timestamp column; `to_char(NULL)` stays NULL. */
const isoProjection = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${column}`

const TIMESTAMP_COLUMNS: ReadonlySet<string> = new Set(RUN_TIMESTAMP_COLUMNS)

const renderColumn = (column: string): string =>
  TIMESTAMP_COLUMNS.has(column) ? isoProjection(column) : quoteIdentifier(column)

/** Both lists derive from `RUN_FIELDS`, so they cannot drift from the row schema. */
const SELECT_COLUMNS = columnList(RUN_FIELDS, renderColumn)

/** Newest-first with `id DESC` as the stable tie-break. The id comparison is
 *  code-unit (`<`), matching the SQL `id COLLATE "C" DESC` so both
 *  implementations order ids identically regardless of host/DB locale. */
const newestFirst = (left: Run, right: Run): number => {
  const delta = DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt)

  if (delta !== 0) {
    return delta
  }

  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}

const isoOrNull = (value: DateTime.Utc | undefined): string | null =>
  value === undefined ? null : DateTime.formatIso(value)

type RunColumn = keyof typeof RUN_FIELDS

const isRunColumn = (value: string): value is RunColumn => value in RUN_FIELDS

/** One bound value per row-schema column; the exhaustive switch means a new
 *  `RUN_FIELDS` entry fails typecheck until its value mapping exists, and
 *  `sql.insert` derives INSERT columns + placeholders from the same record. */
const valueOf = (column: RunColumn, run: Run): unknown => {
  switch (column) {
    case "id":
      return run.id
    case "prompt":
      return run.prompt
    case "status":
      return run.status
    case "created_at":
      return DateTime.formatIso(run.createdAt)
    case "started_at":
      return isoOrNull(run.startedAt)
    case "finished_at":
      return isoOrNull(run.finishedAt)
    case "updated_at":
      return DateTime.formatIso(run.updatedAt)
    default: {
      const exhausted: never = column

      return exhausted
    }
  }
}

const insertRecord = (run: Run): Record<string, unknown> => {
  const record: Record<string, unknown> = {}

  for (const column of Object.keys(RUN_FIELDS)) {
    if (isRunColumn(column)) {
      record[column] = valueOf(column, run)
    }
  }

  return record
}

const decodeRow = (row: unknown): Run => {
  const decoded = Schema.decodeUnknownSync(RunRow)(row)

  return new Run({
    id: Schema.decodeSync(RunIdSchema)(decoded.id),
    prompt: decoded.prompt,
    status: decoded.status,
    createdAt: decoded.created_at,
    updatedAt: decoded.updated_at,
    ...(decoded.started_at === undefined || decoded.started_at === null
      ? {}
      : { startedAt: decoded.started_at }),
    ...(decoded.finished_at === undefined || decoded.finished_at === null
      ? {}
      : { finishedAt: decoded.finished_at }),
  })
}

export class RunsRepository extends Context.Service<
  RunsRepository,
  {
    readonly insert: (run: Run) => Effect.Effect<void, MappedSqlError>
    readonly findById: (id: RunId) => Effect.Effect<Option.Option<Run>, MappedSqlError>
    readonly list: Effect.Effect<ReadonlyArray<Run>, MappedSqlError>
    /** Persist a transitioned run (status/bookends/updatedAt). The id is the
     *  WHERE key, so it is excluded from the SET list. */
    readonly update: (run: Run) => Effect.Effect<void, MappedSqlError>
  }
>()("worca-next/db/RunsRepository") {
  static readonly layer = Layer.effect(
    RunsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const insert = Effect.fn("RunsRepository.insert")((run: Run) =>
        sql`INSERT INTO runs ${sql.insert(insertRecord(run))}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),
      )

      const findById = Effect.fn("RunsRepository.findById")((id: RunId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM runs WHERE id = ${id}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), decodeRow)),
        ),
      )

      const list =
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM runs ORDER BY created_at DESC, id COLLATE "C" DESC`.pipe(
          Effect.mapError(mapSqlError),
          Effect.map((rows) => rows.map((row) => decodeRow(row))),
        )

      const update = Effect.fn("RunsRepository.update")((run: Run) =>
        sql`UPDATE runs SET ${sql.update(insertRecord(run), ["id"])} WHERE id = ${run.id}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),
      )

      return RunsRepository.of({ insert, findById, list, update })
    }),
  )

  /** In-memory implementation: no SQL at all, for HTTP and CLI tests. */
  static readonly layerMemory = Layer.effect(
    RunsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, Run>())

      return RunsRepository.of({
        insert: (run) => Effect.sync(() => void store.set(run.id, run)),
        findById: (id) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
        list: Effect.sync(() => [...store.values()].toSorted(newestFirst)),
        update: (run) => Effect.sync(() => void store.set(run.id, run)),
      })
    }),
  )
}
