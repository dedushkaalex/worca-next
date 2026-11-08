import { Runtime } from "effect"
import { EXIT_CODES, type CliExitCode } from "./exit-codes.ts"

/** A minimal process surface, so the signal wiring is unit-testable without
 *  spawning a child process. */
export interface SignalProcess {
  on(event: "SIGTERM", listener: () => void): unknown
}

/** The Node runtime maps every signal to an interrupt (exit 130), which would
 *  contradict the frozen table for SIGTERM (143). The CLI therefore installs its
 *  own SIGTERM exit; SIGINT keeps the runtime's 130. The value is the frozen
 *  table entry, declared once in `exit-codes.ts`. */
export const SIGTERM_EXIT_CODE = EXIT_CODES.sigterm

export const installSigtermHandler = (proc: SignalProcess, exit: (code: number) => void): void => {
  proc.on("SIGTERM", () => {
    exit(SIGTERM_EXIT_CODE)
  })
}

/** The exit code the `worca run` Ctrl-C handshake settled on (set once, read by
 *  the teardown). `undefined` means the default runtime mapping applies. */
let interruptCode: CliExitCode | undefined

export const setInterruptExitCode = (code: CliExitCode): void => {
  interruptCode = code
}

export const resetInterruptExitCode = (): void => {
  interruptCode = undefined
}

/** Runtime teardown: a Ctrl-C that ran the cancel handshake exits with the
 *  frozen code the handshake established (§3.4); otherwise the default mapping
 *  (interrupt → 130) applies. Commands still never call `process.exit`. */
export const cliTeardown: Runtime.Teardown = (exit, onExit) => {
  if (interruptCode !== undefined) {
    onExit(interruptCode)

    return
  }

  Runtime.defaultTeardown(exit, onExit)
}
