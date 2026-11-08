import type { Health, InstanceIdentity } from "@worca-next/contracts"
import { Console, type Effect } from "effect"
import { CLI_NAME, CLI_VERSION } from "./version.ts"

/** Human output is one line on stdout; `--json` prints exactly one JSON document
 *  with the contract DTO keys unchanged (`docs/product/cli-journey.md` §2.4).
 *  Everything goes through the Effect `Console` service, so tests capture it. */
export const printVersion = (json: boolean): Effect.Effect<void> =>
  json
    ? Console.log(JSON.stringify({ name: CLI_NAME, version: CLI_VERSION }))
    : Console.log(`${CLI_NAME} ${CLI_VERSION}`)

export const printHealth = (health: Health, apiUrl: string, json: boolean): Effect.Effect<void> =>
  json ? Console.log(JSON.stringify(health)) : Console.log(`ok ${health.service} at ${apiUrl}`)

export const printIdentity = (identity: InstanceIdentity, json: boolean): Effect.Effect<void> =>
  json
    ? Console.log(JSON.stringify(identity))
    : Console.log(`${identity.service} ${identity.version} (instance ${identity.instanceId})`)
