import { EngineError, RunIdSchema, type RunId } from "@worca-next/contracts"
import { Effect, Schema } from "effect"
import { execFile } from "node:child_process"

/** The minimum OMP major this adapter's RPC contract was verified against. */
export const OMP_MIN_MAJOR = 18

export interface OmpCommandResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** Injectable command boundary so the doctor is testable without OMP. */
export type OmpCommandRunner = (
  command: string,
  args: readonly string[],
) => Effect.Effect<OmpCommandResult, EngineError>

export interface OmpDoctorReport {
  readonly version: string
  readonly major: number
  readonly rpc: boolean
}

const DOCTOR_RUN_ID: RunId = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

const spawnFailure = (cause: string): EngineError =>
  new EngineError({
    runId: DOCTOR_RUN_ID,
    reason: "spawn-failed",
    message: `cannot run 'omp' (${cause}). Install oh-my-pi and put omp on PATH; see docs/domain/omp-adapter.md#doctor`,
  })

const parseVersion = (stdout: string): string | undefined => {
  const match = /(\d+)\.(\d+)\.(\d+)/u.exec(stdout)

  return match === null ? undefined : `${match[1]}.${match[2]}.${match[3]}`
}

/** The real command runner: bounded, argv-only, no shell interpolation. */
export const ompExecFile: OmpCommandRunner = (command, args) =>
  Effect.tryPromise({
    try: () =>
      new Promise<OmpCommandResult>((resolve, reject) => {
        execFile(
          command,
          [...args],
          { timeout: 20_000, maxBuffer: 1024 * 1024 },
          (error, stdout, stderr) => {
            if (error !== null && error.code === "ENOENT") {
              reject(new Error(error.message))
              return
            }

            resolve({ code: error === null ? 0 : 1, stdout, stderr })
          },
        )
      }),
    catch: (cause) => spawnFailure(String(cause)),
  })

const tooOld = (version: string): EngineError =>
  new EngineError({
    runId: DOCTOR_RUN_ID,
    reason: "protocol",
    message: `OMP ${version} is too old (need >= ${String(OMP_MIN_MAJOR)}). Run 'omp --version' and upgrade oh-my-pi.`,
  })

const unparseable = (): EngineError =>
  new EngineError({
    runId: DOCTOR_RUN_ID,
    reason: "protocol",
    message:
      "could not parse 'omp --version'; expected 'omp v<major>.<minor>.<patch>'. Check that omp is the oh-my-pi CLI.",
  })

/** Doctor: version + RPC capability. Manual only — CI never executes `omp`.
 *  Each failure names the missing binary/version and the next step. */
export const ompDoctor = (
  run: OmpCommandRunner = ompExecFile,
): Effect.Effect<OmpDoctorReport, EngineError> =>
  Effect.gen(function* () {
    const versionResult = yield* run("omp", ["--version"]).pipe(
      Effect.catchTag("EngineError", (error) =>
        Effect.fail(spawnFailure(error.message ?? "unknown error")),
      ),
    )

    const version = parseVersion(versionResult.stdout) ?? parseVersion(versionResult.stderr)

    if (version === undefined) {
      return yield* unparseable()
    }

    const major = Number(version.split(".")[0])

    if (major < OMP_MIN_MAJOR) {
      return yield* tooOld(version)
    }

    const help = yield* run("omp", ["--help"])

    if (!help.stdout.includes("--mode")) {
      return yield* new EngineError({
        runId: DOCTOR_RUN_ID,
        reason: "protocol",
        message:
          "this 'omp' does not advertise --mode rpc; check the CLI or PATH (a different tool named omp?).",
      })
    }

    return { version, major, rpc: help.stdout.includes("rpc") }
  })
