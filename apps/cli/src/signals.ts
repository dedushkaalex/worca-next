import { EXIT_CODES } from "./exit-codes.ts"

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
