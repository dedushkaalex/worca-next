import { Schema } from "effect"

/** The instance id is a stable, opaque string: 8–128 chars from the URL-safe
 *  set (UUIDs, `host:pid`, container ids all fit). Same grammar the HTTP
 *  `x-request-id` header accepts, so a client can reuse it for tracing. */
export const INSTANCE_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/u

/** Branded instance id: one supervisor instance, never confused with a run id
 *  or an arbitrary string. */
export const InstanceIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(INSTANCE_ID_PATTERN)),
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
