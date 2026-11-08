import { CliError, Command } from "effect/cli"
import { Console, Effect, Predicate } from "effect"
import type { HttpClient } from "effect/http"
import { EXIT_CODES, exitCodeOf, type CliExitCode } from "./exit-codes.ts"
import { printVersion } from "./output.ts"

const VERSION_FLAGS: ReadonlySet<string> = new Set(["--version", "-v"])

/** Tokens the version shortcut can consume. Anything else means the command tree
 *  must parse the invocation, so an unknown flag still fails with exit 2 (the
 *  shortcut may not swallow it). */
const VERSION_PATH_TOKENS: ReadonlySet<string> = new Set(["--version", "-v", "--json"])

const isVersionRequest = (args: ReadonlyArray<string>): boolean =>
  args.some((arg) => VERSION_FLAGS.has(arg)) && args.every((arg) => VERSION_PATH_TOKENS.has(arg))

const wantsJson = (args: ReadonlyArray<string>): boolean => args.includes("--json")

/** Only the CLI's own typed failures are printed here; `effect/cli` already
 *  rendered parse/validation errors through the presenter (stderr, concise). */
const messageOf = (error: unknown): string | undefined => {
  // `effect/cli` errors were rendered by the presenter; printing them again would
  // duplicate diagnostics. Everything else with a message is ours to print.
  if (CliError.isCliError(error) || !Predicate.isObject(error)) {
    return undefined
  }

  const message = error["message"]

  return typeof message === "string" && message.trim() !== "" ? message : undefined
}

const fail = (error: unknown) =>
  Effect.gen(function* () {
    const message = messageOf(error)

    if (message !== undefined) {
      yield* Console.error(`worca: ${message}`)
    }

    return exitCodeOf(error)
  })

/** Run the CLI once and reduce its outcome to the produced exit code. The
 *  `--version`/`-v` request is handled here (before the command tree) so it obeys
 *  `--json` exactly like `worca version`; no command calls `process.exit`. */
export const runCli = <Name extends string, Input, ContextInput, E, R>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
): Effect.Effect<CliExitCode, never, R | HttpClient.HttpClient | Command.Environment> => {
  if (isVersionRequest(args)) {
    return printVersion(wantsJson(args)).pipe(
      Effect.as<CliExitCode>(EXIT_CODES.success),
      Effect.catch(fail),
    )
  }

  return Command.runWith(command, { version: "" })(args).pipe(
    Effect.map((result): CliExitCode =>
      typeof result === "number" ? (result as CliExitCode) : EXIT_CODES.success,
    ),
    Effect.catch(fail),
  )
}
