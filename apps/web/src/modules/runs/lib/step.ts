import type { StatusTone } from "@/common/ui/status-tone"
import type { StatusDotState } from "@/common/ui/status-dot"

export const STEP_STATES = ["pending", "running", "done", "failed", "skipped", "cancelled"] as const

export type StepState = (typeof STEP_STATES)[number]

export type Step = {
  readonly id: string
  readonly runId: string
  readonly nodeExecutionId: string
  readonly nodeId: string | null
  readonly state: StepState
  readonly attempt: number
  readonly cycle: number
  readonly availableAt: Date
  readonly createdAt: Date
  readonly updatedAt: Date
}

export type StepMeta = {
  readonly label: string
  readonly tone: StatusTone
  readonly dot: StatusDotState
  readonly symbol?: "?" | "!"
  readonly pulse: boolean
}

/** Six step states, one label/tone map (colour is never the only signal). */
export const STEP_META: Readonly<Record<StepState, StepMeta>> = {
  pending: { label: "Pending", tone: "neutral", dot: "hollow", pulse: false },
  running: { label: "Running", tone: "live", dot: "filled", pulse: true },
  done: { label: "Done", tone: "success", dot: "filled", pulse: false },
  failed: { label: "Failed", tone: "danger", dot: "symbol", symbol: "!", pulse: false },
  skipped: { label: "Skipped", tone: "neutral", dot: "hollow", pulse: false },
  cancelled: { label: "Cancelled", tone: "neutral", dot: "hollow", pulse: false },
}

export const stepMeta = (state: StepState): StepMeta => STEP_META[state]

/** Duration uses the only bookends the wire has today (created → last
 *  transition); a step has no separate startedAt/finishedAt (T5.5c gap). */
export const stepDurationMs = (step: Step): number | undefined =>
  step.state === "pending" || step.state === "running"
    ? undefined
    : Math.max(0, step.updatedAt.getTime() - step.createdAt.getTime())
