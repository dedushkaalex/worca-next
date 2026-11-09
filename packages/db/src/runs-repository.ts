import {
  RunIdSchema,
  type ProjectId,
  type RunId,
  type RunStatus,
  type WorkflowId,
} from "@worca-next/contracts"
import { Run } from "@worca-next/domain"
import { Context, DateTime, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import {
  decodeRowEffect,
  insertRecordOf,
  mapSqlError,
  selectColumnsOf,
  type MappedSqlError,
} from "./rows.ts"
import { RUN_FIELDS, RUN_TIMESTAMP_COLUMNS, RunRow, type RunActivation } from "./runs-row.ts"
import {
  activationOfFor,
  listActivationsFor,
  snapshotOfFor,
  type RunSnapshot,
} from "./runs-activation.ts"
import { insertExecutionFor } from "./runs-execution-insert.ts"

/** Both lists derive from `RUN_FIELDS`, so they cannot drift from the row schema. */
const SELECT_COLUMNS = selectColumnsOf(RUN_FIELDS, new Set(RUN_TIMESTAMP_COLUMNS))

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

const insertRecord = (run: Run): Record<string, unknown> =>
  insertRecordOf(RUN_FIELDS, (column) => (isRunColumn(column) ? valueOf(column, run) : undefined))

const rowEngine = (row: { readonly engine?: unknown } | undefined): Option.Option<string> => {
  const engine = row?.engine

  return typeof engine === "string" ? Option.some(engine) : Option.none()
}

const decodeRows = (
  rows: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<Run>, MappedSqlError> => Effect.forEach(rows, decodeRow)

/** Non-throwing decode: a shape-violating row is a mapped error, not a defect. */
const decodeRow = (row: unknown): Effect.Effect<Run, MappedSqlError> =>
  Effect.flatMap(decodeRowEffect(RunRow, row, "runs"), (decoded) =>
    Effect.map(
      decodeRowEffect(RunIdSchema, decoded.id, "runs.id"),
      (id) =>
        new Run({
          id,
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
        }),
    ),
  )

const memorySnapshotOf = (input: {
  readonly graphSnapshot?: unknown
  readonly workdirPath?: string | undefined
  readonly workflowId?: WorkflowId | undefined
  readonly projectId?: ProjectId | undefined
  readonly engine?: string | undefined
}): RunSnapshot => ({
  ...(input.graphSnapshot === undefined ? {} : { graphSnapshot: input.graphSnapshot }),
  ...(input.workdirPath === undefined ? {} : { workdirPath: input.workdirPath }),
  ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
  ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
  ...(input.engine === undefined ? {} : { engine: input.engine }),
})

export class RunsRepository extends Context.Service<
  RunsRepository,
  {
    readonly insert: (run: Run) => Effect.Effect<void, MappedSqlError>
    readonly findById: (id: RunId) => Effect.Effect<Option.Option<Run>, MappedSqlError>
    readonly list: Effect.Effect<ReadonlyArray<Run>, MappedSqlError>
    /** Compare-and-set persist of a transitioned run: the row must still carry
     *  the observed status AND `updatedAt`, otherwise nothing is written and
     *  `false` is returned (a concurrent writer won). `updatedAt` alone is not a
     *  version — the lifecycle allows two transitions in the same millisecond,
     *  which would leave `updated_at` unchanged. The id is the WHERE key, so it
     *  is excluded from the SET list. */
    readonly update: (
      run: Run,
      expected: { readonly status: RunStatus; readonly updatedAt: DateTime.Utc },
    ) => Effect.Effect<boolean, MappedSqlError>
    /** Insert a run with its execution bookkeeping (engine pin, frozen graph
     *  hash) — the outbox transaction uses this on the run side. */
    readonly insertExecution: (input: {
      readonly run: Run
      readonly engine: string | undefined
      readonly graphSnapshotHash: string | undefined
      readonly workflowId?: WorkflowId | undefined
      readonly projectId?: ProjectId | undefined
      /** Canonical GraphTemplate JSON to freeze; already validated. */
      readonly graphSnapshot?: unknown
      /** The isolated worktree/copy path (T5.6); DB-internal. */
      readonly workdirPath?: string | undefined
    }) => Effect.Effect<void, MappedSqlError>
    /** The M2 activation metadata of one run (workflow/project/hash/engine). */
    readonly activationOf: (
      id: RunId,
    ) => Effect.Effect<Option.Option<RunActivation>, MappedSqlError>
    readonly listActivations: Effect.Effect<ReadonlyMap<RunId, RunActivation>, MappedSqlError>
    /** Frozen graph snapshot + cwd/provenance for the executor (T5.5c). */
    readonly snapshotOf: (id: RunId) => Effect.Effect<Option.Option<RunSnapshot>, MappedSqlError>
    /** The engine pinned at create time (`mock` in T5.1b-1), if any. */
    readonly engineOf: (id: RunId) => Effect.Effect<Option.Option<string>, MappedSqlError>
    /** Active runs whose heartbeat is older than `before` (recovery scan). */
    readonly listStaleActive: (
      statuses: ReadonlyArray<RunStatus>,
      before: DateTime.Utc,
    ) => Effect.Effect<ReadonlyArray<Run>, MappedSqlError>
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
          Effect.flatMap((rows) => {
            const row = rows[0]

            return row === undefined
              ? Effect.succeed(Option.none<Run>())
              : Effect.asSome(decodeRow(row))
          }),
        ),
      )

      const list =
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM runs ORDER BY created_at DESC, id COLLATE "C" DESC`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(row))),
        )

      const update = Effect.fn("RunsRepository.update")(
        (run: Run, expected: { readonly status: RunStatus; readonly updatedAt: DateTime.Utc }) =>
          sql`UPDATE runs SET ${sql.update(insertRecord(run), ["id"])},
                  heartbeat_at = ${DateTime.formatIso(run.updatedAt)}
              WHERE id = ${run.id}
                AND status = ${expected.status}
                AND updated_at = ${DateTime.formatIso(expected.updatedAt)}
              RETURNING id`.pipe(
            Effect.mapError(mapSqlError),
            Effect.map((rows) => rows.length === 1),
          ),
      )

      const engineOf = Effect.fn("RunsRepository.engineOf")((id: RunId) =>
        sql`SELECT engine FROM runs WHERE id = ${id}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.map((rows) => rowEngine(rows[0])),
        ),
      )

      const listStaleActive = Effect.fn("RunsRepository.listStaleActive")(
        (statuses: ReadonlyArray<RunStatus>, before: DateTime.Utc) =>
          sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM runs
            WHERE ${sql.in("status", [...statuses])}
              AND COALESCE(heartbeat_at, updated_at) < ${DateTime.formatIso(before)}`.pipe(
            Effect.mapError(mapSqlError),
            Effect.flatMap(decodeRows),
          ),
      )

      return RunsRepository.of({
        insert,
        findById,
        list,
        update,
        insertExecution: insertExecutionFor(sql),
        activationOf: activationOfFor(sql),
        listActivations: listActivationsFor(sql),
        snapshotOf: snapshotOfFor(sql),
        engineOf,
        listStaleActive,
      })
    }),
  )

  /** In-memory implementation: no SQL at all, for HTTP and CLI tests. */
  static readonly layerMemory = Layer.effect(
    RunsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, Run>())
      const engines = yield* Effect.sync(() => new Map<string, string>())
      const heartbeats = yield* Effect.sync(() => new Map<string, number>())
      const activations = yield* Effect.sync(() => new Map<RunId, RunActivation>())
      const snapshots = yield* Effect.sync(() => new Map<RunId, RunSnapshot>())

      return RunsRepository.of({
        insertExecution: (input) =>
          Effect.sync(() => {
            store.set(input.run.id, input.run)
            heartbeats.set(input.run.id, DateTime.toEpochMillis(input.run.updatedAt))

            if (input.engine !== undefined) {
              engines.set(input.run.id, input.engine)
            }

            snapshots.set(input.run.id, memorySnapshotOf(input))

            activations.set(input.run.id, {
              ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
              ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
              ...(input.graphSnapshotHash === undefined
                ? {}
                : { graphSnapshotHash: input.graphSnapshotHash }),
              ...(input.engine === undefined ? {} : { engine: input.engine }),
              ...(input.workdirPath === undefined ? {} : { workdirPath: input.workdirPath }),
            })
          }),
        engineOf: (id) => Effect.sync(() => Option.fromUndefinedOr(engines.get(id))),
        activationOf: (id) => Effect.sync(() => Option.fromUndefinedOr(activations.get(id))),
        listActivations: Effect.sync(() => new Map(activations)),
        snapshotOf: (id) => Effect.sync(() => Option.fromUndefinedOr(snapshots.get(id))),
        listStaleActive: (statuses, before) =>
          Effect.sync(() =>
            [...store.values()].filter((run) => {
              const active = statuses.includes(run.status)
              const heartbeat = heartbeats.get(run.id) ?? DateTime.toEpochMillis(run.updatedAt)

              return active && heartbeat < DateTime.toEpochMillis(before)
            }),
          ),
        insert: (run) => Effect.sync(() => void store.set(run.id, run)),
        findById: (id) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
        list: Effect.sync(() => [...store.values()].toSorted(newestFirst)),
        update: (run, expected) =>
          Effect.sync(() => {
            const current = store.get(run.id)

            if (
              current === undefined ||
              current.status !== expected.status ||
              DateTime.toEpochMillis(current.updatedAt) !==
                DateTime.toEpochMillis(expected.updatedAt)
            ) {
              return false
            }

            store.set(run.id, run)
            heartbeats.set(run.id, DateTime.toEpochMillis(run.updatedAt))

            return true
          }),
      })
    }),
  )
}
