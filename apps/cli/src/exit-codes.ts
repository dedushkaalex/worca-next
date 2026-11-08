import { CliError } from "effect/cli"
import { Predicate } from "effect"
import { ExitCodeError } from "./errors.ts"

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

/** The codes `runCli` can return: commands return 0/1/2/3; 130/143 are the
 *  signal exits (Ctrl-C/E-SIGTERM stop the `worca run` watch and return the
 *  frozen signal code when the outcome cannot be reported). */
export type CliExitCode = ExitCode

/** Every code the CLI process can produce: the four handler codes (0–3) plus
 *  the signal exits — 130 from the runtime's interrupt mapping and 143 from the
 *  entry-point SIGTERM handler. No command handler returns 130/143 itself. */
export const PRODUCED_EXIT_CODES: ReadonlyArray<CliExitCode> = Object.freeze([
  EXIT_CODES.success,
  EXIT_CODES.failure,
  EXIT_CODES.usage,
  EXIT_CODES.parked,
  EXIT_CODES.sigint,
  EXIT_CODES.sigterm,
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
const DECLARED: ReadonlySet<number> = new Set(PRODUCED_EXIT_CODES)

const toCliExitCode = (code: number): CliExitCode | undefined => {
  const declared = PRODUCED_EXIT_CODES.find((candidate) => candidate === code)

  return declared
}

/** A command that has already done its printing signals its frozen exit code by
 *  failing with `ExitCodeError` (the handler's return value is discarded by
 *  `effect/cli`, so a code cannot travel as a value). */
const exitCodeOfCli = (error: CliError.CliError): CliExitCode => {
  if (tagOf(error) !== "ShowHelp") {
    return EXIT_CODES.usage
  }

  const errors = Predicate.isObject(error) ? error["errors"] : undefined

  return Array.isArray(errors) && errors.length > 0 ? EXIT_CODES.usage : EXIT_CODES.success
}

const exitCodeOfTag = (error: unknown): CliExitCode => {
  const tag = tagOf(error)

  return tag === "InvalidApiUrlError" || tag === "UsageError"
    ? EXIT_CODES.usage
    : EXIT_CODES.failure
}

export const exitCodeOf = (error: unknown): CliExitCode => {
  if (error instanceof ExitCodeError && DECLARED.has(error.code)) {
    return toCliExitCode(error.code) ?? EXIT_CODES.failure
  }

  return CliError.isCliError(error) ? exitCodeOfCli(error) : exitCodeOfTag(error)
}
