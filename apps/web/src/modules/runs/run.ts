/** Client-side run model. Deliberately independent from the wire DTO in
 *  `@worca-next/contracts`: the UI must not break when the server shape
 *  changes. `modules/runs/model/to-run.ts` is the only translator. */

export const RUN_STATUSES = Object.freeze([
  "waiting",
  "starting",
  "working",
  "needs-you",
  "paused",
  "interrupted",
  "done",
  "failed",
  "cancelled",
] as const)

export type RunStatus = (typeof RUN_STATUSES)[number]

export type Run = {
  readonly id: string
  /** Human-facing title; the wire calls this `prompt`. */
  readonly title: string
  readonly status: RunStatus
  readonly createdAt: Date
  readonly updatedAt: Date
}
