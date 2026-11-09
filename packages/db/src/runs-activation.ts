import { RunIdSchema, type RunId } from "@worca-next/contracts"
import { Effect, Option, Schema } from "effect"
import type { SqlClient } from "effect/sql"
import { decodeRowEffect, mapSqlError, selectColumnsOf, type MappedSqlError } from "./rows.ts"
import { RUN_ACTIVATION_FIELDS, RunActivationRow, type RunActivation } from "./runs-row.ts"

const ACTIVATION_COLUMNS = selectColumnsOf(RUN_ACTIVATION_FIELDS, new Set())

const SnapshotRow = Schema.Struct({
  graph_snapshot: Schema.NullOr(Schema.Unknown),
  workdir_path: Schema.NullOr(Schema.String),
  project_id: Schema.NullOr(Schema.String),
  workflow_id: Schema.NullOr(Schema.String),
  engine: Schema.NullOr(Schema.String),
})

/** The executor-facing view of a run: the frozen graph plus the cwd/provenance
 *  the runner needs (T5.5c). `graph_snapshot` is raw JSONB; the executor
 *  decodes it with the contract. Null for prompt-only/M1 runs. */
export interface RunSnapshot {
  readonly graphSnapshot?: unknown
  readonly workdirPath?: string
  readonly projectId?: string
  readonly workflowId?: string
  readonly engine?: string
}

export const snapshotOfFor =
  (sql: SqlClient.SqlClient) =>
  (id: RunId): Effect.Effect<Option.Option<RunSnapshot>, MappedSqlError> =>
    sql`SELECT graph_snapshot, workdir_path, project_id, workflow_id, engine
        FROM runs WHERE id = ${id}`.pipe(
      Effect.mapError(mapSqlError),
      Effect.flatMap((rows) => {
        const row = rows[0]

        if (row === undefined) {
          return Effect.succeed(Option.none<RunSnapshot>())
        }

        return Effect.map(decodeRowEffect(SnapshotRow, row, "runs.snapshot"), (decoded) => {
          const snapshot: RunSnapshot = {
            ...(decoded.graph_snapshot === null || decoded.graph_snapshot === undefined
              ? {}
              : { graphSnapshot: decoded.graph_snapshot }),
            ...(decoded.workdir_path === null ? {} : { workdirPath: decoded.workdir_path }),
            ...(decoded.project_id === null ? {} : { projectId: decoded.project_id }),
            ...(decoded.workflow_id === null ? {} : { workflowId: decoded.workflow_id }),
            ...(decoded.engine === null ? {} : { engine: decoded.engine }),
          }

          return Option.some(snapshot)
        })
      }),
    )

/** One activation row → the wire-facing metadata; a shape violation is a mapped
 *  `UnexpectedSqlError`, never a defect. */
const decodeActivation = (row: unknown): Effect.Effect<RunActivation, MappedSqlError> =>
  Effect.map(decodeRowEffect(RunActivationRow, row, "runs.activation"), (decoded) => ({
    ...(decoded.workflow_id === null ? {} : { workflowId: decoded.workflow_id }),
    ...(decoded.project_id === null ? {} : { projectId: decoded.project_id }),
    ...(decoded.graph_snapshot_hash === null
      ? {}
      : { graphSnapshotHash: decoded.graph_snapshot_hash }),
    ...(decoded.engine === null ? {} : { engine: decoded.engine }),
    ...(decoded.workdir_path === null ? {} : { workdirPath: decoded.workdir_path }),
  }))

const activationPair = (row: Readonly<Record<string, unknown>>) =>
  Effect.map(
    decodeActivation(row),
    (activation) => [Schema.decodeSync(RunIdSchema)(String(row["id"])), activation] as const,
  )

export const activationOfFor =
  (sql: SqlClient.SqlClient) =>
  (id: RunId): Effect.Effect<Option.Option<RunActivation>, MappedSqlError> =>
    sql`SELECT ${sql.unsafe(ACTIVATION_COLUMNS)} FROM runs WHERE id = ${id}`.pipe(
      Effect.mapError(mapSqlError),
      Effect.flatMap((rows) => {
        const row = rows[0]

        return row === undefined
          ? Effect.succeed(Option.none<RunActivation>())
          : Effect.asSome(decodeActivation(row))
      }),
    )

export const listActivationsFor = (
  sql: SqlClient.SqlClient,
): Effect.Effect<ReadonlyMap<RunId, RunActivation>, MappedSqlError> =>
  sql`SELECT id, ${sql.unsafe(ACTIVATION_COLUMNS)} FROM runs`.pipe(
    Effect.mapError(mapSqlError),
    Effect.flatMap((rows) => Effect.forEach(rows, activationPair)),
    Effect.map((pairs) => new Map(pairs)),
  )
