import { RunIdSchema, type RunId } from "@worca-next/contracts"
import { Schema } from "effect"
import { isoTimestampProjection } from "./rows.ts"
import type { DateTime } from "effect"

export const RUN_COMMAND_STATES = Object.freeze(["queued", "claimed", "done", "failed"] as const)
export type RunCommandState = (typeof RUN_COMMAND_STATES)[number]
export const RUN_COMMAND_TYPES = Object.freeze(["start", "cancel"] as const)
export type RunCommandType = (typeof RUN_COMMAND_TYPES)[number]

/** One outbox command. `claimedBy`/`leaseUntil` are the crash-safe claim pair:
 *  an expired lease puts the command back in the queue. */
export interface RunCommand {
  readonly commandId: string
  readonly runId: RunId
  readonly type: RunCommandType
  readonly payload: Readonly<Record<string, unknown>>
  readonly state: RunCommandState
  readonly attempts: number
  readonly availableAt: DateTime.Utc
  readonly claimedBy: string | undefined
  readonly leaseUntil: DateTime.Utc | undefined
  readonly lastError: string | undefined
  readonly createdAt: DateTime.Utc
  readonly updatedAt: DateTime.Utc
}

/** The payload written with a run creation (the dispatcher only needs the id). */
export interface NewRunCommand {
  readonly commandId: string
  readonly type: RunCommandType
  readonly payload: Readonly<Record<string, unknown>>
  readonly availableAt: DateTime.Utc | undefined
}

export const COMMAND_COLUMNS = `command_id, run_id, type, payload, state, attempts,
  ${isoTimestampProjection("available_at")}, claimed_by,
  ${isoTimestampProjection("lease_until")}, last_error,
  ${isoTimestampProjection("created_at")}, ${isoTimestampProjection("updated_at")}`

const CommandRowSchema = Schema.Struct({
  command_id: Schema.String,
  run_id: Schema.String,
  type: Schema.Literals(RUN_COMMAND_TYPES),
  payload: Schema.Record(Schema.String, Schema.Unknown),
  state: Schema.Literals(RUN_COMMAND_STATES),
  attempts: Schema.Int,
  available_at: Schema.DateTimeUtcFromString,
  claimed_by: Schema.optional(Schema.NullOr(Schema.String)),
  lease_until: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  last_error: Schema.optional(Schema.NullOr(Schema.String)),
  created_at: Schema.DateTimeUtcFromString,
  updated_at: Schema.DateTimeUtcFromString,
})

const optionalOf = <A>(value: A | null | undefined): A | undefined => value ?? undefined

export const decodeCommand = (row: unknown): RunCommand => {
  const decoded = Schema.decodeUnknownSync(CommandRowSchema)(row)
  const claimedBy = optionalOf(decoded.claimed_by)
  const leaseUntil = optionalOf(decoded.lease_until)
  const lastError = optionalOf(decoded.last_error)

  return {
    commandId: decoded.command_id,
    runId: Schema.decodeSync(RunIdSchema)(decoded.run_id),
    type: decoded.type,
    payload: decoded.payload,
    state: decoded.state,
    attempts: decoded.attempts,
    availableAt: decoded.available_at,
    claimedBy,
    leaseUntil,
    lastError,
    createdAt: decoded.created_at,
    updatedAt: decoded.updated_at,
  }
}
