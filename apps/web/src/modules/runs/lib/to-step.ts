import { DateTime } from "effect"
import type { StepDto } from "@worca-next/contracts"
import type { Step, StepState } from "./step"

/** Explicit wire → client mapping for steps; a new server state is a compile
 *  error until this adapter handles it. */
const STATE_MAP = {
  pending: "pending",
  running: "running",
  done: "done",
  failed: "failed",
  skipped: "skipped",
  cancelled: "cancelled",
} as const satisfies Record<StepDto["state"], StepState>

export const toStep = (dto: StepDto): Step => ({
  id: dto.id,
  runId: dto.runId,
  nodeExecutionId: dto.nodeExecutionId,
  nodeId: dto.nodeId,
  state: STATE_MAP[dto.state],
  attempt: dto.attempt,
  cycle: dto.cycle,
  availableAt: DateTime.toDate(dto.availableAt),
  createdAt: DateTime.toDate(dto.createdAt),
  updatedAt: DateTime.toDate(dto.updatedAt),
})
