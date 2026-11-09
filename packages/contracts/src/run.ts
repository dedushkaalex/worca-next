/* eslint-disable max-classes-per-file -- the run contracts (entity, not-found, stale-write, engine refusal) are one unit */
import { Schema } from "effect"
import { GuardrailsModeSchema } from "./guardrails.ts"
import { ProjectIdSchema } from "./project.ts"
import { WorkflowIdSchema } from "./workflow.ts"

/** Branded run id: a UUID string that cannot be confused with other strings. */
export const RunIdSchema = Schema.String.pipe(Schema.brand("RunId"))
export type RunId = typeof RunIdSchema.Type

/** The run lifecycle the product surfaces draw. The legacy `queued`/`running`
 *  rows are rewritten by migration 0002 (`queued` → `waiting`, `running` →
 *  `working`); the retired presentation-only `ready`/`stopped` words are derived
 *  by the UI from `done`/`failed`, never stored. See
 *  `docs/domain/run-lifecycle.md` for the transition matrix and invariants. */
export const RUN_STATUSES = Object.freeze([
  "waiting",
  "starting",
  "working",
  "needs-you",
  "paused",
  "interrupted",
  "done",
  "failed",
  "cancelled",
] as const)
export const RunStatusSchema = Schema.Literals(RUN_STATUSES)
export type RunStatus = typeof RunStatusSchema.Type

/** The events a run accepts (engine progress, person actions, outcomes). */
export const RUN_EVENTS = Object.freeze([
  "start",
  "progress",
  "ask",
  "answer",
  "pause",
  "resume",
  "interrupt",
  "finish",
  "fail",
  "cancel",
] as const)
export const RunEventSchema = Schema.Literals(RUN_EVENTS)
export type RunEvent = typeof RunEventSchema.Type

/** The engine pinned at create time (T5.5a exposes it additively). */
export const RunEngineNameSchema = Schema.Literals(["mock", "omp"])
export type RunEngineName = typeof RunEngineNameSchema.Type

/** The HTTP wire shape of a run: the domain entity is mapped to this DTO at the
 *  server edge, so persisted lifecycle bookends never leak storage concerns.
 *  The M2 fields are additive/optional: M1 clients keep working, and a
 *  prompt-only run simply has no workflow/project/snapshot. */
export const RunDtoSchema = Schema.Struct({
  id: RunIdSchema,
  prompt: Schema.NonEmptyString,
  status: RunStatusSchema,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  startedAt: Schema.optional(Schema.DateTimeUtc),
  finishedAt: Schema.optional(Schema.DateTimeUtc),
  /** The guardrail set chosen at create time (T5.3). Omitted when the run was
   *  created without it or after a server restart lost the in-memory record. */
  guardrails: Schema.optional(GuardrailsModeSchema),
  /** Present when the run was created from a workflow (frozen plan). */
  workflowId: Schema.optional(WorkflowIdSchema),
  projectId: Schema.optional(ProjectIdSchema),
  /** `sha256` of the canonical frozen graph JSON (present with workflowId). */
  graphSnapshotHash: Schema.optional(Schema.String),
  engine: Schema.optional(RunEngineNameSchema),
})
export type RunDto = typeof RunDtoSchema.Type

export const CreateRunInputSchema = Schema.Struct({
  prompt: Schema.NonEmptyString,
  mock: Schema.optional(Schema.Boolean),
  /** M2: run the workflow's frozen graph (T5.5a freezes snapshot + hash). */
  workflowId: Schema.optional(WorkflowIdSchema),
  /** M2: project context for a prompt-only run (worktree/base later). */
  projectId: Schema.optional(ProjectIdSchema),
  /** T5.3 per-run guardrail set; absent means the server default
   *  (`WORCA_OMP_GUARDRAILS` or `normal`). */
  guardrails: Schema.optional(GuardrailsModeSchema),
})
export type CreateRunInput = typeof CreateRunInputSchema.Type

export const HealthSchema = Schema.Struct({
  ok: Schema.Literal(true),
  service: Schema.String,
})
export type Health = typeof HealthSchema.Type

/** A run id that does not exist: mapped to 404 at the API edge. */
export class RunNotFound extends Schema.TaggedError<
  RunNotFound,
  { readonly brand: unique symbol }
>()("RunNotFound", {
  id: RunIdSchema,
}) {}

/** The compare-and-set lost: another writer changed the run first (API 409). */
export class RunStaleWrite extends Schema.TaggedError<
  RunStaleWrite,
  { readonly brand: unique symbol }
>()("RunStaleWrite", {
  id: RunIdSchema,
}) {}

/** The real engine cannot run right now (doctor failed): the API answers 422
 *  with the actionable operator reason. */
/** The isolated worktree/copy for a run could not be prepared (T5.6): the API
 *  answers 422 and nothing is persisted. */
export class RunWorktreeFailed extends Schema.TaggedError<
  RunWorktreeFailed,
  { readonly brand: unique symbol }
>()("RunWorktreeFailed", {
  reason: Schema.String,
}) {}

export class RunEngineUnavailable extends Schema.TaggedError<
  RunEngineUnavailable,
  { readonly brand: unique symbol }
>()("RunEngineUnavailable", {
  reason: Schema.String,
}) {}
