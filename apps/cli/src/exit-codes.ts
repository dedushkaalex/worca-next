import { CliError } from "effect/cli"
import { Predicate } from "effect"

/** The frozen product table (`docs/product/cli-journey.md` §2.2). This skeleton
 *  IMPLEMENTS 0/1/2 and DECLARES the rest so scripts do not change later:
 *  - 0 success (also `--help`/`--version`);
 *  - 1 runtime failure / unreachable or timed-out server / non-2xx / contract mismatch;
 *  - 2 usage errors (unknown flag, invalid `--api-url`, no command, stub commands);
 *  - 3 parked run — reserved for `worca run` (T4.3); no skeleton command can produce it;
 *  - 130 SIGINT — produced by the Node runtime;
 *  - 143 SIGTERM — produced by the CLI's own SIGTERM handler (the runtime maps every
 *    signal to interrupt/130, which would contradict the frozen table). */
export const EXIT_CODES = Object.freeze({
  success: 0,
  failure: 1,
  usage: 2,
  parked: 3,
  sigint: 130,
  sigterm: 143,
} as const)

/** The declared table (what the contract promises). */
export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES]

/** The codes `runCli` can actually return today (0/1/2). */
export type CliExitCode =
  | typeof EXIT_CODES.success
  | typeof EXIT_CODES.failure
  | typeof EXIT_CODES.usage

/** The codes `runCli` itself can return. 143 is produced by the SIGTERM handler
 *  (outside runCli), 130 by the runtime's SIGINT interrupt, and 3 remains
 *  declared-only until `worca run` lands (T4.3). */
export const PRODUCED_EXIT_CODES: ReadonlyArray<CliExitCode> = Object.freeze([
  EXIT_CODES.success,
  EXIT_CODES.failure,
  EXIT_CODES.usage,
])

export const tagOf = (error: unknown): string | undefined => {
  if (!Predicate.isObject(error)) {
    return undefined
  }

  const tag = error["_tag"]

  return typeof tag === "string" ? tag : undefined
}

/** The exit-code classification for every typed failure this skeleton can see.
 *  `effect/cli` parse/validation errors are usage (2); its built-in help/version
 *  `ShowHelp` is success (0) when it carries no errors. */
export const exitCodeOf = (error: unknown): CliExitCode => {
  if (CliError.isCliError(error)) {
    if (tagOf(error) !== "ShowHelp") {
      return EXIT_CODES.usage
    }

    const errors = Predicate.isObject(error) ? error["errors"] : undefined

    return Array.isArray(errors) && errors.length > 0 ? EXIT_CODES.usage : EXIT_CODES.success
  }

  const tag = tagOf(error)

  return tag === "InvalidApiUrlError" || tag === "UsageError"
    ? EXIT_CODES.usage
    : EXIT_CODES.failure
}
