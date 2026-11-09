import type { StatusDotState } from "@/common/ui/status-dot"
import type { StatusTone } from "@/common/ui/status-tone"
import type { RunStatus } from "./run"

export type RunStatusMeta = {
  /** User-facing word; `interrupted` is always rendered as `Stopped`. */
  readonly label: string
  readonly tone: StatusTone
  readonly dot: StatusDotState
  readonly pulse: boolean
  readonly symbol?: "?" | "!"
}

/** The status map is the only place the stored names and the UI words meet
 *  (Lead decision 2026-11-08: `interrupted` → `Stopped`). */
export const RUN_STATUS_META: Readonly<Record<RunStatus, RunStatusMeta>> = {
  waiting: { label: "Waiting", tone: "neutral", dot: "hollow", pulse: false },
  starting: { label: "Starting", tone: "live", dot: "filled", pulse: true },
  working: { label: "Working", tone: "live", dot: "filled", pulse: true },
  "needs-you": { label: "Needs you", tone: "attention", dot: "symbol", pulse: false, symbol: "?" },
  paused: { label: "Paused", tone: "neutral", dot: "filled", pulse: false },
  interrupted: { label: "Stopped", tone: "neutral", dot: "filled", pulse: false },
  done: { label: "Done", tone: "success", dot: "filled", pulse: false },
  failed: { label: "Failed", tone: "danger", dot: "symbol", pulse: false, symbol: "!" },
  cancelled: { label: "Cancelled", tone: "neutral", dot: "hollow", pulse: false },
}

export const statusMeta = (status: RunStatus): RunStatusMeta => RUN_STATUS_META[status]

export const statusLabel = (status: RunStatus): string => RUN_STATUS_META[status].label
