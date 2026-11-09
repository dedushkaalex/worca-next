import { PROJECT_ID_RE, RunIdSchema, type RunId } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { insertRecordOf } from "./rows.ts"

/** The step lifecycle vocabulary stored in `pipeline_steps.state`. `skipped`
 *  means the graph decided not to run the node; retries are `attempt` bumps on
 *  the same row (the run step is not re-created). */
export const STEP_STATES = ["pending", "running", "done", "failed", "skipped", "cancelled"] as const
export const StepStateSchema = Schema.Literals(STEP_STATES)
export type StepState = typeof StepStateSchema.Type

/** A step id is UUID-shaped (like project/workflow ids). */
export const StepIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PROJECT_ID_RE)),
  Schema.brand("StepId"),
)
export type StepId = typeof StepIdSchema.Type

/** The ONE source of the `pipeline_steps` column set and order: the row schema
 *  and the repository's SELECT/INSERT column lists both derive from it. */
export const STEP_FIELDS = {
  id: StepIdSchema,
  run_id: RunIdSchema,
  node_execution_id: Schema.NonEmptyString,
  node_id: Schema.NullOr(Schema.String),
  state: StepStateSchema,
  attempt: Schema.Int,
  cycle: Schema.Int,
  available_at: Schema.DateTimeUtcFromString,
  lease_owner: Schema.NullOr(Schema.String),
  lease_until: Schema.NullOr(Schema.DateTimeUtcFromString),
  created_at: Schema.DateTimeUtcFromString,
  updated_at: Schema.DateTimeUtcFromString,
} as const

/** Explicit timestamp columns (`satisfies` keeps every entry a real field key). */
export const STEP_TIMESTAMP_COLUMNS = [
  "available_at",
  "lease_until",
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof typeof STEP_FIELDS)[]

/** One `pipeline_steps` row as it leaves SQL. */
export class StepRow extends Schema.Class<StepRow, { readonly brand: unique symbol }>("StepRow")(
  STEP_FIELDS,
) {}

/** The domain-facing step: `run_id` stays the run's TEXT id (same key space),
 *  timestamps are `DateTime.Utc`, nullable lease/node fields are explicit. */
export interface PipelineStep {
  readonly id: StepId
  readonly runId: RunId
  readonly nodeExecutionId: string
  readonly nodeId: string | null
  readonly state: StepState
  readonly attempt: number
  readonly cycle: number
  readonly availableAt: DateTime.Utc
  readonly leaseOwner: string | null
  readonly leaseUntil: DateTime.Utc | null
  readonly createdAt: DateTime.Utc
  readonly updatedAt: DateTime.Utc
}

/** What a caller writes: the executor (T5.2) creates steps as `pending` with the
 *  injected clock; leases start null and are T5.1b-2's recovery concern. */
export interface StepDraft {
  readonly id: StepId
  readonly runId: RunId
  readonly nodeExecutionId: string
  readonly nodeId: string | null
  readonly state: StepState
  readonly attempt: number
  readonly cycle?: number
  readonly availableAt: DateTime.Utc
  readonly createdAt: DateTime.Utc
  readonly updatedAt: DateTime.Utc
}

type StepColumn = keyof typeof STEP_FIELDS

const isStepColumn = (value: string): value is StepColumn => value in STEP_FIELDS

const valuesOf = (draft: StepDraft): Record<StepColumn, unknown> => ({
  id: draft.id,
  run_id: draft.runId,
  node_execution_id: draft.nodeExecutionId,
  node_id: draft.nodeId,
  state: draft.state,
  attempt: draft.attempt,
  cycle: draft.cycle ?? 0,
  available_at: DateTime.formatIso(draft.availableAt),
  lease_owner: null,
  lease_until: null,
  created_at: DateTime.formatIso(draft.createdAt),
  updated_at: DateTime.formatIso(draft.updatedAt),
})

/** One bound value per row-schema column; `sql.insert` derives the column list
 *  and placeholders from this record, so schema and statement cannot drift. */
export const insertStepRecord = (draft: StepDraft): Record<string, unknown> => {
  const values = valuesOf(draft)

  return insertRecordOf(STEP_FIELDS, (column) =>
    isStepColumn(column) ? values[column] : undefined,
  )
}

/** Execution order: creation order with a stable uuid tie-break. */
export const oldestFirst = (left: PipelineStep, right: PipelineStep): number => {
  const delta = DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt)

  if (delta !== 0) {
    return delta
  }

  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}
