import { Schema } from "effect"

/** The shared opaque-id grammar: 8–128 chars from the URL-safe set (UUIDs,
 *  `host:pid`, container ids all fit). Instance ids and HTTP request ids both
 *  use it — the grammar is neutral, neither contract depends on the other. */
export const OPAQUE_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/u
/** Human-readable form of {@link OPAQUE_ID_PATTERN}, for error messages/docs. */
export const OPAQUE_ID_RULE = "8-128 chars of [A-Za-z0-9._:-]"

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
