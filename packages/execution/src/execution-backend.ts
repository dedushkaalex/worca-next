/* eslint-disable max-classes-per-file -- the port and its typed failure are one unit */
import { RunIdSchema } from "@worca-next/contracts"
import { Context, Schema, type Effect } from "effect"

export const EXECUTION_SIGNALS = Object.freeze(["cancel"] as const)
export type ExecutionSignal = (typeof EXECUTION_SIGNALS)[number]

export const EXECUTION_ERROR_REASONS = Object.freeze([
  "unsupported-engine",
  "run-not-found",
  "engine-failed",
  "signal-unsupported",
  "stale-run",
] as const)
export type ExecutionErrorReason = (typeof EXECUTION_ERROR_REASONS)[number]

/** Backend-neutral execution failure; never leaks Fiber/Stream/payloads. */
export class ExecutionError extends Schema.TaggedError<
  ExecutionError,
  { readonly brand: unique symbol }
>()("ExecutionError", {
  runId: RunIdSchema,
  reason: Schema.Literals(EXECUTION_ERROR_REASONS),
  message: Schema.optional(Schema.String),
}) {}

/** The execution seam (ADR 0002 addendum §10): `start`/`signal`/`cancel` for one
 *  run, idempotent by run id, single backend pinned per run. Implementations are
 *  responsible for their own Effect runtime/Layers/Streams; callers never
 *  receive a Fiber or Stream.
 *
 *  - `start`: at-least-once attempt; running/finished runs are a no-op; a run
 *    with no available engine fails `unsupported-engine`;
 *  - `signal`: only `cancel` is implemented in M1; unknown signals fail
 *    `signal-unsupported`;
 *  - `cancel`: idempotent, safe for unknown/finished runs. */
export class ExecutionBackend extends Context.Service<
  ExecutionBackend,
  {
    readonly start: (runId: typeof RunIdSchema.Type) => Effect.Effect<void, ExecutionError>
    readonly signal: (
      runId: typeof RunIdSchema.Type,
      signal: ExecutionSignal,
    ) => Effect.Effect<void, ExecutionError>
    readonly cancel: (runId: typeof RunIdSchema.Type) => Effect.Effect<void, ExecutionError>
  }
>()("worca-next/execution/ExecutionBackend") {}
