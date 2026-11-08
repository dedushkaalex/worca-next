import { Schema } from "effect"

/** The shared opaque-id grammar: 8–128 chars from the URL-safe set (UUIDs,
 *  `host:pid`, container ids all fit). Instance ids and HTTP request ids both
 *  use it — the grammar is neutral, neither contract depends on the other.
 *  The numbers below are the ONE source for the regex and the human rule. */
export const OPAQUE_ID_MIN_LENGTH = 8
export const OPAQUE_ID_MAX_LENGTH = 128
export const OPAQUE_ID_CHARSET = "A-Za-z0-9._:-"
export const OPAQUE_ID_PATTERN = new RegExp(
  `^[${OPAQUE_ID_CHARSET}]{${OPAQUE_ID_MIN_LENGTH},${OPAQUE_ID_MAX_LENGTH}}$`,
  "u",
)
/** Human-readable form derived from the same constants, for errors/docs. */
export const OPAQUE_ID_RULE = `${OPAQUE_ID_MIN_LENGTH}-${OPAQUE_ID_MAX_LENGTH} chars of [${OPAQUE_ID_CHARSET}]`

/** The request-correlation header: part of the HTTP wire contract, so clients
 *  (CLI/web) import the name from here instead of copying a literal. */
export const REQUEST_ID_HEADER = "x-request-id"

/** Branded instance id: one supervisor instance, never confused with a run id
 *  or an arbitrary string. */
export const InstanceIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(OPAQUE_ID_PATTERN)),
  Schema.brand("InstanceId"),
)
export type InstanceId = typeof InstanceIdSchema.Type

/** `GET /api/identity`: which service + build + instance answered the request.
 *  `instanceId` is stable for the lifetime of the process (runtime-minted or
 *  configured), so clients can pin/route and the logs can be correlated. */
export const InstanceIdentitySchema = Schema.Struct({
  instanceId: InstanceIdSchema,
  service: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
})
export type InstanceIdentity = typeof InstanceIdentitySchema.Type
