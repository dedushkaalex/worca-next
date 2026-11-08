import { CliError } from "effect/cli"
import { Predicate } from "effect"

/** The frozen product table (`docs/product/cli-journey.md` §2.2). This skeleton
 *  IMPLEMENTS 0/1/2 and leaves the rest documented:
 *  - 0 success (also `--help`/`--version`);
 *  - 1 runtime failure / unreachable server / non-2xx / contract mismatch;
 *  - 2 usage errors (unknown flag, invalid `--api-url`, no command);
 *  - 3 parked run — reserved for `worca run` (T4.3); no command in this skeleton
 *    can produce it;
 *  - 130 SIGINT / 143 SIGTERM are produced by the Node runtime's signal
 *    handling, not by this code (no custom signal handlers are installed). */
export const EXIT_CODES = Object.freeze({
  success: 0,
  failure: 1,
  usage: 2,
  parked: 3,
  sigint: 130,
  sigterm: 143,
} as const)

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES]

export const tagOf = (error: unknown): string | undefined => {
  if (!Predicate.isObject(error)) {
    return undefined
  }

  const tag = error["_tag"]

  return typeof tag === "string" ? tag : undefined
}

/** The exit-code classification for every typed failure this skeleton can see.
 *  `effect/cli` parse/validation errors are usage errors (2); its built-in
 *  help/version `ShowHelp` error is success (0). */
export const exitCodeOf = (error: unknown): ExitCode => {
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
