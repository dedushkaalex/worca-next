/* eslint-disable max-classes-per-file -- the module owns the lifecycle row and the activation row */
import { ProjectIdSchema, RunStatusSchema, WorkflowIdSchema } from "@worca-next/contracts"
import { Schema } from "effect"

/** The ONE source of the `runs` column set and order: the row schema below and
 *  the repository's SELECT/INSERT column lists both derive from it. */
export const RUN_FIELDS = {
  id: Schema.String,
  prompt: Schema.NonEmptyString,
  status: RunStatusSchema,
  created_at: Schema.DateTimeUtcFromString,
  started_at: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  finished_at: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  updated_at: Schema.DateTimeUtcFromString,
} as const

/** The timestamp columns of the row schema: explicit, so a non-timestamp `*_at`
 *  field or a timestamp without the suffix cannot be misprojected; `satisfies`
 *  keeps every entry a real `RUN_FIELDS` key. */
export const RUN_TIMESTAMP_COLUMNS = [
  "created_at",
  "started_at",
  "finished_at",
  "updated_at",
] as const satisfies readonly (keyof typeof RUN_FIELDS)[]

/** One `runs` row as it leaves SQL: timestamps arrive as ISO strings. */
export class RunRow extends Schema.Class<RunRow, { readonly brand: unique symbol }>("RunRow")(
  RUN_FIELDS,
) {}

/** M2 activation metadata of a run (T5.5a): the frozen workflow provenance. It
 *  is read separately from the lifecycle row so the domain `Run` stays
 *  storage-agnostic; nullable for prompt-only/M1 runs. */
export const RUN_ACTIVATION_FIELDS = {
  workflow_id: Schema.NullOr(WorkflowIdSchema),
  project_id: Schema.NullOr(ProjectIdSchema),
  graph_snapshot_hash: Schema.NullOr(Schema.String),
  engine: Schema.NullOr(Schema.String),
  workdir_path: Schema.NullOr(Schema.String),
} as const

export class RunActivationRow extends Schema.Class<
  RunActivationRow,
  { readonly brand: unique symbol }
>("RunActivationRow")(RUN_ACTIVATION_FIELDS) {}

export interface RunActivation {
  readonly workflowId?: typeof WorkflowIdSchema.Type
  readonly projectId?: typeof ProjectIdSchema.Type
  readonly graphSnapshotHash?: string
  readonly engine?: string
  readonly workdirPath?: string
}
