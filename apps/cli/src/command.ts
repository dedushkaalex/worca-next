import { CliError, Command } from "effect/cli"
import { Effect } from "effect"
import { resolveApiUrl } from "./api-url.ts"
import { CliEnvironment } from "./environment.ts"
import { UsageError } from "./errors.ts"
import { ApiUrlFlag, JsonFlag } from "./flags.ts"
import { DEFAULT_REQUEST_TIMEOUT_MILLIS, fetchHealth, fetchIdentity } from "./http.ts"
import { printHealth, printIdentity, printVersion } from "./output.ts"

const versionCommand = Command.make("version", {}, () =>
  Effect.gen(function* () {
    const json = yield* JsonFlag

    yield* printVersion(json)
  }),
)

const healthCommand = Command.make("health", {}, () =>
  Effect.gen(function* () {
    const json = yield* JsonFlag
    const env = yield* CliEnvironment
    const apiUrl = yield* resolveApiUrl(yield* ApiUrlFlag, env)

    const health = yield* fetchHealth(
      apiUrl,
      env.requestTimeoutMillis ?? DEFAULT_REQUEST_TIMEOUT_MILLIS,
    )

    yield* printHealth(health, apiUrl, json)
  }),
)

const identityCommand = Command.make("identity", {}, () =>
  Effect.gen(function* () {
    const json = yield* JsonFlag
    const env = yield* CliEnvironment
    const apiUrl = yield* resolveApiUrl(yield* ApiUrlFlag, env)

    const identity = yield* fetchIdentity(
      apiUrl,
      env.requestTimeoutMillis ?? DEFAULT_REQUEST_TIMEOUT_MILLIS,
    )

    yield* printIdentity(identity, json)
  }),
)

/** `worca help`: render the same generated help as `--help`, exit 0. */
const helpCommand = Command.make("help", {}, () =>
  Effect.fail(new CliError.ShowHelp({ commandPath: [], errors: [] })),
)

/** Commands the frozen journey lists but this milestone does not implement: they
 *  fail with exit 2 and a message NAMING the missing ticket (never a silent no-op
 *  or fake success, `docs/product/cli-journey.md` §1). */
const stubCommand = (name: string, ticket: string) =>
  Command.make(name, {}, () =>
    Effect.fail(new UsageError({ message: `${name} is not implemented yet (${ticket})` })),
  )

const rootHandler = () =>
  Effect.fail(new UsageError({ message: "no command given (see: worca help)" }))

/** The `worca` command tree for M1: version, health, identity (the server
 *  identity endpoint is free and placeholder-free), help, and ticket-named stubs. */
export const rootCommand = Command.make("worca", {}, rootHandler).pipe(
  Command.withDescription("Worca supervisor CLI (M1 skeleton: version/help/health/identity)."),
  Command.withSubcommands([
    versionCommand,
    healthCommand,
    identityCommand,
    helpCommand,
    stubCommand("run", "T4.3"),
    stubCommand("runs", "T4.2"),
    stubCommand("logs", "T4.2"),
    stubCommand("stop", "T4.2"),
    stubCommand("pause", "T4.2"),
    stubCommand("resume", "T4.2"),
    stubCommand("schedule", "T4.4"),
    stubCommand("plugin", "a later epic"),
    stubCommand("marketplace", "a later epic"),
    stubCommand("models", "a later epic"),
    stubCommand("workflow", "a later epic"),
    stubCommand("script", "a later epic"),
  ]),
  Command.withGlobalFlags([JsonFlag, ApiUrlFlag]),
)
