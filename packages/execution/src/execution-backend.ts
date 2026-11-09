/* eslint-disable max-classes-per-file -- the port and its typed failure are one unit */
import { RunIdSchema } from "@worca-next/contracts"
import { Context, Schema, type Effect } from "effect"

export const EXECUTION_SIGNALS = Object.freeze(["cancel", "pause", "resume"] as const)
export type ExecutionSignal = (typeof EXECUTION_SIGNALS)[number]

/** The closed failure vocabulary of the port. Session/engine failures are not
 *  port failures: they settle the run through the status writer and are
 *  observed via `runs.status` (polling/WS), not as a `start` error. */
export const EXECUTION_ERROR_REASONS = Object.freeze([
  "unsupported-engine",
  "run-not-found",
  "signal-unsupported",
  "protocol",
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
 *  - `signal`: `cancel` stops the session; `pause` stops the engine session
 *    (the run status is moved by the application through the single writer
 *    first); `resume` re-arms the run through `start`;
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
