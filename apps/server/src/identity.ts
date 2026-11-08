import { InstanceIdSchema, type InstanceIdentity } from "@worca-next/contracts"
import { Context, Layer, Schema } from "effect"
import type { Effect } from "effect"

/** The serving instance's identity, built once at startup and shared by the
 *  `GET /api/identity` endpoint (and future instance-scoped behaviour). */
export class InstanceIdentityService extends Context.Service<
  InstanceIdentityService,
  InstanceIdentity
>()("worca-next/http/InstanceIdentity") {}

const SERVICE_NAME = "worca-next"
const DEFAULT_VERSION = "0.0.0"

/** Build the identity from the environment: `WORCA_INSTANCE_ID` wins (and is
 *  validated by the contract), otherwise a random UUID is minted; the version
 *  comes from npm when launched via a package script, else `0.0.0`. */
export const makeIdentity = (
  env: Readonly<Record<string, string | undefined>> = process.env,
): InstanceIdentity => ({
  instanceId: Schema.decodeSync(InstanceIdSchema)(env["WORCA_INSTANCE_ID"] ?? crypto.randomUUID()),
  service: SERVICE_NAME,
  version: env["npm_package_version"] ?? DEFAULT_VERSION,
})

export const InstanceIdentityLive = Layer.sync(InstanceIdentityService, () => makeIdentity())

/** The identity as an Effect (for handlers that only want the value). */
export const identity: Effect.Effect<InstanceIdentity, never, InstanceIdentityService> =
  InstanceIdentityService
