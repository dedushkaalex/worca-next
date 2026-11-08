import { CliError, Command } from "effect/cli"
import { Effect } from "effect"
import { resolveApiUrl } from "./api-url.ts"
import { CliEnvironment } from "./environment.ts"
import { UsageError } from "./errors.ts"
import { ApiUrlFlag, JsonFlag } from "./flags.ts"
import { fetchHealth, fetchIdentity } from "./http.ts"
import { printHealth, printIdentity, printVersion } from "./output.ts"

const versionCommand = Command.make("version", {}, () =>
  Effect.gen(function* () {
    const json = yield* JsonFlag

    yield* printVersion(json)
  }),
)

const healthCommand = Command.make(
  "health",
  {},
  Effect.fnUntraced(function* () {
    const json = yield* JsonFlag
    const env = yield* CliEnvironment
    const apiUrl = yield* resolveApiUrl(yield* ApiUrlFlag, env)
    const health = yield* fetchHealth(apiUrl)

    yield* printHealth(health, apiUrl, json)
  }),
)

const identityCommand = Command.make(
  "identity",
  {},
  Effect.fnUntraced(function* () {
    const json = yield* JsonFlag
    const env = yield* CliEnvironment
    const apiUrl = yield* resolveApiUrl(yield* ApiUrlFlag, env)
    const identity = yield* fetchIdentity(apiUrl)

    yield* printIdentity(identity, json)
  }),
)

/** `worca help`: render the same generated help as `--help`, exit 0. */
const helpCommand = Command.make("help", {}, () =>
  Effect.fail(new CliError.ShowHelp({ commandPath: [], errors: [] })),
)

const rootHandler = () =>
  Effect.fail(new UsageError({ message: "no command given (see: worca help)" }))

/** The `worca` command tree for M1: version, health, identity (the server
 *  identity endpoint is free and placeholder-free), help via `--help`/`help`. */
export const rootCommand = Command.make("worca", {}, rootHandler).pipe(
  Command.withDescription("Worca supervisor CLI (M1 skeleton: version/help/health/identity)."),
  Command.withSubcommands([versionCommand, healthCommand, identityCommand, helpCommand]),
  Command.withGlobalFlags([JsonFlag, ApiUrlFlag]),
)
