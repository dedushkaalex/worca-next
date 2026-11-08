import type { Health, InstanceIdentity } from "@worca-next/contracts"
import { Console, Effect } from "effect"
import { CLI_NAME, cliVersion, type VersionReadError } from "./version.ts"

/** The `--json` rule (`docs/product/cli-journey.md` §2.4): exactly one JSON
 *  document on stdout, never a human line beside it. */
export const printJson = (value: unknown): Effect.Effect<void> => Console.log(JSON.stringify(value))

/** Human output is one line on stdout; `--json` prints exactly one JSON document
 *  with the contract DTO keys unchanged (`docs/product/cli-journey.md` §2.4).
 *  Everything goes through the Effect `Console` service, so tests capture it. */
export const printVersion = (json: boolean): Effect.Effect<void, VersionReadError> =>
  Effect.flatMap(cliVersion, (version) =>
    json
      ? Console.log(JSON.stringify({ name: CLI_NAME, version }))
      : Console.log(`${CLI_NAME} ${version}`),
  )

export const printHealth = (health: Health, apiUrl: string, json: boolean): Effect.Effect<void> =>
  json ? Console.log(JSON.stringify(health)) : Console.log(`ok ${health.service} at ${apiUrl}`)

export const printIdentity = (identity: InstanceIdentity, json: boolean): Effect.Effect<void> =>
  json
    ? Console.log(JSON.stringify(identity))
    : Console.log(`${identity.service} ${identity.version} (instance ${identity.instanceId})`)
