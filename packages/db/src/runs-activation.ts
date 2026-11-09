import { ProjectIdSchema, RunIdSchema, WorkflowIdSchema, type RunId } from "@worca-next/contracts"
import { Effect, Option, Schema } from "effect"
import type { SqlClient } from "effect/sql"
import { decodeRowEffect, mapSqlError, selectColumnsOf, type MappedSqlError } from "./rows.ts"
import { RUN_ACTIVATION_FIELDS, RunActivationRow, type RunActivation } from "./runs-row.ts"

const ACTIVATION_COLUMNS = selectColumnsOf(RUN_ACTIVATION_FIELDS, new Set())

/** One activation row → the wire-facing metadata; a shape violation is a mapped
 *  `UnexpectedSqlError`, never a defect. */
const decodeActivation = (row: unknown): Effect.Effect<RunActivation, MappedSqlError> =>
  Effect.map(decodeRowEffect(RunActivationRow, row, "runs.activation"), (decoded) => ({
    ...(decoded.workflow_id === null
      ? {}
      : { workflowId: Schema.decodeSync(WorkflowIdSchema)(decoded.workflow_id) }),
    ...(decoded.project_id === null
      ? {}
      : { projectId: Schema.decodeSync(ProjectIdSchema)(decoded.project_id) }),
    ...(decoded.graph_snapshot_hash === null
      ? {}
      : { graphSnapshotHash: decoded.graph_snapshot_hash }),
    ...(decoded.engine === null ? {} : { engine: decoded.engine }),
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
