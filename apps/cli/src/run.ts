import { Command } from "effect/cli"
import { Console, Effect, Predicate } from "effect"
import type { HttpClient } from "effect/http"
import { CLI_VERSION } from "./version.ts"
import { EXIT_CODES, exitCodeOf, type ExitCode } from "./exit-codes.ts"

const PRINTED_ERROR_TAGS: ReadonlySet<string> = new Set([
  "UsageError",
  "InvalidApiUrlError",
  "ServerUnreachableError",
  "ServerResponseError",
  "ContractViolationError",
])

const tagOf = (error: unknown): string | undefined => {
  if (!Predicate.isObject(error)) {
    return undefined
  }

  const tag = error["_tag"]

  return typeof tag === "string" ? tag : undefined
}

/** Only the CLI's own typed failures are printed here: `effect/cli` already
 *  rendered parse/validation errors and its help output. */
const messageOf = (error: unknown): string | undefined => {
  const tag = tagOf(error)

  if (tag === undefined || !PRINTED_ERROR_TAGS.has(tag) || !Predicate.isObject(error)) {
    return undefined
  }

  const message = error["message"]

  return typeof message === "string" ? message : undefined
}

/** Run the CLI once and reduce its outcome to the frozen exit code. Handler
 *  errors are printed as `worca: <message>` on stderr; parse errors were already
 *  rendered by `effect/cli`. No command calls `process.exit`. */
export const runCli = <Name extends string, Input, ContextInput, E, R>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
): Effect.Effect<ExitCode, never, R | HttpClient.HttpClient | Command.Environment> =>
  Command.runWith(command, { version: CLI_VERSION })(args).pipe(
    Effect.as<ExitCode>(EXIT_CODES.success),
    Effect.catch((error) =>
      Effect.gen(function* () {
        const message = messageOf(error)

        if (message !== undefined) {
          yield* Console.error(`worca: ${message}`)
        }

        return exitCodeOf(error)
      }),
    ),
  )
