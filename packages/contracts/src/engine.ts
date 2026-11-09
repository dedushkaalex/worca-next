import { Schema } from "effect"
import { RunIdSchema, type RunStatus } from "./run.ts"

/** The status words an engine reports while it runs. `waiting` is the stored
 *  pre-engine state (the run is created there); the adapter starts at `starting`. */
export const ENGINE_STATUSES = Object.freeze([
  "starting",
  "working",
] as const satisfies readonly RunStatus[])
export type EngineStatus = (typeof ENGINE_STATUSES)[number]

/** How an engine session ends; maps 1:1 onto the run's terminal events. */
export const ENGINE_OUTCOMES = Object.freeze([
  "done",
  "failed",
  "cancelled",
] as const satisfies readonly RunStatus[])
export type EngineOutcome = (typeof ENGINE_OUTCOMES)[number]

export const ENGINE_LOG_LEVELS = Object.freeze(["debug", "info", "warn", "error"] as const)
export type EngineLogLevel = (typeof ENGINE_LOG_LEVELS)[number]

export const EngineStatusEventSchema = Schema.TaggedStruct("status", {
  status: Schema.Literals(ENGINE_STATUSES),
})
export type EngineStatusEvent = typeof EngineStatusEventSchema.Type

export const EngineLogEventSchema = Schema.TaggedStruct("log", {
  level: Schema.Literals(ENGINE_LOG_LEVELS),
  message: Schema.String,
})
export type EngineLogEvent = typeof EngineLogEventSchema.Type

export const EngineProgressEventSchema = Schema.TaggedStruct("progress", {
  step: Schema.Int,
  total: Schema.optional(Schema.Int),
  message: Schema.optional(Schema.String),
})
export type EngineProgressEvent = typeof EngineProgressEventSchema.Type

export const EngineArtifactEventSchema = Schema.TaggedStruct("artifact", {
  name: Schema.String,
  path: Schema.String,
  kind: Schema.optional(Schema.String),
})
export type EngineArtifactEvent = typeof EngineArtifactEventSchema.Type

export const EngineDoneEventSchema = Schema.TaggedStruct("done", {
  outcome: Schema.Literals(ENGINE_OUTCOMES),
  message: Schema.optional(Schema.String),
})
export type EngineDoneEvent = typeof EngineDoneEventSchema.Type

/** The engine-neutral event vocabulary every adapter emits. Engine wire formats
 *  are normalized by the adapter, never leaked to the consumer. */
export const EngineEventSchema = Schema.Union([
  EngineStatusEventSchema,
  EngineLogEventSchema,
  EngineProgressEventSchema,
  EngineArtifactEventSchema,
  EngineDoneEventSchema,
])
export type EngineEvent = typeof EngineEventSchema.Type

/** What an adapter can do; declared, never probed. */
export const EngineCapabilitiesSchema = Schema.Struct({
  resume: Schema.Boolean,
  stream: Schema.Boolean,
  abort: Schema.Boolean,
})
export type EngineCapabilities = typeof EngineCapabilitiesSchema.Type

/** One engine session request: the run it belongs to, the prompt to execute and
 *  adapter-specific `config`.
 *
 *  `config` is deliberately opaque in the shared kernel (CODING_STANDARD §3):
 *  the shared kernel cannot know each engine's settings, so the adapter owns
 *  and validates them at its own boundary. Nothing reads it today; the first
 *  real adapter (T5.2) types its own view when it lands. */
export const EngineRequestSchema = Schema.Struct({
  runId: RunIdSchema,
  /** Per-node session identity (T5.5c): several sessions may belong to one run,
   *  so adapters key their live-session maps by this when present. */
  sessionKey: Schema.optional(Schema.NonEmptyString),
  prompt: Schema.NonEmptyString,
  config: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})
export type EngineRequest = typeof EngineRequestSchema.Type

/** Why an engine session failed outside the `done` vocabulary (spawn problems,
 *  protocol violations). Lives in the adapter's error channel, never thrown. */
export const ENGINE_ERROR_REASONS = Object.freeze([
  "spawn-failed",
  "non-zero-exit",
  "protocol",
] as const)
export type EngineErrorReason = (typeof ENGINE_ERROR_REASONS)[number]

export class EngineError extends Schema.TaggedError<
  EngineError,
  { readonly brand: unique symbol }
>()("EngineError", {
  runId: RunIdSchema,
  reason: Schema.Literals(ENGINE_ERROR_REASONS),
  message: Schema.optional(Schema.String),
}) {}
