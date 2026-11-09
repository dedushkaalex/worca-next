import { Schema } from "effect"
import { RunIdSchema } from "./run.ts"

/** The step lifecycle on the wire. Mirrors `pipeline_steps.state` (T2.4) plus
 *  the executor's `cancelled` (T5.5a migration); `skipped` means the graph chose
 *  not to run the node, retries bump `attempt` on the same row. */
export const STEP_STATES = Object.freeze([
  "pending",
  "running",
  "done",
  "failed",
  "skipped",
  "cancelled",
] as const)
export const StepStateSchema = Schema.Literals(STEP_STATES)
export type StepState = typeof StepStateSchema.Type

/** A step id is UUID-shaped (minted by the executor in T5.5c). */
export const StepIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u)),
  Schema.brand("StepId"),
)
export type StepId = typeof StepIdSchema.Type

/** The read-only step projection (T5.5a): internal lease fields never leave the
 *  server. `cycle` is the graph visit (0-based, T5.5a migration). */
export const StepDtoSchema = Schema.Struct({
  id: StepIdSchema,
  runId: RunIdSchema,
  nodeExecutionId: Schema.NonEmptyString,
  nodeId: Schema.NullOr(Schema.String),
  state: StepStateSchema,
  attempt: Schema.Int,
  cycle: Schema.Int,
  availableAt: Schema.DateTimeUtc,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
})
export type StepDto = typeof StepDtoSchema.Type
