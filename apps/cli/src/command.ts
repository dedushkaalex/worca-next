import { CliError, Command } from "effect/cli"
import { Effect } from "effect"
import { resolveApiUrl } from "./api-url.ts"
import { CliEnvironment } from "./environment.ts"
import { UsageError } from "./errors.ts"
import { ApiUrlFlag, JsonFlag } from "./flags.ts"
import { runCommand } from "./commands/run.ts"
import { runsCommand } from "./commands/runs.ts"
import { graphCommand } from "./commands/graph.ts"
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

/** The `worca` command tree for M1: version, help, health, identity, the frozen
 *  journey surface (`run`, `runs list/show/cancel`, `graph validate`), and
 *  ticket-named stubs for everything the journey defers. */
export const rootCommand = Command.make("worca", {}, rootHandler).pipe(
  Command.withDescription(
    "Worca supervisor CLI (M1: run, runs list/show/cancel, graph validate, health, identity)",
  ),
  Command.withSubcommands([
    versionCommand,
    healthCommand,
    identityCommand,
    helpCommand,
    runCommand,
    runsCommand,
    graphCommand,
    stubCommand("logs", "T4.3"),
    stubCommand("stop", "a later T4.2 round"),
    stubCommand("pause", "a later T4.2 round"),
    stubCommand("resume", "a later T4.2 round"),
    stubCommand("schedule", "T4.4"),
    stubCommand("plugin", "a later epic"),
    stubCommand("marketplace", "a later epic"),
    stubCommand("models", "a later epic"),
    stubCommand("workflow", "a later epic"),
    stubCommand("script", "a later epic"),
  ]),
  Command.withGlobalFlags([JsonFlag, ApiUrlFlag]),
)
