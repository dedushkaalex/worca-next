import type { RunDto } from "@worca-next/contracts"
import { DateTime } from "effect"
import type { Run, RunStatus } from "./run"

/** Explicit wire → client mapping: renames, date conversion and status
 *  narrowing happen here and nowhere else. `satisfies` makes a new server
 *  status a compile error until this adapter handles it. */
const STATUS_MAP = {
  waiting: "waiting",
  starting: "starting",
  working: "working",
  "needs-you": "needs-you",
  paused: "paused",
  interrupted: "interrupted",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
} as const satisfies Record<RunDto["status"], RunStatus>

export const toRunStatus = (status: RunDto["status"]): RunStatus => STATUS_MAP[status]

export const toRun = (dto: RunDto): Run => ({
  id: dto.id,
  title: dto.prompt,
  status: toRunStatus(dto.status),
  createdAt: DateTime.toDate(dto.createdAt),
  updatedAt: DateTime.toDate(dto.updatedAt),
  ...(dto.startedAt === undefined ? {} : { startedAt: DateTime.toDate(dto.startedAt) }),
  ...(dto.workflowId === undefined ? {} : { workflowId: dto.workflowId }),
  ...(dto.finishedAt === undefined ? {} : { finishedAt: DateTime.toDate(dto.finishedAt) }),
})
