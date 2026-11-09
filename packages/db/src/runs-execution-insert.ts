import type { ProjectId, WorkflowId } from "@worca-next/contracts"
import type { Run } from "@worca-next/domain"
import { DateTime, Effect } from "effect"
import type { SqlClient } from "effect/sql"
import { mapSqlError, type MappedSqlError } from "./rows.ts"

type IsoOrNull = (value: DateTime.Utc | undefined) => string | null

const isoOrNull: IsoOrNull = (value) => (value === undefined ? null : DateTime.formatIso(value))

export interface ExecutionInsertInput {
  readonly run: Run
  readonly engine: string | undefined
  readonly graphSnapshotHash: string | undefined
  readonly workflowId?: WorkflowId | undefined
  readonly projectId?: ProjectId | undefined
  readonly graphSnapshot?: unknown
  readonly workdirPath?: string | undefined
}

/** The ONE insert that writes a run together with its execution/activation
 *  columns. JSONB is bound as canonical JSON TEXT + an explicit cast: the pg
 *  driver cannot infer a type for an object parameter (T2.7 dual-db finding). */
export const insertExecutionFor =
  (sql: SqlClient.SqlClient) =>
  (input: ExecutionInsertInput): Effect.Effect<void, MappedSqlError> =>
    sql`INSERT INTO runs (
          id, prompt, status, created_at, started_at, finished_at, updated_at,
          engine, graph_snapshot_hash, heartbeat_at,
          workflow_id, project_id, graph_snapshot, workdir_path
        ) VALUES (
          ${input.run.id}, ${input.run.prompt}, ${input.run.status},
          ${DateTime.formatIso(input.run.createdAt)},
          ${isoOrNull(input.run.startedAt)}, ${isoOrNull(input.run.finishedAt)},
          ${DateTime.formatIso(input.run.updatedAt)},
          ${input.engine ?? null}, ${input.graphSnapshotHash ?? null},
          ${DateTime.formatIso(input.run.updatedAt)},
          ${input.workflowId ?? null}, ${input.projectId ?? null},
          ${input.graphSnapshot === undefined ? null : JSON.stringify(input.graphSnapshot)}::jsonb,
          ${input.workdirPath ?? null}
        )`.pipe(Effect.asVoid, Effect.mapError(mapSqlError))
