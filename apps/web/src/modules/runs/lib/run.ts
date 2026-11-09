/** Client-side run model. Deliberately independent from the wire DTO in
 *  `@worca-next/contracts`: the UI must not break when the server shape
 *  changes. `modules/runs/to-run.ts` is the only translator. */

export const RUN_STATUSES = [
  "waiting",
  "starting",
  "working",
  "needs-you",
  "paused",
  "interrupted",
  "done",
  "failed",
  "cancelled",
] as const

export type RunStatus = (typeof RUN_STATUSES)[number]

/** Stored statuses that accept no further event; polling stops for them. */
export const TERMINAL_STATUSES = ["done", "failed", "cancelled"] as const

export const isTerminalStatus = (status: RunStatus): boolean =>
  (TERMINAL_STATUSES as ReadonlyArray<RunStatus>).includes(status)

export type Run = {
  readonly id: string
  /** Human-facing title; the wire calls this `prompt`. */
  readonly title: string
  readonly status: RunStatus
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly startedAt?: Date
  readonly finishedAt?: Date
  /** Present for workflow runs; prompt-only runs keep their M1 shape. */
  readonly workflowId?: string
}
